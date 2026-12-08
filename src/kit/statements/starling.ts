import { parseCsv } from "@/lib/csv/parse";
import { parseAmount, statementDateToIso } from "@/lib/csv/infer";

/** One line of a statement, exactly as parsed. Money is in pence to keep the arithmetic exact. */
export interface StatementLine {
  /** Line number in the file, counting the header as line 1. */
  line: number;
  date: string; // ISO yyyy-mm-dd
  counterParty: string;
  reference: string;
  type: string;
  /** As the statement signs it: negative is money out of the account. */
  amountPence: number;
  balancePence: number;
}

export interface Reconciliation {
  lines: number;
  openingPence: number | null;
  closingPence: number | null;
  /** Sum of every line's amount. */
  movementPence: number;
  /** File line numbers where the running balance does not follow from the line before. */
  breaks: number[];
  reconciles: boolean;
}

export interface ParsedStatement {
  account: "Starling";
  file: string;
  lines: StatementLine[];
  /** Lines the parser could not read, with the reason. A statement with any is not accepted. */
  unreadable: { line: number; reason: string }[];
  firstDate: string | null;
  lastDate: string | null;
  reconciliation: Reconciliation;
}

const REQUIRED = ["Date", "Counter Party", "Reference", "Type", "Amount (GBP)", "Balance (GBP)"];
const BOM = String.fromCharCode(0xfeff);

const pence = (pounds: number) => Math.round(pounds * 100);
const stripBom = (content: string) => (content.startsWith(BOM) ? content.slice(1) : content);

/** True when the header row is a Starling CSV export. */
export function isStarlingCsv(content: string): boolean {
  const headers = (stripBom(content).split(/\r?\n/, 1)[0] ?? "").split(",").map((h) => h.trim());
  return REQUIRED.every((h) => headers.includes(h));
}

/**
 * Parses a Starling CSV export. Every data line becomes one statement line:
 * nothing is merged, dropped or reordered. The statement is accepted only
 * if each running balance follows from the one before, which ties the rows
 * to the closing balance.
 */
export function parseStarlingCsv(file: string, content: string): ParsedStatement {
  const parsed = parseCsv(stripBom(content));
  const index = (name: string) => parsed.headers.findIndex((h) => h.trim() === name);
  const missing = REQUIRED.filter((h) => index(h) < 0);
  if (missing.length > 0) throw new Error(`${file} is not a Starling CSV export. Missing columns: ${missing.join(", ")}`);
  const col = {
    date: index("Date"),
    party: index("Counter Party"),
    ref: index("Reference"),
    type: index("Type"),
    amount: index("Amount (GBP)"),
    balance: index("Balance (GBP)"),
  };

  const lines: StatementLine[] = [];
  const unreadable: ParsedStatement["unreadable"] = [];
  parsed.rows.forEach((row, i) => {
    const line = i + 2;
    const date = statementDateToIso(row[col.date] ?? "");
    const amount = parseAmount(row[col.amount] ?? "");
    const balance = parseAmount(row[col.balance] ?? "");
    if (!date) return void unreadable.push({ line, reason: `date not readable: "${row[col.date] ?? ""}"` });
    if (amount === null) return void unreadable.push({ line, reason: `amount not readable: "${row[col.amount] ?? ""}"` });
    if (balance === null) return void unreadable.push({ line, reason: `balance not readable: "${row[col.balance] ?? ""}"` });
    lines.push({
      line,
      date,
      counterParty: (row[col.party] ?? "").trim(),
      reference: (row[col.ref] ?? "").trim(),
      type: (row[col.type] ?? "").trim(),
      amountPence: pence(amount),
      balancePence: pence(balance),
    });
  });

  const breaks: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i - 1]!.balancePence + lines[i]!.amountPence !== lines[i]!.balancePence) breaks.push(lines[i]!.line);
  }
  const first = lines[0];
  const last = lines[lines.length - 1];
  const dates = lines.map((l) => l.date).sort();
  return {
    account: "Starling",
    file,
    lines,
    unreadable,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
    reconciliation: {
      lines: lines.length,
      openingPence: first ? first.balancePence - first.amountPence : null,
      closingPence: last ? last.balancePence : null,
      movementPence: lines.reduce((s, l) => s + l.amountPence, 0),
      breaks,
      reconciles: lines.length > 0 && breaks.length === 0 && unreadable.length === 0,
    },
  };
}
