import { randomUUID } from "node:crypto";
import type { WorkbookTab } from "./types";
import { columnLetterToIndex, type CellUpdate, type WorkbookStore } from "./store";

/**
 * In-memory fake of WorkbookStore, used for every offline test. Callers
 * (src/lib/workbook/rows.ts) always pass literal computed values, never
 * formula strings, so this store is a plain grid with no formula
 * evaluation — it behaves exactly like reading computed values back from
 * a real spreadsheet (the Sheets API's default valueRenderOption).
 *
 * The real GoogleSheetsWorkbookStore additionally writes live Excel
 * formulas into the tax_year/mtd_quarter cells after appending literal
 * values, so the canonical workbook's self-recalculating behaviour is
 * preserved for a user who edits a date by hand in Google Sheets. That is
 * an implementation detail private to the real store; this fake has no
 * equivalent because there is no live formula engine to preserve.
 */
export class InMemoryWorkbookStore implements WorkbookStore {
  private sheets = new Map<string, Map<WorkbookTab, string[][]>>();
  private shares = new Map<string, string[]>();
  private titles = new Map<string, string>();

  async createSpreadsheet(title: string): Promise<string> {
    const id = `mem_${randomUUID()}`;
    this.sheets.set(id, new Map());
    this.titles.set(id, title);
    return id;
  }

  async ensureTabs(spreadsheetId: string, tabs: WorkbookTab[]): Promise<void> {
    const wb = this.requireSheet(spreadsheetId);
    for (const tab of tabs) {
      if (!wb.has(tab)) wb.set(tab, []);
    }
  }

  async writeHeaderRow(spreadsheetId: string, tab: WorkbookTab, headers: string[]): Promise<void> {
    const grid = this.requireTab(spreadsheetId, tab);
    grid[0] = [...headers];
  }

  async appendRows(spreadsheetId: string, tab: WorkbookTab, rows: string[][]): Promise<void> {
    const grid = this.requireTab(spreadsheetId, tab);
    for (const row of rows) {
      grid.push([...row]);
    }
  }

  async readTab(spreadsheetId: string, tab: WorkbookTab): Promise<string[][]> {
    const grid = this.requireTab(spreadsheetId, tab);
    return grid.map((row) => [...row]);
  }

  async batchUpdateCells(spreadsheetId: string, tab: WorkbookTab, updates: CellUpdate[]): Promise<void> {
    const grid = this.requireTab(spreadsheetId, tab);
    for (const u of updates) {
      const rowIdx = u.row - 1;
      const colIdx = columnLetterToIndex(u.col);
      while (grid.length <= rowIdx) grid.push([]);
      const row = grid[rowIdx]!;
      while (row.length <= colIdx) row.push("");
      row[colIdx] = u.value;
    }
  }

  async shareEditor(spreadsheetId: string, email: string): Promise<void> {
    const list = this.shares.get(spreadsheetId) ?? [];
    list.push(email);
    this.shares.set(spreadsheetId, list);
  }

  /** Test helper: which emails a spreadsheet has been shared with. */
  sharedWith(spreadsheetId: string): string[] {
    return this.shares.get(spreadsheetId) ?? [];
  }

  /** Test helper: the title the spreadsheet was created with. */
  titleOf(spreadsheetId: string): string | undefined {
    return this.titles.get(spreadsheetId);
  }

  /** Test helper: how many spreadsheets exist in this store. */
  spreadsheetCount(): number {
    return this.sheets.size;
  }

  private requireSheet(spreadsheetId: string): Map<WorkbookTab, string[][]> {
    const wb = this.sheets.get(spreadsheetId);
    if (!wb) throw new Error(`Unknown spreadsheet: ${spreadsheetId}`);
    return wb;
  }

  private requireTab(spreadsheetId: string, tab: WorkbookTab): string[][] {
    const wb = this.requireSheet(spreadsheetId);
    const grid = wb.get(tab);
    if (!grid) throw new Error(`Unknown tab "${tab}" on spreadsheet ${spreadsheetId}`);
    return grid;
  }
}
