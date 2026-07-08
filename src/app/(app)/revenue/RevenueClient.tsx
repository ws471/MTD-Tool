"use client";

import { useState } from "react";
import { addManualRevenueAction } from "@/lib/app/actions";
import type { RevenueRow, RevenueType } from "@/lib/workbook/types";

const TYPE_LABELS: Record<RevenueType, string> = {
  self_employment: "Self-employment",
  uk_dividends: "UK dividends",
  uk_savings_interest: "UK savings interest",
  other_taxable: "Other taxable",
};

export function RevenueClient({ revenue: initial }: { revenue: RevenueRow[] }) {
  const [revenue, setRevenue] = useState(initial);
  const [type, setType] = useState<RevenueType>("self_employment");
  const [date, setDate] = useState("2026-07-07");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function addManual() {
    setError(null);
    try {
      await addManualRevenueAction({ date, amount, type, reference });
      setRevenue((r) => [
        ...r,
        {
          id: `pending_${Date.now()}`,
          date,
          description: reference || TYPE_LABELS[type],
          amount: Number(amount).toFixed(2),
          type,
          source: "manual",
          source_ref: "",
          reference,
          created_at: date,
          tax_year: "",
          mtd_quarter: "",
        },
      ]);
      setAmount("");
      setReference("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add entry");
    }
  }

  return (
    <>
      <div className="duo">
        <div className="card">
          <h2>Import invoice</h2>
          <div className="one">Drop a raised invoice, confirm what it reads</div>
          <div className="drop">
            <b>Drop invoice PDF</b>or click to browse
          </div>
        </div>
        <div className="card">
          <h2>Add income</h2>
          <div className="one">Dividends, interest, anything without a document</div>
          <label className="f">Type</label>
          <select className="inp" value={type} onChange={(e) => setType(e.target.value as RevenueType)}>
            {Object.entries(TYPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <div className="row2" style={{ margin: "14px 0" }}>
            <div>
              <label className="f">Date</label>
              <input className="inp" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <label className="f">Amount</label>
              <input
                className="inp num"
                placeholder="£0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
          </div>
          <input
            className="inp"
            placeholder="Reference (optional)"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            style={{ marginBottom: 14 }}
          />
          {error && <div style={{ color: "var(--err)", fontSize: 12.5, marginBottom: 10 }}>{error}</div>}
          <button className="btn" onClick={addManual}>
            Add
          </button>
        </div>
      </div>

      <div className="sheet" style={{ marginTop: 16 }}>
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Description</th>
              <th>Type</th>
              <th className="r">Amount</th>
            </tr>
          </thead>
          <tbody>
            {revenue.map((r) => (
              <tr key={r.id}>
                <td className="num">{r.date}</td>
                <td>{r.description}</td>
                <td>{TYPE_LABELS[r.type]}</td>
                <td className="r num">£{Number(r.amount).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
