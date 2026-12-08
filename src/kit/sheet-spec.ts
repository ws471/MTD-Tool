/**
 * The structure of the Finance Tool Sheet (build brief v3, section 6).
 *
 * Pure data plus formula builders. Nothing here talks to Google: init-sheet
 * turns this spec into API requests, and the tests check the spec itself.
 *
 * Conventions written into the Sheet:
 *  - Amounts on Transactions are positive for money out and negative for
 *    money in, whatever the role. A refund therefore nets against its charge
 *    in any sum, and the Summary shows income by reversing the sign.
 *  - Formula columns live in the header cell as ={"Header";ARRAYFORMULA(...)}
 *    so every row computes without the kit writing a formula per row, and a
 *    row Will adds by hand computes too. Blank rows return a true blank.
 *  - Every dropdown reads its options from the Lists tab or the Categories
 *    tab, so an option may contain a comma.
 */

export const TAX_YEARS = ["2025-26", "2026-27"] as const;
export const QUARTERS = ["Q1", "Q2", "Q3", "Q4"] as const;

export type CellFormat = "date" | "money" | "percent" | "number" | "rate";

export interface ColumnSpec {
  header: string;
  /** Options come from a Lists column, or from the Categories tab. */
  dropdown?: ListName | "categories";
  checkbox?: boolean;
  format?: CellFormat;
  /** Will types here during review. Tinted so the entry columns stand out. */
  entry?: boolean;
  /** Body of the ARRAYFORMULA for rows 2 down. `col` maps a header to its letter. */
  formula?: (col: (header: string) => string) => string;
  note?: string;
  width?: number;
}

export interface TabSpec {
  title: string;
  columns: ColumnSpec[];
  /** Rows written below the header only when the tab holds no data yet. */
  seed?: (string | number)[][];
  /** The kit owns every cell: rewritten on each init-sheet run and protected. */
  kitOwned?: boolean;
}

// ---------------------------------------------------------------------------
// Lists (dropdown options)

export const LISTS = {
  Marks: ["Business", "Personal", "Mixed", "Don't know", "Business, check allowable"],
  Roles: ["payment", "money in", "funding only", "transfer", "refund", "income", "superseded"],
  Scopes: ["business", "personal", "mixed", "unknown"],
  "Receipt status": ["not looked for", "found", "not found", "not needed"],
  Allowability: ["allowable", "not allowable", "part allowable", "capital item"],
  Basis: ["recognised", "looked up", "unknown"],
  "Rate source": ["statement", "Wise", "HMRC published", "not applicable"],
  "Decided by": ["Will", "rule", "Claude suggestion"],
  "Invoice status": ["unmatched", "matched", "part matched", "query"],
  "Question status": ["open", "answered", "closed"],
  "Other income type": ["Salary", "PAYE tax deducted", "Dividends"],
  "Account type": ["current account", "credit card", "PayPal", "Wise"],
  "Evidence kind": ["email", "file"],
  "Rule match": ["contains", "exact"],
} as const satisfies Record<string, readonly string[]>;

export type ListName = keyof typeof LISTS;
export const LIST_NAMES = Object.keys(LISTS) as ListName[];

// ---------------------------------------------------------------------------
// Categories: HMRC self-employment expense categories with SA103F boxes.
// Box numbers checked against HMRC's SA103F notes for 2025-26 (boxes 17 to 30,
// total in box 31).

