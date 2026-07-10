"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { previewCsvAction, importCsvAction, scanNextSliceAction } from "@/lib/app/actions";
import type { CsvPreviewResult, CsvImportSummary } from "@/lib/app/action-types";
import type { ScanSliceResult } from "@/lib/mail/orchestrator";

interface ImportClientProps {
  hasSearchAccount: boolean;
}

/** Flow 2 (CSV upload + mapping preview) and Flow 3 (email scan progress). */
export function ImportClient({ hasSearchAccount }: ImportClientProps) {
  return (
    <div className="duo">
      <ScanCard hasSearchAccount={hasSearchAccount} />
      <UploadCard />
    </div>
  );
}

// --- Flow 3: email scan with the per-slice progress loop (section 6.2) ---

function ScanCard({ hasSearchAccount }: { hasSearchAccount: boolean }) {
  const router = useRouter();
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runScan() {
    setError(null);
    setScanning(true);
    setStatus("Starting…");
    try {
      // The continuation loop (section 6.2): re-invoke the per-slice action
      // until it reports done, driving a progress bar from the checkpoint
      // counts it returns. Each call is independent server-side, so this is
      // resumable — closing the tab pauses rather than loses the scan.
      let result: ScanSliceResult;
      do {
        result = await scanNextSliceAction();
        setProgress({ done: result.doneSlices, total: result.totalSlices });
        if (result.processed) {
          setStatus(
            `${result.processed.email} · ${result.processed.month} — ${result.processed.transactionsWritten} kept`,
          );
        }
      } while (!result.done);
      setStatus("Scan complete");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Scan failed");
    } finally {
      setScanning(false);
    }
  }

  return (
    <div className="card">
      <h2>Scan email</h2>
      <div className="one">Reads every message, keeps anything that moves money</div>

      {!hasSearchAccount ? (
        <div
          style={{
            padding: 14,
            borderRadius: 12,
            background: "var(--amber-bg)",
            color: "var(--amber)",
            fontSize: 12.5,
            lineHeight: 1.6,
          }}
        >
          Connect an email account first — add one under Settings &rarr; Search accounts, then the scan unlocks
          here.
          <div style={{ marginTop: 10 }}>
            <a className="btn2" href="/settings">
              Go to Settings
            </a>
          </div>
        </div>
      ) : (
        <>
          <div style={{ fontSize: 12.5, color: "var(--ink-3)", marginBottom: 14, lineHeight: 1.6 }}>
            Scans all connected accounts from the start of your earliest tax year to today, one month at a time.
            Resumes automatically from the last checkpoint if interrupted.
          </div>
          {progress && (
            <div style={{ marginBottom: 14 }}>
              <div className="qfill" style={{ marginBottom: 6 }}>
                <i style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
              </div>
              <div style={{ fontSize: 11.5, color: "var(--ink-3)" }}>
                {progress.done} / {progress.total} slices{status ? ` · ${status}` : ""}
              </div>
            </div>
          )}
          {error && <div style={{ color: "var(--err)", fontSize: 12.5, marginBottom: 10 }}>{error}</div>}
          <button className="btn hot" onClick={runScan} disabled={scanning}>
            {scanning ? "Scanning…" : "Scan"}
          </button>
        </>
      )}
    </div>
  );
}

// --- Flow 2: statement CSV upload with mapping preview (section 6.3) ---

function UploadCard() {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<(CsvPreviewResult & { filename: string; content: string }) | null>(null);
  const [summary, setSummary] = useState<CsvImportSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onPick(file: File | undefined) {
    if (!file) return;
    setError(null);
    setSummary(null);
    setBusy(true);
    try {
      const content = await file.text();
      const result = await previewCsvAction(content);
      setPreview({ ...result, filename: file.name, content });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read that CSV");
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function confirmImport() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const result = await importCsvAction(preview.filename, preview.content, preview.mapping, preview.headerFingerprint);
      setSummary(result);
      setPreview(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  const columnName = (index: number) => preview?.headers[index] ?? `col ${index}`;

  return (
    <div className="card">
      <h2>Upload statements</h2>
      <div className="one">Any bank or card CSV, columns detected automatically</div>

      {preview ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 12, color: "var(--ink-3)", lineHeight: 1.6 }}>
            <b>{preview.filename}</b> —{" "}
            {preview.mode === "saved"
              ? "recognised from a saved mapping, ready to import."
              : "detected these columns. Check the five-row preview, then import."}
            <div style={{ marginTop: 6 }}>
              Date: <b>{columnName(preview.mapping.date)}</b> · Description:{" "}
              <b>{columnName(preview.mapping.description)}</b> · Amount: <b>{columnName(preview.mapping.amount)}</b> ·{" "}
              {preview.mapping.accountType === "current" ? "current account" : "credit card"} ·{" "}
              {preview.mapping.signConvention === "debits_negative" ? "debits negative" : "debits positive"}
            </div>
          </div>
          <div className="sheet" style={{ margin: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th className="r">Amount</th>
                </tr>
              </thead>
              <tbody>
                {preview.previewRows.map((r, i) => (
                  <tr key={i}>
                    <td className="num">{r.date}</td>
                    <td>{r.description}</td>
                    <td className="r num">£{r.amount.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {error && <div style={{ color: "var(--err)", fontSize: 12.5 }}>{error}</div>}
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={confirmImport} disabled={busy}>
              {busy ? "Importing…" : "Import"}
            </button>
            <button className="btn2" onClick={() => setPreview(null)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,text/csv"
            style={{ display: "none" }}
            onChange={(e) => onPick(e.target.files?.[0])}
          />
          <div
            className="drop"
            role="button"
            tabIndex={0}
            onClick={() => !busy && fileInput.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !busy && fileInput.current?.click()}
            style={{ cursor: busy ? "default" : "pointer" }}
          >
            <b>{busy ? "Reading…" : "Drop CSV"}</b>
            {busy ? "detecting columns" : "or click to browse"}
          </div>
          {summary && (
            <div style={{ fontSize: 12.5, color: "var(--sage-ink)", marginTop: 12, lineHeight: 1.6 }}>
              Imported {summary.imported} rows.
              {summary.excludedCredits + summary.excludedTransfers > 0 &&
                ` Excluded ${summary.excludedCredits} credit(s) and ${summary.excludedTransfers} transfer(s).`}
              {summary.skippedDuplicates > 0 && ` Skipped ${summary.skippedDuplicates} already-imported row(s).`}
            </div>
          )}
          {error && <div style={{ color: "var(--err)", fontSize: 12.5, marginTop: 10 }}>{error}</div>}
        </>
      )}
    </div>
  );
}
