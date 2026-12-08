import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { sheets_v4 } from "googleapis";
import { isStarlingCsv, parseStarlingCsv } from "./statements/starling";
import { commitTransactions, newRunId, recordsFromStatement, validateRecord } from "./transactions";
import { formatImportReport, importStarling, planStarlingImport, type StatementFile } from "./import-statements";
import { lastUsedRow } from "./rows";
import { tab } from "./sheet-spec";
import type { Cell, Render, SheetsPort, SpreadsheetInfo } from "./sheets-client";

const FIXTURES = path.resolve(__dirname, "../../fixtures");
const fixture = (name: string): StatementFile => ({
  name,
  content: readFileSync(path.join(FIXTURES, "statements", name), "utf8"),
});
const NOW = new Date("2026-12-08T22:30:00Z");

/** Holds the Transactions and Run log tabs in memory, addressed by sheet row number. */
class MemoryPort implements SheetsPort {
  transactions = new Map<number, Cell[]>();
  runLog = new Map<number, Cell[]>();
  requests: sheets_v4.Schema$Request[] = [];
  writes: string[] = [];
  constructor(public rowCount = 1000) {}

  async getInfo(): Promise<SpreadsheetInfo> {
    return {
      title: "T",
      locale: "en_GB",
      timeZone: "Europe/London",
      sheets: [
        { sheetId: 1, title: "Transactions", rowCount: this.rowCount, columnCount: 29, protectedDescriptions: [] },
        { sheetId: 2, title: "Run log", rowCount: 1000, columnCount: 9, protectedDescriptions: [] },
      ],
    };
  }
  private rowsOf(store: Map<number, Cell[]>, pad: Cell[]): Cell[][] {
    const last = Math.max(1, ...store.keys());
    const out: Cell[][] = [];
    for (let r = 2; r <= last; r++) out.push(store.get(r) ?? pad);
    return out;
  }
  async batchGet(ranges: string[], _render?: Render): Promise<Cell[][][]> {
    return ranges.map((range) => {
      if (range.startsWith("Transactions!A2:")) {
        // Like the live Sheet: every row down to the end of the tab reads FALSE in the checkbox column.
        const blank: Cell[] = Array.from({ length: 23 }, (_, i) => (i === 22 ? false : ""));
        const rows = this.rowsOf(this.transactions, blank);
        while (rows.length < this.rowCount - 1) rows.push(blank);
        return rows;
      }
      if (range.startsWith("'Run log'!A2:")) return this.rowsOf(this.runLog, []);
      return [];
    });
  }
  async batchUpdate(requests: sheets_v4.Schema$Request[]): Promise<void> {
    this.requests.push(...requests);
    for (const r of requests) if (r.appendDimension?.dimension === "ROWS") this.rowCount += r.appendDimension.length ?? 0;
  }
  async writeValues(data: { range: string; values: Cell[][] }[]): Promise<number> {
    for (const d of data) {
      this.writes.push(d.range);
      const m = /^('Run log'|Transactions)!A(\d+)/.exec(d.range);
      if (!m) continue;
      const store = m[1] === "Transactions" ? this.transactions : this.runLog;
      d.values.forEach((row, i) => store.set(Number(m[2]) + i, row));
    }
    return 0;
  }
  async clearValues(): Promise<void> {}
}

