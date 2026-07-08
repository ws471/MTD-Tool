"use client";

import { useState } from "react";
import { confirmDuplicateAction, rejectDuplicateAction } from "@/lib/app/actions";

interface Member {
  sourceRef: string;
  source: string;
  date: string;
  description: string;
  vendor: string;
  amount: string;
}
interface Pair {
  groupId: string;
  members: Member[];
}

function money(v: string): string {
  return v ? `£${Number(v).toFixed(2)}` : "—";
}

export function DuplicatesClient({ pairs: initial }: { pairs: Pair[] }) {
  const [pairs, setPairs] = useState(initial);

  async function confirm(pair: Pair) {
    const primary = pair.members.find((m) => m.source === "statement") ?? pair.members[0]!;
    setPairs((ps) => ps.filter((p) => p.groupId !== pair.groupId));
    await confirmDuplicateAction(
      pair.groupId,
      primary.sourceRef,
      pair.members.map((m) => m.sourceRef),
    );
  }

  async function reject(pair: Pair) {
    const primary = pair.members[0]!;
    setPairs((ps) => ps.filter((p) => p.groupId !== pair.groupId));
    await rejectDuplicateAction(
      pair.groupId,
      primary.sourceRef,
      pair.members.map((m) => m.sourceRef),
    );
  }

  if (pairs.length === 0) {
    return <div className="card" style={{ marginTop: 24 }}>No open duplicates. Every pair has been resolved.</div>;
  }

  return (
    <>
      {pairs.map((pair) => {
        const card = pair.members.find((m) => m.source === "statement");
        const email = pair.members.find((m) => m.source !== "statement");
        const a = card ?? pair.members[0]!;
        const b = email ?? pair.members[1] ?? pair.members[0]!;
        return (
          <div className="card" style={{ marginTop: 24 }} key={pair.groupId}>
            <div style={{ fontSize: 13, marginBottom: 14 }}>
              <b style={{ color: "var(--err)" }} className="num">
                {money(a.amount)}
              </b>{" "}
              &middot; same window &middot; {a.vendor}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 12, alignItems: "stretch" }}>
              <div style={{ border: "1px solid var(--line)", borderRadius: 12, padding: "13px 16px", background: "#FBFAF7" }}>
                <div style={{ fontSize: 10, color: "var(--ink-3)", letterSpacing: "0.07em", display: "flex", justifyContent: "space-between" }}>
                  <span>{(b.source ?? "EMAIL").toUpperCase()} &middot; {b.date}</span>
                </div>
                <div style={{ fontWeight: 500, marginTop: 5 }}>{b.description}</div>
                <div className="num" style={{ fontWeight: 600, fontSize: 15 }}>
                  {money(b.amount)}
                </div>
              </div>
              <span style={{ alignSelf: "center", color: "var(--ink-3)" }}>=</span>
              <div style={{ borderRadius: 12, padding: "13px 16px", background: "var(--sage-bg)" }}>
                <div style={{ fontSize: 10, color: "var(--sage-ink)", letterSpacing: "0.07em", display: "flex", justifyContent: "space-between" }}>
                  <span>{(a.source ?? "STATEMENT").toUpperCase()} &middot; {a.date}</span>
                </div>
                <div style={{ fontWeight: 500, marginTop: 5 }}>{a.description}</div>
                <div className="num" style={{ fontWeight: 600, fontSize: 15 }}>
                  {money(a.amount)}
                </div>
                <div style={{ fontSize: 9.5, color: "var(--sage-ink)", letterSpacing: "0.08em", marginTop: 6 }}>
                  KEEP &middot; PROVES PAYMENT
                </div>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
              <button className="btn2" onClick={() => reject(pair)}>
                Not a duplicate
              </button>
              <button className="btn hot" onClick={() => confirm(pair)}>
                Confirm
              </button>
            </div>
          </div>
        );
      })}
    </>
  );
}
