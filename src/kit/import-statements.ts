import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SheetsPort } from "./sheets-client";
import { isStarlingCsv, parseStarlingCsv, type ParsedStatement } from "./statements/starling";
import { commitTransactions, logRun, newRunId, recordsFromStatement, type CommitResult, type TxRecord } from "./transactions";

export interface StatementFile {
  /** Path relative to the statements folder, with forward slashes. Recorded on every row. */
  name: string;
  content: string;
}

export interface ImportReport {
  runId: string;
  accepted: ParsedStatement[];
  rejected: ParsedStatement[];
  /** CSV files that are not this account's export. Left for other importers. */
  ignored: string[];
  /** Lines that also appear in an earlier file of this run (overlapping exports). */
  overlapping: number;
  records: TxRecord[];
  commit: CommitResult | null;
}

/** Every CSV under the statements folder, in a stable order. */
export function readStatementFiles(dir: string): StatementFile[] {
  const out: StatementFile[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.toLowerCase().endsWith(".csv")) {
        out.push({ name: path.relative(dir, full).split(path.sep).join("/"), content: readFileSync(full, "utf8") });
      }
    }
  };
  walk(dir);
  return out;
}

/**
 * Parses every Starling export among the files and builds the records to
 * commit. A statement that does not reconcile is rejected whole: none of
 * its lines are committed.
 */
export function planStarlingImport(files: StatementFile[], runId: string): Omit<ImportReport, "commit"> {
  const accepted: ParsedStatement[] = [];
  const rejected: ParsedStatement[] = [];
  const ignored: string[] = [];
  for (const file of files) {
    if (!isStarlingCsv(file.content)) {
      ignored.push(file.name);
      continue;
    }
    const statement = parseStarlingCsv(file.name, file.content);
    (statement.reconciliation.reconciles ? accepted : rejected).push(statement);
  }
  const seen = new Set<string>();
  const records: TxRecord[] = [];
  let overlapping = 0;
  for (const statement of accepted) {
    for (const record of recordsFromStatement(statement, runId)) {
      const id = String(record.ID);
      if (seen.has(id)) overlapping++;
      else {
        seen.add(id);
        records.push(record);
      }
    }
  }
  return { runId, accepted, rejected, ignored, overlapping, records };
}

export async function importStarling(
  port: SheetsPort,
  files: StatementFile[],
  options: { dryRun?: boolean; cacheDir?: string; now?: Date } = {},
): Promise<ImportReport> {
  const runId = newRunId(options.now);
  const plan = planStarlingImport(files, runId);
  if (options.cacheDir) {
    const folder = path.join(options.cacheDir, "statements", "starling");
    mkdirSync(folder, { recursive: true });
    for (const s of [...plan.accepted, ...plan.rejected]) {
      writeFileSync(path.join(folder, `${s.file.replace(/[\\/]/g, "__")}.json`), JSON.stringify(s, null, 2), "utf8");
    }
  }
  const commit = plan.records.length > 0 ? await commitTransactions(port, plan.records, { dryRun: options.dryRun }) : null;
  if (!options.dryRun) {
    const linesRead = [...plan.accepted, ...plan.rejected].reduce((n, s) => n + s.lines.length + s.unreadable.length, 0);
    const failed = (commit?.problems.length ?? 0) > 0;
    await logRun(port, {
      "Run ID": runId,
      Started: (options.now ?? new Date()).toISOString(),
      Command: "import-statements starling",
      "Rows read": linesRead,
      "Rows written": commit?.written ?? 0,
      "Rows rejected": plan.rejected.reduce((n, s) => n + s.lines.length + s.unreadable.length, 0),
      Result: failed ? "failed" : plan.rejected.length > 0 ? "part" : "ok",
      Note: `${plan.accepted.length} statements accepted, ${plan.rejected.length} rejected, ${commit?.alreadyPresent ?? 0} rows already on the Sheet, ${plan.overlapping} overlapping lines`,
    });
  }
  return { ...plan, commit };
}

const pounds = (pence: number | null) => (pence === null ? "n/a" : (pence / 100).toFixed(2));

/** The report printed by the command line: one block per statement, then the totals. */
export function formatImportReport(report: ImportReport, dryRun: boolean): string[] {
  const out: string[] = [`Run ${report.runId}${dryRun ? " (dry run, nothing written)" : ""}`];
  for (const s of [...report.accepted, ...report.rejected]) {
    const r = s.reconciliation;
    out.push(
      `${r.reconciles ? "ACCEPTED" : "REJECTED"}  ${s.file}: ${r.lines} lines, ${s.firstDate} to ${s.lastDate}, ` +
        `opening ${pounds(r.openingPence)} + movement ${pounds(r.movementPence)} = closing ${pounds(r.closingPence)}`,
    );
    if (r.breaks.length > 0) out.push(`          running balance breaks at file lines: ${r.breaks.slice(0, 20).join(", ")}${r.breaks.length > 20 ? " ..." : ""}`);
    for (const u of s.unreadable.slice(0, 20)) out.push(`          line ${u.line}: ${u.reason}`);
  }
  if (report.ignored.length > 0) out.push(`Not Starling exports, left alone (${report.ignored.length}): ${report.ignored.join(", ")}`);
  if (report.accepted.length + report.rejected.length === 0) out.push("No Starling CSV exports found.");
  out.push(`Lines in accepted statements: ${report.accepted.reduce((n, s) => n + s.lines.length, 0)}. Overlapping lines seen twice: ${report.overlapping}. Records to commit: ${report.records.length}.`);
  if (report.commit) {
    for (const p of report.commit.problems.slice(0, 20)) out.push(`PROBLEM  ${p}`);
    const rows = report.commit.rows;
    out.push(
      `Rows written: ${report.commit.written}. Already on the Sheet: ${report.commit.alreadyPresent}.` +
        (rows ? ` Sheet rows ${rows.first} to ${rows.last}${dryRun ? " would be written" : ""}.` : ""),
    );
  }
  return out;
}
