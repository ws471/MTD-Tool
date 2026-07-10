import { eq } from "drizzle-orm";
import { requireWorkbookContext } from "@/lib/app/context";
import { gridToTransactions } from "@/lib/workbook/rows";
import { db } from "@/lib/db/client";
import { searchAccounts, scanCheckpoints } from "@/lib/db/schema";
import { ImportClient } from "./ImportClient";

const MONTHS = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
const SELECTED_TAX_YEAR = "2026-27";
// The 12 tax-year months as "YYYY-MM", Apr of the start year through Mar of the next.
const TAX_YEAR_MONTH_KEYS = (() => {
  const startYear = 2026;
  const keys: string[] = [];
  for (let i = 0; i < 12; i++) {
    const monthIndex = 3 + i; // Apr = 3 (0-based)
    const year = startYear + Math.floor(monthIndex / 12);
    const m = (monthIndex % 12) + 1;
    keys.push(`${year}-${String(m).padStart(2, "0")}`);
  }
  return keys;
})();

export default async function ImportPage() {
  const { store, spreadsheetId, userId } = await requireWorkbookContext();
  const transactions = gridToTransactions(await store.readTab(spreadsheetId, "transactions"));
  const accounts = await db.select().from(searchAccounts).where(eq(searchAccounts.userId, userId));
  const checkpoints = await db.select().from(scanCheckpoints).where(eq(scanCheckpoints.userId, userId));

  const emailCount = transactions.filter((t) => t.source === "email").length;
  const statementCount = transactions.filter((t) => t.source === "statement").length;
  const autoSorted = transactions.filter((t) => t.status === "business" || t.status === "personal").length;
  const needAmounts = transactions.filter((t) => t.amount === "").length;

  // Coverage grid renders directly from scan_checkpoints (section 6.2), one
  // row per connected search account, a cell filled where that account-month
  // has a "done" checkpoint.
  const doneByAccount = new Map<string, Set<string>>();
  for (const c of checkpoints) {
    if (c.status !== "done") continue;
    const set = doneByAccount.get(c.searchAccountId) ?? new Set<string>();
    set.add(c.month);
    doneByAccount.set(c.searchAccountId, set);
  }

  return (
    <>
      <div className="phead">
        <h1>Import</h1>
        <div className="k">Everything lands grouped by supplier in Triage</div>
      </div>

      <ImportClient hasSearchAccount={accounts.length > 0} />

      <div className="card" style={{ marginTop: 16 }}>
        <h2>Coverage &middot; {SELECTED_TAX_YEAR.replace("-", "–")}</h2>
        <div className="one">Done when every month is green on every account</div>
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
        {accounts.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--ink-3)", marginTop: 12 }}>
            No search accounts connected — email coverage appears here once you add one and scan.
          </div>
        ) : (
          <div className="covgrid">
            <span className="lab"></span>
            {MONTHS.map((m) => (
              <span className="m" key={m}>
                {m}
              </span>
            ))}
            {accounts.map((a) => {
              const done = doneByAccount.get(a.id) ?? new Set<string>();
              return (
                <div key={a.id} style={{ display: "contents" }}>
                  <span className="lab">{a.email.split("@")[0]}</span>
                  {TAX_YEAR_MONTH_KEYS.map((key) => (
                    <span key={key} className={`cell${done.has(key) ? " full" : ""}`} />
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
