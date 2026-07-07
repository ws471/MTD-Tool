import { describe, it, expect } from "vitest";
import { computePeriodFigures, expensesByBoxForYear, incomeForYear } from "./figures";
import { SA103_BOXES_SEED } from "@/lib/workbook/schema";
import { canonicalTransactions, canonicalRevenue } from "./canonical-ledger.fixture";

/**
 * The canonical 13 transactions + 5 revenue rows (canonical-ledger.fixture
 * — shared with the live milestone-6 script). Every expected figure below
 * is copied verbatim from the workbook's own summary tab (rows 5-35),
 * computed independently by hand against the workbook's SUMIFS formulas
 * before this test was written — this is the section 5.1 / 12.6 "app
 * totals equal the workbook summary formulas to the penny" check, run
 * against the canonical source rather than a live sheet.
 */
const transactions = canonicalTransactions();
const revenue = canonicalRevenue();

describe("figures — regression against ledger-workbook-draft.xlsx summary tab", () => {
  it("box 12 (other direct costs), 2025-26: workbook shows 161.6", () => {
    expect(expensesByBoxForYear(transactions, "12", "2025-26")).toBeCloseTo(161.6, 2);
  });

  it("box 14 (motor/travel), 2025-26: workbook shows 71.4 (needs_review does not affect totals)", () => {
    expect(expensesByBoxForYear(transactions, "14", "2025-26")).toBeCloseTo(71.4, 2);
  });

  it("box 16 (office/software), 2025-26: workbook shows 152 (excludes the suppressed Adobe duplicate)", () => {
    expect(expensesByBoxForYear(transactions, "16", "2025-26")).toBeCloseTo(152, 2);
  });

  it("box 16, 2026-27: workbook shows 23.5", () => {
    expect(expensesByBoxForYear(transactions, "16", "2026-27")).toBeCloseTo(23.5, 2);
  });

  it("self-employment income, 2025-26: workbook shows 13200", () => {
    expect(incomeForYear(revenue, "2025-26")).toBeCloseTo(13200, 2);
  });

  it("full year figures, 2025-26: Box 25 total 385, profit 12815 (workbook summary!B19/B35)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "year");
    expect(figures.totalExpenses).toBeCloseTo(385, 2);
    expect(figures.tradeIncome).toBeCloseTo(13200, 2);
    expect(figures.profit).toBeCloseTo(12815, 2);
  });

  it("full year figures, 2026-27: Box 25 total 23.5, income 4250 (only Q1 seeded), profit 4226.5", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2026-27", "year");
    expect(figures.totalExpenses).toBeCloseTo(23.5, 2);
    expect(figures.tradeIncome).toBeCloseTo(4250, 2);
    expect(figures.profit).toBeCloseTo(4226.5, 2);
  });

  it("Q1 2025-26 (non-cumulative): income 4250, expenses 136 (workbook summary!B23/C23)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "Q1", false);
    expect(figures.tradeIncome).toBeCloseTo(4250, 2);
    expect(figures.totalExpenses).toBeCloseTo(136, 2);
  });

  it("Q2 2025-26 (non-cumulative): income 3800, expenses 148.8 (workbook summary!B24/C24)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "Q2", false);
    expect(figures.tradeIncome).toBeCloseTo(3800, 2);
    expect(figures.totalExpenses).toBeCloseTo(148.8, 2);
  });

  it("Q3 2025-26 (non-cumulative): income 0, expenses 84.2 (workbook summary!B25/C25)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "Q3", false);
    expect(figures.tradeIncome).toBeCloseTo(0, 2);
    expect(figures.totalExpenses).toBeCloseTo(84.2, 2);
  });

  it("Q4 2025-26 (non-cumulative): income 5150, expenses 16 (workbook summary!B26/C26)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "Q4", false);
    expect(figures.tradeIncome).toBeCloseTo(5150, 2);
    expect(figures.totalExpenses).toBeCloseTo(16, 2);
  });

  it("Q4 2025-26 cumulative equals the full year total (workbook summary!B27/C27)", () => {
    const cumulative = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "Q4", true);
    expect(cumulative.tradeIncome).toBeCloseTo(13200, 2);
    expect(cumulative.totalExpenses).toBeCloseTo(385, 2);
  });

  it("Q1 2026-27 (non-cumulative): income 4250, expenses 23.5 (workbook summary!E23/F23)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2026-27", "Q1", false);
    expect(figures.tradeIncome).toBeCloseTo(4250, 2);
    expect(figures.totalExpenses).toBeCloseTo(23.5, 2);
  });
});
