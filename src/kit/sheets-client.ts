import { readFileSync } from "node:fs";
import { google, type sheets_v4 } from "googleapis";

export type Render = "FORMATTED_VALUE" | "UNFORMATTED_VALUE" | "FORMULA";
export type Cell = string | number | boolean;

export interface SheetInfo {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
  protectedDescriptions: string[];
}

export interface SpreadsheetInfo {
  title: string;
  locale: string;
  timeZone: string;
  sheets: SheetInfo[];
}

/** The few Sheets calls the kit makes. Tests supply a fake. */
export interface SheetsPort {
  getInfo(): Promise<SpreadsheetInfo>;
  batchGet(ranges: string[], render?: Render): Promise<Cell[][][]>;
  batchUpdate(requests: sheets_v4.Schema$Request[]): Promise<void>;
  writeValues(data: { range: string; values: Cell[][] }[]): Promise<number>;
  clearValues(ranges: string[]): Promise<void>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Retries a Sheets call on 429 with exponential backoff (2s to 32s). The
 * write quota is per minute per user, and the client's own retry backs off
 * too briefly to clear a per-minute window. Any other error rethrows.
 */
export async function withRateLimitRetry<T>(fn: () => Promise<T>, wait = sleep): Promise<T> {
  const delays = [2000, 4000, 8000, 16000, 32000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const status = (err as { status?: number; code?: number })?.status ?? (err as { code?: number })?.code;
      if (status !== 429 || attempt >= delays.length) throw err;
      await wait(delays[attempt]!);
    }
  }
}

/** Accepts a bare spreadsheet ID or any docs.google.com spreadsheet URL. */
export function spreadsheetIdFrom(arg: string): string {
  const m = arg.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  return m?.[1] ?? arg;
}

export class GoogleSheetsPort implements SheetsPort {
  private sheets: sheets_v4.Sheets;

  /** Reads the service account key from disk. The key is never logged. */
  constructor(
    private spreadsheetId: string,
    keyPath: string,
  ) {
    const key = JSON.parse(readFileSync(keyPath, "utf8")) as { client_email: string; private_key: string };
    const auth = new google.auth.JWT({
      email: key.client_email,
      key: key.private_key,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    this.sheets = google.sheets({ version: "v4", auth });
  }

  async getInfo(): Promise<SpreadsheetInfo> {
    const res = await withRateLimitRetry(() =>
      this.sheets.spreadsheets.get({
        spreadsheetId: this.spreadsheetId,
        fields:
          "properties(title,locale,timeZone),sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)),protectedRanges(description))",
      }),
    );
    return {
      title: res.data.properties?.title ?? "",
      locale: res.data.properties?.locale ?? "",
      timeZone: res.data.properties?.timeZone ?? "",
      sheets: (res.data.sheets ?? []).map((s) => ({
        sheetId: s.properties?.sheetId ?? 0,
        title: s.properties?.title ?? "",
        rowCount: s.properties?.gridProperties?.rowCount ?? 0,
        columnCount: s.properties?.gridProperties?.columnCount ?? 0,
        protectedDescriptions: (s.protectedRanges ?? []).map((p) => p.description ?? ""),
      })),
    };
  }

  async batchGet(ranges: string[], render: Render = "FORMATTED_VALUE"): Promise<Cell[][][]> {
    if (ranges.length === 0) return [];
    const res = await withRateLimitRetry(() =>
      this.sheets.spreadsheets.values.batchGet({
        spreadsheetId: this.spreadsheetId,
        ranges,
        valueRenderOption: render,
      }),
    );
    return (res.data.valueRanges ?? []).map((v) => (v.values ?? []) as Cell[][]);
  }

  async batchUpdate(requests: sheets_v4.Schema$Request[]): Promise<void> {
    if (requests.length === 0) return;
    await withRateLimitRetry(() =>
      this.sheets.spreadsheets.batchUpdate({ spreadsheetId: this.spreadsheetId, requestBody: { requests } }),
    );
  }

  async writeValues(data: { range: string; values: Cell[][] }[]): Promise<number> {
    if (data.length === 0) return 0;
    const res = await withRateLimitRetry(() =>
      this.sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: this.spreadsheetId,
        requestBody: { valueInputOption: "USER_ENTERED", data },
      }),
    );
    return res.data.totalUpdatedCells ?? 0;
  }

  async clearValues(ranges: string[]): Promise<void> {
    if (ranges.length === 0) return;
    await withRateLimitRetry(() =>
      this.sheets.spreadsheets.values.batchClear({ spreadsheetId: this.spreadsheetId, requestBody: { ranges } }),
    );
  }
}
