import { NavRail } from "@/components/NavRail";
import { requireWorkbookContext } from "@/lib/app/context";
import { gridToTransactions } from "@/lib/workbook/rows";
import { groupBySupplier } from "@/lib/triage/group";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { store, spreadsheetId, email } = await requireWorkbookContext();
  const grid = await store.readTab(spreadsheetId, "transactions");
  const transactions = gridToTransactions(grid);
  const triageCount = groupBySupplier(transactions).length;
  const duplicatesCount = new Set(
    transactions.filter((t) => t.dup_group !== "" && t.dup_primary === "").map((t) => t.dup_group),
  ).size;

  return (
    <div className="shell">
      <NavRail duplicatesCount={duplicatesCount} triageCount={triageCount} email={email} />
      <div className="main">
        <div className="body">
          <div className="screen">{children}</div>
        </div>
      </div>
    </div>
  );
}
