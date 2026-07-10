"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  addManualRevenueAction,
  parseInvoiceAction,
  confirmInvoiceRevenueAction,
} from "@/lib/app/actions";
import type { RevenueRow, RevenueType } from "@/lib/workbook/types";
import { formatIsoDate } from "@/lib/tax/engine";

const TYPE_LABELS: Record<RevenueType, string> = {
  self_employment: "Self-employment",
  uk_dividends: "UK dividends",
  uk_savings_interest: "UK savings interest",
  other_taxable: "Other taxable",
};

/** Editable pre-fill fields parsed from an invoice PDF (section 6.7). */
interface InvoiceDraft {
  client: string;
  invoiceNumber: string;
  date: string;
  total: string;
  filename: string;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

export function RevenueClient({ revenue: initial }: { revenue: RevenueRow[] }) {
  const router = useRouter();
  const today = formatIsoDate(new Date());
  const [type, setType] = useState<RevenueType>("self_employment");
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Invoice upload state.
  const fileInput = useRef<HTMLInputElement>(null);
  const [parsing, setParsing] = useState(false);
  const [draft, setDraft] = useState<InvoiceDraft | null>(null);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [savingInvoice, setSavingInvoice] = useState(false);

  async function addManual() {
    setError(null);
    try {
      await addManualRevenueAction({ date, amount, type, reference });
      setAmount("");
      setReference("");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add entry");
    }
  }

  async function onPickInvoice(file: File | undefined) {
    if (!file) return;
    setInvoiceError(null);
    setParsing(true);
    try {
      const base64 = await fileToBase64(file);
      const extraction = await parseInvoiceAction(base64);
      setDraft({
        client: extraction.client,
        invoiceNumber: extraction.invoiceNumber,
        date: extraction.date,
        total: String(extraction.total),
        filename: file.name,
      });
    } catch (e) {
      setInvoiceError(e instanceof Error ? e.message : "Could not read that invoice");
    } finally {
      setParsing(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function confirmInvoice() {
    if (!draft) return;
    setInvoiceError(null);
    setSavingInvoice(true);
    try {
      const result = await confirmInvoiceRevenueAction(draft);
      if (!result.ok) {
        setInvoiceError(result.error);
        return;
      }
      setDraft(null);
      router.refresh();
    } finally {
      setSavingInvoice(false);
    }
  }

  return (
    <>
      <div className="duo">
        <div className="card">
          <h2>Import invoice</h2>
          <div className="one">Drop a raised invoice, confirm what it reads</div>
          {draft ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 11.5, color: "var(--ink-3)" }}>
                Read from <b>{draft.filename}</b> — check every field, then confirm.
              </div>
              <div>
                <label className="f">Client</label>
                <input
                  className="inp"
                  value={draft.client}
                  onChange={(e) => setDraft({ ...draft, client: e.target.value })}
                />
              </div>
              <div className="row2" style={{ margin: 0 }}>
                <div>
                  <label className="f">Invoice number</label>
                  <input
                    className="inp"
                    value={draft.invoiceNumber}
                    onChange={(e) => setDraft({ ...draft, invoiceNumber: e.target.value })}
                  />
                </div>
                <div>
                  <label className="f">Total</label>
                  <input
                    className="inp num"
                    value={draft.total}
                    onChange={(e) => setDraft({ ...draft, total: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <label className="f">Date</label>
                <input
                  className="inp"
                  type="date"
                  value={draft.date}
                  onChange={(e) => setDraft({ ...draft, date: e.target.value })}
                />
              </div>
              {invoiceError && <div style={{ color: "var(--err)", fontSize: 12.5 }}>{invoiceError}</div>}
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn" onClick={confirmInvoice} disabled={savingInvoice}>
                  {savingInvoice ? "Saving…" : "Confirm & add"}
                </button>
                <button className="btn2" onClick={() => setDraft(null)} disabled={savingInvoice}>
                  Discard
                </button>
              </div>
            </div>
          ) : (
            <>
              <input
                ref={fileInput}
                type="file"
                accept="application/pdf,.pdf"
                style={{ display: "none" }}
                onChange={(e) => onPickInvoice(e.target.files?.[0])}
              />
              <div
                className="drop"
                role="button"
                tabIndex={0}
                onClick={() => !parsing && fileInput.current?.click()}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !parsing && fileInput.current?.click()}
                style={{ cursor: parsing ? "default" : "pointer" }}
              >
                <b>{parsing ? "Reading invoice…" : "Drop invoice PDF"}</b>
                {parsing ? "the AI layer is extracting the fields" : "or click to browse"}
              </div>
              {invoiceError && (
                <div style={{ color: "var(--err)", fontSize: 12.5, marginTop: 10 }}>{invoiceError}</div>
              )}
            </>
          )}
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
            {initial.map((r) => (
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
