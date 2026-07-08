import { requireWorkbookContext } from "@/lib/app/context";
import { gridToTransactions } from "@/lib/workbook/rows";
import { DuplicatesClient } from "./DuplicatesClient";

export default async function DuplicatesPage() {
  const { store, spreadsheetId } = await requireWorkbookContext();
  const grid = await store.readTab(spreadsheetId, "transactions");
  const transactions = gridToTransactions(grid);

  const openGroups = new Map<string, typeof transactions>();
  for (const t of transactions) {
    if (t.dup_group === "" || t.dup_primary !== "") continue; // only open (undecided) groups
    const list = openGroups.get(t.dup_group) ?? [];
    list.push(t);
    openGroups.set(t.dup_group, list);
  }

  const pairs = [...openGroups.entries()].map(([groupId, members]) => ({
    groupId,
    members: members.map((m) => ({
      sourceRef: m.source_ref,
      source: m.source,
      date: m.date,
      description: m.description,
      vendor: m.vendor,
      amount: m.amount,
    })),
  }));

  return (
    <>
      <div className="phead">
        <h1>Duplicates</h1>
        <div className="k">Same purchase, two records. Keep one</div>
      </div>
      <DuplicatesClient pairs={pairs} />
    </>
  );
}
