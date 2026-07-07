import { buildTransactionRow } from "@/lib/workbook/rows";
import type { TransactionRow, TransactionStatus } from "@/lib/workbook/types";

export interface ItemSplitDecision {
  description: string;
  amount: number;
  decision: TransactionStatus; // "business" | "personal" | "not_sure"
  sa103Box?: string;
}

/**
 * Where one card charge covers a multi-item order, this builds the split
 * rows a per-item decision produces (section 6.4). Decision (DECISIONS.md):
 * since the canonical schema (section 5.1) has no parent/child linking
 * column, split rows replace the single aggregate row entirely rather
 * than coexisting with it. Each split row gets a derived source_ref
 * (`${original}::item<N>`) so it dedupes independently of the original
 * and of other splits; the caller deletes the original row in the same
 * batched write that appends these. Call validateSplitSum first — this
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
        source_ref: `${original.source_ref}::item${i + 1}`,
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
