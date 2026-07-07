import { getDevState } from "@/lib/dev/seed";
import { gridToTransactions, gridToRevenue, gridToVendorRules } from "@/lib/workbook/rows";
import { planQuarters, upNextChecklist, type UpNextStep } from "@/lib/plan/plan-view";
import { PlanYearTimeline } from "./PlanYearTimeline";

const SELECTED_TAX_YEAR = "2026-27";
const TODAY = new Date(2026, 6, 7); // 7 Jul 2026 — matches the session's "current date" context

function formatDate(d: Date): string {
  const day = d.getDate();
  const month = d.toLocaleString("en-GB", { month: "short" });
  return `${day} ${month}`;
}

/** Human-readable detail line for each Up-next step (presentation only; counts come from the module). */
function stepDetail(step: UpNextStep): string {
  switch (step.key) {
    case "import":
      return `${step.count} items imported`;
    case "duplicates":
      return step.count > 0 ? `${step.count} pairs to review` : "All pairs resolved";
    case "triage":
      return step.count > 0 ? `${step.count} suppliers undecided` : "Everything sorted";
    case "revenue":
      return `${step.count} entries recorded`;
    case "export":
      return step.done ? "Ready to file" : `${step.count} items still unsorted`;
  }
}

export default async function PlanPage() {
  const { store, spreadsheetId } = await getDevState();
  const transactions = gridToTransactions(await store.readTab(spreadsheetId, "transactions"));
  const revenue = gridToRevenue(await store.readTab(spreadsheetId, "revenue"));
  const vendorRules = gridToVendorRules(await store.readTab(spreadsheetId, "vendor_rules"));

  const yearTransactions = transactions.filter((t) => t.tax_year === SELECTED_TAX_YEAR);

  // Quarter dates/deadlines/status come straight from the tested plan-view
  // module (single source of truth with the milestone-7 acceptance test);
  // this only adds presentation (date labels, fill %, count per quarter).
  const quarters = planQuarters(SELECTED_TAX_YEAR, TODAY).map((q) => ({
    quarter: q.quarter,
    dateRange: `${formatDate(q.start)} - ${formatDate(q.end)}`,
    deadline: q.deadline,
    deadlineLabel: q.deadline.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
    count: yearTransactions.filter((t) => t.mtd_quarter === q.quarter).length,
    isNow: q.status === "current",
    fillPct: q.status === "upcoming" ? 0 : 100,
    dueClass: (q.daysUntilDeadline < 45 && q.daysUntilDeadline > 0
      ? "soon"
      : q.status === "past"
        ? "ok"
        : "later") as "ok" | "soon" | "later",
  }));

  const checklist = upNextChecklist(transactions, revenue, SELECTED_TAX_YEAR);
  const undecidedSuppliers = checklist.find((s) => s.key === "triage")!.count;

  const steps = checklist.map((s) => ({
    key: s.key,
    label: s.label,
    detail: stepDetail(s),
    state: (s.done ? "done" : "todo") as "done" | "now" | "todo",
  }));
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
              {undecidedSuppliers > 0 && (
                <div className="sesscard">
                  <span className="si">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M4 6h16M4 12h16M4 18h10" />
                    </svg>
                  </span>
                  <span>
                    <b>Sort suppliers</b>
                    <small>{undecidedSuppliers} suppliers remaining</small>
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
