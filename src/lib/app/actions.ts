"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireWorkbookContext, getSessionUser } from "./context";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { searchAccounts } from "@/lib/db/schema";
import { encryptAppPassword } from "@/lib/crypto/app-password";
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
import type { ColumnMap } from "@/lib/csv/types";
import type { ScanSliceResult } from "@/lib/mail/orchestrator";
import type { InvoiceExtraction } from "@/lib/revenue/invoice";
import type { ActionResult, CsvPreviewResult, CsvImportSummary } from "./action-types";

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

// ===========================================================================
// Flow 1: Search-account connection (section 4.2, 6.10)
// ===========================================================================

/**
 * Adds a search account: validates, encrypts the app password (never
 * stored in plaintext — section 3), inserts it. Adding at least one is
 * what unlocks the email scan (section 4.2).
 */
export async function addSearchAccountAction(email: string, appPassword: string): Promise<ActionResult> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "Not signed in" };

  const trimmedEmail = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail)) {
    return { ok: false, error: "Enter a valid email address" };
  }
  // Gmail app passwords are 16 characters, usually shown in four groups of
  // four; users often paste them with the spaces, so strip whitespace.
  const cleanedPassword = appPassword.replace(/\s+/g, "");
  if (cleanedPassword.length < 12) {
    return { ok: false, error: "That doesn't look like an app password (expected 16 characters)" };
  }

  const existing = await db
    .select()
    .from(searchAccounts)
    .where(and(eq(searchAccounts.userId, user.userId), eq(searchAccounts.email, trimmedEmail)));
  if (existing.length > 0) {
    return { ok: false, error: "That account is already connected" };
  }

  await db.insert(searchAccounts).values({
    userId: user.userId,
    email: trimmedEmail,
    encryptedAppPassword: encryptAppPassword(cleanedPassword),
  });
  revalidatePath("/settings");
  revalidatePath("/import");
  revalidatePath("/plan");
  return { ok: true };
}

/** Removes a connected search account (section 6.10). Scoped to the signed-in user. */
export async function removeSearchAccountAction(searchAccountId: string): Promise<ActionResult> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "Not signed in" };
  await db
    .delete(searchAccounts)
    .where(and(eq(searchAccounts.id, searchAccountId), eq(searchAccounts.userId, user.userId)));
  revalidatePath("/settings");
  revalidatePath("/import");
  return { ok: true };
}

// ===========================================================================
// Flow 2: Statement CSV upload with mapping preview (section 6.3)
// ===========================================================================

/**
 * Parses an uploaded CSV's headers, fingerprints them, and either returns
 * a saved mapping (silent import) or an inferred mapping plus a five-row
 * preview for confirmation (section 6.3). Does not write anything.
 */
export async function previewCsvAction(content: string): Promise<CsvPreviewResult> {
  const user = await getSessionUser();
  if (!user) throw new Error("Not signed in");

  const { parseCsv } = await import("@/lib/csv/parse");
  const { previewCsvImport } = await import("@/lib/csv/import");
  const { csvMappings } = await import("@/lib/db/schema");

  const parsed = parseCsv(content);
  const preview = previewCsvImport(content);

  const saved = await db
    .select()
    .from(csvMappings)
    .where(and(eq(csvMappings.userId, user.userId), eq(csvMappings.headerFingerprint, preview.headerFingerprint)));

  if (saved[0]) {
    // Reconstruct the full ColumnMap from the stored jsonb + sign column.
    const m = saved[0].columnMap;
    const mapping: ColumnMap = {
      date: m.date,
      description: m.description,
      amount: m.amount,
      accountType: m.accountType,
      transactionType: m.transactionType,
      signConvention: saved[0].signConvention,
    };
    const silentPreview = previewCsvImport(content, mapping);
    return {
      mode: "saved",
      headerFingerprint: preview.headerFingerprint,
      mapping,
      previewRows: silentPreview.previewRows,
      headers: parsed.headers,
    };
  }

  return {
    mode: "needs_confirmation",
    headerFingerprint: preview.headerFingerprint,
    mapping: preview.suggestedMapping,
    previewRows: preview.previewRows,
    headers: parsed.headers,
  };
}

/**
 * Runs a confirmed CSV import (section 6.3): two-stage classify (vendor
 * rules + classification cache, then the real batched AI on the
 * remainder), write to the workbook, save the mapping so a matching second
 * file imports silently, and persist any new cache entries.
 */
