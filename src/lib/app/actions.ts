"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireWorkbookContext } from "./context";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { gridToTransactions, gridToVendorRules, vendorRuleToRow } from "@/lib/workbook/rows";
import { groupBySupplier } from "@/lib/triage/group";
import { decideSupplier } from "@/lib/triage/stage1";
import { categoriseItems } from "@/lib/triage/stage2";
import { resolveFlagged } from "@/lib/triage/stage3";
import { findDuplicateGroups, type DuplicateCandidate } from "@/lib/duplicates/match";
import { confirmDuplicateGroup, rejectDuplicateGroup } from "@/lib/duplicates/resolve";
import { buildManualRevenueEntry, type ManualRevenueForm } from "@/lib/revenue/manual";
import { buildRevenueRow } from "@/lib/workbook/rows";
import type { VendorDecision } from "@/lib/workbook/types";

/**
 * Production Server Actions — the real-backend counterpart of
 * src/lib/dev/actions.ts. Same orchestration pattern (thin action → pure
 * lib/ function → store.batchUpdateCells/appendRows → revalidatePath),
 * the only difference is resolving the workbook via requireWorkbookContext()
 * (real session → real Postgres → real Sheets) instead of the in-memory
 * dev seed. Every (app) Client Component imports from here, never from
 * src/lib/dev/actions.
 */

async function transactionsHeaderIndex() {
  const { store, spreadsheetId } = await requireWorkbookContext();
  const grid = await store.readTab(spreadsheetId, "transactions");
  const header = grid[0] ?? [];
  const colIndex = (name: string) => header.indexOf(name);
  return { store, spreadsheetId, grid, colIndex };
}

function colLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Triage Stage 1: decide a whole supplier (section 6.6). */
export async function decideSupplierAction(vendor: string, decision: VendorDecision) {
  const { store, spreadsheetId, grid, colIndex } = await transactionsHeaderIndex();
  const transactions = gridToTransactions(grid);
  const group = groupBySupplier(transactions).find((g) => g.vendor === vendor);
  if (!group) return;

  const { patches, newVendorRule } = decideSupplier(group, decision);

  const rowBySourceRef = new Map<string, number>();
  const srcCol = colIndex("source_ref");
  grid.forEach((row, i) => {
    if (i === 0) return;
    rowBySourceRef.set(row[srcCol] ?? "", i + 1);
  });

  const statusCol = colIndex("status");
  const reviewCol = colIndex("needs_review");
  const updates = patches.flatMap((p) => {
    const rowNum = rowBySourceRef.get(p.source_ref);
    if (!rowNum) return [];
    return [
      { row: rowNum, col: colLetter(statusCol), value: p.status },
      { row: rowNum, col: colLetter(reviewCol), value: p.needs_review },
    ];
  });
  await store.batchUpdateCells(spreadsheetId, "transactions", updates);

  const existingRules = gridToVendorRules(await store.readTab(spreadsheetId, "vendor_rules"));
  if (!existingRules.some((r) => r.match === newVendorRule.match)) {
    await store.appendRows(spreadsheetId, "vendor_rules", [vendorRuleToRow(newVendorRule)]);
  }

  revalidatePath("/triage");
  revalidatePath("/plan");
}

/** Undoes a supplier decision by resetting matching rows back to unprocessed. */
export async function undoSupplierDecisionAction(vendor: string) {
  const { store, spreadsheetId, grid, colIndex } = await transactionsHeaderIndex();
  const vendorCol = colIndex("vendor");
  const statusCol = colIndex("status");

  const updates = grid.flatMap((row, i) => {
    if (i === 0 || row[vendorCol] !== vendor) return [];
    return [{ row: i + 1, col: colLetter(statusCol), value: "unprocessed" }];
  });
  await store.batchUpdateCells(spreadsheetId, "transactions", updates);
  revalidatePath("/triage");
  revalidatePath("/plan");
}

