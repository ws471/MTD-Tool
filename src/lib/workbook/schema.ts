import type { Sa103BoxRow } from "./types";

/**
 * Canonical structure lifted directly from ledger-workbook-draft.xlsx
 * (hard rule 3: the workbook is canonical). Seeded once per workbook at
 * creation (section 4.2: "seed sa103_boxes and the constants").
 *
 * The workbook's own README used what decodes as an em dash between
 * "workbook" and "one per person" — replaced with a hyphen below per hard
 * rule 7 (no em dashes in user-facing text), which this build treats as
 * applying regardless of source.
 */
export const README_LINES: string[] = [
  "Ledger workbook - one per person",
  "",
  "This workbook is the source of truth for one taxpayer. The app reads and writes it; you can open it any time to see the raw data.",
  "",
  "Tabs:",
  "  transactions   Every candidate expense from email scans and statement uploads. One row per item.",
  "  revenue        Every income entry, by type. Self-employment rows feed the MTD quarterly figures.",
  "  vendor_rules   Learned rules. A supplier decision in Triage writes a row here so future imports sort themselves.",
  "  sa103_boxes    Reference list of SA103 expense boxes. Editable if box numbers change on the form.",
  "  summary        Live totals by SA103 box, tax year and MTD quarter, calculated with formulas from the other tabs.",
  "",
  "Rules of the road:",
  "  Do not reorder or rename columns. The app matches on the header row.",
  "  You can edit values directly; the app will pick changes up. Adding rows by hand is fine if the id column is left blank.",
  "  Dates are the tax anchor (cash basis). tax_year and mtd_quarter calculate themselves from the date.",
  "  Rows marked dup_primary = FALSE are suppressed duplicates. They are kept for audit and excluded from all totals.",
];

/** sa103_boxes seed rows (boxes 10-23), matching the workbook exactly. */
export const SA103_BOXES_SEED: Sa103BoxRow[] = [
  { box: "10", name: "Cost of goods bought for resale or goods used", notes: "" },
  { box: "11", name: "Construction industry: payments to subcontractors", notes: "" },
  { box: "12", name: "Other direct costs", notes: "Materials, prototyping, fabrication" },
  { box: "13", name: "Wages, salaries and other staff costs", notes: "" },
  { box: "14", name: "Car, van and travel expenses", notes: "" },
  { box: "15", name: "Rent, rates, power and insurance costs", notes: "" },
  { box: "16", name: "Phone, fax, stationery and other office costs", notes: "Software subscriptions sit here" },
  { box: "17", name: "Advertising and business entertainment costs", notes: "" },
  { box: "18", name: "Interest on bank and other loans", notes: "" },
  { box: "19", name: "Bank, credit card and other financial charges", notes: "" },
  { box: "20", name: "Irrecoverable debts written off", notes: "" },
  { box: "21", name: "Accountancy, legal and other professional fees", notes: "" },
  { box: "22", name: "Depreciation and loss or profit on sale of assets", notes: "Not allowable, capital allowances instead" },
  { box: "23", name: "Other business expenses", notes: "" },
];

/** Footnote row appended below the sa103_boxes table in the workbook. */
export const SA103_BOXES_FOOTNOTE =
  "Verify numbering against the current SA103F or SA103S for each year before filing.";

/**
 * Excel formula for the tax_year column, parameterised by the row's own
 * 1-indexed sheet row number and the column letter holding the date.
 * Verbatim from ledger-workbook-draft.xlsx transactions!Q2 / revenue!J2.
 */
export function taxYearFormula(row: number, dateCol: string): string {
  const c = `${dateCol}${row}`;
  // Leading "=" is REQUIRED: the Sheets values API stores a cell as a
  // formula only if the string starts with "=" — without it the text
  // "IF(...)" is stored literally and never evaluated. The in-memory fake
  // doesn't evaluate formulas, so this was invisible offline; caught by
  // milestone 6 against a real Sheet. See DECISIONS.md "Milestone 6".
  return (
    `=IF(${c}="","",IF(OR(MONTH(${c})>4,AND(MONTH(${c})=4,DAY(${c})>=6)),` +
    `YEAR(${c})&"-"&RIGHT(YEAR(${c})+1,2),(YEAR(${c})-1)&"-"&RIGHT(YEAR(${c}),2)))`
  );
}

/**
 * Excel formula for the mtd_quarter column. Verbatim from
 * ledger-workbook-draft.xlsx transactions!R2 / revenue!K2 (with the
 * leading "=" the Sheets values API requires — see taxYearFormula).
 */
export function mtdQuarterFormula(row: number, dateCol: string): string {
  const c = `${dateCol}${row}`;
  return (
    `=IF(${c}="","",CHOOSE(MOD(MONTH(${c})-IF(DAY(${c})<6,1,0)-4,12)+1,` +
    `"Q1","Q1","Q1","Q2","Q2","Q2","Q3","Q3","Q3","Q4","Q4","Q4"))`
  );
}

/**
 * Builds the summary tab's per-box SUMIFS formula for a given SA103 box and
 * tax year, matching ledger-workbook-draft.xlsx summary!B5 exactly:
 *   SUMIFS(transactions!$E:$E,transactions!$I:$I,"business",
 *          transactions!$J:$J,<box>,transactions!$Q:$Q,"<taxYear>",
 *          transactions!$N:$N,"<>FALSE")
 * The N:N "<>FALSE" clause is deliberate (section 6.9 / 14.5): it keeps
 * primaries and non-duplicates (empty dup_primary) while excluding
 * suppressed duplicate rows. Never simplify to N:N,"=TRUE".
 */
export function summaryBoxFormula(box: string, taxYear: string): string {
  return (
    `=SUMIFS(transactions!$E:$E,transactions!$I:$I,"business",` +
    `transactions!$J:$J,${box},transactions!$Q:$Q,"${taxYear}",` +
    `transactions!$N:$N,"<>FALSE")`
  );
}

/** Quarterly income/expense SUMIFS formulas, matching summary!B23:F26. */
export function summaryQuarterIncomeFormula(taxYear: string, quarter: string): string {
  return (
    `=SUMIFS(revenue!$D:$D,revenue!$E:$E,"self_employment",` +
    `revenue!$J:$J,"${taxYear}",revenue!$K:$K,"${quarter}")`
  );
}

export function summaryQuarterExpenseFormula(taxYear: string, quarter: string): string {
  return (
    `=SUMIFS(transactions!$E:$E,transactions!$I:$I,"business",` +
    `transactions!$Q:$Q,"${taxYear}",transactions!$R:$R,"${quarter}",` +
    `transactions!$N:$N,"<>FALSE")`
  );
}

/** Other-income (dividends/interest/other) SUMIFS, matching summary!B31:C33. */
export function summaryOtherIncomeFormula(type: string, taxYear: string): string {
  return `=SUMIFS(revenue!$D:$D,revenue!$E:$E,"${type}",revenue!$J:$J,"${taxYear}")`;
}
