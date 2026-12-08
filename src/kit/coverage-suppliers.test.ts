import { describe, it, expect } from "vitest";
import type { Cell, SheetsPort, SpreadsheetInfo } from "./sheets-client";
import { parseStarlingCsv, type ParsedStatement } from "./statements/starling";
import { buildCoverageReport, compareOverlaps, coverageGrid, formatCoverageReport, monthsOfTaxYear, segmentsFor, writeCoverage } from "./coverage";
import { buildSupplierGroups, descriptorOf, nextUnnamed, readRecords, supplierRows, validateNaming, writeSuppliers, type NamingStore, type SheetRecord } from "./suppliers";
import { CATEGORIES, tab } from "./sheet-spec";
import { rowFromRecord } from "./rows";

/** Every tab as a grid of cells in memory, addressed the way the kit addresses the Sheet. */
class GridPort implements SheetsPort {
  tabs = new Map<string, Map<number, Cell[]>>();
  cleared: string[] = [];
  private static parse(range: string) {
    const m = /^'?([^'!]+)'?!([A-Z]+)(\d+)(?::([A-Z]+)(\d+)?)?$/.exec(range);
    if (!m) throw new Error(`Range not understood: ${range}`);
    const col = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    return { title: m[1]!, c0: col(m[2]!), r0: Number(m[3]), c1: m[4] ? col(m[4]) : null, r1: m[5] ? Number(m[5]) : null };
  }
  grid(title: string) {
    if (!this.tabs.has(title)) this.tabs.set(title, new Map());
    return this.tabs.get(title)!;
  }
  set(title: string, row: number, cells: Cell[]) {
    this.grid(title).set(row, cells);
  }
  async getInfo(): Promise<SpreadsheetInfo> {
    return { title: "T", locale: "en_GB", timeZone: "Europe/London", sheets: [] };
  }
  async batchGet(ranges: string[]): Promise<Cell[][][]> {
    return ranges.map((range) => {
      const p = GridPort.parse(range);
      const g = this.grid(p.title);
      const last = p.r1 ?? Math.max(1, ...g.keys());
      const out: Cell[][] = [];
      for (let r = p.r0; r <= last; r++) out.push((g.get(r) ?? []).slice(p.c0, p.c1 === null ? undefined : p.c1 + 1));
      return out;
    });
  }
  async batchUpdate(): Promise<void> {}
  async writeValues(data: { range: string; values: Cell[][] }[]): Promise<number> {
    for (const d of data) {
      const p = GridPort.parse(d.range);
      const g = this.grid(p.title);
      d.values.forEach((cells, i) => {
        const row = [...(g.get(p.r0 + i) ?? [])];
        cells.forEach((cell, j) => (row[p.c0 + j] = cell));
        for (let k = 0; k < row.length; k++) row[k] ??= "";
        g.set(p.r0 + i, row);
      });
    }
    return 0;
  }
  async clearValues(ranges: string[]): Promise<void> {
    this.cleared.push(...ranges);
    for (const range of ranges) this.grid(GridPort.parse(range).title).clear();
  }
}

/** A Starling export of the given lines: [dd/mm/yyyy, counter party, amount]. Balances run on from the opening balance. */
function statement(file: string, opening: number, lines: [string, string, number][]): ParsedStatement {
  let balance = opening;
  const body = lines.map(([date, party, amount]) => {
    balance = Math.round((balance + amount) * 100) / 100;
    return `${date},${party},${party.toUpperCase()},CARD,${amount.toFixed(2)},${balance.toFixed(2)},GENERAL,`;
  });
  return parseStarlingCsv(file, ["Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP),Spending Category,Notes", ...body].join("\n") + "\n");
}

const ACCOUNTS = ["Starling", "Barclaycard"];