/** Triage Stage 2: batch-apply an SA103 category. */
export async function categoriseItemsAction(sourceRefs: string[], sa103Box: string, flagged: boolean) {
  const { store, spreadsheetId, grid, colIndex } = await transactionsHeaderIndex();
  const patches = categoriseItems(sourceRefs, sa103Box, flagged);

  const rowBySourceRef = new Map<string, number>();
  const srcCol = colIndex("source_ref");
  grid.forEach((row, i) => {
    if (i === 0) return;
    rowBySourceRef.set(row[srcCol] ?? "", i + 1);
  });

  const boxCol = colIndex("sa103_box");
  const reviewCol = colIndex("needs_review");
  const updates = patches.flatMap((p) => {
    const rowNum = rowBySourceRef.get(p.source_ref);
    if (!rowNum) return [];
    return [
      { row: rowNum, col: colLetter(boxCol), value: p.sa103_box },
      { row: rowNum, col: colLetter(reviewCol), value: p.needs_review },
    ];
  });
  await store.batchUpdateCells(spreadsheetId, "transactions", updates);
  revalidatePath("/triage");
}

/** Triage Stage 3: resolve a flagged item. */
export async function resolveFlaggedAction(sourceRef: string, note: string) {
  const { store, spreadsheetId, grid, colIndex } = await transactionsHeaderIndex();
  const patch = resolveFlagged(sourceRef, note);

  const srcCol = colIndex("source_ref");
  const rowNum = grid.findIndex((row, i) => i > 0 && row[srcCol] === sourceRef);
  if (rowNum === -1) return;

  const reviewCol = colIndex("needs_review");
  const notesCol = colIndex("review_notes");
  await store.batchUpdateCells(spreadsheetId, "transactions", [
    { row: rowNum + 1, col: colLetter(reviewCol), value: patch.needs_review },
    { row: rowNum + 1, col: colLetter(notesCol), value: patch.review_notes },
  ]);
  revalidatePath("/triage");
}

/** Detects duplicate candidates across the whole workbook (section 6.5). */
export async function detectDuplicatesAction() {
  const { store, spreadsheetId } = await requireWorkbookContext();
  const grid = await store.readTab(spreadsheetId, "transactions");
  const transactions = gridToTransactions(grid);

  const candidates: DuplicateCandidate[] = transactions
    .filter((t) => t.dup_group === "") // not already grouped
    .map((t) => ({
      sourceRef: t.source_ref,
      vendor: t.vendor,
      amount: Number(t.amount) || 0,
      date: new Date(t.date),
      source: t.source,
    }));

  const groups = findDuplicateGroups(candidates);
  if (groups.length === 0) return;

  const { openDuplicateGroup } = await import("@/lib/duplicates/resolve");
  const header = grid[0] ?? [];
  const srcCol = header.indexOf("source_ref");
  const groupCol = header.indexOf("dup_group");
  const primaryCol = header.indexOf("dup_primary");

  const rowBySourceRef = new Map<string, number>();
  grid.forEach((row, i) => {
    if (i === 0) return;
    rowBySourceRef.set(row[srcCol] ?? "", i + 1);
  });

  const updates = groups.flatMap((g) =>
    openDuplicateGroup(g).flatMap((p) => {
      const rowNum = rowBySourceRef.get(p.source_ref);
      if (!rowNum) return [];
      return [
        { row: rowNum, col: colLetter(groupCol), value: p.dup_group },
        { row: rowNum, col: colLetter(primaryCol), value: p.dup_primary },
      ];
    }),
  );
  await store.batchUpdateCells(spreadsheetId, "transactions", updates);
  revalidatePath("/duplicates");
}

