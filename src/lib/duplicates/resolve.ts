import type { DuplicateGroup } from "./match";
import type { TransactionRow } from "@/lib/workbook/types";

export interface DuplicateResolutionPatch {
  source_ref: string;
  dup_group: string;
  dup_primary: "TRUE" | "FALSE" | "";
}

/**
 * Writes a detected candidate group to the workbook for review, before
 * the user confirms or rejects it (section 6.5's review screen). Sets
 * dup_group on every member with dup_primary left empty — that "group set,
 * primary undecided" state is what marks a duplicate as open/pending in
 * the Duplicates screen and in export pre-flight checks.
 */
export function openDuplicateGroup(group: DuplicateGroup): DuplicateResolutionPatch[] {
  return group.memberSourceRefs.map((sourceRef) => ({
    source_ref: sourceRef,
    dup_group: group.groupId,
    dup_primary: "",
  }));
}

/**
 * Confirming a group (section 6.5): dup_primary TRUE on the card line,
 * FALSE on the rest — all kept for audit, excluded from totals via the
 * dup_primary != FALSE filter (section 6.9).
 */
export function confirmDuplicateGroup(group: DuplicateGroup): DuplicateResolutionPatch[] {
  return group.memberSourceRefs.map((sourceRef) => ({
    source_ref: sourceRef,
    dup_group: group.groupId,
    dup_primary: sourceRef === group.primarySourceRef ? "TRUE" : "FALSE",
  }));
}

/** "Not a duplicate" (section 6.5): clears the group, restoring every member to normal totals. */
export function rejectDuplicateGroup(group: DuplicateGroup): DuplicateResolutionPatch[] {
  return group.memberSourceRefs.map((sourceRef) => ({
    source_ref: sourceRef,
    dup_group: "",
    dup_primary: "",
  }));
}

/** Rows counted toward every total (section 6.9): primaries and non-duplicates, never suppressed duplicates. */
export function isCountedTowardTotals(row: Pick<TransactionRow, "dup_primary">): boolean {
  // Deliberate: keeps dup_primary === "TRUE" and dup_primary === "" (never
  // flagged as a duplicate). Never simplify to `=== "TRUE"` — that would
  // wrongly exclude the majority of rows, which were never part of any
  // duplicate group (section 14.5).
  return row.dup_primary !== "FALSE";
}
