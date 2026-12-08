import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { normaliseVendorKey } from "@/lib/csv/classify";
import type { Cell, SheetsPort } from "./sheets-client";
import { CATEGORIES, LISTS, colOf, tab, type TabSpec } from "./sheet-spec";
import { isBlankRow, rowFromRecord } from "./rows";

export type SheetRecord = Record<string, Cell> & { _row: number };

/** Reads a tab's input columns as records keyed by header, with each record's sheet row number. Blank rows are skipped. */
export async function readRecords(port: SheetsPort, spec: TabSpec): Promise<SheetRecord[]> {
  const inputs = spec.columns.filter((c) => !c.formula);
  const end = colOf(spec, inputs[inputs.length - 1]!.header);
  const title = /^[A-Za-z0-9_]+$/.test(spec.title) ? spec.title : `'${spec.title}'`;
  const [rows] = await port.batchGet([`${title}!A2:${end}`], "UNFORMATTED_VALUE");
  const out: SheetRecord[] = [];
  (rows ?? []).forEach((row, i) => {
    if (isBlankRow(spec, row)) return;
    const record = { _row: i + 2 } as SheetRecord;
    inputs.forEach((c, j) => (record[c.header] = row[j] ?? ""));
    out.push(record);
  });
  return out;
}

/** The supplier text of a statement description: the part before the reference. */
export function descriptorOf(description: string): string {
  return description.split(" | ")[0]!.trim();
}

export interface SupplierGroup {
  /** Normalised descriptor. Stable across runs, and the handle the session names a group by. */
  key: string;
  descriptors: string[];
  charges: number;
  totalPence: number;
  accounts: string[];
  rows: number[];
}

/** Roles that are spending. Transfers, card funding, money in and superseded parents never reach the supplier list. */
const SPENDING_ROLES = ["payment", "refund"];

/**
 * Groups spending rows by normalised descriptor and totals them. A refund
 * is negative on the Sheet, so it nets against its supplier's charges.
 * Largest total first.
 */
export function buildSupplierGroups(transactions: SheetRecord[]): { groups: SupplierGroup[]; excluded: Record<string, number> } {
  const byKey = new Map<string, SupplierGroup>();
  const excluded: Record<string, number> = {};
  for (const t of transactions) {
    const role = String(t.Role);
    if (!SPENDING_ROLES.includes(role)) {
      excluded[role || "(no role)"] = (excluded[role || "(no role)"] ?? 0) + 1;
      continue;
    }
    const descriptor = descriptorOf(String(t.Description));
    const key = normaliseVendorKey(descriptor) || descriptor.toLowerCase();
    let group = byKey.get(key);
    if (!group) byKey.set(key, (group = { key, descriptors: [], charges: 0, totalPence: 0, accounts: [], rows: [] }));
    if (!group.descriptors.includes(descriptor)) group.descriptors.push(descriptor);
    const account = String(t.Account);
    if (!group.accounts.includes(account)) group.accounts.push(account);
    group.charges += 1;
    group.totalPence += Math.round(Number(t["GBP amount"]) * 100);
    group.rows.push(t._row);
  }
  const groups = [...byKey.values()].sort((a, b) => b.totalPence - a.totalPence || a.key.localeCompare(b.key));
  return { groups, excluded };
}

// ---------------------------------------------------------------------------
// Names and suggestions, supplied by the session and kept in the working cache

export interface SupplierNaming {
  key: string;
  name: string;
  suggestedMark: string;
  suggestedType: string;
  basis: string;
}

export type NamingStore = Record<string, Omit<SupplierNaming, "key">>;

export function namingPath(cacheDir: string): string {
  return path.join(cacheDir, "suppliers.json");
}

export function loadNaming(cacheDir: string): NamingStore {
  const file = namingPath(cacheDir);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as NamingStore) : {};
}

export function saveNaming(cacheDir: string, store: NamingStore): void {
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(namingPath(cacheDir), JSON.stringify(store, null, 2) + "\n", "utf8");
}

/** The next groups with no name yet, as the session receives them. Descriptor text and totals only. */
export function nextUnnamed(groups: SupplierGroup[], store: NamingStore, size: number) {
  return groups
    .filter((g) => !store[g.key])
    .slice(0, size)
    .map((g) => ({ key: g.key, descriptors: g.descriptors, charges: g.charges, total: g.totalPence / 100, accounts: g.accounts }));
}

