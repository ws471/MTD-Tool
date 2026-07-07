import path from "node:path";
import { readFileSync } from "node:fs";
import { InMemoryWorkbookStore } from "@/lib/workbook/memory-store";
import { createUserWorkbook } from "@/lib/workbook/create";
import { dedupeBySourceRef, buildTransactionRow, buildRevenueRow } from "@/lib/workbook/rows";
import { parseCsv } from "@/lib/csv/parse";
import { inferColumnMapping, statementDateToIso, parseAmount } from "@/lib/csv/infer";
import { FixtureMailAccount } from "@/lib/mail/fixture-account";
import { FixtureAiExtractor } from "@/lib/ai/fakes";
import { runAccountScan } from "@/lib/mail/scan";
import { buildTransactionFromScanResult } from "@/lib/mail/build-transaction";
import { decideSupplier } from "@/lib/triage/stage1";
import type { NewTransactionInput } from "@/lib/workbook/rows";
import type { TransactionRow } from "@/lib/workbook/types";

/**
 * Dev-only seed: populates an in-memory workbook from the real section-13
 * fixtures, for previewing the UI without live Google/Vercel/Anthropic
 * credentials. Deliberately skips classification on import (every row
 * lands as status "unprocessed"), matching a genuinely fresh import
 * before any Triage has happened — the same starting state described in
 * section 6.6. A handful of suppliers are then decided programmatically
 * (mirroring the mockup's own "14 of 63 decided" demo state) so the Plan
 * and Export screens have something to show, while the bulk of suppliers
 * stay undecided for the Triage screen to work through.
 *
 * Not part of the production code path — never imported from src/lib/csv,
 * src/lib/mail, or src/lib/export. Exists only under src/lib/dev and
 * src/app/api/dev.
 */

const FIXTURES_ROOT = path.resolve(process.cwd(), "fixtures");
const CSV_FILES = ["amex-like.csv", "barclaycard-like.csv", "starling-like.csv"] as const;

export interface DevState {
  store: InMemoryWorkbookStore;
  spreadsheetId: string;
}

/**
 * Stashed on `globalThis` rather than a plain module-level variable: in
 * Next.js dev mode, server route/action modules are reloaded per request
 * (Fast Refresh / dev-mode module invalidation), so a plain `let` here
 * would silently reset on every navigation, making every mutation via a
 * Server Action look like it "didn't save" — the in-memory workbook was
 * being rebuilt from the fixtures on every single request. `globalThis`
 * survives module reloads within the same Node process, matching the
 * usual workaround for Next.js dev-mode singleton state (e.g. the
 * Prisma-client-in-dev pattern).
 */
declare global {
  var __mtdDevState: Promise<DevState> | undefined;
}

export function getDevState(): Promise<DevState> {
  if (!globalThis.__mtdDevState) globalThis.__mtdDevState = buildDevState();
  return globalThis.__mtdDevState;
}

/** Test/dev helper: forces a fresh seed on the next getDevState() call. */
export function resetDevState(): void {
  globalThis.__mtdDevState = undefined;
}

async function buildDevState(): Promise<DevState> {
  const store = new InMemoryWorkbookStore();
  const spreadsheetId = await createUserWorkbook(store, {
    title: "MTD Tool - Will Soper",
    serviceAccountEmail: "svc@example.iam.gserviceaccount.com",
  });

  await seedCsvImports(store, spreadsheetId);
  await seedEmailScans(store, spreadsheetId);
  await seedRevenue(store, spreadsheetId);
  await applySomeTriageDecisions(store, spreadsheetId);
  await detectDuplicatesInSeed(store, spreadsheetId);

  return { store, spreadsheetId };
}

/**
 * Runs duplicate detection once at seed time (section 6.5), so the
 * Duplicates screen has real open candidates to review immediately. The
 * same detection logic backs the "detect duplicates" server action for
 * later re-runs after new imports.
 */
async function detectDuplicatesInSeed(store: InMemoryWorkbookStore, spreadsheetId: string): Promise<void> {
  const { gridToTransactions } = await import("@/lib/workbook/rows");
  const { findDuplicateGroups } = await import("@/lib/duplicates/match");
  const { openDuplicateGroup } = await import("@/lib/duplicates/resolve");

  const grid = await store.readTab(spreadsheetId, "transactions");
  const transactions = gridToTransactions(grid);
  const candidates = transactions
    .filter((t) => t.dup_group === "")
    .map((t) => ({
      sourceRef: t.source_ref,
      vendor: t.vendor,
      amount: Number(t.amount) || 0,
      date: new Date(t.date),
      source: t.source,
    }));
  const groups = findDuplicateGroups(candidates);
  if (groups.length === 0) return;

  const header = grid[0] ?? [];
  const srcCol = header.indexOf("source_ref");
  const groupCol = header.indexOf("dup_group");
  const primaryCol = header.indexOf("dup_primary");
  const rowBySourceRef = new Map<string, number>();
  grid.forEach((row, i) => {
    if (i === 0) return;
    rowBySourceRef.set(row[srcCol] ?? "", i + 1);
  });

  const updates = groups.flatMap((g) =>
    openDuplicateGroup(g).flatMap((p) => {
      const rowNum = rowBySourceRef.get(p.source_ref);
      if (!rowNum) return [];
      return [
        { row: rowNum, col: colLetter(groupCol), value: p.dup_group },
        { row: rowNum, col: colLetter(primaryCol), value: p.dup_primary },
      ];
    }),
  );
  await store.batchUpdateCells(spreadsheetId, "transactions", updates);
}

