import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { matchAggregatorOrders } from "./match";
import { buildSplitRows, validateSplitSum, supersedeSplitParent } from "./split";
import { buildTransactionRow } from "@/lib/workbook/rows";
import { expensesByBoxForYear } from "@/lib/export/figures";
import { parseCsv } from "@/lib/csv/parse";
import { inferColumnMapping, statementDateToIso, parseAmount } from "@/lib/csv/infer";
import type { AggregatorCardLine, OrderEmail } from "./types";

const FIXTURES_ROOT = path.resolve(__dirname, "../../../fixtures");

interface MailFixtureJson {
  id: string;
  from: string;
  subject: string;
  date: string;
  bodyText: string;
}

function loadAmazonOrderEmails(): OrderEmail[] {
  const mailbox = JSON.parse(
    readFileSync(path.join(FIXTURES_ROOT, "mail", "mailbox.json"), "utf8"),
  ) as MailFixtureJson[];

  return mailbox
    .filter((m) => m.from === "auto-confirm@amazon.co.uk")
    .map((m) => {
      const lineItems = [...m.bodyText.matchAll(/\d+ x (.+?) - GBP ([\d.]+)/g)].map((match) => ({
        description: match[1]!,
        amount: Number(match[2]),
      }));
      return { messageId: m.id, vendor: "Amazon", date: new Date(m.date), lineItems };
    });
}

function loadAmazonCardLines(): AggregatorCardLine[] {
  const content = readFileSync(path.join(FIXTURES_ROOT, "csv", "amex-like.csv"), "utf8");
  const parsed = parseCsv(content);
  const mapping = inferColumnMapping(parsed);

  const lines: AggregatorCardLine[] = [];
  parsed.rows.forEach((row, i) => {
    const description = row[mapping.description] ?? "";
    if (!/amazon/i.test(description)) return;
    const iso = statementDateToIso(row[mapping.date] ?? "");
    const amount = parseAmount(row[mapping.amount] ?? "");
    if (!iso || amount === null) return;
    const [y, m, d] = iso.split("-").map(Number);
    lines.push({
      sourceRef: `amex-like.csv:${i + 1}`,
      vendor: description,
      date: new Date(y!, m! - 1, d!),
      amount,
    });
  });
  return lines;
}

describe("matchAggregatorOrders — fixture Amazon card lines + order emails (section 13, milestone 4)", () => {
  it("joins the multi-item Amazon order to its card charge (£34.30 = £21.50 + £12.80)", () => {
    const cardLines = loadAmazonCardLines();
    const orderEmails = loadAmazonOrderEmails();
    const matches = matchAggregatorOrders(cardLines, orderEmails);

    const multiItemMatch = matches.find((m) => m.orderMessageId === "msg_amazon_order_204777");
    expect(multiItemMatch).toBeDefined();
    expect(multiItemMatch!.lineItems).toEqual([
      { description: "Digital calipers", amount: 21.5 },
      { description: "M3 fastener assortment", amount: 12.8 },
    ]);

    const sum = multiItemMatch!.lineItems.reduce((s, li) => s + li.amount, 0);
    expect(sum).toBeCloseTo(34.3, 2);
  });

  it("also joins single-item Amazon orders (HDMI cable, £37.99)", () => {
    const cardLines = loadAmazonCardLines();
    const orderEmails = loadAmazonOrderEmails();
    const matches = matchAggregatorOrders(cardLines, orderEmails);

    const hdmiMatch = matches.find((m) => m.orderMessageId === "msg_amazon_order_204556");
    expect(hdmiMatch).toBeDefined();
    expect(hdmiMatch!.lineItems).toEqual([{ description: "HDMI cable + stand", amount: 37.99 }]);
  });

  it("writes split rows for the multi-item order that sum exactly to the charge", () => {
    const cardLines = loadAmazonCardLines();
    const orderEmails = loadAmazonOrderEmails();
    const matches = matchAggregatorOrders(cardLines, orderEmails);
    const multiItemMatch = matches.find((m) => m.orderMessageId === "msg_amazon_order_204777")!;
    const cardLine = cardLines.find((c) => c.sourceRef === multiItemMatch.cardSourceRef)!;

    const decisions = multiItemMatch.lineItems.map((li) => ({
      description: li.description,
      amount: li.amount,
      decision: "business" as const,
      sa103Box: "12",
    }));
    expect(validateSplitSum(decisions, cardLine.amount)).toBe(true);

    const rows = buildSplitRows(
      { source_ref: cardLine.sourceRef, date: "2025-09-14", vendor: "Amazon", currency: "GBP", source: "statement", classifier: "ai" },
      decisions,
    );
    const sum = rows.reduce((s, r) => s + Number(r.amount), 0);
    expect(sum).toBeCloseTo(cardLine.amount, 2);
  });

  it("supersedes the parent so the split charge lands in export totals exactly once", () => {
    const cardLines = loadAmazonCardLines();
    const orderEmails = loadAmazonOrderEmails();
    const matches = matchAggregatorOrders(cardLines, orderEmails);
    const multiItemMatch = matches.find((m) => m.orderMessageId === "msg_amazon_order_204777")!;
    const cardLine = cardLines.find((c) => c.sourceRef === multiItemMatch.cardSourceRef)!;

    // The parent as it sits in the workbook after import, then split.
    const decisions = multiItemMatch.lineItems.map((li) => ({
      description: li.description,
      amount: li.amount,
      decision: "business" as const,
      sa103Box: "12",
    }));
    const splitRows = buildSplitRows(
      { source_ref: cardLine.sourceRef, date: "2025-09-14", vendor: "Amazon", currency: "GBP", source: "statement", classifier: "ai" },
      decisions,
    );
    const patch = supersedeSplitParent(cardLine.sourceRef, splitRows.length);
    const parentAfterSplit = buildTransactionRow({
      date: "2025-09-14",
      description: "AMAZON.CO.UK",
      vendor: "Amazon",
      amount: cardLine.amount.toFixed(2),
      currency: "GBP",
      source: "statement",
      source_ref: cardLine.sourceRef,
      status: patch.status,
      sa103_box: "",
      needs_review: patch.needs_review,
      review_notes: patch.review_notes,
      dup_group: "",
      dup_primary: "",
      classifier: "ai",
    });

    const total = expensesByBoxForYear([parentAfterSplit, ...splitRows], "12", "2025-26");
    expect(total).toBeCloseTo(cardLine.amount, 2); // 34.30 once, never 68.60
  });
});
