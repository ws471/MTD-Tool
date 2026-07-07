import type { PeriodFigures } from "./figures";
import type { Sa103BoxRow } from "@/lib/workbook/types";

function csvEscape(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * QuickBooks CSV export (section 6.9). Uses the standard 3-column bank
 * transaction import format (Date, Description, Amount; MM/DD/YYYY;
 * negative for money out) that QuickBooks documents for generic bank CSV
 * import — this is the best-documented, most stable shape given
 * QuickBooks' Self-Employed/Sole Trader import path has been unstable
 * during their migration (section 6.9's own caveat). NOT independently
 * re-verified against QuickBooks' current live spec in this offline pass
 * (two WebFetch attempts failed on network errors) — flagged in
 * DECISIONS.md as needing verification before relying on this for a real
 * filing. One row per SA103 box with a non-zero amount for the period,
 * category named from sa103_boxes so the import lands in a sensible
 * QuickBooks expense category after the user maps it once.
 */
export function generateQuickBooksCsv(
  figures: PeriodFigures,
  sa103Boxes: Sa103BoxRow[],
  periodEndDate: string, // ISO yyyy-mm-dd
): string {
  const boxNameByNumber = new Map(sa103Boxes.map((b) => [b.box, b.name]));
  const [y, m, d] = periodEndDate.split("-");
  const mmddyyyy = `${m}/${d}/${y}`;

  const rows = ["Date,Description,Amount"];
  for (const [box, amount] of Object.entries(figures.expensesByBox)) {
    if (amount === 0) continue;
    const label = boxNameByNumber.get(box) ?? `Box ${box}`;
    rows.push([mmddyyyy, csvEscape(`SA103 Box ${box}: ${label}`), (-amount).toFixed(2)].join(","));
  }
  if (figures.tradeIncome !== 0) {
    rows.push([mmddyyyy, "Trade income", figures.tradeIncome.toFixed(2)].join(","));
  }
  return rows.join("\n") + "\n";
}

/**
 * Generic MTD CSV export (section 6.9): category totals per period, no
 * vendor-specific formatting requirements — the fallback for any filing
 * software.
 */
export function generateGenericMtdCsv(
  figures: PeriodFigures,
  sa103Boxes: Sa103BoxRow[],
  taxYear: string,
  periodLabel: string,
): string {
  const boxNameByNumber = new Map(sa103Boxes.map((b) => [b.box, b.name]));
  const rows = ["Tax Year,Period,Category,Amount"];
  rows.push([taxYear, periodLabel, "Trade income", figures.tradeIncome.toFixed(2)].join(","));
  for (const [box, amount] of Object.entries(figures.expensesByBox)) {
    const label = boxNameByNumber.get(box) ?? `Box ${box}`;
    rows.push([taxYear, periodLabel, csvEscape(`${box} ${label}`), amount.toFixed(2)].join(","));
  }
  rows.push([taxYear, periodLabel, "Total allowable expenses", figures.totalExpenses.toFixed(2)].join(","));
  rows.push([taxYear, periodLabel, "Profit", figures.profit.toFixed(2)].join(","));
  return rows.join("\n") + "\n";
}