export async function importCsvAction(
  filename: string,
  content: string,
  mapping: ColumnMap,
  headerFingerprint: string,
): Promise<CsvImportSummary> {
  const user = await getSessionUser();
  if (!user) throw new Error("Not signed in");
  const { store, spreadsheetId } = await requireWorkbookContext();

  const { runCsvImport } = await import("@/lib/csv/import");
  const { AnthropicLineClassifier } = await import("@/lib/ai/anthropic-classifier");
  const { transactionToRow } = await import("@/lib/workbook/rows");
  const { csvMappings, classificationCache } = await import("@/lib/db/schema");

  // Existing source_refs from the workbook (dedupe on file:row, section 6.3).
  const existingSourceRefs = await workbookSourceRefs(store, spreadsheetId);
  // Vendor rules live in the workbook; classification cache lives in Postgres.
  const vendorRules = gridToVendorRules(await store.readTab(spreadsheetId, "vendor_rules"));
  const cacheRows = await db.select().from(classificationCache).where(eq(classificationCache.userId, user.userId));
  const classificationCacheEntries = cacheRows.map((c) => ({
    normalisedVendor: c.normalisedVendor,
    decision: c.decision,
    sa103Box: c.sa103Box === null ? "" : String(c.sa103Box),
    source: c.source,
  }));

  const result = await runCsvImport({
    filename,
    content,
    mapping,
    existingSourceRefs,
    vendorRules,
    classificationCache: classificationCacheEntries,
    ai: new AnthropicLineClassifier(process.env.ANTHROPIC_API_KEY),
  });

  if (result.imported.length > 0) {
    await store.appendRows(spreadsheetId, "transactions", result.imported.map(transactionToRow));
  }

  // Save the mapping so the next file with this header imports silently.
  const existingMapping = await db
    .select()
    .from(csvMappings)
    .where(and(eq(csvMappings.userId, user.userId), eq(csvMappings.headerFingerprint, headerFingerprint)));
  if (existingMapping.length === 0) {
    await db.insert(csvMappings).values({
      userId: user.userId,
      headerFingerprint,
      columnMap: {
        date: mapping.date,
        description: mapping.description,
        amount: mapping.amount,
        accountType: mapping.accountType,
        transactionType: mapping.transactionType,
        signConvention: mapping.signConvention,
      },
      signConvention: mapping.signConvention,
    });
  }

  // Persist newly learned classification-cache entries (section 6.3).
  if (result.newCacheEntries.length > 0) {
    await db.insert(classificationCache).values(
      result.newCacheEntries.map((e) => ({
        userId: user.userId,
        normalisedVendor: e.normalisedVendor,
        decision: e.decision,
        sa103Box: e.sa103Box === "" ? null : Number(e.sa103Box),
        source: e.source,
      })),
    );
  }

  revalidatePath("/import");
  revalidatePath("/triage");
  revalidatePath("/plan");
  return {
    imported: result.imported.length,
    excludedCredits: result.excludedCredits,
    excludedTransfers: result.excludedTransfers,
    skippedDuplicates: result.skippedDuplicateCount,
  };
}

// ===========================================================================
// Flow 3: Email scan — per-account-month slice (section 6.2 continuation model)
// ===========================================================================


/**
 * Processes ONE account-month slice and returns the next pending one
 * (section 6.2). The client re-invokes this until `done`, showing progress.
 * Each call is fully stateless — it re-derives the next slice from
 * Postgres checkpoints — so a closed browser pauses rather than loses the
 * scan, and a failed slice can be retried by simply calling again.
 *
 * The mail layer is the real ImapMailAccount built from the decrypted app
 * password (section 3). This is the one production path that can't be
 * exercised without a live mailbox + app password (section 14.3 defers
 * that to post-handover); the slice/continuation mechanics themselves are
 * proven offline in orchestrator.test.ts.
 */
