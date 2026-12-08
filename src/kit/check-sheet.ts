import type { Cell, SheetsPort } from "./sheets-client";
import { CATEGORIES, SUMMARY_LAYOUT, colOf, columnLetter, summaryCol, tab, type TabSpec } from "./sheet-spec";

/**
 * Builds a row in a tab's column order from a header-keyed record. The row
 * stops before the formula columns, which must never be written to.
 * Unknown headers and formula headers throw.
 */
export function rowFromRecord(spec: TabSpec, record: Record<string, Cell>): Cell[] {
  const inputs = spec.columns.filter((c) => !c.formula);
  for (const key of Object.keys(record)) {
    colOf(spec, key);
    if (!inputs.some((c) => c.header === key)) throw new Error(`Column ${key} on ${spec.title} is a formula and cannot be written`);
  }
  return inputs.map((c) => record[c.header] ?? "");
}

/**
 * True when a row holds nothing. An unticked checkbox reads back as FALSE on
 * every row of the tab, so checkbox columns do not count as content.
 */
export function isBlankRow(spec: TabSpec, row: Cell[]): boolean {
  return row.every((cell, i) => {
    if (spec.columns[i]?.checkbox && (cell === false || cell === "FALSE")) return true;
    return String(cell).trim() === "";
  });
}

export interface CheckResult {
  name: string;
  pass: boolean;
  detail: string;
}

const PHONE = "Phone, fax, stationery and other office costs";

const PROBES: { record: Record<string, Cell>; expect: [string, string, Cell, number] }[] = [
  // expect: tax year, quarter, SA103 box, counted amount
  { record: { Date: "2025-04-05", Role: "payment", Scope: "business", "Expense type": "Car, van and travel expenses", "GBP amount": 100, Allowability: "allowable", Confirmed: true }, expect: ["2024-25", "Q4", 20, 100] },
  { record: { Date: "2025-04-06", Role: "payment", Scope: "business", "Expense type": PHONE, "GBP amount": 50, Allowability: "part allowable", "Allowable %": 0.5, Confirmed: true }, expect: ["2025-26", "Q1", 23, 25] },
  { record: { Date: "2025-07-06", Role: "refund", Scope: "business", "Expense type": PHONE, "GBP amount": -20, Allowability: "allowable", Confirmed: true }, expect: ["2025-26", "Q2", 23, -20] },
  { record: { Date: "2026-01-05", Role: "payment", Scope: "business", "Expense type": PHONE, "GBP amount": 80, Allowability: "allowable", Confirmed: false }, expect: ["2025-26", "Q3", 23, 0] },
  { record: { Date: "2026-01-06", Role: "payment", Scope: "personal", "Expense type": PHONE, "GBP amount": 70, Allowability: "allowable", Confirmed: true }, expect: ["2025-26", "Q4", 23, 0] },
  { record: { Date: "2026-04-06", Role: "income", Scope: "business", "GBP amount": 1000 }, expect: ["2026-27", "Q1", "", 0] },
  { record: { Date: "2025-10-06", Role: "payment", Scope: "business", Supplier: "PROBE capital", "Expense type": "Other business expenses", "GBP amount": 300, Allowability: "capital item", Confirmed: true }, expect: ["2025-26", "Q3", 30, 0] },
];

/**
 * Proves the Sheet's formulas on the live Sheet: writes probe rows to an
 * empty Transactions tab, reads back what the Sheet computed, then removes
 * the probes and confirms the tab is blank again. Refuses to run when
 * Transactions already holds rows.
 */
export async function checkSheet(port: SheetsPort): Promise<CheckResult[]> {
  const tx = tab("Transactions");
  const results: CheckResult[] = [];
  const add = (name: string, got: unknown, want: unknown) =>
    results.push({ name, pass: JSON.stringify(got) === JSON.stringify(want), detail: `got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}` });

  const [existing] = await port.batchGet(["Transactions!A2:Y"]);
  if ((existing ?? []).some((row) => !isBlankRow(tx, row))) {
    return [{ name: "Transactions is empty before the probe", pass: false, detail: "Transactions already holds rows, so no probe rows were written." }];
  }

  const first = 2;
  const last = first + PROBES.length - 1;
  const inputEnd = colOf(tx, "Decided by");
  const probeRange = `Transactions!A${first}:${inputEnd}${last}`;
  const rows = PROBES.map((p, i) => rowFromRecord(tx, { ID: `PROBE-${i + 1}`, ...p.record }));
  await port.writeValues([{ range: probeRange, values: rows }]);

  try {
    const computedRange = `Transactions!${colOf(tx, "Tax year")}${first}:${colOf(tx, "Counted amount")}${last}`;
    const L = SUMMARY_LAYOUT;
    const phoneRow = L.firstCategoryRow + CATEGORIES.findIndex((c) => c[0] === PHONE);
    const [computed, phone, totals, income, capital] = await port.batchGet(
      [
        computedRange,
        `Summary!A${phoneRow}:${summaryCol(0, 4)}${phoneRow}`,
        `Summary!${summaryCol(0, 4)}${L.totalRow}`,
        `Summary!${summaryCol(1, 0)}${L.incomeRow}`,
        `Summary!A${L.capitalTitleRow + 2}:E${L.capitalTitleRow + 2}`,
      ],
      "UNFORMATTED_VALUE",
    );
    PROBES.forEach((p, i) => {
      const got = [...(computed?.[i] ?? [])];
      while (got.length < 4) got.push("");
      add(`Row ${i + 1} (${p.record.Date} ${p.record.Role}): tax year, quarter, box, counted`, got, p.expect);
    });
    add("Summary: phone row for 2025-26 (name, box, Q1 to Q4, total)", phone?.[0], [PHONE, 23, 25, -20, 0, 0, 5]);
    add("Summary: total expenses counted 2025-26", totals?.[0]?.[0], 5);
    add("Summary: self-employment income 2026-27 Q1", income?.[0]?.[0], 1000);
    add("Summary: capital item listed (supplier, GBP amount, tax year)", [capital?.[0]?.[1], capital?.[0]?.[3], capital?.[0]?.[4]], ["PROBE capital", 300, "2025-26"]);
  } finally {
    await port.clearValues([probeRange]);
  }

  const [after] = await port.batchGet([`Transactions!A2:${columnLetter(tx.columns.length - 1)}`], "UNFORMATTED_VALUE");
  add("Probe rows removed and formula columns truly blank", (after ?? []).filter((row) => !isBlankRow(tx, row)), []);
  return results;
}
