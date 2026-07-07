import type { ColumnMap, ParsedCsv } from "./types";

const DATE_PATTERNS: Array<{ re: RegExp; parse: (m: RegExpMatchArray) => Date | null }> = [
  // DD/MM/YYYY
  {
    re: /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/,
    parse: (m) => new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])),
  },
  // YYYY-MM-DD
  {
    re: /^(\d{4})-(\d{1,2})-(\d{1,2})$/,
    parse: (m) => new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])),
  },
  // DD Mon YYYY (e.g. "18 Aug 2025")
  {
    re: /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/,
    parse: (m) => {
      const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
      const mi = months.indexOf((m[2] ?? "").toLowerCase());
      return mi === -1 ? null : new Date(Number(m[3]), mi, Number(m[1]));
    },
  },
];

/** Parses a cell value that plausibly represents a date in one of the
 * supported statement formats. Returns null if it doesn't match any. */
export function parseStatementDate(value: string): Date | null {
  const trimmed = value.trim();
  for (const { re, parse } of DATE_PATTERNS) {
    const m = trimmed.match(re);
    if (m) {
      const d = parse(m);
      if (d && !Number.isNaN(d.getTime())) return d;
    }
  }
  return null;
}

/** Normalises a statement date to ISO yyyy-mm-dd. */
export function statementDateToIso(value: string): string | null {
  const d = parseStatementDate(value);
  if (!d) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseAmount(value: string): number | null {
  const cleaned = value.trim().replace(/[£$,]/g, "");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function sampleRows(parsed: ParsedCsv, max = 10): string[][] {
  return parsed.rows.slice(0, max);
}

function columnScore(parsed: ParsedCsv, colIdx: number, test: (v: string) => boolean): number {
  const sample = sampleRows(parsed);
  if (sample.length === 0) return 0;
  const hits = sample.filter((row) => test(row[colIdx] ?? "")).length;
  return hits / sample.length;
}

/**
 * Infers date, description and amount columns plus sign convention and
 * account type (section 6.3). Not required to be perfect — the caller
 * shows a five-row preview for the user to confirm or correct.
 */
export function inferColumnMapping(parsed: ParsedCsv): ColumnMap {
  const { headers } = parsed;
  if (headers.length === 0) {
    throw new Error("Cannot infer a column mapping from an empty CSV");
  }

  const dateScores = headers.map((_, i) => columnScore(parsed, i, (v) => parseStatementDate(v) !== null));
  const dateCol = argmax(dateScores);

  const numericScores = headers.map((_, i) =>
    i === dateCol ? -1 : columnScore(parsed, i, (v) => parseAmount(v) !== null),
  );

  // Prefer a header literally named "amount" among strongly-numeric columns.
  const amountByName = headers.findIndex(
    (h, i) => /amount/i.test(h) && numericScores[i]! > 0.5,
  );
  const balanceCol = headers.findIndex((h) => /balance/i.test(h));
  const amountCol =
    amountByName !== -1
      ? amountByName
      : argmax(numericScores.map((score, i) => (i === balanceCol ? -1 : score)));

  const typeCol = headers.findIndex((h) => /^type$/i.test(h.trim()));

  const descScores = headers.map((_, i) =>
    i === dateCol || i === amountCol || i === typeCol || i === balanceCol ? -1 : 1,
  );
  const descByName = headers.findIndex((h) =>
    /description|merchant|counter ?party|payee/i.test(h),
  );
  const descCol = descByName !== -1 ? descByName : argmax(descScores);

  const accountType = balanceCol !== -1 ? "current" : "credit_card";
  const signConvention = accountType === "current" ? "debits_negative" : "debits_positive";

  return {
    date: dateCol,
    description: descCol,
    amount: amountCol,
    transactionType: typeCol !== -1 ? typeCol : undefined,
    accountType,
    signConvention,
  };
}

function argmax(scores: number[]): number {
  let best = 0;
  for (let i = 1; i < scores.length; i++) {
    if ((scores[i] ?? -Infinity) > (scores[best] ?? -Infinity)) best = i;
  }
  return best;
}

export { parseAmount };