describe("parseStarlingCsv", () => {
  it("recognises a Starling export by its header row", () => {
    expect(isStarlingCsv(fixture("starling-real-format.csv").content)).toBe(true);
    expect(isStarlingCsv(String.fromCharCode(0xfeff) + fixture("starling-real-format.csv").content)).toBe(true);
    expect(isStarlingCsv(readFileSync(path.join(FIXTURES, "csv", "amex-like.csv"), "utf8"))).toBe(false);
  });

  it("parses every line, in file order, with file line numbers and exact pence", () => {
    const s = parseStarlingCsv("starling-real-format.csv", fixture("starling-real-format.csv").content);
    expect(s.lines).toHaveLength(8);
    expect(s.unreadable).toEqual([]);
    expect(s.lines[0]).toEqual({
      line: 2, date: "2025-04-01", counterParty: "Wise", reference: "WISE PAYOUT 8812", type: "FASTER PAYMENT", amountPence: 240000, balancePence: 365000,
    });
    expect(s.lines[7]).toMatchObject({ line: 9, date: "2025-04-14", counterParty: "Smith, Jones & Co", amountPence: -12000 });
    expect([s.firstDate, s.lastDate]).toEqual(["2025-04-01", "2025-04-14"]);
  });

  it("reconciles opening balance plus movement to the closing balance", () => {
    const r = parseStarlingCsv("f.csv", fixture("starling-real-format.csv").content).reconciliation;
    expect(r).toEqual({ lines: 8, openingPence: 125000, closingPence: 305122, movementPence: 180122, breaks: [], reconciles: true });
    expect(r.openingPence! + r.movementPence).toBe(r.closingPence);
  });

  it("keeps two identical charges on the same day as two lines", () => {
    const s = parseStarlingCsv("f.csv", fixture("starling-real-format.csv").content);
    const pret = s.lines.filter((l) => l.counterParty === "Pret A Manger");
    expect(pret.map((l) => [l.line, l.date, l.amountPence])).toEqual([[3, "2025-04-02", -475], [4, "2025-04-02", -475]]);
  });

  it("fails reconciliation, naming the file line, when a running balance does not follow", () => {
    const s = parseStarlingCsv("f.csv", fixture("starling-broken-balance.csv").content);
    expect(s.reconciliation.reconciles).toBe(false);
    expect(s.reconciliation.breaks).toEqual([4]);
  });

  it("does not accept a statement with a line it cannot read", () => {
    const content = fixture("starling-overlap.csv").content.replace("03/04/2025", "sometime");
    const s = parseStarlingCsv("f.csv", content);
    expect(s.unreadable).toEqual([{ line: 4, reason: 'date not readable: "sometime"' }]);
    expect(s.lines).toHaveLength(2);
    expect(s.reconciliation.reconciles).toBe(false);
  });

  it("refuses a file that is not a Starling export", () => {
    expect(() => parseStarlingCsv("x.csv", "Date,Description,Amount\n01/04/2025,A,1.00\n")).toThrow("not a Starling CSV export");
  });
});

describe("recordsFromStatement", () => {
  const statement = parseStarlingCsv("2025/starling-apr.csv", fixture("starling-real-format.csv").content);
  const records = recordsFromStatement(statement, "run-x");

  it("makes one valid record per statement line, traceable to its file and line", () => {
    expect(records).toHaveLength(8);
    expect(records.flatMap(validateRecord)).toEqual([]);
    expect(records[3]).toMatchObject({
      Date: "2025-04-03", Description: "Adobe | ADOBE *CREATIVE CLOUD", Amount: 56.98, Currency: "GBP", "GBP amount": 56.98,
      Account: "Starling", "Statement file": "2025/starling-apr.csv", "Statement line": 5, Role: "payment", "Run ID": "run-x",
    });
  });

  it("signs money out positive and money in negative, and gives money in a provisional role", () => {
    expect(records[0]).toMatchObject({ Amount: -2400, Role: "money in" });
    expect(records[6]).toMatchObject({ Description: "Screwfix | SCREWFIX DIRECT REFUND", Amount: -31.99, Role: "money in" });
    expect(records[5]).toMatchObject({ Amount: 31.99, Role: "payment" });
  });

  it("gives two identical charges two different IDs", () => {
    expect(records[1]!.ID).not.toBe(records[2]!.ID);
    expect(new Set(records.map((r) => r.ID)).size).toBe(8);
    expect(String(records[1]!.ID)).toMatch(/^STA-[0-9a-f]{10}$/);
  });

  it("gives the same line the same ID when it appears in an overlapping export", () => {
    const overlap = recordsFromStatement(parseStarlingCsv("other.csv", fixture("starling-overlap.csv").content), "run-y");
    expect(overlap.map((r) => r.ID)).toEqual([records[1]!.ID, records[2]!.ID, records[3]!.ID]);
  });
});

