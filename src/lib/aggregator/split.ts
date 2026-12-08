import { buildTransactionRow } from "@/lib/workbook/rows";
import type { TransactionRow, TransactionStatus } from "@/lib/workbook/types";

export interface ItemSplitDecision {
  description: string;
  amount: number;
  decision: TransactionStatus; // "business" | "personal" | "not_sure"
  sa103Box?: string;
}

export { SPLIT_REF_SEPARATOR, parentSourceRefOf } from "./split-ref";
import { SPLIT_REF_SEPARATOR } from "./split-ref";

/**
 * Where one card charge covers a multi-item order, this builds the split
 * rows a per-item decision produces (section 6.4). The parent row is
 * superseded, never deleted (DECISIONS.md "Aggregator splits", matching
 * the duplicate pattern's retained-but-excluded semantics): the same
 * batched write that appends these rows must also apply
 * supersedeSplitParent's patch, which flips the parent's status to
 * "superseded" so it drops out of every total, SUMIFS and pre-flight
 * count while staying in the sheet for audit. There is deliberately no
 * row-delete anywhere in WorkbookStore.
 *
 * Each split row gets a derived source_ref
 * (`${original}::item<N>`) so it dedupes independently of the original
 * and of other splits, and so the parent is always recoverable from the
 * child (parentSourceRefOf). Call validateSplitSum first — this
 * function does not itself check the sum.
 */
export function buildSplitRows(
  original: Pick<TransactionRow, "source_ref" | "date" | "vendor" | "currency" | "source" | "classifier">,
  decisions: ItemSplitDecision[],
  now = new Date(),
): TransactionRow[] {
  if (decisions.length === 0) {
    throw new Error("buildSplitRows requires at least one item decision");
  }

  return decisions.map((d, i) =>
    buildTransactionRow(
      {
        date: original.date,
        description: d.description,
        vendor: original.vendor,
        amount: d.amount.toFixed(2),
        currency: original.currency,
        source: original.source,
        source_ref: `${original.source_ref}${SPLIT_REF_SEPARATOR}${i + 1}`,
        status: d.decision,
        sa103_box: d.decision === "business" ? d.sa103Box ?? "" : "",
        needs_review: d.decision === "not_sure" ? "TRUE" : "FALSE",
        review_notes: "",
        dup_group: "",
        dup_primary: "",
        classifier: original.classifier,
      },
      now,
    ),
  );
}

/** Validates that a set of item decisions sums to the original charge, within a half-penny. */
export function validateSplitSum(decisions: ItemSplitDecision[], chargeAmount: number): boolean {
  const sum = decisions.reduce((s, d) => s + d.amount, 0);
  return Math.abs(sum - chargeAmount) <= 0.005;
}

/** Patch shape for the parent row of a split (same pattern as triage's TransactionStatusPatch). */
export interface SplitParentPatch {
  source_ref: string;
  status: "superseded";
  needs_review: "FALSE";
  review_notes: string;
}

/**
 * The patch that supersedes a split's parent row, applied in the same
 * batched write that appends the split rows. Superseded rows are
 * excluded from export totals and the summary SUMIFS (both count only
 * status "business") and from pre-flight (neither "unprocessed" nor
 * "not_sure", needs_review cleared) — without this patch the charge is
 * double-counted the moment the parent is or becomes "business".
 */
export function supersedeSplitParent(parentSourceRef: string, itemCount: number): SplitParentPatch {
  return {
    source_ref: parentSourceRef,
    status: "superseded",
    needs_review: "FALSE",
    review_notes: `Superseded by ${itemCount} split row${itemCount === 1 ? "" : "s"}`,
  };
}

