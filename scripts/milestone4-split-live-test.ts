/**
 * Split-supersession regression against a LIVE Google Sheet (the
 * live-sheet half of the split double-count fix; unit half lives in
 * figures.test.ts / match.test.ts / preflight.test.ts).
 *
 * Creates a scratch workbook in test account 1's Drive via the real
 * GoogleSheetsWorkbookStore, writes the fixture multi-item split (parent
 * £34.30 superseded, £21.50 + £12.80 business splits), then asserts the
 * sheet's own summary SUMIFS and the app's computed figures both count
 * the charge exactly once. This exercises the real formula path: the
 * tax_year/mtd_quarter live formulas the store writes over appended rows
 * feed the SUMIFS that the assertion reads back computed.
 *
 * Requires the section 14.3 env vars (refuses without them):
 *   npm run test:milestone4-live
 * Leaves one orphaned scratch workbook in the test Drive per run
 * (section 13's accepted teardown behaviour); the URL is logged.
 */
import { GoogleSheetsWorkbookStore } from "../src/lib/workbook/google-store";
import { createUserWorkbook } from "../src/lib/workbook/create";
import { clientFromRefreshToken } from "../src/lib/auth/google";
import { parseServiceAccount } from "../src/lib/auth/config";
import { buildSplitRows, supersedeSplitParent } from "../src/lib/aggregator/split";
import { buildTransactionRow, gridToTransactions, transactionToRow } from "../src/lib/workbook/rows";
import { TRANSACTIONS_HEADERS } from "../src/lib/workbook/types";
import { expensesByBoxForYear } from "../src/lib/export/figures";
import { columnIndexToLetter } from "../src/lib/workbook/store";
import { loadEnvLocal } from "./env-local";

loadEnvLocal();

const REQUIRED_ENV = [
  "GOOGLE_OAUTH_CLIENT_ID",
  "GOOGLE_OAUTH_CLIENT_SECRET",
  "GOOGLE_SERVICE_ACCOUNT_JSON",
  "TEST_ACCOUNT_1_REFRESH_TOKEN",
] as const;

const PARENT_REF = "amex-like.csv:26";
const CHARGE = 34.3;

let failures = 0;
function check(name: string, ok: boolean, detail?: string): void {
  if (ok) {
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.error(`  FAIL  ${name}${detail ? ` - ${detail}` : ""}`);
  }
}

async function main(): Promise<void> {
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    console.error(
      `Refusing to run: missing environment variables: ${missing.join(", ")}\n` +
        "This test requires live Google credentials (brief section 14.3).",
    );
    process.exit(2);
  }

  console.log("Split supersession live-sheet regression\n");
  const { client } = await clientFromRefreshToken(process.env.TEST_ACCOUNT_1_REFRESH_TOKEN!);
  const store = new GoogleSheetsWorkbookStore(client);

  const spreadsheetId = await createUserWorkbook(store, {
    title: "MTD Tool - split regression scratch",
    serviceAccountEmail: parseServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_JSON!).clientEmail,
  });
  console.log(`  scratch workbook (orphan, sweep periodically): https://docs.google.com/spreadsheets/d/${spreadsheetId}\n`);

  // 1. The parent charge lands from a CSV import, decided business.
  const parent = buildTransactionRow({
    date: "2025-09-14",
    description: "AMAZON.CO.UK",
    vendor: "Amazon",
    amount: CHARGE.toFixed(2),
    currency: "GBP",
    source: "statement",
    source_ref: PARENT_REF,
    status: "business",
    sa103_box: "12",
    needs_review: "FALSE",
    review_notes: "",
    dup_group: "",
    dup_primary: "",
    classifier: "ai",
  });
  await store.appendRows(spreadsheetId, "transactions", [transactionToRow(parent)]);

  // 2. The user drills in and splits per item; the same batched write
  //    appends the split rows and supersedes the parent.
  const splitRows = buildSplitRows(
    { source_ref: PARENT_REF, date: "2025-09-14", vendor: "Amazon", currency: "GBP", source: "statement", classifier: "ai" },
    [
      { description: "Digital calipers", amount: 21.5, decision: "business", sa103Box: "12" },
      { description: "M3 fastener assortment", amount: 12.8, decision: "business", sa103Box: "12" },
    ],
  );
  await store.appendRows(spreadsheetId, "transactions", splitRows.map(transactionToRow));

  const patch = supersedeSplitParent(PARENT_REF, splitRows.length);
  const col = (name: (typeof TRANSACTIONS_HEADERS)[number]) =>
    columnIndexToLetter(TRANSACTIONS_HEADERS.indexOf(name));
  const grid = await store.readTab(spreadsheetId, "transactions");
  const srcIdx = TRANSACTIONS_HEADERS.indexOf("source_ref");
  const parentRowNum = grid.findIndex((row, i) => i > 0 && row[srcIdx] === PARENT_REF) + 1;
  check("parent row found in the live sheet", parentRowNum > 1);
  await store.batchUpdateCells(spreadsheetId, "transactions", [
    { row: parentRowNum, col: col("status"), value: patch.status },
    { row: parentRowNum, col: col("needs_review"), value: patch.needs_review },
    { row: parentRowNum, col: col("review_notes"), value: patch.review_notes },
  ]);

  // 3. Read everything back computed: live tax_year/mtd_quarter formulas
  //    on the rows, live SUMIFS on the summary tab.
  const after = gridToTransactions(await store.readTab(spreadsheetId, "transactions"));
  const parentAfter = after.find((t) => t.source_ref === PARENT_REF);
  check("parent retained for audit with status superseded", parentAfter?.status === "superseded");
  check(
    "live formulas computed the split rows' year/quarter",
    after
      .filter((t) => t.source_ref.startsWith(`${PARENT_REF}::item`))
      .every((t) => t.tax_year === "2025-26" && t.mtd_quarter === "Q2"),
    JSON.stringify(after.map((t) => [t.source_ref, t.tax_year, t.mtd_quarter])),
  );

  const appTotal = expensesByBoxForYear(after, "12", "2025-26");
  check(`app figures count the charge exactly once (${CHARGE})`, Math.abs(appTotal - CHARGE) < 0.005, `got ${appTotal}`);

  const summary = await store.readTab(spreadsheetId, "summary");
  const boxRow = summary.find((row) => /^12\s/.test(row[0] ?? ""));
  const sheetTotal = Number(String(boxRow?.[1] ?? "").replace(/[£,]/g, ""));
  check(
    `the sheet's own SUMIFS counts the charge exactly once (${CHARGE})`,
    Math.abs(sheetTotal - CHARGE) < 0.005,
    `summary box 12 (2025-26) computed: ${boxRow?.[1]}`,
  );
  check("app figures equal the sheet formulas to the penny", Math.abs(appTotal - sheetTotal) < 0.005);

  console.log(failures === 0 ? "\nSPLIT LIVE REGRESSION: ALL CHECKS PASSED" : `\nSPLIT LIVE REGRESSION: ${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("\nSPLIT LIVE REGRESSION: ABORTED -", err instanceof Error ? err.message : err);
  process.exit(1);
});
