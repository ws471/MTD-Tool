import { createHash } from "node:crypto";
import type { Cell, SheetsPort } from "./sheets-client";
import { LISTS, colOf, tab } from "./sheet-spec";
import { lastUsedRow, rowFromRecord } from "./rows";
import { runInit } from "./init-sheet";
import type { ParsedStatement } from "./statements/starling";

export type TxRecord = Record<string, Cell>;

const ACCOUNT_CODES: Record<string, string> = { Starling: "STA" };

/**
 * Turns a parsed statement into Transactions records, one per line.
 *
 * The ID is built from the account, date, description, amount and the
 * line's position among identical lines on that day. Two identical charges
 * on one day therefore get two different IDs, and the same line seen again
 * in an overlapping export gets the same ID.
 */
export function recordsFromStatement(statement: ParsedStatement, runId: string): TxRecord[] {
  const code = ACCOUNT_CODES[statement.account];
  if (!code) throw new Error(`No account code for ${statement.account}`);
  const seen = new Map<string, number>();
  return statement.lines.map((l) => {
    const description = l.reference && l.reference !== l.counterParty ? `${l.counterParty} | ${l.reference}` : l.counterParty;
    const key = [statement.account, l.date, l.counterParty, l.reference, l.type, l.amountPence].join("|");
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    const id = `${code}-${createHash("sha256").update(`${key}|${occurrence}`).digest("hex").slice(0, 10)}`;
    const outflow = -l.amountPence / 100; // money out is positive on the Sheet
    return {
      ID: id,
      Date: l.date,
      Description: description,
      Amount: outflow,
      Currency: "GBP",
      "GBP amount": outflow,
      "Rate source": "not applicable",
      Account: statement.account,
      "Statement file": statement.file,
      "Statement line": l.line,
      Role: l.amountPence < 0 ? "payment" : "money in",
      "Receipt status": "not looked for",
      "Run ID": runId,
    };
  });
}

const REQUIRED = ["ID", "Date", "Description", "Amount", "Currency", "GBP amount", "Account", "Statement file", "Statement line", "Role", "Run ID"];

/** Reasons a record must not reach the Sheet. Empty means valid. */
export function validateRecord(record: TxRecord): string[] {
  const problems: string[] = [];
  for (const field of REQUIRED) {
    if (record[field] === undefined || String(record[field]).trim() === "") problems.push(`${field} is missing`);
  }
  if (record.Date !== undefined && String(record.Date).trim() !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(String(record.Date))) {
    problems.push(`Date is not yyyy-mm-dd: ${String(record.Date)}`);
  }
  for (const field of ["Amount", "GBP amount"]) {
    const value = record[field];
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value))) problems.push(`${field} is not a number`);
  }
  if (record.Role !== undefined && !(LISTS.Roles as readonly string[]).includes(String(record.Role))) {
    problems.push(`Role is not one of the listed roles: ${String(record.Role)}`);
  }
  if (record["Statement line"] !== undefined && !Number.isInteger(record["Statement line"])) {
    problems.push("Statement line is not a whole number");
  }
  return problems;
}

export interface CommitResult {
  problems: string[];
  written: number;
  alreadyPresent: number;
  /** Sheet rows written (or that a dry run would write), or null when there is nothing new. */
  rows: { first: number; last: number } | null;
}

/**
 * The one way statement rows reach the Transactions tab. Validates every
 * record first and writes nothing if any fails. Skips IDs already on the
 * Sheet, so running an import twice adds nothing the second time. Writes
 * to an explicit range below the last used row and never touches an
 * existing row.
 */
export async function commitTransactions(
  port: SheetsPort,
  records: TxRecord[],
  options: { dryRun?: boolean } = {},
): Promise<CommitResult> {
  const tx = tab("Transactions");
  const problems: string[] = [];
  const ids = new Set<string>();
  records.forEach((r, i) => {
    for (const p of validateRecord(r)) problems.push(`Record ${i + 1} (${String(r.ID ?? "no ID")}): ${p}`);
    const id = String(r.ID ?? "");
    if (id && ids.has(id)) problems.push(`Record ${i + 1}: ID ${id} appears twice in this batch`);
    ids.add(id);
  });
  if (problems.length > 0) return { problems, written: 0, alreadyPresent: 0, rows: null };

  const inputEnd = colOf(tx, "Decided by");
  const [existing] = await port.batchGet([`Transactions!A2:${inputEnd}`], "UNFORMATTED_VALUE");
  const present = new Set((existing ?? []).map((row) => String(row[0] ?? "")).filter((id) => id !== ""));
  const fresh = records.filter((r) => !present.has(String(r.ID)));
  const alreadyPresent = records.length - fresh.length;
  if (fresh.length === 0) return { problems, written: 0, alreadyPresent, rows: null };

  const first = lastUsedRow(tx, existing ?? []) + 1;
  const last = first + fresh.length - 1;
  if (options.dryRun) return { problems, written: 0, alreadyPresent, rows: { first, last } };

  const info = await port.getInfo();
  const sheet = info.sheets.find((s) => s.title === "Transactions");
  if (!sheet) throw new Error("The Sheet has no Transactions tab. Run init-sheet first.");
  if (last > sheet.rowCount) {
    await port.batchUpdate([
      { appendDimension: { sheetId: sheet.sheetId, dimension: "ROWS", length: last - sheet.rowCount + 200 } },
    ]);
    await runInit(port); // carries dropdowns, checkboxes and formats onto the new rows
  }
  await port.writeValues([
    { range: `Transactions!A${first}:${inputEnd}${last}`, values: fresh.map((r) => rowFromRecord(tx, r)) },
  ]);
  return { problems, written: fresh.length, alreadyPresent, rows: { first, last } };
}

/** Adds one row to the Run log tab, below the last used row. */
export async function logRun(port: SheetsPort, entry: Record<string, Cell>): Promise<void> {
  const log = tab("Run log");
  const [existing] = await port.batchGet(["'Run log'!A2:I"], "UNFORMATTED_VALUE");
  const row = lastUsedRow(log, existing ?? []) + 1;
  await port.writeValues([{ range: `'Run log'!A${row}`, values: [rowFromRecord(log, entry)] }]);
}

export function newRunId(now = new Date()): string {
  return `run-${now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15)}`;
}
