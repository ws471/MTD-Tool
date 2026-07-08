"use client";

import { useEffect, useRef, useState } from "react";
import {
  decideSupplierAction,
  undoSupplierDecisionAction,
  categoriseItemsAction,
  resolveFlaggedAction,
} from "@/lib/app/actions";
import type { Sa103BoxRow, TransactionRow } from "@/lib/workbook/types";

interface SupplierGroupView {
  vendor: string;
  count: number;
  total: number;
  mixed: boolean;
  lines?: { sourceRef: string; date: string; description: string; amount: string }[];
}
interface DecidedView {
  vendor: string;
  count: number;
  total: number;
  decision: "business" | "personal";
}
interface Props {
  groups: SupplierGroupView[];
  decided: DecidedView[];
  totalSuppliers: number;
  businessItems: TransactionRow[];
  flaggedItems: TransactionRow[];
  boxes: Sa103BoxRow[];
}

function money(n: number): string {
  return `£${n.toFixed(2)}`;
}

export function TriageClient({ groups: initialGroups, decided: initialDecided, totalSuppliers, businessItems, flaggedItems, boxes }: Props) {
  const [stage, setStage] = useState(1);
  const [groups, setGroups] = useState(initialGroups);
  const [decided, setDecided] = useState(initialDecided);
  const [focusIdx, setFocusIdx] = useState(0);
  const [leavingVendor, setLeavingVendor] = useState<string | null>(null);
  const [openVendor, setOpenVendor] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; undoVendor: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setGroups(initialGroups);
  }, [initialGroups]);
  useEffect(() => {
    setDecided(initialDecided);
  }, [initialDecided]);

  const decidedCount = totalSuppliers - groups.length;

  function showToast(text: string, undoVendor: string) {
    setToast({ text, undoVendor });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }

  async function decide(vendor: string, decision: "business" | "personal") {
    const group = groups.find((g) => g.vendor === vendor);
    if (!group) return;
    setLeavingVendor(vendor);
    setTimeout(async () => {
      setGroups((gs) => gs.filter((g) => g.vendor !== vendor));
      setDecided((ds) => [{ vendor: group.vendor, count: group.count, total: group.total, decision }, ...ds]);
      setLeavingVendor(null);
      setFocusIdx((i) => Math.max(0, Math.min(i, groups.length - 2)));
      showToast(`<b>${vendor}</b> marked ${decision === "business" ? "business" : "personal"}`, vendor);
      await decideSupplierAction(vendor, decision);
    }, 320);
  }

  async function undo(vendor: string) {
    setDecided((ds) => ds.filter((d) => d.vendor !== vendor));
    setToast(null);
    await undoSupplierDecisionAction(vendor);
    // The server action clears status; re-fetch happens via revalidatePath on next nav,
    // but for immediate feedback we optimistically restore the row locally too.
    const restored = initialGroups.find((g) => g.vendor === vendor);
    if (restored) setGroups((gs) => [restored, ...gs.filter((g) => g.vendor !== vendor)]);
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (stage !== 1) return;
      const tag = (document.activeElement?.tagName ?? "").toUpperCase();
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

      const focused = groups[focusIdx];
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setFocusIdx((i) => Math.min(i + 1, groups.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setFocusIdx((i) => Math.max(i - 1, 0));
      } else if (e.key.toLowerCase() === "b" && focused) {
        decide(focused.vendor, "business");
      } else if (e.key.toLowerCase() === "x" && focused) {
        decide(focused.vendor, "personal");
      } else if (e.key === "Enter" && focused?.mixed) {
        setOpenVendor((v) => (v === focused.vendor ? null : focused.vendor));
      } else if (e.key.toLowerCase() === "z" && toast) {
        undo(toast.undoVendor);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, groups, focusIdx, toast]);

  return (
    <>
      <div className="phead">
        <h1>Triage</h1>
        <div className="k">2026-27 &middot; both accounts</div>
      </div>

      <div className="journey">
        <button className={`jstep${stage === 1 ? " on" : ""}`} onClick={() => setStage(1)}>
          <span className="dot">1</span>Sort suppliers <span className="sub">&middot; {groups.length} left</span>
        </button>
        <span className="jconn" />
        <button className={`jstep${stage === 2 ? " on" : ""}`} onClick={() => setStage(2)}>
          <span className="dot">2</span>Categorise{" "}
          <span className="sub">&middot; {businessItems.filter((t) => t.sa103_box === "").length} left</span>
        </button>
        <span className="jconn" />
        <button className={`jstep${stage === 3 ? " on" : ""}`} onClick={() => setStage(3)}>
          <span className="dot">3</span>Review <span className="sub">&middot; {flaggedItems.length} flagged</span>
        </button>
      </div>

      {stage === 1 && (
        <>
          <div className="pstrip">
            <div className="pbar">
              <i style={{ width: `${totalSuppliers ? (decidedCount / totalSuppliers) * 100 : 0}%` }} />
            </div>
            <span className="pnum num">
              {decidedCount} of {totalSuppliers} suppliers decided
            </span>
          </div>

          <div>
            {groups.map((g, i) => (
              <div key={g.vendor}>
                <div
                  className={`qrow${i === focusIdx ? " focus" : ""}${leavingVendor === g.vendor ? " leaving" : ""}`}
                  onClick={() => setFocusIdx(i)}
                >
                  <span className="who">
                    <b>{g.vendor}</b>
                    <small>
                      {g.count} item{g.count === 1 ? "" : "s"}
                    </small>
                  </span>
                  <span className="meta">
                    <span className="n num">{g.count} items</span>
                    <span className="tot num">{money(g.total)}</span>
                    <span className="acts">
                      <button className="pill b" onClick={(e) => { e.stopPropagation(); decide(g.vendor, "business"); }}>
                        Business<kbd>B</kbd>
                      </button>
                      <button className="pill x" onClick={(e) => { e.stopPropagation(); decide(g.vendor, "personal"); }}>
                        Personal<kbd>X</kbd>
                      </button>
                      {g.mixed && (
                        <button
                          className="pill"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenVendor((v) => (v === g.vendor ? null : g.vendor));
                          }}
                        >
                          Sort items<kbd>&#8629;</kbd>
                        </button>
                      )}
                    </span>
                  </span>
                </div>
                {g.mixed && (
                  <div className={`qlines${openVendor === g.vendor ? " open" : ""}`}>
                    {g.lines?.map((line) => (
                      <div className="qline" key={line.sourceRef}>
                        <span className="date num">{line.date}</span>
                        <span className="d">
                          <b>{line.description}</b>
                        </span>
                        <span className="amt num">{line.amount ? money(Number(line.amount)) : "—"}</span>
                        <span className="lacts">
                          <button className="mini">Business</button>
                          <button className="mini">Personal</button>
                          <button className="mini">Not sure</button>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="legend">
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd>move
            </span>
            <span>
              <kbd>B</kbd>business
            </span>
            <span>
              <kbd>X</kbd>personal
            </span>
            <span>
              <kbd>Enter</kbd>sort items
            </span>
            <span>
              <kbd>Z</kbd>undo
            </span>
          </div>

          <div className="decided-h">Decided</div>
          <div>
            {decided.map((d) => (
              <div className="drow" key={d.vendor}>
                <span>
                  {d.vendor}{" "}
                  <span className="num" style={{ fontSize: "11.5px", color: "var(--ink-3)" }}>
                    &middot; {d.count} items &middot; {money(d.total)}
                  </span>
                </span>
                <span className={`tag ${d.decision === "business" ? "biz" : "per"}`}>
                  {d.decision === "business" ? "business" : "personal"}
                </span>
                <button className="undo" onClick={() => undo(d.vendor)}>
                  undo
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {stage === 2 && (
        <Stage2 items={businessItems.filter((t) => t.sa103_box === "" || t.needs_review === "TRUE")} boxes={boxes} />
      )}

      {stage === 3 && <Stage3 items={flaggedItems} />}

      {toast && (
        <div className="toast show">
          <span dangerouslySetInnerHTML={{ __html: toast.text }} />
          <button onClick={() => undo(toast.undoVendor)}>Undo</button>
        </div>
      )}
    </>
  );
}

function Stage2({ items, boxes }: { items: TransactionRow[]; boxes: Sa103BoxRow[] }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rows, setRows] = useState(items);

  function toggle(sourceRef: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(sourceRef)) next.delete(sourceRef);
      else next.add(sourceRef);
      return next;
    });
  }

  async function applyBox(box: string) {
    const refs = [...selected];
    if (refs.length === 0) return;
    setRows((rs) => rs.map((r) => (refs.includes(r.source_ref) ? { ...r, sa103_box: box } : r)));
    setSelected(new Set());
    await categoriseItemsAction(refs, box, false);
  }

  return (
    <div>
      {selected.size > 0 && (
        <div className="card" style={{ marginBottom: 16, display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 13 }}>{selected.size} selected</span>
          <select className="inp" style={{ maxWidth: 280 }} onChange={(e) => applyBox(e.target.value)} defaultValue="">
            <option value="" disabled>
              Apply category to selection&hellip;
            </option>
            {boxes.map((b) => (
              <option key={b.box} value={b.box}>
                {b.box} {b.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {rows.map((t) => (
        <div className="qline" style={{ gridTemplateColumns: "24px 72px 1fr 96px 220px" }} key={t.source_ref}>
          <input type="checkbox" checked={selected.has(t.source_ref)} onChange={() => toggle(t.source_ref)} />
          <span className="date num">{t.date}</span>
          <span className="d">
            <b>{t.description}</b>
            <small>{t.vendor}</small>
          </span>
          <span className="amt num">{money(Number(t.amount) || 0)}</span>
          <select
            className="inp"
            defaultValue={t.sa103_box}
            onChange={async (e) => {
              const box = e.target.value;
              setRows((rs) => rs.map((r) => (r.source_ref === t.source_ref ? { ...r, sa103_box: box } : r)));
              await categoriseItemsAction([t.source_ref], box, false);
            }}
          >
            <option value="">Category&hellip;</option>
            {boxes.map((b) => (
              <option key={b.box} value={b.box}>
                {b.box} {b.name}
              </option>
            ))}
          </select>
        </div>
      ))}
      {rows.length === 0 && <div className="card">Every business item has a category.</div>}
    </div>
  );
}

function Stage3({ items }: { items: TransactionRow[] }) {
  const [rows, setRows] = useState(items);

  async function resolve(sourceRef: string) {
    setRows((rs) => rs.filter((r) => r.source_ref !== sourceRef));
    await resolveFlaggedAction(sourceRef, "");
  }

  return (
    <div>
      {rows.map((t) => (
        <div className="qline" style={{ gridTemplateColumns: "72px 1fr 96px auto" }} key={t.source_ref}>
          <span className="date num">{t.date}</span>
          <span className="d">
            <b>{t.description}</b>
            <small>{t.review_notes}</small>
          </span>
          <span className="amt num">{t.amount ? money(Number(t.amount)) : "—"}</span>
          <button className="pill b" onClick={() => resolve(t.source_ref)}>
            Resolve
          </button>
        </div>
      ))}
      {rows.length === 0 && <div className="card">Nothing flagged for review.</div>}
    </div>
  );
}
