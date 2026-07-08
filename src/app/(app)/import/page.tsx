import { requireWorkbookContext } from "@/lib/app/context";
import { gridToTransactions } from "@/lib/workbook/rows";

const MONTHS = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];

export default async function ImportPage() {
  const { store, spreadsheetId } = await requireWorkbookContext();
  const grid = await store.readTab(spreadsheetId, "transactions");
  const transactions = gridToTransactions(grid);

  const emailCount = transactions.filter((t) => t.source === "email").length;
  const statementCount = transactions.filter((t) => t.source === "statement").length;
  const autoSorted = transactions.filter((t) => t.status === "business" || t.status === "personal").length;
  const needAmounts = transactions.filter((t) => t.amount === "").length;

  // Coverage: which of the 12 tax-year months (Apr-Mar) have any imported rows.
  const monthsWithData = new Set(transactions.map((t) => new Date(t.date).getMonth())); // 0=Jan..11=Dec
  const taxYearMonthOrder = [3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 1, 2]; // Apr(3)..Mar(2), 0-indexed JS months

  return (
    <>
      <div className="phead">
        <h1>Import</h1>
        <div className="k">Everything lands grouped by supplier in Triage</div>
      </div>
      <div className="duo">
        <div className="card">
          <h2>Scan email</h2>
          <div className="one">Reads every message, keeps anything that moves money</div>
          <div className="row2">
            <div>
              <label className="f">Accounts</label>
              <select className="inp" defaultValue="both">
                <option value="both">Both</option>
              </select>
            </div>
            <div>
              <label className="f">From</label>
              <input className="inp" defaultValue="06 Apr 2026" readOnly />
            </div>
            <div>
              <label className="f">To</label>
              <input className="inp" defaultValue="Today" readOnly />
            </div>
          </div>
          <button className="btn hot" disabled title="Scan trigger UI not built yet — the real orchestrator exists and is proven against live infra (see DECISIONS.md, section 13 E2E gate), but no screen calls it yet">
            Scan
          </button>
        </div>
        <div className="card">
          <h2>Upload statements</h2>
          <div className="one">Any bank or card CSV, columns detected automatically</div>
          <div className="drop" title="Upload UI not built yet — the real import pipeline exists and is proven against live infra, but no screen calls it yet">
            <b>Drop CSV</b>or click to browse (coming soon)
          </div>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h2>Coverage &middot; 2026&ndash;27</h2>
        <div className="one">Done when every month is green on both accounts</div>
        <div className="bigline">
          <div>
            <b className="num">{transactions.length}</b>
            <span>total items</span>
          </div>
          <div>
            <b className="num">{emailCount}</b>
            <span>from email</span>
          </div>
          <div>
            <b className="num">{statementCount}</b>
            <span>from statements</span>
          </div>
          <div>
            <b className="num">{autoSorted}</b>
            <span>auto-sorted</span>
          </div>
          <div>
            <b className="num">{needAmounts}</b>
            <span>need amounts</span>
          </div>
        </div>
        <div className="covgrid">
          <span className="lab"></span>
          {MONTHS.map((m) => (
            <span className="m" key={m}>
              {m}
            </span>
          ))}
          <span className="lab">productandbrands</span>
          {taxYearMonthOrder.map((m) => (
            <span key={m} className={`cell${monthsWithData.has(m) ? " full" : ""}`} />
          ))}
        </div>
      </div>
    </>
  );
}
