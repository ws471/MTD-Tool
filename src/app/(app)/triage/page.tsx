import { requireWorkbookContext } from "@/lib/app/context";
import { gridToTransactions, gridToSa103Boxes } from "@/lib/workbook/rows";
import { groupBySupplier } from "@/lib/triage/group";
import { TriageClient } from "./TriageClient";

export default async function TriagePage() {
  const { store, spreadsheetId } = await requireWorkbookContext();
  const grid = await store.readTab(spreadsheetId, "transactions");
  const transactions = gridToTransactions(grid);
  const boxesGrid = await store.readTab(spreadsheetId, "sa103_boxes");
  const boxes = gridToSa103Boxes(boxesGrid).filter((b) => b.box !== "");

  const groups = groupBySupplier(transactions).map((g) => ({
    ...g,
    lines: g.mixed
      ? transactions
          .filter((t) => t.vendor === g.vendor)
          .map((t) => ({
            sourceRef: t.source_ref,
            date: t.date,
            description: t.description,
            amount: t.amount,
          }))
      : undefined,
  }));

  const decidedByVendor = new Map<
    string,
    { vendor: string; count: number; total: number; decision: "business" | "personal" }
  >();
  for (const t of transactions) {
    if (t.status !== "business" && t.status !== "personal") continue;
    const existing = decidedByVendor.get(t.vendor);
    if (existing) {
      existing.count++;
      existing.total += Number(t.amount) || 0;
    } else {
      decidedByVendor.set(t.vendor, { vendor: t.vendor, count: 1, total: Number(t.amount) || 0, decision: t.status });
    }
  }
  const decided = [...decidedByVendor.values()];

  const businessItems = transactions.filter((t) => t.status === "business");
  const flaggedItems = transactions.filter((t) => t.needs_review === "TRUE");

  const totalSuppliers = groups.length + decided.length;

  return (
    <TriageClient
      groups={groups}
      decided={decided}
      totalSuppliers={totalSuppliers}
      businessItems={businessItems}
      flaggedItems={flaggedItems}
      boxes={boxes}
    />
  );
}
