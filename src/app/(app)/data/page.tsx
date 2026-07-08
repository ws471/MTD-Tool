import { requireWorkbookContext } from "@/lib/app/context";
import { gridToTransactions, gridToVendorRules } from "@/lib/workbook/rows";
import { DataClient } from "./DataClient";

export default async function DataPage() {
  const { store, spreadsheetId } = await requireWorkbookContext();
  const txGrid = await store.readTab(spreadsheetId, "transactions");
  const transactions = gridToTransactions(txGrid).slice(-100).reverse();
  const revenueGrid = await store.readTab(spreadsheetId, "revenue");
  const { gridToRevenue } = await import("@/lib/workbook/rows");
  const revenue = gridToRevenue(revenueGrid).reverse();
  const rulesGrid = await store.readTab(spreadsheetId, "vendor_rules");
  const vendorRules = gridToVendorRules(rulesGrid);

  return (
    <>
      <div className="phead">
        <h1>Data</h1>
        <div className="k">A live snapshot of your Google Sheet, formatted</div>
      </div>
      <DataClient transactions={transactions} revenue={revenue} vendorRules={vendorRules} />
    </>
  );
}
