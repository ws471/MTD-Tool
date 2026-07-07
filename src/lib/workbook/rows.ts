import { randomUUID } from "node:crypto";
import { deriveTaxYear, deriveMtdQuarter, parseIsoDate, formatIsoDate } from "@/lib/tax/engine";
import {
  TRANSACTIONS_HEADERS,
  REVENUE_HEADERS,
  VENDOR_RULES_HEADERS,
  SA103_BOXES_HEADERS,
  type TransactionRow,
  type RevenueRow,
  type VendorRuleRow,
  type Sa103BoxRow,
} from "./types";

/**
 * Generic header-indexed grid <-> typed-row mapping. The app matches on
 * the header row, never column position (section 5.1) — every mapper here
 * builds an index from the sheet's actual header row rather than assuming
 * the header order in types.ts.
 */
/**
 * T is intentionally unconstrained rather than bounded by
 * `Record<string, string>`: the row types (TransactionRow, RevenueRow, ...)
 * use string-literal-union fields (e.g. `status: "business" | "personal"`),
 * and a closed interface like that is not structurally assignable to a
 * type with a string index signature. The function still only ever reads
 * and writes plain strings internally — the generic just documents the
 * caller's intent, matching runtime reality (every workbook cell is text).
 */
export function gridToObjects<T>(grid: string[][], headers: readonly (keyof T)[]): T[] {
  if (grid.length === 0) return [];
  const headerRow = grid[0]!;
  const colIndex = new Map<string, number>();
  headerRow.forEach((h, i) => colIndex.set(h, i));

  const missing = headers.filter((h) => !colIndex.has(h as string));
  if (missing.length > 0) {
    throw new Error(
      `Sheet header row is missing expected columns: ${missing.join(", ")}. ` +
        `The app matches on the header row and does not tolerate renamed or reordered columns (section 5.1).`,
    );
  }

  return grid.slice(1).map((row) => {
    const obj: Record<string, string> = {};
    for (const h of headers) {
      const idx = colIndex.get(h as string)!;
      obj[h as string] = row[idx] ?? "";
    }
    return obj as T;
  });
}

export function objectToRow<T>(obj: T, headers: readonly (keyof T)[]): string[] {
  return headers.map((h) => String(obj[h] ?? ""));
}

// ---------------------------------------------------------------------------
// transactions

export function gridToTransactions(grid: string[][]): TransactionRow[] {
  return gridToObjects<TransactionRow>(grid, TRANSACTIONS_HEADERS);
}

export function transactionToRow(t: TransactionRow): string[] {
  return objectToRow(t, TRANSACTIONS_HEADERS);
}

/** Fields the caller supplies; id, created_at, tax_year, mtd_quarter are derived. */
export type NewTransactionInput = Omit<
  TransactionRow,
  "id" | "created_at" | "tax_year" | "mtd_quarter"
>;

/**
 * Builds a full TransactionRow from a NewTransactionInput, deriving id,
 * created_at, tax_year and mtd_quarter (the latter two matching the
 * workbook's own formulas exactly, via src/lib/tax/engine.ts).
 */
export function buildTransactionRow(input: NewTransactionInput, now = new Date()): TransactionRow {
  const date = parseIsoDate(input.date);
  return {
    ...input,
    id: `t_${randomUUID()}`,
    created_at: formatIsoDate(now),
    tax_year: deriveTaxYear(date),
    mtd_quarter: deriveMtdQuarter(date),
  };
}

// ---------------------------------------------------------------------------
// revenue

export function gridToRevenue(grid: string[][]): RevenueRow[] {
  return gridToObjects<RevenueRow>(grid, REVENUE_HEADERS);
}

export function revenueToRow(r: RevenueRow): string[] {
  return objectToRow(r, REVENUE_HEADERS);
}

export type NewRevenueInput = Omit<RevenueRow, "id" | "created_at" | "tax_year" | "mtd_quarter">;

export function buildRevenueRow(input: NewRevenueInput, now = new Date()): RevenueRow {
  const date = parseIsoDate(input.date);
  return {
    ...input,
    id: `r_${randomUUID()}`,
    created_at: formatIsoDate(now),
    tax_year: deriveTaxYear(date),
    mtd_quarter: deriveMtdQuarter(date),
  };
}

// ---------------------------------------------------------------------------
// vendor_rules / sa103_boxes (no id column — plain reference/learned-rule rows)

export function gridToVendorRules(grid: string[][]): VendorRuleRow[] {
  return gridToObjects<VendorRuleRow>(grid, VENDOR_RULES_HEADERS);
}

export function vendorRuleToRow(v: VendorRuleRow): string[] {
  return objectToRow(v, VENDOR_RULES_HEADERS);
}

export function gridToSa103Boxes(grid: string[][]): Sa103BoxRow[] {
  return gridToObjects<Sa103BoxRow>(grid, SA103_BOXES_HEADERS);
}

// ---------------------------------------------------------------------------
// dedupe

/**
 * Filters `candidates` down to those whose source_ref is not already
 * present in `existing`, per section 5.1: "Dedupe on source_ref before
 * any write, so re-running a scan or re-uploading a CSV never duplicates
 * rows." source_ref is populated per source (section 5.1, v1.1): message
 * id for email rows, file name plus row index for CSV rows, an
 * app-generated id for manual rows.
 */
export function dedupeBySourceRef<T extends { source_ref: string }>(
  candidates: T[],
  existing: Array<{ source_ref: string }>,
): { toWrite: T[]; skipped: T[] } {
  const seen = new Set(existing.map((e) => e.source_ref));
  const toWrite: T[] = [];
  const skipped: T[] = [];
  for (const c of candidates) {
    if (seen.has(c.source_ref)) {
      skipped.push(c);
    } else {
      toWrite.push(c);
      seen.add(c.source_ref); // guards duplicates within the same batch too
    }
  }
  return { toWrite, skipped };
}
