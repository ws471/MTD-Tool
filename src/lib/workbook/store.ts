import type { WorkbookTab } from "./types";

/**
 * Low-level, batched grid interface over a workbook (hard rule 5: batch
 * all Google Sheets access — one API call per row is a defect). Every
 * implementation must satisfy that constraint: `appendRows` is one call
 * regardless of row count, `batchUpdateCells` is one call regardless of
 * cell count, `readTab` pages internally if needed but returns the whole
 * tab to the caller.
 *
 * This is the seam between the real Google Sheets implementation
 * (google-store.ts, exercised only once live infrastructure exists) and
 * the in-memory fake (memory-store.ts, used everywhere in offline tests).
 * Everything above this layer (workbook/*.ts repositories, triage,
 * duplicates, export) is written once against this interface and is
 * fully testable without Google Sheets.
 */
export interface CellUpdate {
  /** 1-indexed sheet row, including the header row as row 1. */
  row: number;
  /** Column letter, e.g. "A", "Q". */
  col: string;
  value: string;
}

export interface WorkbookStore {
  /** Creates a new spreadsheet with the given title, returns its id. */
  createSpreadsheet(title: string): Promise<string>;

  /** Ensures every tab in `tabs` exists, creating missing ones. One batch call. */
  ensureTabs(spreadsheetId: string, tabs: WorkbookTab[]): Promise<void>;

  /** Overwrites row 1 of `tab` with `headers`. */
  writeHeaderRow(spreadsheetId: string, tab: WorkbookTab, headers: string[]): Promise<void>;

  /** Appends `rows` to the end of `tab` in a single batched call. */
  appendRows(spreadsheetId: string, tab: WorkbookTab, rows: string[][]): Promise<void>;

  /**
   * Reads every row of `tab`, including the header row at index 0.
   * Formula cells return their last computed value, not the formula
   * string (matches Sheets API default `valueRenderOption`).
   */
  readTab(spreadsheetId: string, tab: WorkbookTab): Promise<string[][]>;

  /** Applies every cell update in a single batched call. */
  batchUpdateCells(spreadsheetId: string, tab: WorkbookTab, updates: CellUpdate[]): Promise<void>;

  /** Shares the spreadsheet as editor with `email` (Drive permissions). */
  shareEditor(spreadsheetId: string, email: string): Promise<void>;
}

export function columnLetterToIndex(col: string): number {
  let n = 0;
  for (const ch of col.toUpperCase()) {
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1; // 0-indexed
}

export function columnIndexToLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}