export const CATEGORIES: [string, number, string][] = [
  ["Cost of goods bought for resale or goods used", 17, "Stock, raw materials, direct costs of producing goods"],
  ["Construction industry payments to subcontractors", 18, "CIS payments to subcontractors only"],
  ["Wages, salaries and other staff costs", 19, "Staff pay, employer NIC, pensions, agency fees. Not Will's own drawings"],
  ["Car, van and travel expenses", 20, "Fuel, parking, train and taxi fares, hotels and meals on overnight business trips"],
  ["Rent, rates, power and insurance costs", 21, "Business premises costs, business insurance, use of home"],
  ["Repairs and maintenance of property and equipment", 22, "Repairs and upkeep. Not improvements or new equipment"],
  ["Phone, fax, stationery and other office costs", 23, "Phone, broadband, software subscriptions, postage, stationery"],
  ["Advertising and business entertainment costs", 24, "Advertising and marketing are allowable. Entertaining clients is not"],
  ["Interest on bank and other loans", 25, "Interest on business loans and overdrafts"],
  ["Bank, credit card and other financial charges", 26, "Bank and card charges, payment processing and currency fees, Wise fees"],
  ["Irrecoverable debts written off", 27, "Invoices that will never be paid (traditional accounting only)"],
  ["Accountancy, legal and other professional fees", 28, "Accountant, solicitor, professional indemnity insurance"],
  ["Depreciation and loss or profit on sale of assets", 29, "Not allowable for tax. Capital allowances are claimed instead"],
  ["Other business expenses", 30, "Trade subscriptions, journals and anything that fits no other category"],
];

// ---------------------------------------------------------------------------
// Shared formula builders. `d` is a date range such as B2:B. Subtracting five
// days turns the tax year (6 April to 5 April) into April to March, and the
// quarters (6 Apr, 6 Jul, 6 Oct, 6 Jan) into calendar quarters.

export function taxYearBody(d: string): string {
  return (
    `IF(${d}="",,IF(MONTH(${d}-5)>=4,` +
    `YEAR(${d}-5)&"-"&RIGHT(YEAR(${d}-5)+1,2),` +
    `(YEAR(${d}-5)-1)&"-"&RIGHT(YEAR(${d}-5),2)))`
  );
}

export function quarterBody(d: string): string {
  return `IF(${d}="",,"Q"&(MOD(ROUNDUP(MONTH(${d}-5)/3,0)+2,4)+1))`;
}

export function boxBody(d: string, type: string): string {
  return `IF(${d}="",,IFERROR(VLOOKUP(${type},Categories!$A$2:$B,2,FALSE),))`;
}

function allowableShare(outcome: string, pct: string): string {
  return `IF(${outcome}="allowable",1,IF(${outcome}="part allowable",${pct},0))`;
}

const r = (letter: string) => `${letter}2:${letter}`;

const taxYearCol = (dateHeader: string): ColumnSpec => ({
  header: "Tax year",
  formula: (col) => taxYearBody(r(col(dateHeader))),
  width: 80,
});
const quarterCol = (dateHeader: string): ColumnSpec => ({
  header: "Quarter",
  formula: (col) => quarterBody(r(col(dateHeader))),
  width: 70,
});

// ---------------------------------------------------------------------------
// Tabs

