import { describe, it, expect } from "vitest";
import { planQuarters, planAnnual, upNextChecklist, catchUpResumePoint } from "./plan-view";
import { canonicalTransactions, canonicalRevenue } from "@/lib/export/canonical-ledger.fixture";

describe("planQuarters (dates + deadlines from constants, section 6.1)", () => {
  const quarters = planQuarters("2026-27", new Date(2026, 6, 7)); // 7 Jul 2026

  it("returns the four statutory quarterly deadlines", () => {
    expect(quarters.map((q) => q.deadline)).toEqual([
      new Date(2026, 7, 7), // 7 Aug 2026
      new Date(2026, 10, 7), // 7 Nov 2026
      new Date(2027, 1, 7), // 7 Feb 2027
      new Date(2027, 4, 7), // 7 May 2027
    ]);
  });

  it("marks Q1 (6 Apr - 5 Jul) as past and Q2 as current on 7 Jul 2026", () => {
    expect(quarters[0]!.status).toBe("past"); // Q1 ended 5 Jul
    expect(quarters[1]!.status).toBe("current"); // Q2 6 Jul - 5 Oct
    expect(quarters[3]!.status).toBe("upcoming");
  });

  it("computes days until each deadline from today", () => {
    // 7 Jul 2026 -> 7 Aug 2026 = 31 days
    expect(quarters[0]!.daysUntilDeadline).toBe(31);
  });
});

describe("planAnnual", () => {
  it("returns 31 Jan and 31 Jul after the year end", () => {
    const a = planAnnual("2025-26"); // year ends 5 Apr 2026
    expect(a.fileAndPayDeadline).toEqual(new Date(2027, 0, 31)); // 31 Jan 2027
    expect(a.paymentOnAccountDeadline).toEqual(new Date(2027, 6, 31)); // 31 Jul 2027
  });
});

describe("upNextChecklist (counts match the underlying data, section 12.7)", () => {
  const transactions = canonicalTransactions();
  const revenue = canonicalRevenue();
  const steps = upNextChecklist(transactions, revenue, "2025-26");
  const byKey = Object.fromEntries(steps.map((s) => [s.key, s]));

  it("import count equals the number of transactions", () => {
    expect(byKey.import!.count).toBe(13);
    expect(byKey.import!.done).toBe(true);
  });

  it("duplicates count equals the open duplicate groups (d01 is confirmed, so zero open)", () => {
    // d01 has a dup_primary set (TRUE/FALSE), so it is resolved, not open.
    expect(byKey.duplicates!.count).toBe(0);
    expect(byKey.duplicates!.done).toBe(true);
  });

  it("triage count equals undecided suppliers (Foshan not_sure + Screwfix unprocessed)", () => {
    // Only the not_sure (Foshan) and unprocessed (Screwfix) rows are undecided.
    expect(byKey.triage!.count).toBe(2);
    expect(byKey.triage!.done).toBe(false);
  });

  it("revenue count equals the number of revenue entries", () => {
    expect(byKey.revenue!.count).toBe(5);
  });

  it("export is period-specific: 2025-26 has no unsorted items (ready to file)", () => {
    // The unsorted rows (Foshan not_sure, Screwfix unprocessed) are both in
    // 2026-27, so the 2025-26 year is clean.
    expect(byKey.export!.count).toBe(0);
    expect(byKey.export!.done).toBe(true);
  });

  it("export for 2026-27 is not ready — the year's unsorted items remain", () => {
    const steps2627 = upNextChecklist(transactions, revenue, "2026-27");
    const exportStep = steps2627.find((s) => s.key === "export")!;
    expect(exportStep.count).toBe(2); // Foshan + Screwfix
    expect(exportStep.done).toBe(false);
  });
});

describe("catchUpResumePoint (resumes from the true checkpoint, section 12.7)", () => {
  const range = { from: new Date(2025, 7, 1), to: new Date(2025, 10, 30) }; // Aug-Nov 2025 = 4 months

  it("resumes from the first month with no done checkpoint", () => {
    const checkpoints = [
      { month: "2025-08", status: "done" as const },
      { month: "2025-09", status: "done" as const },
    ];
    const r = catchUpResumePoint(range, checkpoints);
    expect(r.monthsTotal).toBe(4);
    expect(r.monthsDone).toBe(2);
    expect(r.resumeMonth).toBe("2025-10"); // first month not done
    expect(r.complete).toBe(false);
  });

  it("treats a 'partial' month as not done (matches the orchestrator's skip rule)", () => {
    const checkpoints = [
      { month: "2025-08", status: "done" as const },
      { month: "2025-09", status: "partial" as const },
    ];
    expect(catchUpResumePoint(range, checkpoints).resumeMonth).toBe("2025-09");
  });

  it("reports complete when every month is done", () => {
    const checkpoints = ["2025-08", "2025-09", "2025-10", "2025-11"].map((month) => ({ month, status: "done" as const }));
    const r = catchUpResumePoint(range, checkpoints);
    expect(r.complete).toBe(true);
    expect(r.resumeMonth).toBeNull();
    expect(r.monthsDone).toBe(4);
  });

  it("resumes from the very first month when nothing is checkpointed yet", () => {
    expect(catchUpResumePoint(range, []).resumeMonth).toBe("2025-08");
  });
});
