import type { PeriodFigures } from "./figures";
import type { Sa103BoxRow } from "@/lib/workbook/types";

/**
 * ⚠️ STATUS: AMBER — not milestone-6 green.
 *
 * The QuickBooks CSV format below has NOT been independently verified
 * against QuickBooks Sole Trader's current live import spec. Section 6.9
 * requires that verification "at build time"; section 12.6's format
 * check is the gate. Two WebFetch attempts against QuickBooks' published
 * docs failed on network errors during the build — see DECISIONS.md
 * "Export". Will (owner) is confirming the format against a real
 * QuickBooks Sole Trader import separately.
 *
 * This file exists solely to hold the QuickBooks-specific column
 * mapping, so that correcting it is a single-file change: swap the
 * header row / column order / date format / sign convention below,
 * nothing outside this file needs to change. Do not fold this back into
 * a shared generator file — the isolation is deliberate.
 *
 * Once verified, flip QUICKBOOKS_FORMAT_STATUS to "green" and update the
 * milestone-6 note in DECISIONS.md.
 */
export const QUICKBOOKS_FORMAT_STATUS: "amber_unverified" | "green" = "amber_unverified";

function csvEscape(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * Current best-guess shape: standard 3-column bank-transaction CSV
 * (Date, Description, Amount; MM/DD/YYYY; negative for money out) — the
 * most stable, widely-documented QuickBooks generic import format, given
 * QuickBooks' Self-Employed/Sole Trader-specific import path has been
 * unstable during their migration (section 6.9's own caveat). One row
 * per SA103 box with a non-zero amount for the period, category named
 * from sa103_boxes so the import lands in a sensible QuickBooks expense
 * category after the user maps it once.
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
