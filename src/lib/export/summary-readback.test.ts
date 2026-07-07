import { describe, it, expect } from "vitest";
import { parseSummaryTab } from "./summary-readback";

/**
 * The in-memory workbook fake stores formula strings rather than
 * evaluating them, so this exercises the parser's LAYOUT logic against a
 * hand-built grid of already-computed values — exactly the shape a real
 * Google Sheet returns on readback. The live-formula path is proven end
 * to end by scripts/milestone6-checks.ts.
 */
const COMPUTED_SUMMARY: string[][] = [
  ["Summary, calculated live from transactions and revenue"],
  ["Business expenses only, excluding suppressed duplicates (dup_primary = FALSE)."],
  [],
  ["Allowable expenses by SA103 box", "2025-26", "2026-27"],
  ["12  Other direct costs", "148.8", "12.8"],
  ["14  Car, van and travel", "0", "71.4"],
  ["16  Other business expenses", "136", "39.5"],
  ["Box 25  Total allowable expenses", "284.8", "123.7"],
  [],
  ["Trade income and expenses by MTD quarter"],
  ["", "2025-26 income", "2025-26 expenses", "", "2026-27 income", "2026-27 expenses"],
  ["Q1", "4,250", "118", "", "0", "23.5"], // comma-formatted, to test num() cleaning
  ["Q2", "3800", "148.8", "", "0", "0"],
  ["Q3", "0", "0", "", "5150", "77.79"],
  ["Q4", "0", "18", "", "0", "16"],
  ["Year total", "8050", "284.8", "", "5150", "117.29"],
  [],
  ["Trade profit (income minus Box 25)", "7765.2", "5032.71"],
];

describe("parseSummaryTab", () => {
  const parsed = parseSummaryTab(COMPUTED_SUMMARY);

  it("identifies both seeded tax years", () => {
    expect(parsed.years).toEqual(["2025-26", "2026-27"]);
  });

  it("maps annual expenses by box per year", () => {
    expect(parsed.expensesByBox["2025-26"]).toEqual({ "12": 148.8, "14": 0, "16": 136 });
    expect(parsed.expensesByBox["2026-27"]).toEqual({ "12": 12.8, "14": 71.4, "16": 39.5 });
  });

  it("reads the Box 25 total per year", () => {
    expect(parsed.totalExpenses["2025-26"]).toBe(284.8);
    expect(parsed.totalExpenses["2026-27"]).toBe(123.7);
  });

  it("reads quarterly income and expenses per year, cleaning comma formatting", () => {
    expect(parsed.quarterIncome["2025-26"]!.Q1).toBe(4250);
    expect(parsed.quarterExpense["2025-26"]!.Q1).toBe(118);
    expect(parsed.quarterIncome["2026-27"]!.Q3).toBe(5150);
    expect(parsed.quarterExpense["2026-27"]!.Q3).toBe(77.79);
  });

  it("reads year-total income and trade profit per year", () => {
    expect(parsed.yearIncome["2025-26"]).toBe(8050);
    expect(parsed.yearIncome["2026-27"]).toBe(5150);
    expect(parsed.tradeProfit["2025-26"]).toBe(7765.2);
    expect(parsed.tradeProfit["2026-27"]).toBe(5032.71);
  });
});
