import { getDevState } from "@/lib/dev/seed";
import { gridToTransactions, gridToVendorRules } from "@/lib/workbook/rows";
import { groupBySupplier } from "@/lib/triage/group";
import { runPreflight } from "@/lib/export/preflight";
import { quarterWindows } from "@/lib/tax/engine";
import { PlanYearTimeline } from "./PlanYearTimeline";

const SELECTED_TAX_YEAR = "2026-27";
const TODAY = new Date(2026, 6, 7); // 7 Jul 2026 — matches the session's "current date" context

function formatDate(d: Date): string {
  const day = d.getDate();
  const month = d.toLocaleString("en-GB", { month: "short" });
  return `${day} ${month}`;
}

export default async function PlanPage() {
  const { store, spreadsheetId } = await getDevState();
  const grid = await store.readTab(spreadsheetId, "transactions");
  const transactions = gridToTransactions(grid);
  const vendorRulesGrid = await store.readTab(spreadsheetId, "vendor_rules");
  const vendorRules = gridToVendorRules(vendorRulesGrid);

  const yearTransactions = transactions.filter((t) => t.tax_year === SELECTED_TAX_YEAR);
  const windows = quarterWindows(SELECTED_TAX_YEAR);

  const quarters = windows.map((w) => {
    const count = yearTransactions.filter((t) => t.mtd_quarter === w.quarter).length;
    const isNow = TODAY >= w.start && TODAY <= w.end;
    const isPast = TODAY > w.end;
    const daysUntilDeadline = Math.ceil((w.deadline.getTime() - TODAY.getTime()) / 86_400_000);
    return {
      quarter: w.quarter,
      dateRange: `${formatDate(w.start)} - ${formatDate(w.end)}`,
      deadline: w.deadline,
      deadlineLabel: w.deadline.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
      count,
      isNow,
      fillPct: isPast || isNow ? 100 : 0,
      dueClass: (daysUntilDeadline < 45 && daysUntilDeadline > 0 ? "soon" : isPast ? "ok" : "later") as
        | "ok"
        | "soon"
        | "later",
    };
  });

  const groups = groupBySupplier(transactions);
  const openDuplicates = new Set(
    transactions.filter((t) => t.dup_group !== "" && t.dup_primary === "").map((t) => t.dup_group),
  ).size;
  const revenue = await store.readTab(spreadsheetId, "revenue");
  const preflight = runPreflight(transactions, SELECTED_TAX_YEAR, "Q1", false);

  const steps = [
    {
      key: "import",
      label: "Import",
      detail: `${transactions.length} items imported`,
      state: transactions.length > 0 ? "done" : "now",
    },
    {
      key: "duplicates",
      label: "Duplicates",
      detail: openDuplicates > 0 ? `${openDuplicates} pairs to review` : "All pairs resolved",
      state: openDuplicates > 0 ? "now" : "done",
    },
    {
      key: "triage",
      label: "Triage",
      detail: groups.length > 0 ? `${groups.length} suppliers undecided` : "Everything sorted",
      state: groups.length > 0 ? "now" : "done",
    },
    {
      key: "revenue",
      label: "Revenue",
      detail: `${revenue.length - 1} entries recorded`,
      state: revenue.length > 1 ? "done" : "todo",
    },
    {
      key: "export",
      label: "Export",
      detail: preflight.readyToFile ? "Ready to file" : `${preflight.unsortedCount} items still unsorted`,
      state: preflight.readyToFile ? "done" : "todo",
    },
  ];
  // First non-done step is "now", the rest after it are "todo".
  let seenNow = false;
  for (const s of steps) {
    if (s.state === "done") continue;
    if (!seenNow) {
      s.state = "now";
      seenNow = true;
    } else {
      s.state = "todo";
    }
  }

  return (
    <>
      <div className="phead">
        <h1>Plan</h1>
        <div className="k">Where the year stands and what to pick up next</div>
      </div>

      <PlanYearTimeline taxYear={SELECTED_TAX_YEAR} quarters={quarters} />

      <div className="steps">
        <div className="steplist">
          <h2>Up next</h2>
          {steps.map((s, i) => (
            <div className={`step ${s.state}`} key={s.key}>
              <span className="sd">{s.state === "done" ? "✓" : i + 1}</span>
              <span className="st">
                <b>{s.label}</b>
                <small>{s.detail}</small>
              </span>
              {s.state === "now" && (
                <a className="btn2 go" href={`/${s.key}`}>
                  Continue
                </a>
              )}
            </div>
          ))}
        </div>
        <div>
          <div className="steplist" style={{ marginBottom: 16 }}>
            <h2>Pick up where you left off</h2>
            <div className="sess">
              <div className="sesscard">
                <span className="si">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M12 3v12m0 0l-4-4m4 4l4-4" />
                    <path d="M5 21h14" />
                  </svg>
                </span>
                <span>
                  <b>Catch-up import</b>
                  <small>Both accounts &middot; resumes automatically from the last checkpoint</small>
                </span>
                <a className="btn2" href="/import">
                  Start
                </a>
              </div>
              {groups.length > 0 && (
                <div className="sesscard">
                  <span className="si">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M4 6h16M4 12h16M4 18h10" />
                    </svg>
                  </span>
                  <span>
                    <b>Sort suppliers</b>
                    <small>{groups.length} suppliers remaining</small>
                  </span>
                  <a className="btn2" href="/triage">
                    Resume
                  </a>
                </div>
              )}
            </div>
          </div>
          <div className="steplist">
            <h2>Learning</h2>
            <div className="step done" style={{ padding: "6px 4px" }}>
              <span className="sd">&middot;</span>
              <span className="st">
                <b>{vendorRules.length} supplier rules</b>
                <small>Auto-sorts matching vendors on future imports</small>
              </span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
