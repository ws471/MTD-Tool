import type { sheets_v4 } from "googleapis";
import type { Cell, SheetsPort, SpreadsheetInfo } from "./sheets-client";
import {
  TABS,
  SUMMARY_LAYOUT,
  a1Tab,
  columnLetter,
  dropdownRange,
  headerRow,
  listsGrid,
  summaryGrid,
  type CellFormat,
  type TabSpec,
} from "./sheet-spec";

type Request = sheets_v4.Schema$Request;

/** What init-sheet found in the Sheet before changing anything. */
export interface ExistingState {
  info: SpreadsheetInfo;
  /** Row 1 as displayed, per existing tab title. */
  headers: Record<string, string[]>;
  /** Count of non-empty cells in column A below the header, per existing tab title. */
  dataRows: Record<string, number>;
}

export interface InitPlan {
  /** Reasons the run must not go ahead. When non-empty, nothing is written. */
  problems: string[];
  requests: Request[];
  clears: string[];
  values: { range: string; values: Cell[][] }[];
  report: { created: string[]; existing: string[]; deleted: string[]; seeded: string[] };
}

/** Tabs the kit may delete: the step 1 proof tab, and the blank default tab. */
const DISPOSABLE = ["_proof", "Sheet1"];

const HEADER_GREY = { red: 0.9, green: 0.9, blue: 0.9 };
const ENTRY_YELLOW = { red: 1, green: 0.95, blue: 0.8 };
const FORMULA_BLUE = { red: 0.85, green: 0.91, blue: 0.98 };

const NUMBER_FORMATS: Record<CellFormat, sheets_v4.Schema$NumberFormat> = {
  date: { type: "DATE", pattern: "yyyy-mm-dd" },
  money: { type: "NUMBER", pattern: "#,##0.00" },
  percent: { type: "PERCENT", pattern: "0%" },
  number: { type: "NUMBER", pattern: "0" },
  rate: { type: "NUMBER", pattern: "0.0000" },
};

function expectedHeaders(spec: TabSpec): string[] {
  if (spec.title === "Summary") return [];
  return spec.columns.map((c) => c.header);
}

function gridWidth(spec: TabSpec): number {
  if (spec.title === "Summary") return summaryGrid()[0]!.length;
  return spec.columns.length;
}

/**
 * Works out every change init-sheet will make. Pure: the same existing
 * state always gives the same plan, and running the plan twice leaves the
 * Sheet as running it once.
 *
 * It never deletes or overwrites data in a tab Will or the commit commands
 * fill. A tab that exists with different headers stops the run.
 */