describe("validateRecord", () => {
  const good = recordsFromStatement(parseStarlingCsv("f.csv", fixture("starling-overlap.csv").content), "run-x")[0]!;
  it("names each fault", () => {
    expect(validateRecord(good)).toEqual([]);
    expect(validateRecord({ ...good, Date: "02/04/2025" })).toEqual(["Date is not yyyy-mm-dd: 02/04/2025"]);
    expect(validateRecord({ ...good, Amount: "4.75" })).toEqual(["Amount is not a number"]);
    expect(validateRecord({ ...good, Role: "spend" })).toEqual(["Role is not one of the listed roles: spend"]);
    expect(validateRecord({ ...good, "Statement file": "" })).toEqual(["Statement file is missing"]);
  });
});

describe("commitTransactions", () => {
  const records = () => recordsFromStatement(parseStarlingCsv("f.csv", fixture("starling-real-format.csv").content), "run-x");

  it("writes to an explicit range from row 2 on an empty tab, stopping before the formula columns", async () => {
    const port = new MemoryPort();
    const result = await commitTransactions(port, records());
    expect(result).toEqual({ problems: [], written: 8, alreadyPresent: 0, rows: { first: 2, last: 9 } });
    expect(port.writes).toEqual(["Transactions!A2:Y9"]);
    expect(port.transactions.get(2)).toHaveLength(25);
  });

  it("adds nothing when the same statement is committed again", async () => {
    const port = new MemoryPort();
    await commitTransactions(port, records());
    const again = await commitTransactions(port, records());
    expect(again).toEqual({ problems: [], written: 0, alreadyPresent: 8, rows: null });
    expect(port.writes).toHaveLength(1);
  });

  it("appends below the last used row and never rewrites an existing row", async () => {
    const port = new MemoryPort();
    await commitTransactions(port, records().slice(0, 3));
    const edited = [...port.transactions.get(3)!];
    edited[14] = "business"; // Will's decision in the Scope column
    port.transactions.set(3, edited);
    const result = await commitTransactions(port, records());
    expect(result).toMatchObject({ written: 5, alreadyPresent: 3, rows: { first: 5, last: 9 } });
    expect(port.transactions.get(3)![14]).toBe("business");
  });

  it("writes nothing at all if any record is invalid or an ID repeats", async () => {
    const port = new MemoryPort();
    const bad = records();
    bad[4] = { ...bad[4]!, Date: "" };
    bad[6] = { ...bad[6]!, ID: bad[5]!.ID! };
    const result = await commitTransactions(port, bad);
    expect(result.written).toBe(0);
    expect(result.problems).toHaveLength(2);
    expect(result.problems[0]).toContain("Record 5");
    expect(result.problems[0]).toContain("Date is missing");
    expect(result.problems[1]).toContain("appears twice in this batch");
    expect(port.writes).toEqual([]);
  });

  it("reports the rows a dry run would write without writing them", async () => {
    const port = new MemoryPort();
    const result = await commitTransactions(port, records(), { dryRun: true });
    expect(result).toEqual({ problems: [], written: 0, alreadyPresent: 0, rows: { first: 2, last: 9 } });
    expect(port.writes).toEqual([]);
  });

  it("grows the tab before writing past its last row", async () => {
    const port = new MemoryPort(6);
    const result = await commitTransactions(port, records());
    expect(result.rows).toEqual({ first: 2, last: 9 });
    expect(port.requests[0]!.appendDimension).toMatchObject({ dimension: "ROWS", length: 203 });
    expect(port.writes).toContain("Transactions!A2:Y9");
  });

  it("finds the last used row despite the checkbox column reading FALSE on every row", () => {
    const blank: Cell[] = Array.from({ length: 23 }, (_, i) => (i === 22 ? false : ""));
    expect(lastUsedRow(tab("Transactions"), [blank, blank])).toBe(1);
    expect(lastUsedRow(tab("Transactions"), [["STA-1"], blank, ["STA-2"], blank])).toBe(4);
  });
});

