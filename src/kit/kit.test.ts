import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { sheets_v4 } from "googleapis";
import {
  CATEGORIES,
  LISTS,
  LIST_NAMES,
  SUMMARY_LAYOUT,
  TABS,
  a1Tab,
  colOf,
  columnLetter,
  dropdownRange,
  headerCell,
  headerRow,
  listsGrid,
  summaryCol,
  summaryGrid,
  tab,
} from "./sheet-spec";
import { planInit, readExisting, runInit, type ExistingState } from "./init-sheet";
import { checkSheet, isBlankRow, rowFromRecord } from "./check-sheet";
import { loadConfig, requireSheetConfig, saveConfig } from "./config";
import { spreadsheetIdFrom, withRateLimitRetry, type Cell, type Render, type SheetsPort, type SpreadsheetInfo } from "./sheets-client";

const BRIEF_TABS = [
  "Transactions", "Suppliers", "Invoices", "Other income", "Allowability", "Manual claims", "Gaps",
  "Questions", "Evidence", "Rules", "Categories", "Accounts", "Coverage", "Run log", "Summary",
];

function blankSheetState(): ExistingState {
  return {
    info: {
      title: "Tax Record Master",
      locale: "en_US",
      timeZone: "Etc/GMT",
      sheets: [
        { sheetId: 0, title: "Sheet1", rowCount: 1000, columnCount: 26, protectedDescriptions: [] },
        { sheetId: 77, title: "_proof", rowCount: 1000, columnCount: 26, protectedDescriptions: [] },
      ],
    },
    headers: { Sheet1: [], _proof: ["2026-12-08T21:53:56.380Z", "proof row", "12.34", "56.78", "69.12"] },
    dataRows: { Sheet1: 0, _proof: 0 },
  };
}

/** The state a finished init-sheet run leaves behind. */
function initialisedState(): ExistingState {
  const state: ExistingState = { info: { title: "T", locale: "en_GB", timeZone: "Europe/London", sheets: [] }, headers: {}, dataRows: {} };
  TABS.forEach((spec, i) => {
    const descriptions = spec.kitOwned
      ? [`kit:${spec.title}`]
      : spec.columns.filter((c) => c.formula).map((c) => `kit:${spec.title}:${c.header}`);
    state.info.sheets.push({ sheetId: 1001 + i, title: spec.title, rowCount: 1000, columnCount: 40, protectedDescriptions: descriptions });
    state.headers[spec.title] = spec.columns.map((c) => c.header);
    state.dataRows[spec.title] = spec.seed ? spec.seed.length : 0;
  });
  return state;
}

class FakePort implements SheetsPort {
  calls: string[] = [];
  constructor(
    private state: ExistingState,
    private transactionsRows: Cell[][] = [],
  ) {}
  async getInfo(): Promise<SpreadsheetInfo> {
    return this.state.info;
  }
  async batchGet(ranges: string[], _render?: Render): Promise<Cell[][][]> {
    this.calls.push(`get:${ranges.length}`);
    return ranges.map((range) => {
      if (range === "Transactions!A2:Y") return this.transactionsRows;
      const m = /^'?(.+?)'?!(1:1|A2:A)$/.exec(range);
      if (!m) return [];
      const title = m[1]!.replace(/''/g, "'");
      if (m[2] === "1:1") return [this.state.headers[title] ?? []];
      return Array.from({ length: this.state.dataRows[title] ?? 0 }, () => ["x"]);
    });
  }
  async batchUpdate(requests: sheets_v4.Schema$Request[]): Promise<void> {
    this.calls.push(`batchUpdate:${requests.length}`);
  }
  async writeValues(data: { range: string; values: Cell[][] }[]): Promise<number> {
    this.calls.push(`write:${data.length}`);
    return 0;
  }
  async clearValues(ranges: string[]): Promise<void> {
    this.calls.push(`clear:${ranges.join(",")}`);
  }
}

