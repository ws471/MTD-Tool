import { deriveTaxYear, deriveMtdQuarter, quartersUpTo, type MtdQuarter } from "@/lib/tax/engine";
import { isCountedTowardTotals } from "@/lib/duplicates/resolve";
import { parseIsoDate } from "@/lib/tax/engine";
import type { RevenueRow, Sa103BoxRow, TransactionRow } from "@/lib/workbook/types";

/**
 * App-side figures computation, independent of the workbook's own
 * formulas (section 5.1: "the app computes its own summaries
 * independently; if app totals and sheet formulas disagree, that is a
 * defect to surface, not to hide"). Mirrors the exact SUMIFS semantics in
 * src/lib/workbook/schema.ts so the two can be diffed to the penny
 * (section 12.6).
 */
export interface PeriodFigures {
  tradeIncome: number;
  expensesByBox: Record<string, number>;
  totalExpenses: number;
  profit: number;
}

function isBusinessCounted(t: TransactionRow): boolean {
  return t.status === "business" && isCountedTowardTotals(t);
}

/** Expenses for a single SA103 box, within a tax year (matches summary!B5 exactly). */
export function expensesByBoxForYear(transactions: TransactionRow[], box: string, taxYear: string): number {
  return transactions
    .filter((t) => isBusinessCounted(t) && t.sa103_box === box && t.tax_year === taxYear)
    .reduce((s, t) => s + (Number(t.amount) || 0), 0);
}

/** Expenses for a single SA103 box, within one MTD quarter of a tax year (matches summary!C23 pattern). */
export function expensesByBoxForQuarter(
  transactions: TransactionRow[],
  box: string,
  taxYear: string,
  quarter: MtdQuarter,
): number {
  return transactions
    .filter(
      (t) => isBusinessCounted(t) && t.sa103_box === box && t.tax_year === taxYear && t.mtd_quarter === quarter,
    )
    .reduce((s, t) => s + (Number(t.amount) || 0), 0);
}

/** Self-employment income for a quarter (matches summary!B23 pattern). */
export function incomeForQuarter(revenue: RevenueRow[], taxYear: string, quarter: MtdQuarter): number {
  return revenue
    .filter((r) => r.type === "self_employment" && r.tax_year === taxYear && r.mtd_quarter === quarter)
    .reduce((s, r) => s + (Number(r.amount) || 0), 0);
}

/** Self-employment income for a whole tax year. */
export function incomeForYear(revenue: RevenueRow[], taxYear: string): number {
  return revenue
    .filter((r) => r.type === "self_employment" && r.tax_year === taxYear)
    .reduce((s, r) => s + (Number(r.amount) || 0), 0);
}

/**
 * Computes the figures for one export period. `cumulative` sums every
 * quarter from Q1 up to and including `period` (section 7.2's MTD
 * default); set it false for a single-quarter (non-cumulative) view.
 * `period: "year"` always covers the whole tax year regardless of
 * `cumulative`, for annual-basis years (section 6.9).
 */
export function computePeriodFigures(
  transactions: TransactionRow[],
  revenue: RevenueRow[],
  sa103Boxes: Sa103BoxRow[],
  taxYear: string,
  period: "year" | MtdQuarter,
  cumulative = true,
): PeriodFigures {
  const boxes = sa103Boxes.filter((b) => b.box !== ""); // exclude the footnote row
  const expensesByBox: Record<string, number> = {};
  let tradeIncome: number;

  if (period === "year") {
    for (const b of boxes) {
      expensesByBox[b.box] = expensesByBoxForYear(transactions, b.box, taxYear);
    }
    tradeIncome = incomeForYear(revenue, taxYear);
  } else {
    const quarters = cumulative ? quartersUpTo(period) : [period];
    for (const b of boxes) {
      expensesByBox[b.box] = quarters.reduce(
        (s, q) => s + expensesByBoxForQuarter(transactions, b.box, taxYear, q),
        0,
      );
    }
    tradeIncome = quarters.reduce((s, q) => s + incomeForQuarter(revenue, taxYear, q), 0);
  }

  const totalExpenses = Object.values(expensesByBox).reduce((s, v) => s + v, 0);
  return { tradeIncome, expensesByBox, totalExpenses, profit: tradeIncome - totalExpenses };
}

/**
 * Cross-checks the app's own figures against the workbook's live formula
 * values (section 5.1). Any mismatch is surfaced, never hidden — the
 * caller decides how to display it (e.g. a warning banner), but this
 * function's job is only to detect and report the discrepancy.
 */
export interface FigureMismatch {
  box: string;
  appValue: number;
  sheetValue: number;
}

export function diffAgainstSheetSummary(
  appFigures: PeriodFigures,
  sheetExpensesByBox: Record<string, number>,
): FigureMismatch[] {
  const mismatches: FigureMismatch[] = [];
  for (const [box, appValue] of Object.entries(appFigures.expensesByBox)) {
    const sheetValue = sheetExpensesByBox[box] ?? 0;
    if (Math.abs(appValue - sheetValue) > 0.005) {
      mismatches.push({ box, appValue, sheetValue });
    }
  }
  return mismatches;
}

/** Re-exported for convenience at export-module call sites. */
export { deriveTaxYear, deriveMtdQuarter, parseIsoDate };
