import { requireWorkbookContext } from "@/lib/app/context";
import { gridToTransactions, gridToRevenue, gridToSa103Boxes } from "@/lib/workbook/rows";
import { computePeriodFigures } from "@/lib/export/figures";
import { runPreflight } from "@/lib/export/preflight";
import { quarterWindows } from "@/lib/tax/engine";
import { QUICKBOOKS_FORMAT_STATUS } from "@/lib/export/quickbooks";
import { ExportClient } from "./ExportClient";

const SELECTED_TAX_YEAR = "2026-27";

export default async function ExportPage() {
  const { store, spreadsheetId } = await requireWorkbookContext();
  const transactions = gridToTransactions(await store.readTab(spreadsheetId, "transactions"));
  const revenue = gridToRevenue(await store.readTab(spreadsheetId, "revenue"));
  const boxes = gridToSa103Boxes(await store.readTab(spreadsheetId, "sa103_boxes")).filter((b) => b.box !== "");

  const windows = quarterWindows(SELECTED_TAX_YEAR);
  const periods = windows.map((w) => {
    const figures = computePeriodFigures(transactions, revenue, boxes, SELECTED_TAX_YEAR, w.quarter, false);
    const preflight = runPreflight(transactions, SELECTED_TAX_YEAR, w.quarter, false);
    return {
      quarter: w.quarter,
      label: `${w.start.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} - ${w.end.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`,
      deadline: w.deadline.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
      figures,
      preflight,
    };
  });

  return (
    <>
      <div className="phead">
        <h1>Export</h1>
        <div className="k">Quarterly figures, ready for MTD filing</div>
      </div>
      <ExportClient
        taxYear={SELECTED_TAX_YEAR}
        periods={periods}
        boxes={boxes}
        quickBooksFormatStatus={QUICKBOOKS_FORMAT_STATUS}
      />
    </>
  );
}