describe("importStarling", () => {
  const files = () => [fixture("starling-real-format.csv"), fixture("starling-overlap.csv"), fixture("starling-broken-balance.csv"), { name: "amex.csv", content: "Date,Description,Amount\n01/04/2025,X,1.00\n" }];

  it("commits accepted statements once, rejects the one that fails reconciliation and leaves other accounts alone", async () => {
    const port = new MemoryPort();
    const report = await importStarling(port, files(), { now: NOW });
    expect(report.accepted.map((s) => s.file)).toEqual(["starling-real-format.csv", "starling-overlap.csv"]);
    expect(report.rejected.map((s) => s.file)).toEqual(["starling-broken-balance.csv"]);
    expect(report.ignored).toEqual(["amex.csv"]);
    // 8 + 3 accepted lines, of which 3 are the same payments seen in both exports.
    expect(report.overlapping).toBe(3);
    expect(report.records).toHaveLength(8);
    expect(report.commit).toMatchObject({ written: 8, alreadyPresent: 0, rows: { first: 2, last: 9 } });
    // No line of the rejected statement reached the Sheet.
    expect([...port.transactions.values()].some((row) => String(row[10]).includes("broken"))).toBe(false);
  });

  it("counts reconcile: lines read equals rows written plus overlaps plus rejected", async () => {
    const port = new MemoryPort();
    const report = await importStarling(port, files(), { now: NOW });
    const log = port.runLog.get(2)!;
    expect(log.slice(0, 8)).toEqual(["run-20261208-223000", "2026-12-08T22:30:00.000Z", "import-statements starling", "", 15, 8, 4, "part"]);
    expect(log[4]).toBe(report.commit!.written + report.overlapping + (log[6] as number));
  });

  it("is safe to run twice: the second run writes no rows and logs that", async () => {
    const port = new MemoryPort();
    await importStarling(port, [fixture("starling-real-format.csv")], { now: NOW });
    const second = await importStarling(port, [fixture("starling-real-format.csv")], { now: new Date("2026-12-08T22:31:00Z") });
    expect(second.commit).toMatchObject({ written: 0, alreadyPresent: 8 });
    expect(port.transactions.size).toBe(8);
    expect(port.runLog.get(3)!.slice(5, 8)).toEqual([0, 0, "ok"]);
  });

  it("writes nothing on a dry run, not even a run log row", async () => {
    const port = new MemoryPort();
    const report = await importStarling(port, files(), { dryRun: true, now: NOW });
    expect(port.writes).toEqual([]);
    expect(formatImportReport(report, true)).toEqual([
      "Run run-20261208-223000 (dry run, nothing written)",
      "ACCEPTED  starling-real-format.csv: 8 lines, 2025-04-01 to 2025-04-14, opening 1250.00 + movement 1801.22 = closing 3051.22",
      "ACCEPTED  starling-overlap.csv: 3 lines, 2025-04-02 to 2025-04-03, opening 3650.00 + movement -66.48 = closing 3583.52",
      "REJECTED  starling-broken-balance.csv: 4 lines, 2025-04-01 to 2025-04-04, opening 1250.00 + movement 2318.27 = closing 3480.00",
      "          running balance breaks at file lines: 4",
      "Not Starling exports, left alone (1): amex.csv",
      "Lines in accepted statements: 11. Overlapping lines seen twice: 3. Records to commit: 8.",
      "Rows written: 0. Already on the Sheet: 0. Sheet rows 2 to 9 would be written.",
    ]);
  });

  it("plans nothing from a folder with no Starling exports", () => {
    const plan = planStarlingImport([], newRunId(NOW));
    expect([plan.accepted, plan.rejected, plan.records]).toEqual([[], [], []]);
  });
});
