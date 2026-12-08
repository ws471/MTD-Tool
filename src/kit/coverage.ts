import type { Cell, SheetsPort } from "./sheets-client";
import { columnLetter, tab } from "./sheet-spec";
import type { ParsedStatement } from "./statements/starling";

export type CoverageStatus = "covered" | "part" | "missing" | "";

export interface CoverageGrid {
  accounts: string[];
  months: { month: string; cells: CoverageStatus[] }[];
}

export interface OverlapMismatch {
  account: string;
  fileA: string;
  fileB: string;
  date: string;
  line: string;
  countA: number;
  countB: number;
}

export interface CoverageReport {
  grid: CoverageGrid;
  /** Statements that failed reconciliation. They cover nothing. */
  rejected: string[];
  /** Pairs of files for one account whose date ranges overlap. */
  overlaps: { account: string; fileA: string; fileB: string; from: string; to: string; sharedDays: number }[];
  mismatches: OverlapMismatch[];
  missing: { account: string; month: string }[];
  part: { account: string; month: string }[];
}

/** The twelve calendar months a tax year label such as 2025-26 starts in: April to March. */
export function monthsOfTaxYear(taxYear: string): string[] {
  const start = Number(taxYear.slice(0, 4));
  const out: string[] = [];
  for (let i = 0; i < 12; i++) {
    const m = ((3 + i) % 12) + 1;
    out.push(`${m >= 4 ? start : start + 1}-${String(m).padStart(2, "0")}`);
  }
  return out;
}

interface Segment {
  first: string;
  last: string;
  closingPence: number | null;
}

/**
 * Joins an account's accepted statements into unbroken stretches. Two
 * statements join when their date ranges overlap or touch, or when the
 * later one opens on the balance the earlier one closed on, which proves
 * nothing happened in between.
 */
export function segmentsFor(statements: ParsedStatement[]): Segment[] {
  const sorted = statements
    .filter((s) => s.reconciliation.reconciles && s.firstDate && s.lastDate)
    .sort((a, b) => a.firstDate!.localeCompare(b.firstDate!) || a.lastDate!.localeCompare(b.lastDate!));
  const segments: Segment[] = [];
  for (const s of sorted) {
    const current = segments[segments.length - 1];
    const joins =
      current &&
      (s.firstDate! <= current.last ||
        (current.closingPence !== null && s.reconciliation.openingPence === current.closingPence));
    if (current && joins) {
      if (s.lastDate! >= current.last) {
        current.last = s.lastDate!;
        current.closingPence = s.reconciliation.closingPence;
      }
    } else {
      segments.push({ first: s.firstDate!, last: s.lastDate!, closingPence: s.reconciliation.closingPence });
    }
  }
  return segments;
}

/**
 * Month by account grid. A month is covered when one unbroken stretch of
 * statements reaches across it, part covered when a break between
 * statements falls inside it, and missing when no statement reaches it.
 * Months that have not started yet are left blank.
 */
export function coverageGrid(statements: ParsedStatement[], accounts: string[], taxYears: string[], today: string): CoverageGrid {
  const months = taxYears.flatMap(monthsOfTaxYear);
  const segments = new Map(accounts.map((a) => [a, segmentsFor(statements.filter((s) => s.account === a))]));
  return {
    accounts,
    months: months.map((month) => ({
      month,
      cells: accounts.map((account): CoverageStatus => {
        if (`${month}-01` > today) return "";
        const touching = segments.get(account)!.filter((seg) => seg.first.slice(0, 7) <= month && seg.last.slice(0, 7) >= month);
        if (touching.length === 0) return "missing";
        return touching.length === 1 ? "covered" : "part";
      }),
    })),
  };
}

const lineKey = (l: ParsedStatement["lines"][number]) => [l.counterParty, l.reference, l.type, (l.amountPence / 100).toFixed(2)].join(" | ");

/**
 * Compares every pair of overlapping exports for one account. On each day
 * strictly inside both files' date ranges, the count of each identical
 * line must be the same in both: two in each file means two payments. The
 * first and last day of a file are left out because an export can stop
 * part way through a day.
 */
