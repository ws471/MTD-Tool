import { google, sheets_v4 } from "googleapis";
import type { JWT, OAuth2Client } from "google-auth-library";
import type { WorkbookTab } from "./types";
import type { CellUpdate, WorkbookStore } from "./store";
import { taxYearFormula, mtdQuarterFormula } from "./schema";

/**
 * Tabs whose last two columns are the tax_year / mtd_quarter live
 * formulas (section 5.1), keyed by the column letter holding the date.
 * After appending literal values, appendRows overwrites just those two
 * cells per new row with the real Excel formula (schema.ts), so the
 * workbook keeps recalculating if a user edits a date by hand — matching
 * the canonical workbook's own behaviour (hard rule 3).
 */
const FORMULA_TABS: Partial<Record<WorkbookTab, { dateCol: string; taxYearCol: string; mtdQuarterCol: string }>> = {
  transactions: { dateCol: "B", taxYearCol: "Q", mtdQuarterCol: "R" },
  revenue: { dateCol: "B", taxYearCol: "J", mtdQuarterCol: "K" },
};

/**
 * Real WorkbookStore backed by the Google Sheets and Drive APIs. Not
 * exercised in the offline build phase (no live credentials) — see
 * DECISIONS.md "Open items for the credentialed phase". Every method
 * issues a single batched API call regardless of row/cell count (hard
 * rule 5), with the one deliberate exception noted on appendRows.
 */
export class GoogleSheetsWorkbookStore implements WorkbookStore {
  private sheets: sheets_v4.Sheets;
  private drive: ReturnType<typeof google.drive>;

  constructor(auth: JWT | OAuth2Client) {
    this.sheets = google.sheets({ version: "v4", auth });
    this.drive = google.drive({ version: "v3", auth });
  }

  async createSpreadsheet(title: string): Promise<string> {
    const res = await this.sheets.spreadsheets.create({
      requestBody: { properties: { title } },
    });
    const id = res.data.spreadsheetId;
    if (!id) throw new Error("Sheets API did not return a spreadsheetId");
    return id;
  }

  async ensureTabs(spreadsheetId: string, tabs: WorkbookTab[]): Promise<void> {
    const meta = await this.sheets.spreadsheets.get({ spreadsheetId });
    const existing = new Set((meta.data.sheets ?? []).map((s) => s.properties?.title));
    const missing = tabs.filter((t) => !existing.has(t));

    const requests: sheets_v4.Schema$Request[] = missing.map((title) => ({
      addSheet: { properties: { title } },
    }));

    // The default "Sheet1" created with every new spreadsheet isn't one of
    // ours — delete it, but only once we know at least one other sheet
    // will exist (a spreadsheet can never have zero sheets).
    const defaultSheet = (meta.data.sheets ?? []).find(
      (s) => s.properties?.title === "Sheet1" && !tabs.includes("Sheet1" as WorkbookTab),
    );
    if (defaultSheet && (missing.length > 0 || existing.size > 1)) {
      requests.push({ deleteSheet: { sheetId: defaultSheet.properties?.sheetId ?? undefined } });
    }

    if (requests.length > 0) {
      await this.sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: { requests },
      });
    }
  }

  async writeHeaderRow(spreadsheetId: string, tab: WorkbookTab, headers: string[]): Promise<void> {
    await this.sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${tab}!A1`,
      valueInputOption: "RAW",
      requestBody: { values: [headers] },
    });
  }

  /**
   * Appends `rows` in one values.append call. For transactions/revenue,
   * follows with exactly one more batched call to write the live tax_year
   * / mtd_quarter formulas over the newly appended rows only.
   */
  async appendRows(spreadsheetId: string, tab: WorkbookTab, rows: string[][]): Promise<void> {
    if (rows.length === 0) return;

    const appendRes = await this.sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `${tab}!A1`,
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: rows },
    });

    const formulaCfg = FORMULA_TABS[tab];
    if (!formulaCfg) return;

    const updatedRange = appendRes.data.updates?.updatedRange;
    const startRow = parseStartRow(updatedRange);
    if (startRow === null) return;

    const data: sheets_v4.Schema$ValueRange[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = startRow + i;
      data.push({
        range: `${tab}!${formulaCfg.taxYearCol}${row}`,
        values: [[taxYearFormula(row, formulaCfg.dateCol)]],
      });
      data.push({
        range: `${tab}!${formulaCfg.mtdQuarterCol}${row}`,
        values: [[mtdQuarterFormula(row, formulaCfg.dateCol)]],
      });
    }
    await this.sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: { valueInputOption: "USER_ENTERED", data },
    });
  }

  async readTab(spreadsheetId: string, tab: WorkbookTab): Promise<string[][]> {
    const res = await this.sheets.spreadsheets.values.get({
      spreadsheetId,
      range: tab,
    });
    return (res.data.values ?? []) as string[][];
  }

  async batchUpdateCells(spreadsheetId: string, tab: WorkbookTab, updates: CellUpdate[]): Promise<void> {
    if (updates.length === 0) return;
    const data: sheets_v4.Schema$ValueRange[] = updates.map((u) => ({
      range: `${tab}!${u.col}${u.row}`,
      values: [[u.value]],
    }));
    await this.sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: { valueInputOption: "USER_ENTERED", data },
    });
  }

  async shareEditor(spreadsheetId: string, email: string): Promise<void> {
    await this.drive.permissions.create({
      fileId: spreadsheetId,
      sendNotificationEmail: false,
      requestBody: { type: "user", role: "writer", emailAddress: email },
    });
  }
}

/** Extracts the first data row number from an A1 updatedRange like "transactions!A5:R7". */
function parseStartRow(updatedRange: string | null | undefined): number | null {
  if (!updatedRange) return null;
  const match = /![A-Z]+(\d+):/.exec(updatedRange);
  return match?.[1] ? Number(match[1]) : null;
}
