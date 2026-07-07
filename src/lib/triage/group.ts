import type { TransactionRow } from "@/lib/workbook/types";

export interface SupplierGroup {
  vendor: string;
  sourceRefs: string[];
  count: number;
  total: number;
  /**
   * Whether this supplier's items are worth sorting individually rather
   * than as one bulk business/personal decision (mockup's "Sort items"
   * drill-in). The brief does not specify how this is determined —
   * heuristic (documented in DECISIONS.md): a supplier is "mixed" when its
   * undecided items don't all share the same amount, since identical
   * repeating amounts usually mean one recurring subscription while
   * varying amounts usually mean distinct purchases worth individual
   * review (Amazon being the canonical example).
   */
  mixed: boolean;
}

/** Groups undecided (status = unprocessed | not_sure) transactions by vendor for Triage Stage 1 (section 6.6). */
export function groupBySupplier(transactions: TransactionRow[]): SupplierGroup[] {
  const undecided = transactions.filter((t) => t.status === "unprocessed" || t.status === "not_sure");
  const byVendor = new Map<string, TransactionRow[]>();
  for (const t of undecided) {
    const list = byVendor.get(t.vendor) ?? [];
    list.push(t);
    byVendor.set(t.vendor, list);
  }

  const groups: SupplierGroup[] = [];
  for (const [vendor, items] of byVendor) {
    const amounts = new Set(items.map((i) => i.amount));
    groups.push({
      vendor,
      sourceRefs: items.map((i) => i.source_ref),
      count: items.length,
      total: items.reduce((s, i) => s + (Number(i.amount) || 0), 0),
      mixed: amounts.size > 1,
    });
  }
  // Deterministic order: highest item count first, matching the mockup's
  // supplier-list ordering intent (busiest suppliers surface first).
  return groups.sort((a, b) => b.count - a.count || a.vendor.localeCompare(b.vendor));
}