export const TABS: TabSpec[] = [
  {
    title: "Transactions",
    columns: [
      { header: "ID", width: 110 },
      { header: "Date", format: "date", width: 95 },
      { header: "Supplier", width: 180 },
      { header: "Description", width: 280, note: "As printed on the statement." },
      {
        header: "Amount",
        format: "money",
        note: "In the statement's currency. Positive for money out, negative for money in.",
      },
      { header: "Currency", width: 75 },
      { header: "GBP amount", format: "money" },
      { header: "Rate", format: "rate", width: 80 },
      { header: "Rate source", dropdown: "Rate source" },
      { header: "Account", width: 130 },
      { header: "Statement file", width: 200 },
      { header: "Statement line", format: "number", width: 80 },
      { header: "Role", dropdown: "Roles", note: "Money in starts as money in, until linking and invoice matching make it a transfer, a refund or income." },
      { header: "Linked row", width: 110, note: "ID of the row this one is linked to: the other side of a transfer, the PayPal line behind a card line, the charge a refund reverses, or the parent of a split." },
      { header: "Scope", dropdown: "Scopes", entry: true },
      { header: "Expense type", dropdown: "categories", entry: true, width: 260 },
      { header: "Receipt status", dropdown: "Receipt status" },
      { header: "Evidence links", width: 200 },
      { header: "Rebilled to", width: 130, entry: true },
      { header: "Allowability", dropdown: "Allowability", entry: true },
      { header: "Allowable %", format: "percent", entry: true, width: 90, note: "Used only when Allowability is part allowable." },
      { header: "Reasoning", width: 300 },
      { header: "Confirmed", checkbox: true, entry: true, width: 85, note: "A business payment enters a total only once this is ticked." },
      { header: "Run ID", width: 130 },
      { header: "Decided by", dropdown: "Decided by" },
      taxYearCol("Date"),
      quarterCol("Date"),
      {
        header: "SA103 box",
        formula: (col) => boxBody(r(col("Date")), r(col("Expense type"))),
        width: 80,
      },
      {
        header: "Counted amount",
        format: "money",
        note: "GBP amount at its allowable percentage, counted only when the role is payment or refund, the scope is business and the row is confirmed.",
        formula: (col) => {
          const date = r(col("Date"));
          const role = r(col("Role"));
          const counts =
            `((${role}="payment")+(${role}="refund"))*(${r(col("Scope"))}="business")*(${r(col("Confirmed"))}=TRUE)`;
          return `IF(${date}="",,IF(${counts}>0,${r(col("GBP amount"))}*${allowableShare(r(col("Allowability")), r(col("Allowable %")))},0))`;
        },
      },
    ],
  },
  {
    title: "Suppliers",
    columns: [
      { header: "Supplier", width: 200 },
      { header: "Descriptors seen", width: 280 },
      { header: "Charges", format: "number", width: 75 },
      { header: "Total", format: "money" },
      { header: "Accounts", width: 180 },
      { header: "Suggested mark", dropdown: "Marks", width: 170 },
      { header: "Suggested expense type", dropdown: "categories", width: 260 },
      { header: "Basis", dropdown: "Basis" },
      { header: "Mark", dropdown: "Marks", entry: true, width: 170 },
      { header: "Expense type", dropdown: "categories", entry: true, width: 260 },
      { header: "Investigation result", width: 300 },
      { header: "Note", entry: true, width: 240 },
    ],
  },
  {
    title: "Invoices",
    columns: [
      { header: "Number", width: 110 },
      { header: "Client", width: 180 },
      { header: "Date", format: "date", width: 95 },
      { header: "Currency", width: 75 },
      { header: "Amount", format: "money" },
      { header: "File", width: 240 },
      { header: "Matched payment", width: 120, note: "ID of the Transactions row that paid this invoice." },
      { header: "GBP received", format: "money" },
      { header: "Wise fee row", width: 110 },
      { header: "Status", dropdown: "Invoice status" },
      taxYearCol("Date"),
      quarterCol("Date"),
    ],
  },
  {
    title: "Other income",
    columns: [
      { header: "Type", dropdown: "Other income type", entry: true, width: 150 },
      { header: "Description", entry: true, width: 260 },
      { header: "Amount", format: "money", entry: true },
      { header: "Tax year", entry: true, width: 80 },
      { header: "Source document", entry: true, width: 260 },
      { header: "Note", entry: true, width: 240 },
    ],
  },
  {
    title: "Allowability",
    columns: [
      { header: "ID", width: 90 },
      { header: "Issue", width: 220 },
      { header: "Rows affected", width: 200 },
      { header: "Total", format: "money" },
      { header: "Claude's view", dropdown: "Allowability" },
      { header: "Reasoning", width: 360 },
      { header: "HMRC reference", width: 180 },
      { header: "Outcome", dropdown: "Allowability", entry: true },
      { header: "Allowable %", format: "percent", entry: true, width: 90 },
      { header: "Will's note", entry: true, width: 240 },
    ],
  },
  {
    title: "Manual claims",
    columns: [
      { header: "Date", format: "date", entry: true, width: 95 },
      { header: "Description", entry: true, width: 260 },
      { header: "Expense type", dropdown: "categories", entry: true, width: 260 },
      { header: "Amount", format: "money", entry: true },
      { header: "Method", entry: true, width: 200, note: "How the figure was worked out, for example 45p a mile for 320 miles." },
      { header: "Evidence", entry: true, width: 200 },
      { header: "Allowability", dropdown: "Allowability", entry: true },
      { header: "Allowable %", format: "percent", entry: true, width: 90 },
      { header: "Confirmed", checkbox: true, entry: true, width: 85 },
      { header: "Note", entry: true, width: 240 },
      taxYearCol("Date"),
      quarterCol("Date"),
      { header: "SA103 box", formula: (col) => boxBody(r(col("Date")), r(col("Expense type"))), width: 80 },
      {
        header: "Counted amount",
        format: "money",
        formula: (col) =>
          `IF(${r(col("Date"))}="",,IF(${r(col("Confirmed"))}=TRUE,${r(col("Amount"))}*${allowableShare(r(col("Allowability")), r(col("Allowable %")))},0))`,
      },
    ],
  },
  {
    title: "Gaps",
    columns: [
      { header: "Type", width: 200 },
      { header: "Date", format: "date", width: 95 },
      { header: "Supplier", width: 180 },
      { header: "Amount", format: "money" },
      { header: "Account", width: 130 },
      { header: "Reference", width: 180 },
      { header: "Detail", width: 360 },
      { header: "Run ID", width: 130 },
    ],
  },
  {
    title: "Questions",
    columns: [
      { header: "ID", width: 90 },
      { header: "Raised", format: "date", width: 95 },
      { header: "Topic", width: 150 },
      { header: "Question", width: 360 },
      { header: "Rows affected", width: 200 },
      { header: "Options", width: 240 },
      { header: "Will's answer", entry: true, width: 260 },
      { header: "Status", dropdown: "Question status" },
      { header: "Run ID", width: 130 },
    ],
  },
  {
    title: "Evidence",
    columns: [
      { header: "ID", width: 110 },
      { header: "Transaction ID", width: 110 },
      { header: "Kind", dropdown: "Evidence kind", width: 80 },
      { header: "Mail account", width: 180 },
      { header: "Message ID", width: 220 },
      { header: "Message date", format: "date", width: 95 },
      { header: "From", width: 200 },
      { header: "Subject", width: 280 },
      { header: "File", width: 220 },
      { header: "Amount", format: "money" },
      { header: "Currency", width: 75 },
      { header: "Match basis", width: 200 },
      { header: "PayPal transaction ID", width: 170 },
      { header: "Run ID", width: 130 },
    ],
  },
  {
    title: "Rules",
    columns: [
      { header: "Supplier", width: 200 },
      { header: "Match text", width: 220 },
      { header: "Match type", dropdown: "Rule match" },
      { header: "Mark", dropdown: "Marks", width: 170 },
      { header: "Expense type", dropdown: "categories", width: 260 },
      { header: "Source", width: 200, note: "The decision this rule was learned from." },
      { header: "Added", format: "date", width: 95 },
      { header: "Note", width: 240 },
    ],
  },
  {
    title: "Categories",
    columns: [
      { header: "Expense type", width: 330 },
      { header: "SA103 box", format: "number", width: 85 },
      { header: "Notes", width: 480 },
    ],
    seed: CATEGORIES,
  },
  {
    title: "Accounts",
    columns: [
      { header: "Account", width: 180 },
      { header: "Institution", width: 150 },
      { header: "Type", dropdown: "Account type", width: 130 },
      { header: "Holder", width: 100 },
      { header: "Currency", width: 75 },
      { header: "Statement format", width: 130 },
      { header: "Note", width: 420 },
    ],
    seed: [
      ["Starling", "Starling Bank", "current account", "Will", "GBP", "", "Personal account"],
      ["Barclaycard", "Barclaycard", "credit card", "Will", "GBP", "", ""],
      ["Amex (Will)", "American Express", "credit card", "Will", "GBP", "", ""],
      ["Amex (Khara)", "American Express", "credit card", "Khara", "GBP", "", "Carried Will's business spending before he had his own card. Will pays the bill"],
      ["PayPal", "PayPal", "PayPal", "Will", "GBP", "", "Names the merchant behind card lines that only say PayPal"],
      ["Wise", "Wise", "Wise", "Will", "USD", "", "Dollar invoices are paid in, converted and sent to Starling. Pays no suppliers"],
    ],
  },
  {
    title: "Coverage",
    columns: [
      { header: "Month", width: 90 },
      { header: "Starling", width: 110 },
      { header: "Barclaycard", width: 110 },
      { header: "Amex (Will)", width: 110 },
      { header: "Amex (Khara)", width: 110 },
      { header: "PayPal", width: 110 },
      { header: "Wise", width: 110 },
    ],
  },
  {
    title: "Run log",
    columns: [
      { header: "Run ID", width: 150 },
      { header: "Started", width: 160 },
      { header: "Command", width: 160 },
      { header: "Tax year", width: 80 },
      { header: "Rows read", format: "number", width: 85 },
      { header: "Rows written", format: "number", width: 95 },
      { header: "Rows rejected", format: "number", width: 100 },
      { header: "Result", width: 110 },
      { header: "Note", width: 360 },
    ],
  },
  // Summary and Lists are kit-owned grids, built by summaryGrid() and listsGrid().
  { title: "Summary", columns: [], kitOwned: true },
  { title: "Lists", columns: LIST_NAMES.map((header) => ({ header, width: 190 })), kitOwned: true },
];

