"use client";

import { useState } from "react";
import { parentSourceRefOf } from "@/lib/aggregator/split-ref";
import type { RevenueRow, TransactionRow, VendorRuleRow } from "@/lib/workbook/types";

interface Props {
  transactions: TransactionRow[];
  revenue: RevenueRow[];
  vendorRules: VendorRuleRow[];
}

const STAG_CLASS: Record<string, string> = {
  business: "biz",
  personal: "per",
  not_sure: "ns",
  unprocessed: "ns",
  superseded: "sup",
};

export function DataClient({ transactions, revenue, vendorRules }: Props) {
  const [tab, setTab] = useState<"transactions" | "revenue" | "rules">("transactions");

  return (
    <>
      <div className="sheetbar">
        <button className={`chip${tab === "transactions" ? " sel" : ""}`} onClick={() => setTab("transactions")}>
          Transactions
        </button>
        <button className={`chip${tab === "revenue" ? " sel" : ""}`} onClick={() => setTab("revenue")}>
          Revenue
        </button>
        <button className={`chip${tab === "rules" ? " sel" : ""}`} onClick={() => setTab("rules")}>
          Supplier rules
        </button>
        <span className="sync">Synced just now &middot; Open in Google Sheets (needs live credentials)</span>
      </div>

      {tab === "transactions" && (
        <div className="sheet">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Description</th>
                <th>Vendor</th>
                <th className="r">Amount</th>
                <th>Status</th>
                <th>SA103</th>
                <th>Quarter</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((t) => {
                const parentRef = parentSourceRefOf(t.source_ref);
                return (
                <tr key={t.id}>
                  <td className="num">{t.date}</td>
                  <td>
                    {t.description}
                    {parentRef !== null && (
                      <span className="splitref" title={`Split from ${parentRef}`}>
                        split item
                      </span>
                    )}
                    {t.status === "superseded" && (
                      <span className="splitref" title={t.review_notes}>
                        replaced by its split rows
                      </span>
                    )}
                  </td>
                  <td>{t.vendor}</td>
                  <td className="r num">{t.amount ? `£${Number(t.amount).toFixed(2)}` : "—"}</td>
                  <td>
                    <span className={`stag ${STAG_CLASS[t.status] ?? "ns"}`}>{t.status.replace("_", " ")}</span>
                  </td>
                  <td>{t.sa103_box || "·"}</td>
                  <td className="num">
                    {t.tax_year} {t.mtd_quarter}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === "revenue" && (
        <div className="sheet">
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
                  <td>{r.type.replace("_", " ")}</td>
                  <td className="r num">£{Number(r.amount).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "rules" && (
        <div className="sheet">
          <table>
            <thead>
              <tr>
                <th>Match</th>
                <th>Type</th>
                <th>Decision</th>
                <th>Default box</th>
                <th>Added</th>
              </tr>
            </thead>
            <tbody>
              {vendorRules.map((v, i) => (
                <tr key={`${v.match}_${i}`}>
                  <td>{v.match}</td>
                  <td>{v.match_type}</td>
                  <td>
                    <span className={`stag ${v.decision === "business" ? "biz" : "per"}`}>{v.decision}</span>
                  </td>
                  <td>{v.default_sa103_box || "·"}</td>
                  <td className="num">{v.added}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