describe("sheet spec", () => {
  it("has every tab the brief lists, plus Lists for the dropdown options", () => {
    expect(TABS.map((t) => t.title)).toEqual([...BRIEF_TABS, "Lists"]);
  });

  it("has unique headers within each tab", () => {
    for (const spec of TABS) {
      const headers = spec.columns.map((c) => c.header);
      expect(new Set(headers).size, spec.title).toBe(headers.length);
    }
  });

  it("uses no em or en dashes anywhere it writes to the Sheet", () => {
    const written = JSON.stringify([
      TABS.map((t) => [t.title, t.columns.map((c) => [c.header, c.note]), t.seed]),
      listsGrid(),
      summaryGrid(),
    ]);
    expect(written).not.toMatch(/[\u2013\u2014]/);
  });

  it("keeps the five supplier marks exactly as the brief words them", () => {
    expect(LISTS.Marks).toEqual(["Business", "Personal", "Mixed", "Don't know", "Business, check allowable"]);
  });

  it("points every dropdown at a real list column or the Categories tab", () => {
    for (const spec of TABS) {
      for (const c of spec.columns) {
        if (!c.dropdown) continue;
        const range = dropdownRange(c.dropdown);
        if (c.dropdown === "categories") expect(range).toBe("=Categories!$A$2:$A$200");
        else expect(range).toBe(`=Lists!$${columnLetter(LIST_NAMES.indexOf(c.dropdown))}$2:$${columnLetter(LIST_NAMES.indexOf(c.dropdown))}$100`);
      }
    }
    expect(listsGrid()[0]).toEqual(LIST_NAMES);
    expect(listsGrid()[5]![LIST_NAMES.indexOf("Marks")]).toBe("Business, check allowable");
  });

  it("lists the fourteen SA103F expense boxes 17 to 30 in order", () => {
    expect(CATEGORIES.map((c) => c[1])).toEqual([17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
    expect(new Set(CATEGORIES.map((c) => c[0])).size).toBe(14);
  });

  it("letters columns past Z", () => {
    expect([0, 25, 26, 28, 51, 52].map(columnLetter)).toEqual(["A", "Z", "AA", "AC", "AZ", "BA"]);
    expect(colOf(tab("Transactions"), "Counted amount")).toBe("AC");
  });

  it("quotes tab names that need it in A1 references", () => {
    expect(a1Tab("Transactions")).toBe("Transactions");
    expect(a1Tab("Other income")).toBe("'Other income'");
    expect(a1Tab("Run log")).toBe("'Run log'");
  });

  it("writes formula columns as a header-cell array formula that returns a true blank for empty rows", () => {
    const tx = tab("Transactions");
    const cell = (h: string) => headerCell(tx, tx.columns.find((c) => c.header === h)!);
    expect(cell("Supplier")).toBe("Supplier");
    expect(cell("Tax year")).toBe(
      '={"Tax year";ARRAYFORMULA(IF(B2:B="",,IF(MONTH(B2:B-5)>=4,YEAR(B2:B-5)&"-"&RIGHT(YEAR(B2:B-5)+1,2),(YEAR(B2:B-5)-1)&"-"&RIGHT(YEAR(B2:B-5),2))))}',
    );
    expect(cell("Quarter")).toBe('={"Quarter";ARRAYFORMULA(IF(B2:B="",,"Q"&(MOD(ROUNDUP(MONTH(B2:B-5)/3,0)+2,4)+1)))}');
    expect(cell("SA103 box")).toBe('={"SA103 box";ARRAYFORMULA(IF(B2:B="",,IFERROR(VLOOKUP(P2:P,Categories!$A$2:$B,2,FALSE),)))}');
    expect(cell("Counted amount")).toBe(
      '={"Counted amount";ARRAYFORMULA(IF(B2:B="",,IF(((M2:M="payment")+(M2:M="refund"))*(O2:O="business")*(W2:W=TRUE)>0,' +
        'G2:G*IF(T2:T="allowable",1,IF(T2:T="part allowable",U2:U,0)),0)))}',
    );
  });

  it("puts every formula column after the columns the kit and Will write", () => {
    for (const spec of TABS) {
      const firstFormula = spec.columns.findIndex((c) => c.formula);
      if (firstFormula < 0) continue;
      expect(spec.columns.slice(firstFormula).every((c) => c.formula), spec.title).toBe(true);
    }
    expect(colOf(tab("Transactions"), "Decided by")).toBe("Y");
  });

  it("builds a rectangular Summary whose totals need a confirmed, counted amount", () => {
    const grid = summaryGrid();
    expect(new Set(grid.map((r) => r.length))).toEqual(new Set([12]));
    const L = SUMMARY_LAYOUT;
    expect(grid[L.expensesHeaderRow - 1]!.slice(0, 7)).toEqual([
      "Expense type", "SA103 box", "2025-26 Q1", "2025-26 Q2", "2025-26 Q3", "2025-26 Q4", "2025-26 total",
    ]);
    const firstRow = grid[L.firstCategoryRow - 1]!;
    expect(firstRow[0]).toBe("=Categories!A2");
    expect(firstRow[2]).toBe(
      '=SUMIFS(Transactions!$AC$2:$AC,Transactions!$P$2:$P,$A3,Transactions!$Z$2:$Z,"2025-26",Transactions!$AA$2:$AA,"Q1")' +
        "+SUMIFS('Manual claims'!$N$2:$N,'Manual claims'!$C$2:$C,$A3,'Manual claims'!$K$2:$K,\"2025-26\",'Manual claims'!$L$2:$L,\"Q1\")",
    );
    expect(firstRow[6]).toBe("=SUM(C3:F3)");
    expect(summaryCol(1, 0)).toBe("H");
    expect(grid[L.totalRow - 1]![2]).toBe(`=SUM(C3:C${L.totalRow - 1})`);
    expect(grid[L.incomeRow - 1]![7]).toBe(
      '=-SUMIFS(Transactions!$G$2:$G,Transactions!$M$2:$M,"income",Transactions!$O$2:$O,"business",Transactions!$Z$2:$Z,"2026-27",Transactions!$AA$2:$AA,"Q1")',
    );
    expect(grid[L.capitalTitleRow + 1]![0]).toContain('Transactions!T2:T="capital item"');
  });
});

describe("planInit", () => {
  it("builds every tab on a blank Sheet and removes Sheet1 and the proof tab", () => {
    const plan = planInit(blankSheetState());
    expect(plan.problems).toEqual([]);
    expect(plan.report.created).toEqual(TABS.map((t) => t.title));
    expect(plan.report.deleted).toEqual(["_proof", "Sheet1"]);
    expect(plan.report.seeded).toEqual(["Categories", "Accounts"]);

    const added = plan.requests.filter((r) => r.addSheet).map((r) => r.addSheet!.properties!);
    expect(new Set(added.map((p) => p.sheetId)).size).toBe(TABS.length);
    expect(added.find((p) => p.title === "Transactions")!.gridProperties!.columnCount).toBe(29);
    // Tabs are added before the old ones are deleted, so the Sheet is never left with no tabs.
    const firstDelete = plan.requests.findIndex((r) => r.deleteSheet);
    const lastAdd = plan.requests.map((r) => Boolean(r.addSheet)).lastIndexOf(true);
    expect(firstDelete).toBeGreaterThan(lastAdd);

    expect(plan.requests[0]!.updateSpreadsheetProperties!.properties).toEqual({ locale: "en_GB", timeZone: "Europe/London" });
    expect(plan.values.find((v) => v.range === "Transactions!A1")!.values).toEqual([headerRow(tab("Transactions"))]);
    expect(plan.values.find((v) => v.range === "Categories!A2")!.values).toHaveLength(14);
    expect(plan.values.find((v) => v.range === "Lists!A1")!.values).toEqual(listsGrid());
    expect(plan.clears).toEqual(["Summary!A:L", "Lists!A:N"]);
  });

  it("gives every dropdown, checkbox and formula column its validation and protection", () => {
    const plan = planInit(blankSheetState());
    const specDropdowns = TABS.flatMap((t) => t.columns.filter((c) => c.dropdown)).length;
    const specCheckboxes = TABS.flatMap((t) => t.columns.filter((c) => c.checkbox)).length;
    const validations = plan.requests.filter((r) => r.setDataValidation).map((r) => r.setDataValidation!);
    expect(validations.filter((v) => v.rule!.condition!.type === "ONE_OF_RANGE")).toHaveLength(specDropdowns);
    expect(validations.filter((v) => v.rule!.condition!.type === "BOOLEAN")).toHaveLength(specCheckboxes);
    // Validation starts at row 2 and runs to the end of the tab.
    expect(validations.every((v) => v.range!.startRowIndex === 1 && v.range!.endRowIndex === undefined)).toBe(true);

    const protectedNames = plan.requests.filter((r) => r.addProtectedRange).map((r) => r.addProtectedRange!.protectedRange!);
    expect(protectedNames.every((p) => p.warningOnly === true)).toBe(true);
    expect(protectedNames.map((p) => p.description)).toEqual(
      expect.arrayContaining(["kit:Transactions:Counted amount", "kit:Manual claims:Tax year", "kit:Summary", "kit:Lists"]),
    );
  });

  it("is idempotent: a second run adds no tab, deletes nothing, reseeds nothing and adds no protection", () => {
    const plan = planInit(initialisedState());
    expect(plan.problems).toEqual([]);
    expect(plan.report.created).toEqual([]);
    expect(plan.report.deleted).toEqual([]);
    expect(plan.report.seeded).toEqual([]);
    expect(plan.requests.some((r) => r.addSheet || r.deleteSheet || r.addProtectedRange || r.appendDimension)).toBe(false);
    // Only the two kit-owned grids are ever cleared.
    expect(plan.clears).toEqual(["Summary!A:L", "Lists!A:N"]);
    // Below the header, only kit-owned grids are written.
    expect(plan.values.filter((v) => !v.range.endsWith("!A1"))).toEqual([]);
  });

  it("widens an existing tab that has too few columns", () => {
    const state = initialisedState();
    state.info.sheets.find((s) => s.title === "Transactions")!.columnCount = 26;
    const plan = planInit(state);
    expect(plan.requests.find((r) => r.appendDimension)!.appendDimension).toMatchObject({ dimension: "COLUMNS", length: 3 });
  });

  it("stops, and plans no write, when an existing tab has different headers", () => {
    const state = initialisedState();
    state.headers.Suppliers = ["Supplier", "Something else"];
    const plan = planInit(state);
    expect(plan.problems).toHaveLength(1);
    expect(plan.problems[0]).toContain("Tab Suppliers already exists with different headers");
    expect(plan.requests).toEqual([]);
    expect(plan.values).toEqual([]);
    expect(plan.clears).toEqual([]);
  });

  it("leaves a Sheet1 that holds data alone and says so", () => {
    const state = blankSheetState();
    state.headers.Sheet1 = ["My notes"];
    const plan = planInit(state);
    expect(plan.problems[0]).toContain("Tab Sheet1 holds data");
    expect(plan.requests).toEqual([]);
  });

  it("never clears or reseeds a tab that already holds rows", () => {
    const state = initialisedState();
    state.dataRows.Transactions = 250;
    state.dataRows.Categories = 15;
    const plan = planInit(state);
    expect(plan.problems).toEqual([]);
    expect(plan.clears.some((c) => c.startsWith("Transactions") || c.startsWith("Categories"))).toBe(false);
    expect(plan.values.some((v) => v.range === "Categories!A2")).toBe(false);
  });
});

describe("runInit", () => {
  it("reads the Sheet, then applies structure, clears and values in that order", async () => {
    const port = new FakePort(blankSheetState());
    const plan = await runInit(port);
    expect(port.calls).toEqual([
      "get:4",
      `batchUpdate:${plan.requests.length}`,
      "clear:Summary!A:L,Lists!A:N",
      `write:${plan.values.length}`,
    ]);
  });

  it("writes nothing on a dry run or when the plan has problems", async () => {
    const dry = new FakePort(blankSheetState());
    await runInit(dry, { dryRun: true });
    expect(dry.calls).toEqual(["get:4"]);

    const state = initialisedState();
    state.headers.Rules = ["Wrong"];
    const blocked = new FakePort(state);
    const plan = await runInit(blocked);
    expect(plan.problems).toHaveLength(1);
    expect(blocked.calls).toEqual([`get:${TABS.length * 2}`]);
  });

  it("counts data rows from column A and reads headers from row 1", async () => {
    const state = initialisedState();
    state.dataRows.Transactions = 3;
    const existing = await readExisting(new FakePort(state));
    expect(existing.dataRows.Transactions).toBe(3);
    expect(existing.headers["Other income"]).toEqual(tab("Other income").columns.map((c) => c.header));
  });
});

describe("check-sheet", () => {
  it("refuses to write probe rows when Transactions already holds rows", async () => {
    const port = new FakePort(initialisedState(), [["TX-1", "2025-05-01"]]);
    const results = await checkSheet(port);
    expect(results).toHaveLength(1);
    expect(results[0]!.pass).toBe(false);
    expect(port.calls.some((c) => c.startsWith("write") || c.startsWith("clear"))).toBe(false);
  });

  it("treats rows holding only unticked checkboxes as blank", () => {
    const tx = tab("Transactions");
    const untouched: Cell[] = Array.from({ length: 23 }, (_, i) => (i === 22 ? false : ""));
    expect(isBlankRow(tx, untouched)).toBe(true);
    expect(isBlankRow(tx, untouched.map((c, i) => (i === 22 ? true : c)))).toBe(false);
    expect(isBlankRow(tx, untouched.map((c, i) => (i === 0 ? "TX-1" : c)))).toBe(false);
    // FALSE in a column that is not a checkbox is content.
    expect(isBlankRow(tx, [false])).toBe(false);
  });

  it("builds a row in column order that stops before the formula columns and rejects unknown headers", () => {
    const tx = tab("Transactions");
    const row = rowFromRecord(tx, { ID: "A1", Date: "2025-04-06", "GBP amount": 12.5, Confirmed: true });
    expect(row).toHaveLength(25);
    expect([row[0], row[1], row[6], row[22], row[24]]).toEqual(["A1", "2025-04-06", 12.5, true, ""]);
    expect(() => rowFromRecord(tx, { "Tax year": "2025-26" })).toThrow("is a formula");
    expect(() => rowFromRecord(tx, { Vendor: "x" })).toThrow("no column Vendor");
  });
});

describe("config and client helpers", () => {
  it("saves and reloads paths under FINANCE_TOOL_HOME, merging patches", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "finance-tool-"));
    const env = { FINANCE_TOOL_HOME: home };
    expect(loadConfig(env)).toEqual({});
    saveConfig({ spreadsheetId: "abc" }, env);
    saveConfig({ statementsDir: home }, env);
    expect(loadConfig(env)).toEqual({ spreadsheetId: "abc", statementsDir: home });
  });

  it("demands a Sheet and an existing key file before any Sheet command runs", () => {
    expect(() => requireSheetConfig({})).toThrow("not configured");
    expect(() => requireSheetConfig({ spreadsheetId: "abc", serviceAccountKeyPath: "Z:/missing/key.json" })).toThrow("not found");
  });

  it("takes a spreadsheet ID from a URL or as given", () => {
    expect(spreadsheetIdFrom("https://docs.google.com/spreadsheets/d/1fjlXs_Ep-9/edit?usp=sharing")).toBe("1fjlXs_Ep-9");
    expect(spreadsheetIdFrom("1fjlXs_Ep-9")).toBe("1fjlXs_Ep-9");
  });

  it("retries a rate-limited call and rethrows anything else at once", async () => {
    let attempts = 0;
    const waits: number[] = [];
    const result = await withRateLimitRetry(
      async () => {
        attempts++;
        if (attempts < 3) throw { code: 429 };
        return "ok";
      },
      async (ms) => void waits.push(ms),
    );
    expect([result, attempts, waits]).toEqual(["ok", 3, [2000, 4000]]);
    await expect(withRateLimitRetry(async () => Promise.reject({ code: 403 }))).rejects.toEqual({ code: 403 });
  });
});