export function tab(title: string): TabSpec {
  const found = TABS.find((t) => t.title === title);
  if (!found) throw new Error(`No tab named ${title} in the sheet spec`);
  return found;
}

// ---------------------------------------------------------------------------
// A1 helpers

export function columnLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function colOf(tabSpec: TabSpec, header: string): string {
  const i = tabSpec.columns.findIndex((c) => c.header === header);
  if (i < 0) throw new Error(`Tab ${tabSpec.title} has no column ${header}`);
  return columnLetter(i);
}

/** Tab name as it must appear in an A1 reference. */
export function a1Tab(title: string): string {
  return /^[A-Za-z0-9_]+$/.test(title) ? title : `'${title.replace(/'/g, "''")}'`;
}

/** The value written to row 1 for a column: a plain header, or the array formula that also prints it. */
export function headerCell(tabSpec: TabSpec, column: ColumnSpec): string {
  if (!column.formula) return column.header;
  const body = column.formula((h) => colOf(tabSpec, h));
  return `={"${column.header}";ARRAYFORMULA(${body})}`;
}

export function headerRow(tabSpec: TabSpec): string[] {
  return tabSpec.columns.map((c) => headerCell(tabSpec, c));
}

/** Where a dropdown's options live, as a range formula for data validation. */
export function dropdownRange(source: ListName | "categories"): string {
  if (source === "categories") return "=Categories!$A$2:$A$200";
  const letter = columnLetter(LIST_NAMES.indexOf(source));
  return `=Lists!$${letter}$2:$${letter}$100`;
}