export function compareOverlaps(statements: ParsedStatement[]): Pick<CoverageReport, "overlaps" | "mismatches"> {
  const overlaps: CoverageReport["overlaps"] = [];
  const mismatches: OverlapMismatch[] = [];
  const usable = statements.filter((s) => s.reconciliation.reconciles && s.firstDate && s.lastDate);
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      const a = usable[i]!;
      const b = usable[j]!;
      if (a.account !== b.account) continue;
      const from = a.firstDate! > b.firstDate! ? a.firstDate! : b.firstDate!;
      const to = a.lastDate! < b.lastDate! ? a.lastDate! : b.lastDate!;
      if (from > to) continue;
      const inside = (d: string) => d > a.firstDate! && d < a.lastDate! && d > b.firstDate! && d < b.lastDate!;
      const count = (s: ParsedStatement) => {
        const m = new Map<string, number>();
        for (const l of s.lines) if (inside(l.date)) m.set(`${l.date}\t${lineKey(l)}`, (m.get(`${l.date}\t${lineKey(l)}`) ?? 0) + 1);
        return m;
      };
      const ca = count(a);
      const cb = count(b);
      const keys = [...new Set([...ca.keys(), ...cb.keys()])].sort();
      overlaps.push({ account: a.account, fileA: a.file, fileB: b.file, from, to, sharedDays: new Set(keys.map((k) => k.split("\t")[0])).size });
      for (const k of keys) {
        const [date, line] = k.split("\t") as [string, string];
        const countA = ca.get(k) ?? 0;
        const countB = cb.get(k) ?? 0;
        if (countA !== countB) mismatches.push({ account: a.account, fileA: a.file, fileB: b.file, date, line, countA, countB });
      }
    }
  }
  return { overlaps, mismatches };
}

export function buildCoverageReport(statements: ParsedStatement[], taxYears: string[], today: string): CoverageReport {
  const accounts = tab("Coverage").columns.slice(1).map((c) => c.header);
  const grid = coverageGrid(statements, accounts, taxYears, today);
  const pick = (status: CoverageStatus) =>
    grid.months.flatMap((m) => m.cells.map((c, i) => (c === status ? { account: accounts[i]!, month: m.month } : null)).filter((x) => x !== null));
  return {
    grid,
    rejected: statements.filter((s) => !s.reconciliation.reconciles).map((s) => s.file),
    ...compareOverlaps(statements),
    missing: pick("missing"),
    part: pick("part"),
  };
}

/** Rebuilds the Coverage tab from the report. The tab holds nothing else. */
export async function writeCoverage(port: SheetsPort, report: CoverageReport): Promise<void> {
  const end = columnLetter(report.grid.accounts.length);
  // The apostrophe keeps a month such as 2025-04 as text.
  const values: Cell[][] = report.grid.months.map((m) => [`'${m.month}`, ...m.cells]);
  await port.clearValues([`Coverage!A2:${end}`]);
  if (values.length > 0) await port.writeValues([{ range: `Coverage!A2:${end}${values.length + 1}`, values }]);
}

export function formatCoverageReport(report: CoverageReport): string[] {
  const out: string[] = [];
  const width = Math.max(...report.grid.accounts.map((a) => a.length), 8) + 2;
  out.push("Month    " + report.grid.accounts.map((a) => a.padEnd(width)).join(""));
  for (const m of report.grid.months) out.push(`${m.month}  ` + m.cells.map((c) => (c || "-").padEnd(width)).join(""));
  const byAccount = (list: { account: string; month: string }[]) =>
    report.grid.accounts
      .map((a) => [a, list.filter((x) => x.account === a).map((x) => x.month)] as const)
      .filter(([, months]) => months.length > 0)
      .map(([a, months]) => `  ${a}: ${months.join(", ")}`);
  out.push(`Missing months: ${report.missing.length}`, ...byAccount(report.missing));
  out.push(`Months with a break between statements: ${report.part.length}`, ...byAccount(report.part));
  if (report.rejected.length > 0) out.push(`Statements that failed reconciliation and cover nothing: ${report.rejected.join(", ")}`);
  out.push(`Overlapping exports: ${report.overlaps.length}`);
  for (const o of report.overlaps) out.push(`  ${o.account}: ${o.fileA} and ${o.fileB} share ${o.from} to ${o.to}, ${o.sharedDays} days compared`);
  out.push(`Lines that do not agree between overlapping exports: ${report.mismatches.length}`);
  for (const m of report.mismatches.slice(0, 30)) out.push(`  ${m.date} ${m.line}: ${m.countA} in ${m.fileA}, ${m.countB} in ${m.fileB}`);
  return out;
}