export function planInit(existing: ExistingState): InitPlan {
  const plan: InitPlan = {
    problems: [],
    requests: [],
    clears: [],
    values: [],
    report: { created: [], existing: [], deleted: [], seeded: [] },
  };
  const byTitle = new Map(existing.info.sheets.map((s) => [s.title, s]));
  const usedIds = new Set(existing.info.sheets.map((s) => s.sheetId));
  const sheetIds = new Map<string, number>();

  // Check existing tabs before planning any write.
  for (const spec of TABS) {
    const found = byTitle.get(spec.title);
    if (!found || spec.kitOwned) continue;
    const have = (existing.headers[spec.title] ?? []).map((h) => String(h).trim());
    while (have.length > 0 && have[have.length - 1] === "") have.pop();
    const want = expectedHeaders(spec);
    const rows = existing.dataRows[spec.title] ?? 0;
    if (have.length === 0) {
      if (rows > 0) {
        plan.problems.push(`Tab ${spec.title} has ${rows} rows of data but no header row. Not touching it.`);
      }
      continue;
    }
    const same = have.length === want.length && have.every((h, i) => h === want[i]);
    if (!same) {
      plan.problems.push(
        `Tab ${spec.title} already exists with different headers. Found: ${have.join(" | ")}. Expected: ${want.join(" | ")}.`,
      );
    }
  }
  for (const title of DISPOSABLE) {
    if (title === "Sheet1" && byTitle.has(title)) {
      const used = (existing.dataRows[title] ?? 0) > 0 || (existing.headers[title] ?? []).some((h) => String(h).trim() !== "");
      if (used) plan.problems.push("Tab Sheet1 holds data, so it was left alone. Rename or clear it, then run init-sheet again.");
    }
  }
  if (plan.problems.length > 0) return plan;

  plan.requests.push({
    updateSpreadsheetProperties: {
      properties: { locale: "en_GB", timeZone: "Europe/London" },
      fields: "locale,timeZone",
    },
  });

  // Tabs: create the missing ones with ids chosen here, so one batch can format them too.
  let nextId = 1001;
  TABS.forEach((spec, index) => {
    const width = gridWidth(spec);
    const found = byTitle.get(spec.title);
    if (found) {
      sheetIds.set(spec.title, found.sheetId);
      plan.report.existing.push(spec.title);
      if (found.columnCount < width) {
        plan.requests.push({
          appendDimension: { sheetId: found.sheetId, dimension: "COLUMNS", length: width - found.columnCount },
        });
      }
    } else {
      while (usedIds.has(nextId)) nextId++;
      usedIds.add(nextId);
      sheetIds.set(spec.title, nextId);
      plan.report.created.push(spec.title);
      plan.requests.push({
        addSheet: {
          properties: {
            sheetId: nextId,
            title: spec.title,
            index,
            gridProperties: { rowCount: 1000, columnCount: Math.max(width, 8) },
          },
        },
      });
    }
  });

  for (const spec of TABS) {
    const sheetId = sheetIds.get(spec.title)!;
    const found = byTitle.get(spec.title);
    const protectedAlready = new Set(found?.protectedDescriptions ?? []);
    const protect = (description: string, range: sheets_v4.Schema$GridRange) => {
      if (protectedAlready.has(description)) return;
      plan.requests.push({ addProtectedRange: { protectedRange: { range, description, warningOnly: true } } });
    };

    if (spec.title === "Summary") {
      planSummary(plan, sheetId);
      protect("kit:Summary", { sheetId });
      continue;
    }

    plan.requests.push({
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
        fields: "gridProperties.frozenRowCount",
      },
    });

    spec.columns.forEach((column, i) => {
      const columnRange = { sheetId, startColumnIndex: i, endColumnIndex: i + 1 };
      const background = column.formula ? FORMULA_BLUE : column.entry ? ENTRY_YELLOW : HEADER_GREY;
      plan.requests.push({
        repeatCell: {
          range: { ...columnRange, startRowIndex: 0, endRowIndex: 1 },
          cell: {
            userEnteredFormat: { backgroundColor: background, textFormat: { bold: true }, wrapStrategy: "WRAP", verticalAlignment: "MIDDLE" },
            note: column.note ?? null,
          },
          fields: "userEnteredFormat(backgroundColor,textFormat.bold,wrapStrategy,verticalAlignment),note",
        },
      });
      plan.requests.push({
        updateDimensionProperties: {
          range: { sheetId, dimension: "COLUMNS", startIndex: i, endIndex: i + 1 },
          properties: { pixelSize: column.width ?? 110 },
          fields: "pixelSize",
        },
      });
      if (column.format) {
        plan.requests.push({
          repeatCell: {
            range: { ...columnRange, startRowIndex: 1 },
            cell: { userEnteredFormat: { numberFormat: NUMBER_FORMATS[column.format] } },
            fields: "userEnteredFormat.numberFormat",
          },
        });
      }
      if (column.dropdown) {
        plan.requests.push({
          setDataValidation: {
            range: { ...columnRange, startRowIndex: 1 },
            rule: {
              condition: { type: "ONE_OF_RANGE", values: [{ userEnteredValue: dropdownRange(column.dropdown) }] },
              showCustomUi: true,
              strict: false,
            },
          },
        });
      }
      if (column.checkbox) {
        plan.requests.push({
          setDataValidation: {
            range: { ...columnRange, startRowIndex: 1 },
            rule: { condition: { type: "BOOLEAN" }, strict: true },
          },
        });
      }
      if (column.formula) protect(`kit:${spec.title}:${column.header}`, columnRange);
    });
    if (spec.kitOwned) protect(`kit:${spec.title}`, { sheetId });

    // Values. Headers are always written: for a matching tab that is a no-op
    // for plain headers and restores any formula header that was overwritten.
    const tabRef = a1Tab(spec.title);
    if (spec.title === "Lists") {
      plan.clears.push(`${tabRef}!A:${columnLetter(spec.columns.length - 1)}`);
      plan.values.push({ range: `${tabRef}!A1`, values: listsGrid() });
      continue;
    }
    plan.values.push({ range: `${tabRef}!A1`, values: [headerRow(spec)] });
    if (spec.seed && (existing.dataRows[spec.title] ?? 0) === 0) {
      plan.values.push({ range: `${tabRef}!A2`, values: spec.seed });
      plan.report.seeded.push(spec.title);
    }
  }

  for (const title of DISPOSABLE) {
    const found = byTitle.get(title);
    if (found) {
      plan.requests.push({ deleteSheet: { sheetId: found.sheetId } });
      plan.report.deleted.push(title);
    }
  }
  return plan;
}