// ---------------------------------------------------------------------------
// Kit-owned grids

export function listsGrid(): string[][] {
  const depth = Math.max(...LIST_NAMES.map((n) => LISTS[n].length));
  const rows: string[][] = [LIST_NAMES.slice()];
  for (let i = 0; i < depth; i++) {
    rows.push(LIST_NAMES.map((n) => (LISTS[n] as readonly string[])[i] ?? ""));
  }
  return rows;
}

export const SUMMARY_LAYOUT = {
  expensesTitleRow: 1,
  expensesHeaderRow: 2,
  firstCategoryRow: 3,
  get totalRow() {
    return this.firstCategoryRow + CATEGORIES.length;
  },
  get incomeRow() {
    return this.totalRow + 2;
  },
  get otherIncomeHeaderRow() {
    return this.incomeRow + 2;
  },
  get capitalTitleRow() {
    return this.otherIncomeHeaderRow + LISTS["Other income type"].length + 2;
  },
};

/** Column letter on Summary for a tax year's quarter (0 to 3) or its total (4). */
export function summaryCol(taxYearIndex: number, slot: number): string {
  return columnLetter(2 + taxYearIndex * 5 + slot);
}

export function summaryGrid(): string[][] {
  const tx = tab("Transactions");
  const mc = tab("Manual claims");
  const oi = tab("Other income");
  const T = (h: string) => `Transactions!$${colOf(tx, h)}$2:$${colOf(tx, h)}`;
  const M = (h: string) => `'Manual claims'!$${colOf(mc, h)}$2:$${colOf(mc, h)}`;
  const O = (h: string) => `'Other income'!$${colOf(oi, h)}$2:$${colOf(oi, h)}`;
  const L = SUMMARY_LAYOUT;
  const width = 2 + TAX_YEARS.length * 5;
  const blank = () => Array.from({ length: width }, () => "");
  const rows: string[][] = [];
  const put = (rowNumber: number, cells: string[]) => {
    while (rows.length < rowNumber) rows.push(blank());
    const row = rows[rowNumber - 1]!;
    cells.forEach((c, i) => (row[i] = c));
  };

  put(L.expensesTitleRow, ["Business expenses counted, in pounds. A payment counts only when confirmed, at its allowable percentage."]);
  const header = ["Expense type", "SA103 box"];
  for (const ty of TAX_YEARS) header.push(...QUARTERS.map((q) => `${ty} ${q}`), `${ty} total`);
  put(L.expensesHeaderRow, header);

  CATEGORIES.forEach((_, i) => {
    const row = L.firstCategoryRow + i;
    const cells = [`=Categories!A${i + 2}`, `=Categories!B${i + 2}`];
    TAX_YEARS.forEach((ty, t) => {
      QUARTERS.forEach((q) => {
        cells.push(
          `=SUMIFS(${T("Counted amount")},${T("Expense type")},$A${row},${T("Tax year")},"${ty}",${T("Quarter")},"${q}")` +
            `+SUMIFS(${M("Counted amount")},${M("Expense type")},$A${row},${M("Tax year")},"${ty}",${M("Quarter")},"${q}")`,
        );
      });
      cells.push(`=SUM(${summaryCol(t, 0)}${row}:${summaryCol(t, 3)}${row})`);
    });
    put(row, cells);
  });

  const lastCategoryRow = L.totalRow - 1;
  const totals = ["Total expenses counted", ""];
  const income = ["Self-employment income, in pounds", ""];
  TAX_YEARS.forEach((ty, t) => {
    for (let slot = 0; slot < 5; slot++) {
      const c = summaryCol(t, slot);
      totals.push(`=SUM(${c}${L.firstCategoryRow}:${c}${lastCategoryRow})`);
    }
    QUARTERS.forEach((q) => {
      income.push(
        `=-SUMIFS(${T("GBP amount")},${T("Role")},"income",${T("Scope")},"business",${T("Tax year")},"${ty}",${T("Quarter")},"${q}")`,
      );
    });
    income.push(`=SUM(${summaryCol(t, 0)}${L.incomeRow}:${summaryCol(t, 3)}${L.incomeRow})`);
  });
  put(L.totalRow, totals);
  put(L.incomeRow, income);

  put(L.otherIncomeHeaderRow, ["Other income (Aileron)", "", ...TAX_YEARS]);
  LISTS["Other income type"].forEach((type, i) => {
    const row = L.otherIncomeHeaderRow + 1 + i;
    put(row, [
      type,
      "",
      ...TAX_YEARS.map((ty) => `=SUMIFS(${O("Amount")},${O("Type")},$A${row},${O("Tax year")},"${ty}")`),
    ]);
  });

  put(L.capitalTitleRow, ["Capital items, listed separately and not counted above"]);
  put(L.capitalTitleRow + 1, ["Date", "Supplier", "Description", "GBP amount", "Tax year"]);
  const f = (h: string) => `Transactions!${colOf(tx, h)}2:${colOf(tx, h)}`;
  put(L.capitalTitleRow + 2, [
    `=IFERROR(FILTER({${f("Date")},${f("Supplier")},${f("Description")},${f("GBP amount")},${f("Tax year")}},${f("Allowability")}="capital item"),"None")`,
  ]);
  return rows;
}
