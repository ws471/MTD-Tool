/**
 * Milestone 6 acceptance test (section 12.6): Duplicates, Revenue, Data
 * and Export, against a REAL Google Sheet + REAL Postgres + the live
 * Anthropic API. Seeds a fresh workbook with the canonical ledger (13
 * transactions + 5 revenue rows, canonical-ledger.fixture) so the sheet's
 * own summary formulas compute over the same data the app computes over,
 * then cross-checks them to the penny.
 *
 * Checks:
 *   1. Export — app figures == the sheet's live summary formulas to the
 *      penny, for an annual year AND a quarter (section 5.1 / 12.6).
 *   2. Duplicates — the email receipt + card line pair up, and the
 *      confirmed-suppressed row is excluded from the live sheet totals.
 *   3. Revenue — the fixture invoice PDF, parsed by the live Anthropic
 *      parser, pre-fills a revenue entry.
 *   4. Data — the snapshot read back matches what was written.
 *   5. Pre-flight — reflects the seeded unsorted and flagged items.
 *   6. QuickBooks CSV — AMBER, format unverified; reported, not asserted.
 *
 * Leaves one orphan workbook per run (section 13 teardown policy).
 *
 * Usage: npx tsx scripts/milestone6-checks.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";

function loadEnvLocal(): void {
  const envPath = path.resolve(import.meta.dirname, "..", ".env.local");
  const raw = readFileSync(envPath, "utf8");
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}
loadEnvLocal();

const FIXTURES_ROOT = path.resolve(import.meta.dirname, "..", "fixtures");

const failures: string[] = [];
function check(label: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(label);
}
const penny = (a: number, b: number) => Math.abs(a - b) < 0.005;

async function main() {
  const { exchangeRefreshTokenForIdentity, buildServiceAccountClient, serviceAccountEmail } = await import(
    "../src/lib/auth/google"
  );
  const { ensureWorkspace } = await import("../src/lib/auth/workspace");
  const { GoogleSheetsWorkbookStore } = await import("../src/lib/workbook/google-store");
  const { createUserWorkbook } = await import("../src/lib/workbook/create");
  const { gridToTransactions, transactionToRow, revenueToRow } = await import("../src/lib/workbook/rows");
  const { canonicalTransactions, canonicalRevenue } = await import("../src/lib/export/canonical-ledger.fixture");
  const { computePeriodFigures, diffAgainstSheetSummary } = await import("../src/lib/export/figures");
  const { parseSummaryTab } = await import("../src/lib/export/summary-readback");
  const { runPreflight } = await import("../src/lib/export/preflight");
  const { findDuplicateGroups } = await import("../src/lib/duplicates/match");
  const { buildRevenueEntryFromInvoice } = await import("../src/lib/revenue/invoice");
  const { AnthropicInvoiceParser } = await import("../src/lib/ai/anthropic-invoice-parser");
  const { QUICKBOOKS_FORMAT_STATUS } = await import("../src/lib/export/quickbooks");
  const { SA103_BOXES_SEED } = await import("../src/lib/workbook/schema");

  const t1 = process.env.TEST_ACCOUNT_1_REFRESH_TOKEN;
  if (!t1) throw new Error("TEST_ACCOUNT_1_REFRESH_TOKEN not set");

  const account = await exchangeRefreshTokenForIdentity(t1);
  await ensureWorkspace(account.identity, account.authedClient); // idempotent
  const userStore = new GoogleSheetsWorkbookStore(account.authedClient);
  const serviceStore = new GoogleSheetsWorkbookStore(buildServiceAccountClient());

  // Fresh workbook seeded with the canonical ledger.
  const spreadsheetId = await createUserWorkbook(userStore, {
    title: `MTD Tool M6 - ${account.identity.email}`,
    serviceAccountEmail: serviceAccountEmail(),
  });
  const url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;
  console.log(`Seeding canonical ledger into ${url}\n`);

  const transactions = canonicalTransactions();
  const revenue = canonicalRevenue();
  await serviceStore.appendRows(spreadsheetId, "transactions", transactions.map(transactionToRow));
  await serviceStore.appendRows(spreadsheetId, "revenue", revenue.map(revenueToRow));

  const boxes = SA103_BOXES_SEED;

  // ---- 1. Export cross-check: app figures vs live sheet formulas ------
  console.log("--- 1. Export: app figures == live sheet summary formulas (to the penny) ---");
  const summaryGrid = await serviceStore.readTab(spreadsheetId, "summary");
  const sheet = parseSummaryTab(summaryGrid);

  for (const year of ["2025-26", "2026-27"]) {
    const app = computePeriodFigures(transactions, revenue, boxes, year, "year");
    const boxMismatches = diffAgainstSheetSummary(app, sheet.expensesByBox[year] ?? {});
    check(`Annual ${year}: expenses-by-box match sheet formulas`, boxMismatches.length === 0, boxMismatches.length ? JSON.stringify(boxMismatches) : "all boxes agree");
    check(`Annual ${year}: total expenses match`, penny(app.totalExpenses, sheet.totalExpenses[year] ?? -1), `app ${app.totalExpenses} / sheet ${sheet.totalExpenses[year]}`);
    check(`Annual ${year}: trade income matches`, penny(app.tradeIncome, sheet.yearIncome[year] ?? -1), `app ${app.tradeIncome} / sheet ${sheet.yearIncome[year]}`);
    check(`Annual ${year}: profit matches`, penny(app.profit, sheet.tradeProfit[year] ?? -1), `app ${app.profit} / sheet ${sheet.tradeProfit[year]}`);
  }

  for (const [year, q] of [["2026-27", "Q1"], ["2025-26", "Q1"]] as const) {
    const app = computePeriodFigures(transactions, revenue, boxes, year, q, false);
    const sheetIncome = sheet.quarterIncome[year]?.[q] ?? -1;
    const sheetExpense = sheet.quarterExpense[year]?.[q] ?? -1;
    check(`Quarter ${year} ${q}: income matches sheet formula`, penny(app.tradeIncome, sheetIncome), `app ${app.tradeIncome} / sheet ${sheetIncome}`);
    check(`Quarter ${year} ${q}: expenses match sheet formula`, penny(app.totalExpenses, sheetExpense), `app ${app.totalExpenses} / sheet ${sheetExpense}`);
  }

  // ---- 2. Duplicates -------------------------------------------------
  console.log("\n--- 2. Duplicates: pairing + suppression from totals ---");
  // Detection: the Adobe email receipt + matching card line pair up, card line as primary (section 6.5).
  const groups = findDuplicateGroups([
    { sourceRef: "msg_18f2b", vendor: "Adobe", amount: 59, date: new Date("2025-06-12"), source: "email" },
    { sourceRef: "Amex_Jun25.csv:41", vendor: "Adobe", amount: 59, date: new Date("2025-06-13"), source: "statement" },
  ]);
  const pair = groups.find((g) => g.memberSourceRefs.length === 2);
  check("Email receipt + card line detected as one duplicate group", !!pair);
  check("The card line (statement) is the primary", pair?.primarySourceRef === "Amex_Jun25.csv:41");

  // Suppression: box 16 for 2025-26 on the LIVE sheet must exclude the
  // dup_primary=FALSE Adobe copy (152, not 211) — proves the summary
  // formula's "<>FALSE" clause works against real data (section 6.9/14.5).
  const box16 = sheet.expensesByBox["2025-26"]?.["16"] ?? -1;
  check("Suppressed duplicate excluded from live sheet total (box 16 = 152, not 211)", penny(box16, 152), `sheet box 16 = ${box16}`);

  // ---- 3. Revenue: live invoice-PDF parse pre-fills an entry ----------
  console.log("\n--- 3. Revenue: live Anthropic invoice-PDF parse ---");
  try {
    const pdf = readFileSync(path.join(FIXTURES_ROOT, "invoices", "PB-2026-014.pdf"));
    const parser = new AnthropicInvoiceParser(process.env.ANTHROPIC_API_KEY);
    const extraction = await parser.parse(pdf);
    const entry = buildRevenueEntryFromInvoice(extraction, "PB-2026-014.pdf");
    console.log(`  parsed: ${JSON.stringify(extraction)}`);
    check("Invoice number parsed", extraction.invoiceNumber === "PB-2026-014", extraction.invoiceNumber);
    check("Client parsed", /orbital/i.test(extraction.client), extraction.client);
    check("Total parsed (4250)", penny(extraction.total, 4250), String(extraction.total));
    check("Pre-filled entry is a self_employment revenue row", entry.type === "self_employment" && entry.amount === "4250.00");
  } catch (e) {
    check("Live Anthropic invoice-PDF parse", false, String(e));
  }

  // ---- 4. Data snapshot ----------------------------------------------
  console.log("\n--- 4. Data: snapshot matches workbook contents ---");
  const readBack = gridToTransactions(await serviceStore.readTab(spreadsheetId, "transactions"));
  check("Transaction count matches what was written", readBack.length === transactions.length, `${readBack.length}/${transactions.length}`);
  const oshcut = readBack.find((t) => t.source_ref === "msg_1a01c");
  check("A spot-checked row round-trips exactly", oshcut?.amount === "148.8" && oshcut?.vendor === "OSH Cut");

  // ---- 5. Pre-flight -------------------------------------------------
  console.log("\n--- 5. Pre-flight: reflects seeded unsorted + flagged items ---");
  const pf2526 = runPreflight(readBack, "2025-26", "year");
  const pf2627 = runPreflight(readBack, "2026-27", "year");
  check("2025-26 pre-flight flags the needs_review row (Shell)", pf2526.flaggedCount === 1, `flagged ${pf2526.flaggedCount}`);
  check("2026-27 pre-flight counts unsorted (Foshan not_sure + Screwfix unprocessed)", pf2627.unsortedCount === 2, `unsorted ${pf2627.unsortedCount}`);
  check("2026-27 pre-flight flags the needs_review row (Foshan)", pf2627.flaggedCount === 1, `flagged ${pf2627.flaggedCount}`);

  // ---- 6. QuickBooks CSV — AMBER -------------------------------------
  console.log("\n--- 6. QuickBooks CSV format ---");
  console.log(`  AMBER: QUICKBOOKS_FORMAT_STATUS = "${QUICKBOOKS_FORMAT_STATUS}" — format not asserted here; Will verifies against a real QuickBooks Sole Trader import (see DECISIONS.md).`);
  check("QuickBooks path correctly flagged amber (not claimed green)", QUICKBOOKS_FORMAT_STATUS === "amber_unverified");

  console.log(`\nOrphaned test workbook (manual sweep — section 13):\n  ${url}`);
  console.log(`\n${failures.length === 0 ? "ALL CHECKS PASSED" : `${failures.length} CHECK(S) FAILED`}`);
  if (failures.length > 0) {
    console.log(failures.map((f) => `  - ${f}`).join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("Milestone 6 script errored:", e);
  process.exit(1);
});
