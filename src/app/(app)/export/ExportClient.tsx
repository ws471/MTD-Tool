"use client";

import { useState } from "react";
import { generateExportCsvAction } from "@/lib/app/actions";
import type { PeriodFigures } from "@/lib/export/figures";
import type { PreflightResult } from "@/lib/export/preflight";
import type { Sa103BoxRow } from "@/lib/workbook/types";

interface PeriodView {
  quarter: "Q1" | "Q2" | "Q3" | "Q4";
  label: string;
  deadline: string;
  figures: PeriodFigures;
  preflight: PreflightResult;
}

function money(n: number): string {
  return `£${n.toFixed(2)}`;
}

function download(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

interface ExportClientProps {
  taxYear: string;
  periods: PeriodView[];
  boxes: Sa103BoxRow[];
  quickBooksFormatStatus: "amber_unverified" | "green";
}

export function ExportClient({ taxYear, periods, boxes, quickBooksFormatStatus }: ExportClientProps) {
  const [quarter, setQuarter] = useState<PeriodView["quarter"]>("Q1");
  const period = periods.find((p) => p.quarter === quarter)!;
  const boxNameByNumber = new Map(boxes.map((b) => [b.box, b.name]));

  async function exportCsv(format: "quickbooks" | "generic") {
    const csv = await generateExportCsvAction(taxYear, quarter, format);
    download(`mtd-export-${taxYear}-${quarter}-${format}.csv`, csv);
  }

  return (
    <>
      <div style={{ display: "flex", gap: 8, marginTop: 22 }}>
        <span style={{ width: 14 }} />
        {periods.map((p) => (
          <button
            key={p.quarter}
            className={`chip${p.quarter === quarter ? " sel" : ""}`}
            onClick={() => setQuarter(p.quarter)}
          >
            {p.quarter}
          </button>
        ))}
      </div>
      <div className="exgrid">
        <div className="card extable">
          <div className="xh">
            <h2>
              {period.quarter} &middot; {period.label}
            </h2>
            <span style={{ fontSize: 11, color: "var(--ink-3)" }}>File by {period.deadline}</span>
          </div>
          <div className="one">Only confirmed business items, duplicates suppressed</div>
          <div className="exrow">
            <span className="l">Trade income</span>
            <span className="v num">{money(period.figures.tradeIncome)}</span>
          </div>
          {Object.entries(period.figures.expensesByBox)
            .filter(([, amount]) => amount !== 0)
            .map(([box, amount]) => (
              <div className="exrow" key={box}>
                <span className="l">
                  {box} &middot; {boxNameByNumber.get(box) ?? ""}
                </span>
                <span className="v num">{money(amount)}</span>
              </div>
            ))}
          <div className="exrow tot">
            <span className="l">Total expenses</span>
            <span className="v num">{money(period.figures.totalExpenses)}</span>
          </div>
          <div className="netband">
            <span className="l">{period.quarter} profit</span>
            <span className="v num">{money(period.figures.profit)}</span>
          </div>
        </div>
        <div>
          <div className="card" style={{ marginBottom: 16 }}>
            <h2>Send to</h2>
            <div className="one">Formats the same figures for your filing software</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button className="btn hot" onClick={() => exportCsv("quickbooks")}>
                QuickBooks CSV
                {quickBooksFormatStatus === "amber_unverified" && (
                  <span
                    style={{
                      marginLeft: 8,
                      fontSize: 10.5,
                      fontWeight: 500,
                      padding: "2px 8px",
                      borderRadius: 100,
                      background: "var(--amber-bg)",
                      color: "var(--amber)",
                    }}
                  >
                    unverified format
                  </span>
                )}
              </button>
              <button className="btn2" onClick={() => exportCsv("generic")}>
                Generic MTD CSV
              </button>
            </div>
            {quickBooksFormatStatus === "amber_unverified" && (
              <div style={{ fontSize: 11.5, color: "var(--amber)", marginTop: 10 }}>
                Not yet confirmed against a real QuickBooks Sole Trader import (section 12.6). See DECISIONS.md.
              </div>
            )}
          </div>
          <div className="card">
            <h2>Checks</h2>
            <div className="one">Before you file</div>
            <div style={{ fontSize: 12.5, color: "var(--ink-2)", lineHeight: 2 }}>
              <span style={{ color: period.preflight.unsortedCount === 0 ? "var(--sage-ink)" : "var(--amber)" }}>
                {period.preflight.unsortedCount === 0 ? "✓" : "!"}
              </span>{" "}
              {period.preflight.unsortedCount === 0
                ? `No unsorted items in ${period.quarter}`
                : `${period.preflight.unsortedCount} unsorted items in ${period.quarter}`}
              <br />
              <span style={{ color: period.preflight.openDuplicatesCount === 0 ? "var(--sage-ink)" : "var(--amber)" }}>
                {period.preflight.openDuplicatesCount === 0 ? "✓" : "!"}
              </span>{" "}
              {period.preflight.openDuplicatesCount === 0
                ? "No open duplicates"
                : `${period.preflight.openDuplicatesCount} open duplicates`}
              <br />
              {period.preflight.flaggedCount > 0 && (
                <>
                  <span style={{ color: "var(--amber)" }}>!</span> {period.preflight.flaggedCount} items flagged for
                  review
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
