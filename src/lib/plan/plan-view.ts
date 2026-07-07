import { quarterWindows, annualWindow, type MtdQuarter } from "@/lib/tax/engine";
import { groupBySupplier } from "@/lib/triage/group";
import { runPreflight } from "@/lib/export/preflight";
import type { RevenueRow, TransactionRow } from "@/lib/workbook/types";
import { monthsBetween, monthKey, type ScanCheckpoint } from "@/lib/mail/scan";

/**
 * Pure view-model for the Plan screen (section 6.1, milestone 7). All the
 * numbers the screen renders — quarter dates and deadlines, the "Up next"
 * checklist counts, and the catch-up resume point — are computed here from
 * the underlying data, so they can be tested without the UI and proven to
 * match the real workbook/Postgres state (section 12.7). The Plan route is
 * a thin renderer over these.
 */

export type QuarterStatus = "past" | "current" | "upcoming";

export interface PlanQuarter {
  quarter: MtdQuarter;
  start: Date;
  end: Date;
  /** Statutory MTD quarterly update deadline, straight from the constants (section 6.1). */
  deadline: Date;
  status: QuarterStatus;
  daysUntilDeadline: number;
}

export interface PlanAnnual {
  fileAndPayDeadline: Date; // 31 Jan after year end
  paymentOnAccountDeadline: Date; // 31 Jul after year end
}

function daysBetween(from: Date, to: Date): number {
  return Math.ceil((to.getTime() - from.getTime()) / 86_400_000);
}

/** Quarter windows with their status relative to `today` — dates/deadlines come only from the constants (quarterWindows). */
export function planQuarters(taxYear: string, today: Date): PlanQuarter[] {
  return quarterWindows(taxYear).map((w) => {
    const status: QuarterStatus = today > w.end ? "past" : today >= w.start ? "current" : "upcoming";
    return {
      quarter: w.quarter,
      start: w.start,
      end: w.end,
      deadline: w.deadline,
      status,
      daysUntilDeadline: daysBetween(today, w.deadline),
    };
  });
}

/** The annual file-and-pay / payment-on-account deadlines for the year (section 6.1). */
export function planAnnual(taxYear: string): PlanAnnual {
  const a = annualWindow(taxYear);
  return { fileAndPayDeadline: a.fileAndPayDeadline, paymentOnAccountDeadline: a.paymentOnAccountDeadline };
}

export interface UpNextStep {
  key: "import" | "duplicates" | "triage" | "revenue" | "export";
  label: string;
  count: number;
  done: boolean;
}

/**
 * The "Up next" checklist counts, each derived straight from the workbook
 * data so they always match it (section 12.7):
 *   import      — transactions imported
 *   duplicates  — open duplicate groups (detected, not yet confirmed/rejected)
 *   triage      — suppliers still undecided (unprocessed / not_sure)
 *   revenue     — revenue entries recorded
 *   export      — items still unsorted for the period (0 ⇒ ready to file)
 */
export function upNextChecklist(
  transactions: TransactionRow[],
  revenue: RevenueRow[],
  taxYear: string,
): UpNextStep[] {
  const openDuplicates = new Set(
    transactions.filter((t) => t.dup_group !== "" && t.dup_primary === "").map((t) => t.dup_group),
  ).size;
  const undecidedSuppliers = groupBySupplier(transactions).length;
  const preflight = runPreflight(transactions, taxYear, "year");

  return [
    { key: "import", label: "Import", count: transactions.length, done: transactions.length > 0 },
    { key: "duplicates", label: "Duplicates", count: openDuplicates, done: openDuplicates === 0 },
    { key: "triage", label: "Triage", count: undecidedSuppliers, done: undecidedSuppliers === 0 },
    { key: "revenue", label: "Revenue", count: revenue.length, done: revenue.length > 0 },
    { key: "export", label: "Export", count: preflight.unsortedCount, done: preflight.readyToFile },
  ];
}

export interface CatchUpResume {
  monthsTotal: number;
  monthsDone: number;
  /** "YYYY-MM" of the first month not yet done — where the next scan resumes. null when complete. */
  resumeMonth: string | null;
  complete: boolean;
}

/**
 * The "catch-up import ... resumes automatically from the last
 * checkpoint" state (section 6.1, milestone 7). The resume month is the
 * first month in the scan range not yet marked "done" — computed the same
 * way runAccountScan (src/lib/mail/scan.ts) decides which months to skip,
 * so what the Plan screen promises is exactly where the orchestrator
 * actually picks up. A "partial" checkpoint is deliberately NOT treated
 * as done, matching the orchestrator (it only skips status === "done").
 */
export function catchUpResumePoint(
  range: { from: Date; to: Date },
  checkpoints: Pick<ScanCheckpoint, "month" | "status">[],
): CatchUpResume {
  const allMonths = monthsBetween(range.from, range.to).map(monthKey);
  const doneMonths = new Set(checkpoints.filter((c) => c.status === "done").map((c) => c.month));
  const monthsDone = allMonths.filter((m) => doneMonths.has(m)).length;
  const resumeMonth = allMonths.find((m) => !doneMonths.has(m)) ?? null;
  return { monthsTotal: allMonths.length, monthsDone, resumeMonth, complete: resumeMonth === null };
}