function planSummary(plan: InitPlan, sheetId: number): void {
  const grid = summaryGrid();
  const width = grid[0]!.length;
  const L = SUMMARY_LAYOUT;
  const bold = (row: number, background?: typeof HEADER_GREY): Request => ({
    repeatCell: {
      range: { sheetId, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: 0, endColumnIndex: width },
      cell: { userEnteredFormat: { textFormat: { bold: true }, ...(background ? { backgroundColor: background } : {}) } },
      fields: background ? "userEnteredFormat(textFormat.bold,backgroundColor)" : "userEnteredFormat.textFormat.bold",
    },
  });
  plan.requests.push(
    bold(L.expensesTitleRow),
    bold(L.expensesHeaderRow, HEADER_GREY),
    bold(L.totalRow),
    bold(L.incomeRow),
    bold(L.otherIncomeHeaderRow, HEADER_GREY),
    bold(L.capitalTitleRow),
    bold(L.capitalTitleRow + 1, HEADER_GREY),
    {
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 2, frozenColumnCount: 1 } },
        fields: "gridProperties(frozenRowCount,frozenColumnCount)",
      },
    },
    {
      updateDimensionProperties: {
        range: { sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: 1 },
        properties: { pixelSize: 330 },
        fields: "pixelSize",
      },
    },
    {
      // Money for every figure column from the first category row down.
      repeatCell: {
        range: { sheetId, startRowIndex: L.firstCategoryRow - 1, startColumnIndex: 2, endColumnIndex: width },
        cell: { userEnteredFormat: { numberFormat: NUMBER_FORMATS.money } },
        fields: "userEnteredFormat.numberFormat",
      },
    },
    {
      // The capital items list starts with a date in column A.
      repeatCell: {
        range: { sheetId, startRowIndex: L.capitalTitleRow + 1, startColumnIndex: 0, endColumnIndex: 1 },
        cell: { userEnteredFormat: { numberFormat: NUMBER_FORMATS.date, horizontalAlignment: "LEFT" } },
        fields: "userEnteredFormat(numberFormat,horizontalAlignment)",
      },
    },
  );
  plan.clears.push(`Summary!A:${columnLetter(width - 1)}`);
  plan.values.push({ range: "Summary!A1", values: grid });
}

/** Reads what init-sheet needs to know about the Sheet as it stands. */
export async function readExisting(port: SheetsPort): Promise<ExistingState> {
  const info = await port.getInfo();
  const titles = info.sheets.map((s) => s.title);
  const ranges = titles.flatMap((t) => [`${a1Tab(t)}!1:1`, `${a1Tab(t)}!A2:A`]);
  const got = await port.batchGet(ranges);
  const headers: Record<string, string[]> = {};
  const dataRows: Record<string, number> = {};
  titles.forEach((t, i) => {
    headers[t] = (got[i * 2]?.[0] ?? []).map((c) => String(c));
    dataRows[t] = (got[i * 2 + 1] ?? []).filter((row) => String(row[0] ?? "").trim() !== "").length;
  });
  return { info, headers, dataRows };
}

export async function runInit(port: SheetsPort, options: { dryRun?: boolean } = {}): Promise<InitPlan> {
  const plan = planInit(await readExisting(port));
  if (plan.problems.length > 0 || options.dryRun) return plan;
  await port.batchUpdate(plan.requests);
  await port.clearValues(plan.clears);
  await port.writeValues(plan.values);
  return plan;
}