describe("coverage", () => {
  it("lists a tax year's months from April to March", () => {
    const months = monthsOfTaxYear("2025-26");
    expect(months).toHaveLength(12);
    expect([months[0], months[8], months[9], months[11]]).toEqual(["2025-04", "2025-12", "2026-01", "2026-03"]);
  });

  it("marks months covered, missing and not yet started", () => {
    const s = statement("a.csv", 100, [["06/04/2025", "Adobe", -10], ["20/06/2025", "Adobe", -10]]);
    expect(s.reconciliation.reconciles).toBe(true);
    const grid = coverageGrid([s], ACCOUNTS, ["2025-26"], "2025-08-15");
    const cell = (month: string, account: string) => grid.months.find((m) => m.month === month)!.cells[ACCOUNTS.indexOf(account)];
    expect(cell("2025-04", "Starling")).toBe("covered");
    expect(cell("2025-05", "Starling")).toBe("covered");
    expect(cell("2025-06", "Starling")).toBe("covered");
    expect(cell("2025-07", "Starling")).toBe("missing");
    expect(cell("2025-08", "Starling")).toBe("missing");
    expect(cell("2025-09", "Starling")).toBe("");
    expect(cell("2025-04", "Barclaycard")).toBe("missing");
  });

  it("joins statements that overlap, and marks a break inside a month as part covered", () => {
    const a = statement("a.csv", 100, [["06/04/2025", "Adobe", -10], ["10/05/2025", "Adobe", -10]]);
    const b = statement("b.csv", 90, [["10/05/2025", "Adobe", -10], ["02/06/2025", "Adobe", -10]]);
    // c opens on 55, not the 70 b closed on: something happened in between that no statement shows.
    const c = statement("c.csv", 55, [["25/06/2025", "Adobe", -10]]);
    expect(segmentsFor([a, b, c])).toEqual([
      { first: "2025-04-06", last: "2025-06-02", closingPence: 7000 },
      { first: "2025-06-25", last: "2025-06-25", closingPence: 4500 },
    ]);
    const grid = coverageGrid([a, b, c], ["Starling"], ["2025-26"], "2025-06-30");
    expect(grid.months.slice(0, 3).map((m) => m.cells[0])).toEqual(["covered", "covered", "part"]);
  });

  it("joins statements across a quiet gap when the later one opens on the earlier closing balance", () => {
    const a = statement("a.csv", 100, [["06/04/2025", "Adobe", -10]]);
    const b = statement("b.csv", 90, [["03/07/2025", "Adobe", -10]]);
    expect(segmentsFor([a, b])).toHaveLength(1);
    const grid = coverageGrid([a, b], ["Starling"], ["2025-26"], "2025-07-31");
    expect(grid.months.slice(0, 4).map((m) => m.cells[0])).toEqual(["covered", "covered", "covered", "covered"]);
  });

  it("gives a statement that fails reconciliation no coverage", () => {
    const good = statement("good.csv", 100, [["06/04/2025", "Adobe", -10]]);
    const bad = parseStarlingCsv(
      "bad.csv",
      "Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP)\n06/05/2025,Adobe,ADOBE,CARD,-10.00,90.00\n07/05/2025,Adobe,ADOBE,CARD,-10.00,70.00\n",
    );
    expect(bad.reconciliation.reconciles).toBe(false);
    const report = buildCoverageReport([good, bad], ["2025-26"], "2025-05-31");
    expect(report.rejected).toEqual(["bad.csv"]);
    expect(report.grid.months[1]!.cells[0]).toBe("missing");
    expect(report.missing).toContainEqual({ account: "Starling", month: "2025-05" });
  });

  it("finds no mismatch when overlapping exports agree, counting identical same-day lines", () => {
    const shared: [string, string, number][] = [["02/05/2025", "Pret", -4.75], ["02/05/2025", "Pret", -4.75], ["03/05/2025", "Adobe", -10]];
    const a = statement("a.csv", 100, [["06/04/2025", "Adobe", -10], ...shared, ["20/05/2025", "Adobe", -10]]);
    const b = statement("b.csv", 90, [["01/05/2025", "Tesco", -1], ...shared, ["20/06/2025", "Adobe", -10]]);
    const { overlaps, mismatches } = compareOverlaps([a, b]);
    expect(overlaps).toEqual([{ account: "Starling", fileA: "a.csv", fileB: "b.csv", from: "2025-05-01", to: "2025-05-20", sharedDays: 2 }]);
    expect(mismatches).toEqual([]);
  });

  it("reports a line that one overlapping export has and the other lacks", () => {
    const a = statement("a.csv", 100, [["06/04/2025", "Adobe", -10], ["02/05/2025", "Pret", -4.75], ["02/05/2025", "Pret", -4.75], ["20/05/2025", "Adobe", -10]]);
    const b = statement("b.csv", 90, [["01/05/2025", "Tesco", -1], ["02/05/2025", "Pret", -4.75], ["20/06/2025", "Adobe", -10]]);
    const { mismatches } = compareOverlaps([a, b]);
    expect(mismatches).toEqual([{ account: "Starling", fileA: "a.csv", fileB: "b.csv", date: "2025-05-02", line: "Pret | PRET | CARD | -4.75", countA: 2, countB: 1 }]);
    const text = formatCoverageReport(buildCoverageReport([a, b], ["2025-26"], "2025-06-30")).join("\n");
    expect(text).toContain("Lines that do not agree between overlapping exports: 1");
    expect(text).toContain("2 in a.csv, 1 in b.csv");
  });

  it("rewrites the Coverage tab with months as text and one status per account", async () => {
    const port = new GridPort();
    port.set("Coverage", 2, ["stale"]);
    const s = statement("a.csv", 100, [["06/04/2025", "Adobe", -10]]);
    const report = buildCoverageReport([s], ["2025-26"], "2025-05-20");
    await writeCoverage(port, report);
    expect(port.cleared).toEqual(["Coverage!A2:G"]);
    const g = port.grid("Coverage");
    expect(g.size).toBe(12);
    expect(g.get(2)).toEqual(["'2025-04", "covered", "missing", "missing", "missing", "missing", "missing"]);
    expect(g.get(3)).toEqual(["'2025-05", "missing", "missing", "missing", "missing", "missing", "missing"]);
    expect(g.get(4)).toEqual(["'2025-06", "", "", "", "", "", ""]);
  });
});