/** Checks a batch of names from the session. Returns the problems, and accepts nothing if there are any. */
export function validateNaming(batch: unknown, groups: SupplierGroup[]): { problems: string[]; entries: SupplierNaming[] } {
  const problems: string[] = [];
  const entries: SupplierNaming[] = [];
  if (!Array.isArray(batch)) return { problems: ["The batch is not a list"], entries };
  const keys = new Set(groups.map((g) => g.key));
  const types = CATEGORIES.map((c) => c[0]);
  const seen = new Set<string>();
  batch.forEach((raw, i) => {
    const e = (raw ?? {}) as Record<string, unknown>;
    const at = `Entry ${i + 1} (${String(e.key ?? "no key")})`;
    const text = (field: string) => (typeof e[field] === "string" ? (e[field] as string).trim() : "");
    const entry: SupplierNaming = { key: text("key"), name: text("name"), suggestedMark: text("suggestedMark"), suggestedType: text("suggestedType"), basis: text("basis") };
    if (!keys.has(entry.key)) problems.push(`${at}: no supplier group has this key`);
    if (seen.has(entry.key)) problems.push(`${at}: key appears twice in the batch`);
    seen.add(entry.key);
    if (entry.name === "") problems.push(`${at}: name is missing`);
    if (/[–—]/.test(entry.name)) problems.push(`${at}: name contains a dash that is not allowed in the Sheet`);
    if (!(LISTS.Marks as readonly string[]).includes(entry.suggestedMark)) problems.push(`${at}: suggested mark is not one of the five marks: ${entry.suggestedMark}`);
    if (entry.suggestedType !== "" && !types.includes(entry.suggestedType)) problems.push(`${at}: suggested expense type is not on the Categories tab: ${entry.suggestedType}`);
    if (!(LISTS.Basis as readonly string[]).includes(entry.basis)) problems.push(`${at}: basis must be recognised, looked up or unknown: ${entry.basis}`);
    entries.push(entry);
  });
  return { problems, entries: problems.length === 0 ? entries : [] };
}

// ---------------------------------------------------------------------------
// Writing the supplier list

export interface SupplierRow {
  name: string;
  descriptors: string[];
  charges: number;
  totalPence: number;
  accounts: string[];
  suggestedMark: string;
  suggestedType: string;
  basis: string;
  rows: number[];
}

/** One row per supplier name. Groups given the same name merge. */
export function supplierRows(groups: SupplierGroup[], store: NamingStore): { rows: SupplierRow[]; unnamed: SupplierGroup[] } {
  const byName = new Map<string, SupplierRow>();
  const unnamed: SupplierGroup[] = [];
  for (const g of groups) {
    const naming = store[g.key];
    if (!naming) {
      unnamed.push(g);
      continue;
    }
    let row = byName.get(naming.name);
    if (!row) byName.set(naming.name, (row = { name: naming.name, descriptors: [], charges: 0, totalPence: 0, accounts: [], suggestedMark: naming.suggestedMark, suggestedType: naming.suggestedType, basis: naming.basis, rows: [] }));
    for (const d of g.descriptors) if (!row.descriptors.includes(d)) row.descriptors.push(d);
    for (const a of g.accounts) if (!row.accounts.includes(a)) row.accounts.push(a);
    row.charges += g.charges;
    row.totalPence += g.totalPence;
    row.rows.push(...g.rows);
  }
  return { rows: [...byName.values()].sort((a, b) => b.totalPence - a.totalPence || a.name.localeCompare(b.name)), unnamed };
}

export interface WriteSuppliersResult {
  updated: number;
  added: number;
  transactionsNamed: number;
}

/**
 * Writes the supplier list. A supplier already on the tab keeps its row and
 * everything Will has entered on it: only the kit's columns (Supplier to
 * Basis) are rewritten. New suppliers go below the last used row. No row is
 * ever removed. Then the Supplier column on Transactions is filled in.
 */
export async function writeSuppliers(port: SheetsPort, rows: SupplierRow[], transactions: SheetRecord[]): Promise<WriteSuppliersResult> {
  const spec = tab("Suppliers");
  const kitEnd = colOf(spec, "Basis");
  const existing = await readRecords(port, spec);
  const rowOf = new Map(existing.map((r) => [String(r.Supplier), r._row]));
  let next = Math.max(1, ...existing.map((r) => r._row)) + 1;

  const kitCells = (r: SupplierRow): Cell[] =>
    rowFromRecord(spec, {
      Supplier: r.name,
      "Descriptors seen": r.descriptors.join(", "),
      Charges: r.charges,
      Total: r.totalPence / 100,
      Accounts: r.accounts.join(", "),
      "Suggested mark": r.suggestedMark,
      "Suggested expense type": r.suggestedType,
      Basis: r.basis,
    }).slice(0, spec.columns.findIndex((c) => c.header === "Basis") + 1);

  const data: { range: string; values: Cell[][] }[] = [];
  let updated = 0;
  let added = 0;
  for (const r of rows) {
    const at = rowOf.get(r.name);
    if (at !== undefined) updated++;
    else added++;
    const row = at ?? next++;
    data.push({ range: `Suppliers!A${row}:${kitEnd}${row}`, values: [kitCells(r)] });
  }

  // Supplier names onto Transactions: one write of the whole Supplier column, keeping names already there.
  const txSpec = tab("Transactions");
  const nameOfRow = new Map<number, string>();
  for (const r of rows) for (const n of r.rows) nameOfRow.set(n, r.name);
  const lastRow = Math.max(1, ...transactions.map((t) => t._row));
  const existingName = new Map(transactions.map((t) => [t._row, String(t.Supplier ?? "")]));
  const column: Cell[][] = [];
  let transactionsNamed = 0;
  for (let n = 2; n <= lastRow; n++) {
    const name = nameOfRow.get(n) ?? existingName.get(n) ?? "";
    if (nameOfRow.has(n) && existingName.get(n) !== name) transactionsNamed++;
    column.push([name]);
  }
  const c = colOf(txSpec, "Supplier");
  if (column.length > 0) data.push({ range: `Transactions!${c}2:${c}${lastRow}`, values: column });
  await port.writeValues(data);
  return { updated, added, transactionsNamed };
}
