import { requireWorkbookContext } from "@/lib/app/context";
import { gridToRevenue } from "@/lib/workbook/rows";
import { RevenueClient } from "./RevenueClient";

export default async function RevenuePage() {
  const { store, spreadsheetId } = await requireWorkbookContext();
  const grid = await store.readTab(spreadsheetId, "revenue");
  const revenue = gridToRevenue(grid);

  return (
    <>
      <div className="phead">
        <h1>Revenue</h1>
        <div className="k">Invoices extract themselves, statements enter by hand</div>
      </div>
      <RevenueClient revenue={revenue} />
    </>
  );
}
