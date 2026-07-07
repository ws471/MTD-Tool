import type { SupplierGroup } from "./group";
import type { VendorDecision, VendorRuleRow } from "@/lib/workbook/types";
import { formatIsoDate } from "@/lib/tax/engine";

export interface TransactionStatusPatch {
  source_ref: string;
  status: VendorDecision;
  needs_review: "FALSE";
}

/**
 * A supplier decision (section 6.6, Stage 1): writes the decision to
 * every item in the group and a vendor_rules entry so future imports
 * auto-sort. Only called for non-mixed groups, or as the bulk action on a
 * mixed group's remaining undecided items — per-item decisions on a mixed
 * group's drill-in go through the aggregator split path instead.
 */
export function decideSupplier(
  group: SupplierGroup,
  decision: VendorDecision,
  now = new Date(),
): { patches: TransactionStatusPatch[]; newVendorRule: VendorRuleRow } {
  const patches: TransactionStatusPatch[] = group.sourceRefs.map((source_ref) => ({
    source_ref,
    status: decision,
    needs_review: "FALSE",
  }));

  const newVendorRule: VendorRuleRow = {
    match: group.vendor,
    match_type: "contains",
    decision,
    default_sa103_box: "", // Stage 2 assigns the box; the rule records the business/personal split only
    added: formatIsoDate(now),
  };

  return { patches, newVendorRule };
}