async function existingSourceRefs(store: InMemoryWorkbookStore, spreadsheetId: string): Promise<string[]> {
  const grid = await store.readTab(spreadsheetId, "transactions");
  const header = grid[0] ?? [];
  const sourceRefCol = header.indexOf("source_ref");
  if (sourceRefCol === -1) return [];
  return grid.slice(1).map((row) => row[sourceRefCol] ?? "");
}

async function seedCsvImports(store: InMemoryWorkbookStore, spreadsheetId: string): Promise<void> {
  for (const filename of CSV_FILES) {
    const content = readFileSync(path.join(FIXTURES_ROOT, "csv", filename), "utf8");
    const parsed = parseCsv(content);
    const mapping = inferColumnMapping(parsed);

    const candidates: (NewTransactionInput & { source_ref: string })[] = [];
    parsed.rows.forEach((row, i) => {
      const sourceRef = `${filename}:${i + 1}`;
      const rawAmount = parseAmount(row[mapping.amount] ?? "");
      const dateIso = statementDateToIso(row[mapping.date] ?? "") ?? "";
      const description = row[mapping.description] ?? "";

      if (mapping.accountType === "current") {
        if (mapping.transactionType !== undefined) {
          const typeValue = (row[mapping.transactionType] ?? "").toUpperCase();
          if (typeValue === "TRANSFER") return;
        }
        if (rawAmount !== null) {
          const isDebit = mapping.signConvention === "debits_negative" ? rawAmount < 0 : rawAmount > 0;
          if (!isDebit) return;
        }
      }
      if (rawAmount === null || dateIso === "") return;

      candidates.push({
        date: dateIso,
        description,
        vendor: cleanVendorName(description),
        amount: Math.abs(rawAmount).toFixed(2),
        currency: "GBP",
        source: "statement",
        source_ref: sourceRef,
        status: "unprocessed",
        sa103_box: "",
        needs_review: "FALSE",
        review_notes: "",
        dup_group: "",
        dup_primary: "",
        classifier: "",
      });
    });

    const existing = await existingSourceRefs(store, spreadsheetId);
    const { toWrite } = dedupeBySourceRef(candidates, existing.map((source_ref) => ({ source_ref })));
    const rows = toWrite.map((c) => buildTransactionRow(c));
    await appendTransactionRows(store, spreadsheetId, rows);
  }
}

/**
 * Known fixture vendors, matched by substring against the raw statement
 * description. The real app resolves vendor names via the AI classifier
 * (src/lib/csv/classify.ts); this lookup exists only so the dev seed's
 * unclassified rows group under clean names for the UI preview.
 */
const VENDOR_ALIASES: Array<{ re: RegExp; name: string }> = [
  { re: /adobe/i, name: "Adobe" },
  { re: /anthropic|claude\.ai/i, name: "Anthropic" },
  { re: /vercel/i, name: "Vercel" },
  { re: /paypal.*midjourney|midjourney/i, name: "Midjourney" },
  { re: /amazon prime (video|membership)/i, name: "Amazon Prime" },
  { re: /amazon/i, name: "Amazon" },
  { re: /osh cut/i, name: "OSH Cut" },
  { re: /screwfix/i, name: "Screwfix" },
  { re: /shell/i, name: "Shell" },
  { re: /foshan/i, name: "Foshan Homelive" },
  { re: /tesco/i, name: "Tesco" },
  { re: /netflix/i, name: "Netflix" },
  { re: /sainsbury/i, name: "Sainsbury's" },
  { re: /spotify/i, name: "Spotify" },
  { re: /costa/i, name: "Costa Coffee" },
  { re: /tfl/i, name: "TfL" },
  { re: /m ?and ?s food|m&s food/i, name: "M&S Food" },
  { re: /trainline/i, name: "Trainline" },
  { re: /rs-online|rs online/i, name: "RS Online" },
  { re: /boots/i, name: "Boots Pharmacy" },
  { re: /waitrose/i, name: "Waitrose" },
  { re: /pret a manger/i, name: "Pret A Manger" },
];

