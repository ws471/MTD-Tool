import type { PeriodFigures } from "./figures";
import type { Sa103BoxRow } from "@/lib/workbook/types";

// QuickBooks CSV generation lives in ./quickbooks.ts, deliberately isolated
// from this file — see that file's header comment. Its format is AMBER
// (unverified against QuickBooks' live import spec), tracked separately
// from the generic generator below so correcting it stays a single-file
// change (per Will, 2026-07-07).

function csvEscape(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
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
