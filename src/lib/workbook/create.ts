import {
  WORKBOOK_TABS,
  TRANSACTIONS_HEADERS,
  REVENUE_HEADERS,
  VENDOR_RULES_HEADERS,
  SA103_BOXES_HEADERS,
} from "./types";
import {
  README_LINES,
  SA103_BOXES_SEED,
  SA103_BOXES_FOOTNOTE,
  summaryBoxFormula,
  summaryQuarterIncomeFormula,
  summaryQuarterExpenseFormula,
  summaryOtherIncomeFormula,
} from "./schema";
import type { WorkbookStore } from "./store";

/** The two tax years seeded at workbook creation (section 4.2, 7.3). */
export const SEEDED_TAX_YEARS = ["2025-26", "2026-27"] as const;

export interface CreateWorkbookParams {
  /** Spreadsheet title, e.g. "MTD Tool - Will Soper". */
  title: string;
  /** Service account email, added as editor after creation (section 3, v1.3). */
  serviceAccountEmail: string;
}

/**
 * Creates the canonical workbook structure (section 4.2, 5.1) for a new
 * user: all six tabs, headers, the sa103_boxes reference table, the
 * README, and the summary tab's live-formula structure for the two seeded
 * tax years. Shares the result with the service account as editor.
 *
 * Ownership (section 3, v1.3): the caller is responsible for supplying a
 * WorkbookStore already authenticated as the *user* (via their drive.file
 * grant) for the createSpreadsheet call, so the workbook lands in the
 * user's own Drive. Every other call in this function only needs editor
 * access, which the service-account grant provides from this point on.
 */
export async function createUserWorkbook(
  store: WorkbookStore,
  params: CreateWorkbookParams,
): Promise<string> {
  const spreadsheetId = await store.createSpreadsheet(params.title);
  await store.ensureTabs(spreadsheetId, WORKBOOK_TABS);

  await store.writeHeaderRow(spreadsheetId, "transactions", TRANSACTIONS_HEADERS as string[]);
  await store.writeHeaderRow(spreadsheetId, "revenue", REVENUE_HEADERS as string[]);
  await store.writeHeaderRow(spreadsheetId, "vendor_rules", VENDOR_RULES_HEADERS as string[]);
  await store.writeHeaderRow(spreadsheetId, "sa103_boxes", SA103_BOXES_HEADERS as string[]);

  await store.appendRows(
    spreadsheetId,
    "sa103_boxes",
    SA103_BOXES_SEED.map((b) => [b.box, b.name, b.notes]),
  );
  await store.appendRows(spreadsheetId, "sa103_boxes", [["", "", SA103_BOXES_FOOTNOTE]]);

  await store.appendRows(
    spreadsheetId,
    "README",
    README_LINES.map((line) => [line]),
  );

  await seedSummaryTab(store, spreadsheetId);

  await store.shareEditor(spreadsheetId, params.serviceAccountEmail);

  return spreadsheetId;
}

/**
 * Seeds the summary tab structure exactly as in ledger-workbook-draft.xlsx
 * (summary tab), for the two seeded tax years. Formulas are written as
 * literal Excel formula strings (schema.ts) for fidelity with the
 * canonical workbook; the app computes its own summaries independently
 * for everything it displays (section 5.1) rather than reading these
 * cells back.
 */
async function seedSummaryTab(store: WorkbookStore, spreadsheetId: string): Promise<void> {
  const [y1, y2] = SEEDED_TAX_YEARS;
  const rows: string[][] = [];

  rows.push(["Summary, calculated live from transactions and revenue"]);
  rows.push(["Business expenses only, excluding suppressed duplicates (dup_primary = FALSE)."]);
  rows.push([]);
  rows.push(["Allowable expenses by SA103 box", y1, y2]);
  for (const box of SA103_BOXES_SEED) {
    rows.push([
      `${box.box}  ${box.name}`,
      summaryBoxFormula(box.box, y1),
      summaryBoxFormula(box.box, y2),
    ]);
  }
  const totalRow = rows.length + 1; // 1-indexed sheet row of the row we're about to push
  const firstBoxRow = totalRow - SA103_BOXES_SEED.length;
  rows.push([
    "Box 25  Total allowable expenses",
    `=SUM(B${firstBoxRow}:B${totalRow - 1})`,
    `=SUM(C${firstBoxRow}:C${totalRow - 1})`,
  ]);
  rows.push([]);

  rows.push(["Trade income and expenses by MTD quarter"]);
  rows.push(["", `${y1} income`, `${y1} expenses`, "", `${y2} income`, `${y2} expenses`]);
  const quarterFirstRow = rows.length + 1;
  for (const q of ["Q1", "Q2", "Q3", "Q4"] as const) {
    rows.push([
      q,
      summaryQuarterIncomeFormula(y1, q),
      summaryQuarterExpenseFormula(y1, q),
      "",
      summaryQuarterIncomeFormula(y2, q),
      summaryQuarterExpenseFormula(y2, q),
    ]);
  }
  const quarterLastRow = rows.length;
  rows.push([
    "Year total",
    `=SUM(B${quarterFirstRow}:B${quarterLastRow})`,
    `=SUM(C${quarterFirstRow}:C${quarterLastRow})`,
    "",
    `=SUM(E${quarterFirstRow}:E${quarterLastRow})`,
    `=SUM(F${quarterFirstRow}:F${quarterLastRow})`,
  ]);
  const yearTotalRow = rows.length;
  rows.push([]);

  rows.push(["Other income, final declaration only"]);
  rows.push(["", y1, y2]);
  rows.push(["UK dividends", summaryOtherIncomeFormula("uk_dividends", y1), summaryOtherIncomeFormula("uk_dividends", y2)]);
  rows.push(["UK savings interest", summaryOtherIncomeFormula("uk_savings_interest", y1), summaryOtherIncomeFormula("uk_savings_interest", y2)]);
  rows.push(["Other taxable income", summaryOtherIncomeFormula("other_taxable", y1), summaryOtherIncomeFormula("other_taxable", y2)]);
  rows.push([]);

  rows.push([
    "Trade profit (income minus Box 25)",
    `=B${yearTotalRow}-B${totalRow}`,
    `=E${yearTotalRow}-C${totalRow}`,
  ]);

  await store.appendRows(spreadsheetId, "summary", rows);
}