function cleanVendorName(raw: string): string {
  const alias = VENDOR_ALIASES.find((a) => a.re.test(raw));
  if (alias) return alias.name;

  return raw
    .replace(/\.(co\.uk|com)$/i, "")
    .replace(/\b(ltd|llc|inc|direct|stores|s\/mkt|marketplace|uk)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

async function seedEmailScans(store: InMemoryWorkbookStore, spreadsheetId: string): Promise<void> {
  const ai = new FixtureAiExtractor(FIXTURES_ROOT);
  const range = { from: new Date(2025, 4, 1), to: new Date(2026, 5, 30) };

  for (const accountKey of ["productandbrands", "personal"] as const) {
    const account = new FixtureMailAccount(accountKey, FIXTURES_ROOT);
    const result = await runAccountScan(account, `dev_${accountKey}`, range, [], [], [], ai);
    const candidates = result.kept
      // Revenue notices (an invoice the user raised) are not expense
      // transactions — they're covered by the dedicated Revenue flow
      // (section 6.7, seedRevenue below). The email pipeline itself has
      // no revenue/expense classifier yet (see DECISIONS.md); the dev
      // seed filters this one fixture category out so it doesn't leak
      // into Triage as a phantom £4,250 "supplier".
      .filter((k) => account.expectations.get(k.message.id)?.category !== "invoice_notice")
      .map((k) => {
        const t = buildTransactionFromScanResult(k);
        return { ...t, source_ref: t.source_ref };
      });

    const existing = await existingSourceRefs(store, spreadsheetId);
    const { toWrite } = dedupeBySourceRef(candidates, existing.map((source_ref) => ({ source_ref })));
    const rows = toWrite.map((c) => buildTransactionRow(c));
    await appendTransactionRows(store, spreadsheetId, rows);
  }
}

async function appendTransactionRows(
  store: InMemoryWorkbookStore,
  spreadsheetId: string,
  rows: TransactionRow[],
): Promise<void> {
  if (rows.length === 0) return;
  const { transactionToRow } = await import("@/lib/workbook/rows");
  await store.appendRows(spreadsheetId, "transactions", rows.map(transactionToRow));
}

async function seedRevenue(store: InMemoryWorkbookStore, spreadsheetId: string): Promise<void> {
  const { revenueToRow } = await import("@/lib/workbook/rows");
  const rows = [
    buildRevenueRow({
      date: "2026-05-22",
      description: "Orbital Systems, invoice PB-2026-014",
      amount: "4250.00",
      type: "self_employment",
      source: "invoice_pdf",
      source_ref: "PB-2026-014.pdf",
      reference: "PB-2026-014",
    }),
    buildRevenueRow({
      date: "2026-04-06",
      description: "Savings interest 25-26",
      amount: "418.66",
      type: "uk_savings_interest",
      source: "manual",
      source_ref: "manual_2026-04-06_uk_savings_interest",
      reference: "Starling saver",
    }),
  ];
  await store.appendRows(spreadsheetId, "revenue", rows.map(revenueToRow));
}

/** Decides a handful of clearly-recurring suppliers so Plan/Export have partial progress to show. */
async function applySomeTriageDecisions(store: InMemoryWorkbookStore, spreadsheetId: string): Promise<void> {
  const { gridToTransactions } = await import("@/lib/workbook/rows");
  const { groupBySupplier } = await import("@/lib/triage/group");

  const grid = await store.readTab(spreadsheetId, "transactions");
  const transactions = gridToTransactions(grid);
  const groups = groupBySupplier(transactions);

  const autoDecide: Record<string, "business" | "personal"> = {
    Anthropic: "business",
    Adobe: "business",
    Vercel: "business",
    Netflix: "personal",
    Spotify: "personal",
    Tesco: "personal",
    Waitrose: "personal",
    "Boots Pharmacy": "personal",
    "M&S Food": "personal",
  };

  const header = grid[0] ?? [];
  const statusCol = header.indexOf("status");
  const reviewCol = header.indexOf("needs_review");
  if (statusCol === -1) return;

  const rowIndexBySourceRef = new Map<string, number>();
  const sourceRefCol = header.indexOf("source_ref");
  grid.forEach((row, i) => {
    if (i === 0) return;
    rowIndexBySourceRef.set(row[sourceRefCol] ?? "", i + 1); // 1-indexed sheet row
  });

  const { vendorRuleToRow } = await import("@/lib/workbook/rows");
  const updates: { row: number; col: string; value: string }[] = [];
  const newRuleRows: string[][] = [];
  for (const group of groups) {
    const decision = autoDecide[group.vendor];
    if (!decision) continue;
    const { patches, newVendorRule } = decideSupplier(group, decision);
    for (const patch of patches) {
      const rowNum = rowIndexBySourceRef.get(patch.source_ref);
      if (!rowNum) continue;
      updates.push({ row: rowNum, col: colLetter(statusCol), value: patch.status });
      if (reviewCol !== -1) updates.push({ row: rowNum, col: colLetter(reviewCol), value: "FALSE" });
    }
    newRuleRows.push(vendorRuleToRow(newVendorRule));
  }
  await store.batchUpdateCells(spreadsheetId, "transactions", updates);
  if (newRuleRows.length > 0) {
    await store.appendRows(spreadsheetId, "vendor_rules", newRuleRows);
  }
}

function colLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}
