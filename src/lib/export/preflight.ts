import type { TransactionRow } from "@/lib/workbook/types";
import type { MtdQuarter } from "@/lib/tax/engine";
import { quartersUpTo } from "@/lib/tax/engine";

export interface PreflightResult {
  unsortedCount: number;
  openDuplicatesCount: number;
  flaggedCount: number;
  readyToFile: boolean;
}

function inPeriod(t: TransactionRow, taxYear: string, period: "year" | MtdQuarter, cumulative: boolean): boolean {
  if (t.tax_year !== taxYear) return false;
  if (period === "year") return true;
  const quarters = cumulative ? quartersUpTo(period) : [period];
  return quarters.includes(t.mtd_quarter as MtdQuarter);
}

/**
 * Pre-flight checks (section 6.9): no unsorted items in the period, no
 * open duplicates, count of items still flagged.
 */
export function runPreflight(
  transactions: TransactionRow[],
  taxYear: string,
  period: "year" | MtdQuarter,
  cumulative = true,
): PreflightResult {
  const periodRows = transactions.filter((t) => inPeriod(t, taxYear, period, cumulative));

  const unsortedCount = periodRows.filter(
    (t) => t.status === "unprocessed" || t.status === "not_sure",
  ).length;

  // An "open" duplicate is a candidate group awaiting confirm/reject:
  // dup_group is set but dup_primary hasn't been decided yet.
  const openDuplicatesCount = new Set(
    periodRows.filter((t) => t.dup_group !== "" && t.dup_primary === "").map((t) => t.dup_group),
  ).size;

  const flaggedCount = periodRows.filter((t) => t.needs_review === "TRUE").length;

  return {
    unsortedCount,
    openDuplicatesCount,
    flaggedCount,
    readyToFile: unsortedCount === 0 && openDuplicatesCount === 0,
  };
}