export async function scanNextSliceAction(): Promise<ScanSliceResult> {
  const user = await getSessionUser();
  if (!user) throw new Error("Not signed in");
  const { store, spreadsheetId } = await requireWorkbookContext();

  const { scanNextSlice } = await import("@/lib/mail/orchestrator");
  const { ImapMailAccount } = await import("@/lib/mail/imap-account");
  const { AnthropicEmailExtractor } = await import("@/lib/ai/anthropic-extractor");
  const { decryptAppPassword } = await import("@/lib/crypto/app-password");
  const { taxYears } = await import("@/lib/db/schema");
  const { parseTaxYear } = await import("@/lib/tax/engine");

  const accountRows = await db
    .select()
    .from(searchAccounts)
    .where(eq(searchAccounts.userId, user.userId))
    .orderBy(searchAccounts.addedAt);
  if (accountRows.length === 0) {
    throw new Error("No search accounts connected — add one in Settings first");
  }

  // Retrospective scan window: from the start of the earliest tax year the
  // user tracks, to today. The brief doesn't pin a default start (§6.2
  // "full retrospective scan"); the earliest tax year is the filing-
  // relevant horizon. The catch-up card narrows this to last-checkpoint→
  // today automatically, since done slices are skipped.
  const years = await db.select().from(taxYears).where(eq(taxYears.userId, user.userId));
  const earliestStartYear = years.length
    ? Math.min(...years.map((y) => parseTaxYear(y.year).startYear))
    : new Date().getFullYear() - 1;
  const range = { from: new Date(earliestStartYear, 3, 6), to: new Date() }; // 6 Apr of earliest year → today

  return scanNextSlice({
    userId: user.userId,
    accounts: accountRows.map((a) => ({ searchAccountId: a.id, email: a.email })),
    // Gmail's IMAP endpoint — app-password instructions in the UI are
    // Gmail-specific (section 6.2's app-password model). A non-Gmail host
    // would be a later enhancement (infer from the domain, or a host field).
    makeAccount: (a) => {
      const row = accountRows.find((r) => r.id === a.searchAccountId)!;
      return new ImapMailAccount({
        host: "imap.gmail.com",
        port: 993,
        user: a.email,
        appPassword: decryptAppPassword(row.encryptedAppPassword),
      });
    },
    store,
    spreadsheetId,
    range,
    ai: new AnthropicEmailExtractor(process.env.ANTHROPIC_API_KEY),
  });
}

// ===========================================================================
// Flow 4: Invoice PDF upload → parse → confirm (section 6.7)
// ===========================================================================


/**
 * Parses an uploaded invoice PDF into pre-fill fields (section 6.7). Does
 * not write — the user confirms/edits every field first, "because the
 * user's own template may not always parse cleanly."
 */
export async function parseInvoiceAction(pdfBase64: string): Promise<InvoiceExtraction> {
  const user = await getSessionUser();
  if (!user) throw new Error("Not signed in");
  const { AnthropicInvoiceParser } = await import("@/lib/ai/anthropic-invoice-parser");
  const parser = new AnthropicInvoiceParser(process.env.ANTHROPIC_API_KEY);
  return parser.parse(Buffer.from(pdfBase64, "base64"));
}

/**
 * Writes a confirmed (possibly edited) invoice revenue entry (section
 * 6.7). Always a self_employment entry; source_ref is the filename so a
 * re-upload of the same invoice dedupes.
 */
export async function confirmInvoiceRevenueAction(fields: {
  client: string;
  invoiceNumber: string;
  date: string;
  total: string;
  filename: string;
}): Promise<ActionResult> {
  const { store, spreadsheetId } = await requireWorkbookContext();

  const total = Number(fields.total);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.date)) return { ok: false, error: "Enter a valid date" };
  if (!Number.isFinite(total) || total <= 0) return { ok: false, error: "Enter an amount greater than zero" };

  const { buildRevenueEntryFromInvoice } = await import("@/lib/revenue/invoice");
  const { revenueToRow } = await import("@/lib/workbook/rows");
  const input = buildRevenueEntryFromInvoice(
    { client: fields.client, invoiceNumber: fields.invoiceNumber, date: fields.date, total },
    fields.filename,
  );
  await store.appendRows(spreadsheetId, "revenue", [revenueToRow(buildRevenueRow(input))]);
  revalidatePath("/revenue");
  revalidatePath("/plan");
  return { ok: true };
}

/** Shared: existing source_refs from the workbook's transactions tab (dedupe). */
async function workbookSourceRefs(
  store: Awaited<ReturnType<typeof requireWorkbookContext>>["store"],
  spreadsheetId: string,
): Promise<string[]> {
  const grid = await store.readTab(spreadsheetId, "transactions");
  const header = grid[0] ?? [];
  const col = header.indexOf("source_ref");
  if (col === -1) return [];
  return grid.slice(1).map((row) => row[col] ?? "");
}

/** Clears the session cookie; root redirects to /plan, which middleware then bounces to sign-in since there's no session left. */
export async function signOutAction() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE_NAME);
  redirect("/");
}