// ---------------------------------------------------------------------------

const TX = tab("Transactions");
const tx = (row: number, description: string, amount: number, role: string, account = "Starling", supplier = ""): SheetRecord =>
  ({ _row: row, ID: `STA-${row}`, Description: description, "GBP amount": amount, Role: role, Account: account, Supplier: supplier }) as SheetRecord;

const SAMPLE: SheetRecord[] = [
  tx(2, "Adobe | ADOBE *CREATIVE CLOUD", 56.98, "payment"),
  tx(3, "ADOBE | ADOBE *CC 4471", 56.98, "payment", "Barclaycard"),
  tx(4, "Screwfix | SCREWFIX DIRECT", 31.99, "payment"),
  tx(5, "Screwfix | SCREWFIX DIRECT REFUND", -31.99, "refund"),
  tx(6, "Screwfix | SCREWFIX DIRECT", 12.5, "payment"),
  tx(7, "Barclaycard | BARCLAYCARD 4929", 412.3, "funding only"),
  tx(8, "Wise | WISE PAYOUT 8812", -2400, "money in"),
  tx(9, "Pret A Manger", 4.75, "payment"),
];

const NAMING: NamingStore = {
  adobe: { name: "Adobe", suggestedMark: "Business", suggestedType: CATEGORIES[0]![0], basis: "recognised" },
  screwfix: { name: "Screwfix", suggestedMark: "Mixed", suggestedType: "", basis: "recognised" },
  "pret a manger": { name: "Pret A Manger", suggestedMark: "Personal", suggestedType: "", basis: "recognised" },
};

