import type { MtdQuarter } from "@/lib/tax/engine";

/**
 * Reads the workbook's summary tab back as computed values and parses its
 * (code-controlled, seedSummaryTab-defined) layout into structured
 * numbers, so the app's own figures can be diffed against the sheet's own
 * live formula results to the penny (section 5.1 / 12.6). Parsing is by
 * section marker, not fixed row offset, so a layout tweak in
 * seedSummaryTab that keeps the same headings won't silently break it.
 *
 * Note: the in-memory workbook fake does not evaluate formulas (it stores
 * formula strings), so this parser is only meaningful against a real
 * Google Sheet's readback. Its layout-parsing logic is unit-tested
 * against a hand-built computed grid; the live-formula path is proven by
 * scripts/milestone6-checks.ts.
 */
export interface ParsedSummary {
  years: string[];
  expensesByBox: Record<string, Record<string, number>>; // year -> box -> value
  totalExpenses: Record<string, number>; // year -> Box 25 total
  quarterIncome: Record<string, Record<MtdQuarter, number>>; // year -> quarter -> value
  quarterExpense: Record<string, Record<MtdQuarter, number>>;
  yearIncome: Record<string, number>; // year -> year-total self-employment income
  tradeProfit: Record<string, number>; // year -> trade profit
}

/** Parses a possibly-formatted cell value ("4,250.00", "£59", "") to a number. */
function num(cell: string | undefined): number {
  if (!cell) return 0;
  const cleaned = cell.replace(/[£$,\s]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

/** Leading box number from a "12  Other direct costs" label. */
function boxNumberOf(label: string): string | null {
  const m = /^(\d+)\s{2,}/.exec(label.trim());
  return m ? m[1]! : null;
}

const QUARTERS: MtdQuarter[] = ["Q1", "Q2", "Q3", "Q4"];

export function parseSummaryTab(grid: string[][]): ParsedSummary {
  const result: ParsedSummary = {
    years: [],
    expensesByBox: {},
    totalExpenses: {},
    quarterIncome: {},
    quarterExpense: {},
    yearIncome: {},
    tradeProfit: {},
  };

  const rowStarts = (i: number, text: string) => (grid[i]?.[0] ?? "").trim().startsWith(text);

  // --- Allowable expenses by SA103 box ---
  const boxHeader = grid.findIndex((_, i) => rowStarts(i, "Allowable expenses by SA103 box"));
  if (boxHeader !== -1) {
    // header row: ["Allowable expenses by SA103 box", y1, y2]
    const y1 = grid[boxHeader]![1]!;
    const y2 = grid[boxHeader]![2]!;
    result.years = [y1, y2];
    result.expensesByBox[y1] = {};
    result.expensesByBox[y2] = {};

    for (let i = boxHeader + 1; i < grid.length; i++) {
      const label = grid[i]?.[0] ?? "";
      if (label.startsWith("Box 25")) {
        result.totalExpenses[y1] = num(grid[i]![1]);
        result.totalExpenses[y2] = num(grid[i]![2]);
        break;
      }
      const box = boxNumberOf(label);
      if (box) {
        result.expensesByBox[y1]![box] = num(grid[i]![1]);
        result.expensesByBox[y2]![box] = num(grid[i]![2]);
      }
    }
  }

  // --- Trade income and expenses by MTD quarter ---
  // sub-header: ["", "{y1} income", "{y1} expenses", "", "{y2} income", "{y2} expenses"]
  const qSub = grid.findIndex((row) => (row[1] ?? "").endsWith("income") && (row[2] ?? "").endsWith("expenses"));
  if (qSub !== -1 && result.years.length === 2) {
    const [y1, y2] = result.years;
    result.quarterIncome[y1!] = {} as Record<MtdQuarter, number>;
    result.quarterIncome[y2!] = {} as Record<MtdQuarter, number>;
    result.quarterExpense[y1!] = {} as Record<MtdQuarter, number>;
    result.quarterExpense[y2!] = {} as Record<MtdQuarter, number>;

    for (const q of QUARTERS) {
      const row = grid.find((r) => (r[0] ?? "").trim() === q);
      if (!row) continue;
      result.quarterIncome[y1!]![q] = num(row[1]); // y1 income
      result.quarterExpense[y1!]![q] = num(row[2]); // y1 expenses
      result.quarterIncome[y2!]![q] = num(row[4]); // y2 income
      result.quarterExpense[y2!]![q] = num(row[5]); // y2 expenses
    }

    const yearTotal = grid.find((r) => (r[0] ?? "").trim() === "Year total");
    if (yearTotal) {
      result.yearIncome[y1!] = num(yearTotal[1]); // y1 income total
      result.yearIncome[y2!] = num(yearTotal[4]); // y2 income total
    }
  }

  // --- Trade profit row: [label, y1 profit, y2 profit] ---
  const profit = grid.find((r) => (r[0] ?? "").startsWith("Trade profit"));
  if (profit && result.years.length === 2) {
    result.tradeProfit[result.years[0]!] = num(profit[1]);
    result.tradeProfit[result.years[1]!] = num(profit[2]);
  }

  return result;
}
