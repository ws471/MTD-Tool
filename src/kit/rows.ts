import type { Cell } from "./sheets-client";
import { colOf, type TabSpec } from "./sheet-spec";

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

/** Sheet row number of the last row with content, given the cells from row 2 down. Returns 1 when the tab is empty. */
export function lastUsedRow(spec: TabSpec, rowsFromRow2: Cell[][]): number {
  for (let i = rowsFromRow2.length - 1; i >= 0; i--) {
    if (!isBlankRow(spec, rowsFromRow2[i]!)) return i + 2;
  }
  return 1;
}