export async function confirmDuplicateAction(groupId: string, primarySourceRef: string, memberSourceRefs: string[]) {
  const { store, spreadsheetId, grid, colIndex } = await transactionsHeaderIndex();
  const patches = confirmDuplicateGroup({ groupId, primarySourceRef, memberSourceRefs });

  const rowBySourceRef = new Map<string, number>();
  const srcCol = colIndex("source_ref");
  grid.forEach((row, i) => {
    if (i === 0) return;
    rowBySourceRef.set(row[srcCol] ?? "", i + 1);
  });

  const groupCol = colIndex("dup_group");
  const primaryCol = colIndex("dup_primary");
  const updates = patches.flatMap((p) => {
    const rowNum = rowBySourceRef.get(p.source_ref);
    if (!rowNum) return [];
    return [
      { row: rowNum, col: colLetter(groupCol), value: p.dup_group },
      { row: rowNum, col: colLetter(primaryCol), value: p.dup_primary },
    ];
  });
  await store.batchUpdateCells(spreadsheetId, "transactions", updates);
  revalidatePath("/duplicates");
  revalidatePath("/plan");
}

export async function rejectDuplicateAction(groupId: string, primarySourceRef: string, memberSourceRefs: string[]) {
  const { store, spreadsheetId, grid, colIndex } = await transactionsHeaderIndex();
  const patches = rejectDuplicateGroup({ groupId, primarySourceRef, memberSourceRefs });

  const rowBySourceRef = new Map<string, number>();
  const srcCol = colIndex("source_ref");
  grid.forEach((row, i) => {
    if (i === 0) return;
    rowBySourceRef.set(row[srcCol] ?? "", i + 1);
  });

  const groupCol = colIndex("dup_group");
  const primaryCol = colIndex("dup_primary");
  const updates = patches.flatMap((p) => {
    const rowNum = rowBySourceRef.get(p.source_ref);
    if (!rowNum) return [];
    return [
      { row: rowNum, col: colLetter(groupCol), value: p.dup_group },
      { row: rowNum, col: colLetter(primaryCol), value: p.dup_primary },
    ];
  });
  await store.batchUpdateCells(spreadsheetId, "transactions", updates);
  revalidatePath("/duplicates");
}

export async function generateExportCsvAction(
  taxYear: string,
  quarter: "Q1" | "Q2" | "Q3" | "Q4",
  format: "quickbooks" | "generic",
): Promise<string> {
  const { store, spreadsheetId } = await requireWorkbookContext();
  const { gridToTransactions, gridToRevenue, gridToSa103Boxes } = await import("@/lib/workbook/rows");
  const { computePeriodFigures } = await import("@/lib/export/figures");
  const { generateGenericMtdCsv } = await import("@/lib/export/generators");
  const { generateQuickBooksCsv } = await import("@/lib/export/quickbooks");
  const { quarterWindows, formatIsoDate } = await import("@/lib/tax/engine");

  const transactions = gridToTransactions(await store.readTab(spreadsheetId, "transactions"));
  const revenue = gridToRevenue(await store.readTab(spreadsheetId, "revenue"));
  const boxes = gridToSa103Boxes(await store.readTab(spreadsheetId, "sa103_boxes")).filter((b) => b.box !== "");
  const figures = computePeriodFigures(transactions, revenue, boxes, taxYear, quarter, false);
  const window = quarterWindows(taxYear).find((w) => w.quarter === quarter)!;
  const periodEndIso = formatIsoDate(window.end);

  return format === "quickbooks"
    ? generateQuickBooksCsv(figures, boxes, periodEndIso)
    : generateGenericMtdCsv(figures, boxes, taxYear, quarter);
}

export async function addManualRevenueAction(form: ManualRevenueForm) {
  const { store, spreadsheetId } = await requireWorkbookContext();
  const input = buildManualRevenueEntry(form);
  const row = buildRevenueRow(input);
  const { revenueToRow } = await import("@/lib/workbook/rows");
  await store.appendRows(spreadsheetId, "revenue", [revenueToRow(row)]);
  revalidatePath("/revenue");
  revalidatePath("/plan");
}

/** Clears the session cookie; root redirects to /plan, which middleware then bounces to sign-in since there's no session left. */
export async function signOutAction() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE_NAME);
  redirect("/");
}
