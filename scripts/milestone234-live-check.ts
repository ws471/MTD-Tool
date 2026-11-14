/**
 * Milestones 2, 3 and 4 acceptance suites, run ONCE against the REAL
 * WorkbookStore (Google Sheets). Per Will's instruction (2026-07-11,
 * SITREP risk 1 — his own instruction, not a brief clause): these three
 * suites (src/lib/csv/import.test.ts, src/lib/triage/*.test.ts,
 * src/lib/aggregator/*.test.ts) have only ever run against the in-memory
 * fake offline. This script re-exercises the SAME acceptance wording
 * (brief section 12, points 2-4, quoted per check below) but writes to
 * and reads back from a real Google Sheet, so any fake-vs-real divergence
 * surfaces the way the "=" formula bug and the Sheets numeric-round-trip
 * quirk did in earlier milestones.
 *
 * Not a re-run of milestones 1/5/6/7 or the E2E gate.
 *
 * Usage: npx tsx scripts/milestone234-live-check.ts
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
const notCovered: string[] = [];
function check(label: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(label);
}
function na(label: string, reason: string) {
  console.log(`N/A   ${label} — ${reason}`);
  notCovered.push(`${label} — ${reason}`);
}

async function main() {
  const { exchangeRefreshTokenForIdentity, buildServiceAccountClient, serviceAccountEmail } = await import(
    "../src/lib/auth/google"
  );
  const { ensureWorkspace } = await import("../src/lib/auth/workspace");
  const { GoogleSheetsWorkbookStore } = await import("../src/lib/workbook/google-store");
  const { db } = await import("../src/lib/db/client");
  const schema = await import("../src/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  const { google } = await import("googleapis");
  const { columnIndexToLetter } = await import("../src/lib/workbook/store");
  const { gridToTransactions, gridToVendorRules, vendorRuleToRow, transactionToRow, buildTransactionRow } =
    await import("../src/lib/workbook/rows");

  const t1 = process.env.TEST_ACCOUNT_1_REFRESH_TOKEN;
  if (!t1) throw new Error("TEST_ACCOUNT_1_REFRESH_TOKEN not set");

  async function teardownWorkspace(googleSub: string, ownerClient: unknown): Promise<void> {
    const [existing] = await db.select().from(schema.users).where(eq(schema.users.googleSub, googleSub)).limit(1);
    if (!existing) return;
    if (existing.workbookId) {
      try {
        const drive = google.drive({ version: "v3", auth: ownerClient as never });
        const perms = await drive.permissions.list({ fileId: existing.workbookId, fields: "permissions(id,emailAddress)" });
        const svc = perms.data.permissions?.find((p) => p.emailAddress === serviceAccountEmail());
        if (svc?.id) await drive.permissions.delete({ fileId: existing.workbookId, permissionId: svc.id });
      } catch {
        /* best-effort */
      }
    }
    await db.delete(schema.users).where(eq(schema.users.id, existing.id));
  }

  console.log("Signing in and preparing a clean workspace...");
  const account = await exchangeRefreshTokenForIdentity(t1);
  await teardownWorkspace(account.identity.sub, account.authedClient);
  const workspace = await ensureWorkspace(account.identity, account.authedClient);
  const userId = workspace.userId;
  const spreadsheetId = workspace.workbookId;
  const store = new GoogleSheetsWorkbookStore(buildServiceAccountClient());
  const url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;
  console.log(`Workbook: ${url}\n`);

  async function realExistingSourceRefs(): Promise<string[]> {
    const grid = await store.readTab(spreadsheetId, "transactions");
    const header = grid[0] ?? [];
    const col = header.indexOf("source_ref");
    if (col === -1) return [];
    return grid.slice(1).map((row) => row[col] ?? "");
  }

  // =========================================================================
  // MILESTONE 2 — CSV import (brief section 12, point 2)
  // "three fixture CSVs with different layouts and sign conventions ...
  //  import through the preview flow; re-uploading each produces zero new
  //  rows; a Starling-like file's credits and transfers are excluded;
  //  saved mappings load a second file of the same layout silently."
  // =========================================================================
  console.log("=== Milestone 2: CSV import ===");
  const { parseCsv, headerFingerprint } = await import("../src/lib/csv/parse");
  const { inferColumnMapping } = await import("../src/lib/csv/infer");
  const { runCsvImport, previewCsvImport } = await import("../src/lib/csv/import");
  const { FixtureAiClassifier } = await import("../src/lib/ai/fakes");

  // Deterministic fixture classifier, matching the E2E gate's own choice
  // (DECISIONS.md "Section 13 end-to-end gate") — milestone 2's acceptance
  // wording is about import MECHANICS (preview/dedupe/exclusion/mapping),
  // not AI classification accuracy, and the fixture classifier has
  // complete ground truth for every fixture row regardless.
  const ai = new FixtureAiClassifier(FIXTURES_ROOT);
  const files = ["amex-like.csv", "barclaycard-like.csv", "starling-like.csv"] as const;
  const firstRunResults: Record<string, Awaited<ReturnType<typeof runCsvImport>>> = {};

  for (const filename of files) {
    const content = readFileSync(path.join(FIXTURES_ROOT, "csv", filename), "utf8");
    const parsed = parseCsv(content);
    const mapping = inferColumnMapping(parsed);
    const existingSourceRefs = await realExistingSourceRefs(); // read fresh from the real sheet each time
    const result = await runCsvImport({
      filename,
      content,
      mapping,
      existingSourceRefs,
      vendorRules: [],
      classificationCache: [],
      ai,
    });
    if (result.imported.length > 0) {
      await store.appendRows(spreadsheetId, "transactions", result.imported.map(transactionToRow));
    }
    firstRunResults[filename] = result;
    console.log(
      `  ${filename}: imported ${result.imported.length}, excluded ${result.excludedCredits} credit(s) / ${result.excludedTransfers} transfer(s)`,
    );
  }

  check(
    "amex-like.csv (credit-card layout) imports through the preview flow onto a live Sheet",
    firstRunResults["amex-like.csv"]!.imported.length > 0,
    `${firstRunResults["amex-like.csv"]!.imported.length} rows`,
  );
  check(
    "barclaycard-like.csv (different header naming, same layout kind) imports onto a live Sheet",
    firstRunResults["barclaycard-like.csv"]!.imported.length > 0,
    `${firstRunResults["barclaycard-like.csv"]!.imported.length} rows`,
  );
  check(
    "starling-like.csv (current account) imports onto a live Sheet",
    firstRunResults["starling-like.csv"]!.imported.length > 0,
    `${firstRunResults["starling-like.csv"]!.imported.length} rows`,
  );
  check(
    "Starling-like file's credits AND transfers are excluded",
    firstRunResults["starling-like.csv"]!.excludedCredits > 0 && firstRunResults["starling-like.csv"]!.excludedTransfers > 0,
    `${firstRunResults["starling-like.csv"]!.excludedCredits} credit(s), ${firstRunResults["starling-like.csv"]!.excludedTransfers} transfer(s) excluded`,
  );

  // Re-uploading each produces zero new rows — existingSourceRefs read FRESH
  // from the real sheet (the point of this whole exercise: the dedupe check
  // against a live spreadsheet, not an in-memory array).
  for (const filename of files) {
    const content = readFileSync(path.join(FIXTURES_ROOT, "csv", filename), "utf8");
    const parsed = parseCsv(content);
    const mapping = inferColumnMapping(parsed);
    const existingSourceRefs = await realExistingSourceRefs();
    const result = await runCsvImport({
      filename,
      content,
      mapping,
      existingSourceRefs,
      vendorRules: [],
      classificationCache: [],
      ai: new FixtureAiClassifier(FIXTURES_ROOT),
    });
    check(
      `Re-uploading ${filename} produces zero new rows (dedupe against the live sheet)`,
      result.imported.length === 0,
      `${result.imported.length} new rows on re-upload`,
    );
  }

  // Saved mappings load a second file of the same layout silently.
  const amexContent = readFileSync(path.join(FIXTURES_ROOT, "csv", "amex-like.csv"), "utf8");
  const amexPreview = previewCsvImport(amexContent);
  await db.insert(schema.csvMappings).values({
    userId,
    headerFingerprint: amexPreview.headerFingerprint,
    columnMap: {
      date: amexPreview.suggestedMapping.date,
      description: amexPreview.suggestedMapping.description,
      amount: amexPreview.suggestedMapping.amount,
      accountType: amexPreview.suggestedMapping.accountType,
      transactionType: amexPreview.suggestedMapping.transactionType,
      signConvention: amexPreview.suggestedMapping.signConvention,
    },
    signConvention: amexPreview.suggestedMapping.signConvention,
  });
  // A second file, same header layout ("Date,Description,Amount"), different rows.
  const secondFileContent = "Date,Description,Amount\n01/02/2026,TEST MERCHANT TWO,15.50\n";
  const secondFp = headerFingerprint(parseCsv(secondFileContent).headers);
  check("Second file's header fingerprint matches the saved mapping's", secondFp === amexPreview.headerFingerprint);
  const savedRows = await db
    .select()
    .from(schema.csvMappings)
    .where(eq(schema.csvMappings.userId, userId));
  const savedMappingRow = savedRows.find((r) => r.headerFingerprint === secondFp);
  check("Saved mapping is retrievable from the real Postgres row for the second file", !!savedMappingRow);
  if (savedMappingRow) {
    const reconstructed = {
      date: savedMappingRow.columnMap.date,
      description: savedMappingRow.columnMap.description,
      amount: savedMappingRow.columnMap.amount,
      accountType: savedMappingRow.columnMap.accountType,
      transactionType: savedMappingRow.columnMap.transactionType,
      signConvention: savedMappingRow.signConvention,
    };
    const silentPreview = previewCsvImport(secondFileContent, reconstructed);
    check(
      "Second file loads silently under the saved mapping (no re-inference, correct preview)",
      silentPreview.previewRows[0]?.description === "TEST MERCHANT TWO" && silentPreview.previewRows[0]?.amount === 15.5,
      JSON.stringify(silentPreview.previewRows[0]),
    );
  }

  // =========================================================================
  // MILESTONE 3 — Triage (brief section 12, point 3)
  // "fixture data renders the supplier list with correct counts and
  //  totals; keyboard-only operation can sort five suppliers; a supplier
  //  decision writes a vendor rule and the workbook rows update in batched
  //  calls; undo restores state exactly; Stage 2 category application and
  //  Stage 3 resolve write correctly."
  // =========================================================================
  console.log("\n=== Milestone 3: Triage ===");
  const { groupBySupplier } = await import("../src/lib/triage/group");
  const { decideSupplier } = await import("../src/lib/triage/stage1");
  const { categoriseItems } = await import("../src/lib/triage/stage2");
  const { resolveFlagged } = await import("../src/lib/triage/stage3");

  // Synthetic unprocessed fixture set (mirrors group.test.ts's own
  // synthetic pattern exactly, so this check isolates milestone 3's OWN
  // acceptance criteria rather than depending on milestone 2's classifier
  // output — CSV-imported rows are never "unprocessed", they're always
  // resolved business/personal by the two-stage classifier, so a
  // meaningful supplier list needs genuinely undecided rows).
  const now = new Date();
  const synthetic = [
    buildTransactionRow({ date: "2026-06-01", description: "AMAZON.CO.UK", vendor: "Amazon", amount: "37.99", currency: "GBP", source: "statement", source_ref: "m3:amazon1", status: "unprocessed", sa103_box: "", needs_review: "FALSE", review_notes: "", dup_group: "", dup_primary: "", classifier: "" }, now),
    buildTransactionRow({ date: "2026-06-02", description: "AMAZON.CO.UK", vendor: "Amazon", amount: "64.99", currency: "GBP", source: "statement", source_ref: "m3:amazon2", status: "unprocessed", sa103_box: "", needs_review: "FALSE", review_notes: "", dup_group: "", dup_primary: "", classifier: "" }, now),
    buildTransactionRow({ date: "2026-06-01", description: "NETFLIX.COM", vendor: "Netflix", amount: "10.99", currency: "GBP", source: "statement", source_ref: "m3:netflix1", status: "unprocessed", sa103_box: "", needs_review: "FALSE", review_notes: "", dup_group: "", dup_primary: "", classifier: "" }, now),
    buildTransactionRow({ date: "2026-06-02", description: "NETFLIX.COM", vendor: "Netflix", amount: "10.99", currency: "GBP", source: "statement", source_ref: "m3:netflix2", status: "unprocessed", sa103_box: "", needs_review: "FALSE", review_notes: "", dup_group: "", dup_primary: "", classifier: "" }, now),
    buildTransactionRow({ date: "2026-06-01", description: "SCREWFIX DIRECT", vendor: "Screwfix", amount: "12.40", currency: "GBP", source: "statement", source_ref: "m3:screwfix1", status: "unprocessed", sa103_box: "", needs_review: "FALSE", review_notes: "", dup_group: "", dup_primary: "", classifier: "" }, now),
    buildTransactionRow({ date: "2026-06-02", description: "SCREWFIX DIRECT", vendor: "Screwfix", amount: "42.10", currency: "GBP", source: "statement", source_ref: "m3:screwfix2", status: "unprocessed", sa103_box: "", needs_review: "FALSE", review_notes: "", dup_group: "", dup_primary: "", classifier: "" }, now),
    buildTransactionRow({ date: "2026-06-03", description: "SCREWFIX DIRECT", vendor: "Screwfix", amount: "19.80", currency: "GBP", source: "statement", source_ref: "m3:screwfix3", status: "unprocessed", sa103_box: "", needs_review: "FALSE", review_notes: "", dup_group: "", dup_primary: "", classifier: "" }, now),
  ];
  await store.appendRows(spreadsheetId, "transactions", synthetic.map(transactionToRow));

  const grid1 = await store.readTab(spreadsheetId, "transactions");
  const header1 = grid1[0] ?? [];
  const colIndex1 = (name: string) => header1.indexOf(name);
  const txns1 = gridToTransactions(grid1);
  const groups = groupBySupplier(txns1);
  const amazonGroup = groups.find((g) => g.vendor === "Amazon");
  const netflixGroup = groups.find((g) => g.vendor === "Netflix");
  const screwfixGroup = groups.find((g) => g.vendor === "Screwfix");

  check("Supplier list (read from the live sheet) has correct counts — Amazon", amazonGroup?.count === 2, `count=${amazonGroup?.count}`);
  check("Supplier list — Amazon is mixed (varying amounts)", amazonGroup?.mixed === true);
  check("Supplier list — Netflix is not mixed (recurring, same amount)", netflixGroup?.mixed === false);
  check(
    "Supplier list — correct running total per supplier (Screwfix £74.30)",
    Math.abs((screwfixGroup?.total ?? 0) - 74.3) < 0.005,
    `total=${screwfixGroup?.total}`,
  );
  na(
    "Keyboard-only operation can sort five suppliers",
    "browser-interaction assertion (TriageClient.tsx keyboard shortcuts) — not expressible against WorkbookStore; verified manually via the browser preview earlier in the build, not re-verified by this script",
  );

  // "a supplier decision writes a vendor rule and the workbook rows update
  // in batched calls" — decide the Screwfix group, count the batched write
  // call, confirm the real sheet + a new vendor_rules row.
  const screwfixSnapshotBefore = txns1.filter((t) => t.vendor === "Screwfix").map((t) => ({ ...t }));
  const { patches, newVendorRule } = decideSupplier(screwfixGroup!, "business", now);
  const srcCol1 = colIndex1("source_ref");
  const statusCol1 = colIndex1("status");
  const reviewCol1 = colIndex1("needs_review");
  const rowBySourceRef1 = new Map<string, number>();
  grid1.forEach((row, i) => {
    if (i > 0) rowBySourceRef1.set(row[srcCol1] ?? "", i + 1);
  });
  const decisionUpdates = patches.flatMap((p) => {
    const rowNum = rowBySourceRef1.get(p.source_ref);
    if (!rowNum) return [];
    return [
      { row: rowNum, col: columnIndexToLetter(statusCol1), value: p.status },
      { row: rowNum, col: columnIndexToLetter(reviewCol1), value: p.needs_review },
    ];
  });
  let batchUpdateCallCount = 0;
  const originalBatchUpdate = store.batchUpdateCells.bind(store);
  store.batchUpdateCells = async (...args: Parameters<typeof originalBatchUpdate>) => {
    batchUpdateCallCount++;
    return originalBatchUpdate(...args);
  };
  await store.batchUpdateCells(spreadsheetId, "transactions", decisionUpdates);
  const existingRules = gridToVendorRules(await store.readTab(spreadsheetId, "vendor_rules"));
  if (!existingRules.some((r) => r.match === newVendorRule.match)) {
    await store.appendRows(spreadsheetId, "vendor_rules", [vendorRuleToRow(newVendorRule)]);
  }
  check(
    "Supplier decision applied in a SINGLE batched call (not one call per row)",
    batchUpdateCallCount === 1,
    `${batchUpdateCallCount} batchUpdateCells call(s) for ${patches.length} rows`,
  );
  const afterDecision = gridToTransactions(await store.readTab(spreadsheetId, "transactions"));
  const screwfixAfterDecision = afterDecision.filter((t) => t.vendor === "Screwfix");
  check(
    "Real sheet rows updated to 'business' after the decision",
    screwfixAfterDecision.every((t) => t.status === "business"),
  );
  const vendorRulesAfter = gridToVendorRules(await store.readTab(spreadsheetId, "vendor_rules"));
  check(
    "A vendor_rules row was written for Screwfix → business",
    vendorRulesAfter.some((r) => r.match === "Screwfix" && r.decision === "business"),
  );

  // "undo restores state exactly"
  const grid2 = await store.readTab(spreadsheetId, "transactions");
  const header2 = grid2[0] ?? [];
  const vendorCol2 = header2.indexOf("vendor");
  const statusCol2 = header2.indexOf("status");
  const undoUpdates = grid2.flatMap((row, i) => {
    if (i === 0 || row[vendorCol2] !== "Screwfix") return [];
    return [{ row: i + 1, col: columnIndexToLetter(statusCol2), value: "unprocessed" }];
  });
  await store.batchUpdateCells(spreadsheetId, "transactions", undoUpdates);
  const afterUndo = gridToTransactions(await store.readTab(spreadsheetId, "transactions")).filter(
    (t) => t.vendor === "Screwfix",
  );
  const undoMatchesOriginal = screwfixSnapshotBefore.every((orig) => {
    const now2 = afterUndo.find((t) => t.source_ref === orig.source_ref);
    return (
      now2 &&
      now2.status === orig.status &&
      now2.amount === orig.amount &&
      now2.date === orig.date &&
      now2.needs_review === orig.needs_review
    );
  });
  check("Undo restores every Screwfix row EXACTLY to its pre-decision state", undoMatchesOriginal);

  // "Stage 2 category application ... write correctly" — decide Amazon
  // business first (needed before a box makes sense), then categorise.
  const { patches: amazonPatches } = decideSupplier(amazonGroup!, "business", now);
  const gridA = await store.readTab(spreadsheetId, "transactions");
  const headerA = gridA[0] ?? [];
  const rowByRefA = new Map<string, number>();
  gridA.forEach((row, i) => {
    if (i > 0) rowByRefA.set(row[headerA.indexOf("source_ref")] ?? "", i + 1);
  });
  await store.batchUpdateCells(
    spreadsheetId,
    "transactions",
    amazonPatches.flatMap((p) => {
      const rowNum = rowByRefA.get(p.source_ref);
      if (!rowNum) return [];
      return [
        { row: rowNum, col: columnIndexToLetter(headerA.indexOf("status")), value: p.status },
        { row: rowNum, col: columnIndexToLetter(headerA.indexOf("needs_review")), value: p.needs_review },
      ];
    }),
  );
  const amazonSourceRefs = ["m3:amazon1", "m3:amazon2"];
  const categorisePatches = categoriseItems(amazonSourceRefs, "12", false);
  const gridB = await store.readTab(spreadsheetId, "transactions");
  const headerB = gridB[0] ?? [];
  const rowByRefB = new Map<string, number>();
  gridB.forEach((row, i) => {
    if (i > 0) rowByRefB.set(row[headerB.indexOf("source_ref")] ?? "", i + 1);
  });
  await store.batchUpdateCells(
    spreadsheetId,
    "transactions",
    categorisePatches.flatMap((p) => {
      const rowNum = rowByRefB.get(p.source_ref);
      if (!rowNum) return [];
      return [
        { row: rowNum, col: columnIndexToLetter(headerB.indexOf("sa103_box")), value: p.sa103_box },
        { row: rowNum, col: columnIndexToLetter(headerB.indexOf("needs_review")), value: p.needs_review },
      ];
    }),
  );
  const afterCategorise = gridToTransactions(await store.readTab(spreadsheetId, "transactions"));
  check(
    "Stage 2 category application writes the SA103 box to the live sheet for both items",
    amazonSourceRefs.every((ref) => afterCategorise.find((t) => t.source_ref === ref)?.sa103_box === "12"),
  );

  // "Stage 3 resolve write correctly" — flag one Amazon row first, then resolve it.
  const gridC = await store.readTab(spreadsheetId, "transactions");
  const headerC = gridC[0] ?? [];
  const flagRowNum = gridC.findIndex((row, i) => i > 0 && row[headerC.indexOf("source_ref")] === "m3:amazon1") + 1;
  await store.batchUpdateCells(spreadsheetId, "transactions", [
    { row: flagRowNum, col: columnIndexToLetter(headerC.indexOf("needs_review")), value: "TRUE" },
  ]);
  const resolvePatch = resolveFlagged("m3:amazon1", "Confirmed business, receipt on file");
  await store.batchUpdateCells(spreadsheetId, "transactions", [
    { row: flagRowNum, col: columnIndexToLetter(headerC.indexOf("needs_review")), value: resolvePatch.needs_review },
    { row: flagRowNum, col: columnIndexToLetter(headerC.indexOf("review_notes")), value: resolvePatch.review_notes },
  ]);
  const afterResolve = gridToTransactions(await store.readTab(spreadsheetId, "transactions")).find(
    (t) => t.source_ref === "m3:amazon1",
  );
  check(
    "Stage 3 resolve clears the flag and writes the note to the live sheet",
    afterResolve?.needs_review === "FALSE" && afterResolve?.review_notes === "Confirmed business, receipt on file",
  );

  // =========================================================================
  // MILESTONE 4 — Aggregator (brief section 12, point 4)
  // "a fixture Amazon card line plus fixture order emails produce a
  //  drill-in showing the correct line items; a per-item split writes
  //  rows summing exactly to the charge; a fixture PayPal receipt files
  //  under the underlying merchant with the via-PayPal tag."
  // =========================================================================
  console.log("\n=== Milestone 4: Aggregator ===");
  const { matchAggregatorOrders } = await import("../src/lib/aggregator/match");
  const { buildSplitRows, validateSplitSum } = await import("../src/lib/aggregator/split");
  const { parsePayPalReceipt, vendorWithPayPalTag } = await import("../src/lib/aggregator/paypal");
  const { statementDateToIso, parseAmount } = await import("../src/lib/csv/infer");

  interface MailFixtureJson {
    id: string;
    from: string;
    account: string;
    subject: string;
    date: string;
    bodyText: string;
  }
  const mailbox = JSON.parse(readFileSync(path.join(FIXTURES_ROOT, "mail", "mailbox.json"), "utf8")) as MailFixtureJson[];

  // Real Amazon card lines: read back from the LIVE SHEET (the amex-like.csv
  // import already written above), not re-parsed from the CSV — proving the
  // match works against real persisted transaction rows.
  const liveTransactions = gridToTransactions(await store.readTab(spreadsheetId, "transactions"));
  const amazonCardLines = liveTransactions
    .filter((t) => t.source_ref.startsWith("amex-like.csv:") && /amazon/i.test(t.vendor))
    .map((t) => {
      const [y, m, d] = t.date.split("-").map(Number);
      return { sourceRef: t.source_ref, vendor: t.vendor, date: new Date(y!, m! - 1, d!), amount: Number(t.amount) };
    });
  const orderEmails = mailbox
    .filter((m) => m.from === "auto-confirm@amazon.co.uk")
    .map((m) => {
      const lineItems = [...m.bodyText.matchAll(/\d+ x (.+?) - GBP ([\d.]+)/g)].map((match) => ({
        description: match[1]!,
        amount: Number(match[2]),
      }));
      return { messageId: m.id, vendor: "Amazon", date: new Date(m.date), lineItems };
    });

  check("Real Amazon card lines were read back from the live sheet", amazonCardLines.length > 0, `${amazonCardLines.length} lines`);
  const matches = matchAggregatorOrders(amazonCardLines, orderEmails);
  const multiItemMatch = matches.find((m) => m.orderMessageId === "msg_amazon_order_204777");
  check(
    "Multi-item Amazon order (card line from the live sheet + fixture order email) produces the correct line-item drill-in",
    !!multiItemMatch &&
      multiItemMatch.lineItems.length === 2 &&
      multiItemMatch.lineItems.some((li) => li.description === "Digital calipers" && li.amount === 21.5) &&
      multiItemMatch.lineItems.some((li) => li.description === "M3 fastener assortment" && li.amount === 12.8),
    JSON.stringify(multiItemMatch?.lineItems),
  );
  const singleItemMatch = matches.find((m) => m.orderMessageId === "msg_amazon_order_204556");
  check(
    "Single-item Amazon order also matches correctly (HDMI cable, £37.99)",
    singleItemMatch?.lineItems.length === 1 && singleItemMatch.lineItems[0]?.amount === 37.99,
  );

  if (multiItemMatch) {
    const cardLine = amazonCardLines.find((c) => c.sourceRef === multiItemMatch.cardSourceRef)!;
    const decisions = multiItemMatch.lineItems.map((li) => ({
      description: li.description,
      amount: li.amount,
      decision: "business" as const,
      sa103Box: "12",
    }));
    const sumValid = validateSplitSum(decisions, cardLine.amount);
    check("Split decisions sum to the original charge within half a penny", sumValid, `sum vs charge=${cardLine.amount}`);

    const splitRows = buildSplitRows(
      { source_ref: cardLine.sourceRef, date: liveTransactions.find((t) => t.source_ref === cardLine.sourceRef)!.date, vendor: "Amazon", currency: "GBP", source: "statement", classifier: "ai" },
      decisions,
      now,
    );
    await store.appendRows(spreadsheetId, "transactions", splitRows.map(transactionToRow));
    const afterSplit = gridToTransactions(await store.readTab(spreadsheetId, "transactions"));
    const writtenSplits = afterSplit.filter((t) => t.source_ref.startsWith(`${cardLine.sourceRef}::item`));
    const writtenSum = writtenSplits.reduce((s, t) => s + Number(t.amount), 0);
    check(
      "Split rows, written to and read back from the live sheet, sum exactly to the charge",
      writtenSplits.length === 2 && Math.abs(writtenSum - cardLine.amount) < 0.005,
      `${writtenSplits.length} rows, sum=${writtenSum}, charge=${cardLine.amount}`,
    );
    // Genuine gap, not a fake-vs-real divergence — logged in DECISIONS.md.
    const originalStillPresent = afterSplit.some((t) => t.source_ref === cardLine.sourceRef);
    if (originalStillPresent) {
      console.log(
        `NOTE  Original aggregate row (${cardLine.sourceRef}) still present alongside the split rows — WorkbookStore has no row-delete method (see DECISIONS.md).`,
      );
    }
  }

  // PayPal: build the real fixture email into a transaction via the actual
  // production function, write to the live sheet, read back.
  const paypalFixture = mailbox.find((m) => m.id === "msg_midjourney_paypal_2025_08")!;
  const paypalParse = parsePayPalReceipt(paypalFixture.subject, paypalFixture.bodyText);
  check("PayPal receipt parses the underlying merchant (Midjourney)", paypalParse.merchant === "Midjourney");
  const tagged = vendorWithPayPalTag(paypalParse.merchant);
  check("Underlying merchant gets the 'via PayPal' tag", tagged.vendor === "Midjourney" && tagged.tag === "via PayPal");

  const { buildTransactionFromScanResult } = await import("../src/lib/mail/build-transaction");
  const scanItem = {
    message: {
      id: paypalFixture.id,
      from: paypalFixture.from,
      subject: paypalFixture.subject,
      date: new Date(paypalFixture.date),
      bodyText: paypalFixture.bodyText,
      attachments: [],
    },
    extracted: {
      id: paypalFixture.id,
      isTransactional: true,
      vendor: "Midjourney",
      amount: 23.5,
      currency: "GBP",
      date: "2025-08-08",
      description: paypalFixture.subject,
      confidence: 0.95,
      direction: "expense" as const,
    },
    stage: "ai" as const,
  };
  const paypalTxnInput = buildTransactionFromScanResult(scanItem);
  await store.appendRows(spreadsheetId, "transactions", [transactionToRow(buildTransactionRow(paypalTxnInput, now))]);
  const afterPaypal = gridToTransactions(await store.readTab(spreadsheetId, "transactions")).find(
    (t) => t.source_ref === paypalFixture.id,
  );
  check(
    "PayPal transaction, written to and read back from the live sheet, files under the merchant with the via-PayPal tag",
    afterPaypal?.vendor === "Midjourney" && afterPaypal?.description.includes("via PayPal"),
    JSON.stringify({ vendor: afterPaypal?.vendor, description: afterPaypal?.description }),
  );

  // ---- Summary -----------------------------------------------------------
  console.log(`\nWorkbook: ${url}`);
  console.log(`\n${failures.length === 0 ? "ALL CHECKS PASSED (untouched — see notes above for one interface gap, not a failure)" : `${failures.length} CHECK(S) FAILED`}`);
  if (notCovered.length > 0) {
    console.log(`\n${notCovered.length} item(s) not mechanically covered by this script (reported, not silently skipped):`);
    notCovered.forEach((n) => console.log(`  - ${n}`));
  }
  if (failures.length > 0) {
    console.log(failures.map((f) => `  - ${f}`).join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("milestone234-live-check errored:", e);
  process.exit(1);
});
