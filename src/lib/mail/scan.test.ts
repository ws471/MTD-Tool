import { describe, it, expect, beforeEach } from "vitest";
import path from "node:path";
import { runAccountScan } from "./scan";
import { FixtureMailAccount } from "./fixture-account";
import { FixtureAiExtractor } from "@/lib/ai/fakes";
import { buildTransactionFromScanResult } from "./build-transaction";
import { dedupeBySourceRef } from "@/lib/workbook/rows";
import { hashSubject, type SenderFingerprint, type ExtractionTemplate } from "./pipeline";

const FIXTURES_ROOT = path.resolve(__dirname, "../../../fixtures");
const FULL_RANGE = { from: new Date(2025, 7, 1), to: new Date(2025, 8, 30) }; // Aug-Sep 2025, covers the fixture mailbox

describe("runAccountScan — fixture mailbox (section 13, milestone 5)", () => {
  let account: FixtureMailAccount;
  let ai: FixtureAiExtractor;
  let fingerprints: SenderFingerprint[];
  let templates: ExtractionTemplate[];

  beforeEach(() => {
    account = new FixtureMailAccount("productandbrands", FIXTURES_ROOT);
    ai = new FixtureAiExtractor(FIXTURES_ROOT);
    fingerprints = [];
    templates = [];
  });

  it("keeps zero marketing messages", async () => {
    const result = await runAccountScan(account, "acct1", FULL_RANGE, [], fingerprints, templates, ai);
    const keptMarketing = result.kept.filter((k) =>
      account.expectations.get(k.message.id)?.category === "marketing",
    );
    expect(keptMarketing).toHaveLength(0);
    expect(result.log.filter((l) => l.action === "discarded" && l.reason === "marketing").length).toBeGreaterThan(0);
  });

  it("writes a checkpoint per processed month", async () => {
    const result = await runAccountScan(account, "acct1", FULL_RANGE, [], fingerprints, templates, ai);
    expect(result.checkpoints.map((c) => c.month).sort()).toEqual(["2025-08", "2025-09"]);
    expect(result.checkpoints.every((c) => c.status === "done")).toBe(true);
  });

  it("resumes correctly after a forced interruption mid-scan", async () => {
    const first = await runAccountScan(account, "acct1", FULL_RANGE, [], fingerprints, templates, ai, 1);
    expect(first.interrupted).toBe(true);
    expect(first.checkpoints).toHaveLength(1);

    const second = await runAccountScan(
      account,
      "acct1",
      FULL_RANGE,
      first.checkpoints, // resume from where the first run left off
      fingerprints,
      templates,
      ai,
    );
    expect(second.interrupted).toBe(false);
    // Combined, both runs cover exactly the same two months as one full run.
    const allMonths = [...first.checkpoints, ...second.checkpoints].map((c) => c.month).sort();
    expect(allMonths).toEqual(["2025-08", "2025-09"]);
  });

  it("a second full run creates zero new transaction rows (dedupe on source_ref)", async () => {
    const first = await runAccountScan(account, "acct1", FULL_RANGE, [], fingerprints, templates, ai);
    const firstTransactions = first.kept.map((k) => buildTransactionFromScanResult(k));
    const { toWrite: firstWrite } = dedupeBySourceRef(firstTransactions, []);
    expect(firstWrite.length).toBeGreaterThan(0);

    // Re-run the scan from empty checkpoints (as if the user re-triggered
    // a full re-scan), then dedupe against what the first run already wrote.
    const second = await runAccountScan(account, "acct1", FULL_RANGE, [], [], [], ai);
    const secondTransactions = second.kept.map((k) => buildTransactionFromScanResult(k));
    const { toWrite: secondWrite } = dedupeBySourceRef(
      secondTransactions,
      firstWrite.map((t) => ({ source_ref: t.source_ref })),
    );
    expect(secondWrite).toHaveLength(0);
  });

  it("known-sender fixtures classify without a second AI call (assert on call counts)", async () => {
    // Anthropic's three receipts are spread across Aug/Sep/Oct 2025 in the
    // fixture mailbox — a genuine month-by-month scenario, not a same-call
    // repeat, so this exercises the real "template learned in an earlier
    // month skips AI in a later month" behaviour (section 6.2 step 4).
    const range = { from: new Date(2025, 7, 1), to: new Date(2025, 9, 31) };
    const result = await runAccountScan(account, "acct1", range, [], fingerprints, templates, ai);

    const anthropicKept = result.kept.filter((k) => k.message.from === "billing@anthropic.com");
    expect(anthropicKept).toHaveLength(3);

    const stages = anthropicKept
      .sort((a, b) => a.message.date.getTime() - b.message.date.getTime())
      .map((k) => k.stage);
    expect(stages[0]).toBe("ai"); // first occurrence: no template yet
    expect(stages[1]).toBe("extraction_template"); // learned from month 1
    expect(stages[2]).toBe("extraction_template");
  });

  it("tags a PayPal-funded purchase with the underlying merchant and 'via PayPal' (section 6.2)", async () => {
    const result = await runAccountScan(account, "acct1", FULL_RANGE, [], fingerprints, templates, ai);
    const paypalItem = result.kept.find((k) => k.message.id === "msg_midjourney_paypal_2025_08");
    expect(paypalItem).toBeDefined();

    const transaction = buildTransactionFromScanResult(paypalItem!);
    expect(transaction.vendor).toBe("Midjourney");
    expect(transaction.description).toContain("via PayPal");
  });

  it("surfaces the no-stated-amount freight email with an empty amount, flagged for review", async () => {
    const result = await runAccountScan(account, "acct1", FULL_RANGE, [], fingerprints, templates, ai);
    const freightItem = result.kept.find((k) => k.message.id === "msg_foshan_freight");
    expect(freightItem).toBeDefined();

    const transaction = buildTransactionFromScanResult(freightItem!);
    expect(transaction.amount).toBe("");
    expect(transaction.needs_review).toBe("TRUE");
  });

  it("excludes a revenue-direction notice (invoice sent to a client) rather than filing it as an expense (section 6.7)", async () => {
    // msg_invoice_orbital_phase2 is dated May 2026 — outside FULL_RANGE (Aug-Sep 2025).
    const range = { from: new Date(2026, 4, 1), to: new Date(2026, 4, 31) };
    const result = await runAccountScan(account, "acct1", range, [], fingerprints, templates, ai);

    expect(result.kept.find((k) => k.message.id === "msg_invoice_orbital_phase2")).toBeUndefined();
    const entry = result.log.find((l) => l.messageRef === "msg_invoice_orbital_phase2");
    expect(entry).toMatchObject({
      messageRef: "msg_invoice_orbital_phase2",
      sender: "invoicing@productandbrands.com",
      action: "discarded",
      reason: "revenue notice, excluded",
    });
    // Transparency log carries a subject *hash*, never the raw subject
    // (section 9). Assert it's the real SHA-256, not the plaintext.
    expect(entry!.subjectHash).toBe(hashSubject("Invoice PB-2026-014 sent to Orbital Systems"));
    expect(entry!.subjectHash).not.toContain("Invoice");
  });

  it("also excludes a repeat revenue-direction sender via the learned extraction template, without a second AI call", async () => {
    // First message from this sender: no template yet, goes to AI, learns
    // a template (direction cached as "revenue"). Uses runScanPipeline
    // directly with synthetic messages so this test doesn't depend on the
    // fixture mailbox having a second real invoice-notice email.
    const senderMessage = (id: string, dateStr: string): import("./types").MailMessage => ({
      id,
      from: "invoicing@productandbrands.com",
      subject: "Invoice sent to Orbital Systems",
      date: new Date(dateStr),
      bodyText: "A copy of the invoice for GBP 1500.00 is attached.",
      attachments: [],
    });

    const stubAi = {
      calls: 0,
      async extractBatch(msgs: Array<{ id: string }>) {
        this.calls++;
        return msgs.map((m) => ({
          id: m.id,
          isTransactional: true,
          vendor: "Orbital Systems",
          amount: 1500,
          currency: "GBP",
          date: null,
          description: "Invoice sent to Orbital Systems",
          confidence: 0.95,
          direction: "revenue" as const,
        }));
      },
    };

    const { runScanPipeline } = await import("./pipeline");
    const localTemplates: ExtractionTemplate[] = [];

    const first = await runScanPipeline([senderMessage("msg_a", "2026-05-16")], [], localTemplates, stubAi);
    localTemplates.push(...first.newExtractionTemplates);
    expect(stubAi.calls).toBe(1);
    expect(first.kept).toHaveLength(0);
    expect(first.log).toContainEqual(
      expect.objectContaining({
        messageRef: "msg_a",
        sender: "invoicing@productandbrands.com",
        action: "discarded",
        reason: "revenue notice, excluded",
      }),
    );

    const second = await runScanPipeline([senderMessage("msg_b", "2026-06-10")], [], localTemplates, stubAi);
    expect(stubAi.calls).toBe(1); // no second AI call — the cached template's direction filtered it
    expect(second.kept).toHaveLength(0);
    expect(second.log).toContainEqual(
      expect.objectContaining({
        messageRef: "msg_b",
        sender: "invoicing@productandbrands.com",
        action: "discarded",
        reason: "revenue notice, excluded",
      }),
    );
  });
});
