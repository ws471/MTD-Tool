import type { MailAccount } from "./types";
import { runScanPipeline, type AiEmailExtractor, type ExtractionTemplate, type ScanLogEntry, type ScanResultItem, type SenderFingerprint } from "./pipeline";

export interface MonthSlice {
  year: number;
  month: number; // 1-indexed
}

export interface ScanCheckpoint {
  searchAccountId: string;
  month: string; // "YYYY-MM"
  status: "pending" | "partial" | "done";
  messagesRead: number;
  transactionalFound: number;
}

/** Every calendar month touching [from, to], inclusive (section 6.2: "the scan runs month by month"). */
export function monthsBetween(from: Date, to: Date): MonthSlice[] {
  const slices: MonthSlice[] = [];
  let year = from.getFullYear();
  let month = from.getMonth() + 1;
  const endYear = to.getFullYear();
  const endMonth = to.getMonth() + 1;

  while (year < endYear || (year === endYear && month <= endMonth)) {
    slices.push({ year, month });
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }
  return slices;
}

export function monthKey(slice: MonthSlice): string {
  return `${slice.year}-${String(slice.month).padStart(2, "0")}`;
}

function monthRange(slice: MonthSlice): { from: Date; to: Date } {
  const from = new Date(slice.year, slice.month - 1, 1);
  const to = new Date(slice.year, slice.month, 0, 23, 59, 59); // last day of the month
  return { from, to };
}

export interface ScanRunResult {
  kept: ScanResultItem[];
  log: ScanLogEntry[];
  newExtractionTemplates: ExtractionTemplate[];
  aiCallCount: number;
  checkpoints: ScanCheckpoint[];
  /** True if the run stopped early (interruption), leaving pending months unprocessed. */
  interrupted: boolean;
}

/**
 * Runs (or resumes) an account scan across every month in `range`,
 * writing a checkpoint per month as it goes (section 6.2 mechanics): "the
 * scan runs month by month per account, writing scan_checkpoints as it
 * goes, so an interrupted scan resumes rather than restarts." Months
 * already marked "done" in `existingCheckpoints` are skipped entirely —
 * that skip, combined with fetchMessages+dedupe on source_ref happening
 * upstream of this function, is what makes a second full run a no-op.
 *
 * `stopAfterMonths` simulates a forced interruption for tests: after
 * processing that many NEW months, the run stops and returns
 * `interrupted: true` with whatever checkpoints it wrote so far.
 *
 * `templates` is mutated in place as new senders are learned within this
 * run, so a sender seen in an earlier month within the same call skips
 * AI for a later month (the real orchestrator persists this list to
 * extraction_templates between monthly calls; this function models that
 * by taking a live, mutable array).
 */
export async function runAccountScan(
  account: MailAccount,
  searchAccountId: string,
  range: { from: Date; to: Date },
  existingCheckpoints: ScanCheckpoint[],
  fingerprints: SenderFingerprint[],
  templates: ExtractionTemplate[],
  ai: AiEmailExtractor,
  stopAfterMonths = Infinity,
): Promise<ScanRunResult> {
  const doneMonths = new Set(
    existingCheckpoints.filter((c) => c.status === "done").map((c) => c.month),
  );

  const kept: ScanResultItem[] = [];
  const log: ScanLogEntry[] = [];
  const newExtractionTemplates: ExtractionTemplate[] = [];
  const checkpoints: ScanCheckpoint[] = [];
  let aiCallCount = 0;
  let processedCount = 0;
  let interrupted = false;

  for (const slice of monthsBetween(range.from, range.to)) {
    const key = monthKey(slice);
    if (doneMonths.has(key)) continue;

    if (processedCount >= stopAfterMonths) {
      interrupted = true;
      break;
    }

    const { from, to } = monthRange(slice);
    const messages = await account.fetchMessages({ from, to });
    const outcome = await runScanPipeline(messages, fingerprints, templates, ai);

    kept.push(...outcome.kept);
    log.push(...outcome.log);
    newExtractionTemplates.push(...outcome.newExtractionTemplates);
    aiCallCount += outcome.aiCallCount;
    // runScanPipeline already mutates `templates` via its own closure over
    // templateBySender built from this array's contents at call time —
    // merge its new entries back so the next month sees them too.
    templates.push(...outcome.newExtractionTemplates);

    checkpoints.push({
      searchAccountId,
      month: key,
      status: "done",
      messagesRead: messages.length,
      transactionalFound: outcome.kept.length,
    });
    processedCount++;
  }

  return { kept, log, newExtractionTemplates, aiCallCount, checkpoints, interrupted };
}
