"use client";

import { useState } from "react";

interface QuarterView {
  quarter: string;
  dateRange: string;
  deadlineLabel: string;
  count: number;
  isNow: boolean;
  fillPct: number;
  dueClass: "ok" | "soon" | "later";
}

interface Props {
  taxYear: string;
  quarters: QuarterView[];
}

export function PlanYearTimeline({ taxYear, quarters }: Props) {
  const [basis, setBasis] = useState<"annual" | "quarterly">("quarterly");
  const displayYear = `${taxYear.slice(0, 4)}–${taxYear.slice(5)}`;

  return (
    <div className="ytimeline">
      <div className="yt-h">
        <span className="y">{displayYear}</span>
        <span style={{ display: "flex", gap: 14, alignItems: "center" }}>
          <span className="yswitch">
            <button className="chip sel">{displayYear}</button>
          </span>
          <span style={{ width: 1, height: 20, background: "var(--line-2)" }} />
          <span className="yswitch">
            <button className={`chip${basis === "annual" ? " sel" : ""}`} onClick={() => setBasis("annual")}>
              Annual
            </button>
            <button className={`chip${basis === "quarterly" ? " sel" : ""}`} onClick={() => setBasis("quarterly")}>
              Quarterly MTD
            </button>
          </span>
        </span>
      </div>

      {basis === "quarterly" ? (
        <div className="qtrack">
          {quarters.map((q) => (
            <div className={`q${q.isNow ? " now" : ""}`} key={q.quarter}>
              <div className="qn">{q.quarter}</div>
              <div className="qd">{q.dateRange}</div>
              <div className="qfill">
                <i style={{ width: `${q.fillPct}%` }} />
              </div>
              <div className="qs">{q.count} items imported</div>
              <span className={`due ${q.dueClass}`}>File by {q.deadlineLabel}</span>
            </div>
          ))}
        </div>
      ) : (
        <div>
          <div className="q" style={{ padding: "16px 18px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <span className="qn">Full year</span>
              <span className="qs num">
                {quarters.reduce((s, q) => s + q.count, 0)} items imported across the year
              </span>
            </div>
            <div className="qfill" style={{ margin: "13px 0 12px" }}>
              <i style={{ width: "100%" }} />
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <span className="due later">One return for the whole year</span>
            </div>
          </div>
          <div className="qs" style={{ marginTop: 12, color: "var(--ink-3)" }}>
            Import, triage and export work exactly the same, without quarterly deadlines.
          </div>
        </div>
      )}
    </div>
  );
}