describe("supplier list", () => {
  it("takes the supplier text from before the reference", () => {
    expect(descriptorOf("Adobe | ADOBE *CREATIVE CLOUD")).toBe("Adobe");
    expect(descriptorOf("Pret A Manger")).toBe("Pret A Manger");
  });

  it("groups spending by descriptor, nets refunds, and leaves out funding and money in", () => {
    const { groups, excluded } = buildSupplierGroups(SAMPLE);
    expect(excluded).toEqual({ "funding only": 1, "money in": 1 });
    expect(groups.map((g) => [g.key, g.charges, g.totalPence])).toEqual([
      ["adobe", 2, 11396],
      ["screwfix", 3, 1250],
      ["pret a manger", 1, 475],
    ]);
    expect(groups[0]).toMatchObject({ descriptors: ["Adobe", "ADOBE"], accounts: ["Starling", "Barclaycard"], rows: [2, 3] });
    // Every spending row is in exactly one group.
    expect(groups.reduce((n, g) => n + g.charges, 0)).toBe(SAMPLE.length - 2);
  });

  it("hands the session only the groups with no name yet, largest first", () => {
    const { groups } = buildSupplierGroups(SAMPLE);
    expect(nextUnnamed(groups, { adobe: NAMING.adobe! }, 1)).toEqual([{ key: "screwfix", descriptors: ["Screwfix"], charges: 3, total: 12.5, accounts: ["Starling"] }]);
    expect(nextUnnamed(groups, NAMING, 40)).toEqual([]);
  });

  it("accepts a good batch of names and rejects a bad one whole", () => {
    const { groups } = buildSupplierGroups(SAMPLE);
    const good = [{ key: "adobe", name: " Adobe ", suggestedMark: "Business, check allowable", suggestedType: CATEGORIES[0]![0], basis: "recognised" }];
    expect(validateNaming(good, groups)).toEqual({ problems: [], entries: [{ key: "adobe", name: "Adobe", suggestedMark: "Business, check allowable", suggestedType: CATEGORIES[0]![0], basis: "recognised" }] });

    const bad = [
      ...good,
      { key: "nobody", name: "X", suggestedMark: "Business", suggestedType: "", basis: "unknown" },
      { key: "screwfix", name: "", suggestedMark: "Maybe", suggestedType: "Not a type", basis: "guess" },
      { key: "adobe", name: "Adobe — again", suggestedMark: "Business", suggestedType: "", basis: "unknown" },
    ];
    const result = validateNaming(bad, groups);
    expect(result.entries).toEqual([]);
    expect(result.problems).toHaveLength(7);
    expect(result.problems.join("\n")).toMatch(/no supplier group has this key[\s\S]*name is missing[\s\S]*not one of the five marks[\s\S]*not on the Categories tab[\s\S]*basis must be[\s\S]*appears twice[\s\S]*dash/);
    expect(validateNaming({}, groups).problems).toEqual(["The batch is not a list"]);
  });

  it("merges groups given the same name into one supplier", () => {
    const { groups } = buildSupplierGroups([...SAMPLE, tx(10, "Adobe Systems | ADOBE ACROPRO", 19.97, "payment")]);
    const { rows, unnamed } = supplierRows(groups, { ...NAMING, "adobe systems": NAMING.adobe! });
    expect(unnamed).toEqual([]);
    expect(rows.map((r) => [r.name, r.charges, r.totalPence])).toEqual([["Adobe", 3, 13393], ["Screwfix", 3, 1250], ["Pret A Manger", 1, 475]]);
    expect(rows[0]!.descriptors).toEqual(["Adobe", "ADOBE", "Adobe Systems"]);
    expect(supplierRows(groups, NAMING).unnamed.map((g) => g.key)).toEqual(["adobe systems"]);
  });

  it("writes the supplier list and names the payments, leaving Will's entries alone", async () => {
    const port = new GridPort();
    const S = tab("Suppliers");
    // Will has already marked Screwfix on row 2, and a supplier with no charges this run sits on row 3.
    port.set("Suppliers", 2, rowFromRecord(S, { Supplier: "Screwfix", Charges: 1, Total: 31.99, Mark: "Business", "Expense type": CATEGORIES[1]![0], Note: "van racking" }));
    port.set("Suppliers", 3, rowFromRecord(S, { Supplier: "Old Supplier", Charges: 2, Total: 9, Mark: "Personal" }));
    for (const t of SAMPLE) port.set("Transactions", t._row, rowFromRecord(TX, { ID: t.ID!, Description: t.Description!, "GBP amount": t["GBP amount"]!, Role: t.Role!, Account: t.Account! }));

    const transactions = await readRecords(port, TX);
    expect(transactions.map((t) => t._row)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    const { rows } = supplierRows(buildSupplierGroups(transactions).groups, NAMING);
    const result = await writeSuppliers(port, rows, transactions);
    expect(result).toEqual({ updated: 1, added: 2, transactionsNamed: 6 });

    const sup = await readRecords(port, S);
    expect(sup.map((r) => [r._row, r.Supplier, r.Charges, r.Total, r["Suggested mark"], r.Mark, r.Note])).toEqual([
      [2, "Screwfix", 3, 12.5, "Mixed", "Business", "van racking"],
      [3, "Old Supplier", 2, 9, "", "Personal", ""],
      [4, "Adobe", 2, 113.96, "Business", "", ""],
      [5, "Pret A Manger", 1, 4.75, "Personal", "", ""],
    ]);
    expect(sup[0]!["Expense type"]).toBe(CATEGORIES[1]![0]);
    expect(sup[2]!["Descriptors seen"]).toBe("Adobe, ADOBE");
    expect(sup[2]!.Accounts).toBe("Starling, Barclaycard");

    const named = await readRecords(port, TX);
    expect(named.map((t) => t.Supplier)).toEqual(["Adobe", "Adobe", "Screwfix", "Screwfix", "Screwfix", "", "", "Pret A Manger"]);
    // Nothing but the Supplier column changed on Transactions.
    expect(named.map((t) => [t.ID, t.Description, t["GBP amount"], t.Role])).toEqual(transactions.map((t) => [t.ID, t.Description, t["GBP amount"], t.Role]));

    // A second run changes nothing and adds nothing.
    const again = await writeSuppliers(port, rows, named);
    expect(again).toEqual({ updated: 3, added: 0, transactionsNamed: 0 });
    expect(await readRecords(port, S)).toEqual(sup);
  });
});
