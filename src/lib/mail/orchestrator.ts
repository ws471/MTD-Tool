import { and, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { db as defaultDb } from "@/lib/db/client";
import * as schema from "@/lib/db/schema";
import { scanCheckpoints, scanLog, senderFingerprints, extractionTemplates } from "@/lib/db/schema";
import type { WorkbookStore } from "@/lib/workbook/store";
import { dedupeBySourceRef, buildTransactionRow, transactionToRow } from "@/lib/workbook/rows";
import { runAccountScan, type ScanCheckpoint } from "./scan";
import { buildTransactionFromScanResult } from "./build-transaction";
import type { MailAccount } from "./types";
import type { AiEmailExtractor, ExtractionTemplate, SenderFingerprint } from "./pipeline";

/**
 * The base drizzle type both the real node-postgres client and the pglite
 * test client satisfy, so the orchestrator's persistence works unchanged
 * against either (real Neon in production, embedded pglite in the unit
 * test).
 */
type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface ScanAccountParams {
  userId: string;
  /** search_accounts.id — the connected mailbox being scanned. */
  searchAccountId: string;
  account: MailAccount;
  store: WorkbookStore;
  spreadsheetId: string;
  range: { from: Date; to: Date };
  ai: AiEmailExtractor;
  /** Test hook: forces an interruption after this many NEW months (see runAccountScan). */
  stopAfterMonths?: number;
  /** Injectable for tests; defaults to the real Postgres client. */
  db?: Db;
}

export interface ScanAccountSummary {
  monthsProcessed: number;
  transactionsWritten: number;
  transactionsSkippedAsDuplicate: number;
  logEntriesWritten: number;
  aiCallCount: number;
  interrupted: boolean;
}

/**
 * The real scan orchestrator (section 6.2 mechanics + milestone 5): ties
 * the pure scan pipeline to its two side-effect stores — Postgres (the
 * learning caches, checkpoints and the transparency log) and the user's
 * workbook (transactions). All workbook reads/writes go through the
 * `store` the caller supplies, which in production is authed as the
 * service account (section 3: "All subsequent reads and writes go
 * through the service account").
 *
 * Load-before / persist-after around runAccountScan:
 *   1. Load this account's existing checkpoints, sender fingerprints and
 *      extraction templates from Postgres, so a resumed scan skips
 *      already-done months and a known sender skips AI across runs.
 *   2. Run the pipeline month by month (runAccountScan does the fetch +
 *      four-stage classification + checkpoint bookkeeping in memory).
 *   3. Persist: checkpoints (so an interrupted scan resumes), the
 *      transparency log (section 9), any newly learned extraction
 *      templates, and the kept transactions — deduped on source_ref
 *      against what the workbook already holds so a re-run writes nothing
 *      new (section 5.1).
 */
export async function scanAccount(params: ScanAccountParams): Promise<ScanAccountSummary> {
  const db = params.db ?? defaultDb;
  const { userId, searchAccountId, account, store, spreadsheetId, range, ai } = params;

  // 1. Load existing state for this (user, account).
  const existingCheckpoints = await loadCheckpoints(db, userId, searchAccountId);
  const fingerprints = await loadFingerprints(db, userId);
  const templates = await loadTemplates(db, userId);

  // 2. Run the pipeline. runAccountScan mutates `templates` in place as it
  //    learns senders within the run, and returns the newly learned ones.
  const result = await runAccountScan(
    account,
    searchAccountId,
    range,
    existingCheckpoints,
    fingerprints,
    templates,
    ai,
    params.stopAfterMonths ?? Infinity,
  );

  // 3a. Persist checkpoints for the months processed this run. Delete any
  //     existing row for those months first (a previously "partial" month
  //     gets reprocessed to "done"), then insert — the table has no
  //     natural unique key on (user, account, month) to upsert against.
  if (result.checkpoints.length > 0) {
    const months = result.checkpoints.map((c) => c.month);
    await db
      .delete(scanCheckpoints)
      .where(
        and(
          eq(scanCheckpoints.userId, userId),
          eq(scanCheckpoints.searchAccountId, searchAccountId),
          inArray(scanCheckpoints.month, months),
        ),
      );
    await db.insert(scanCheckpoints).values(
      result.checkpoints.map((c) => ({
        userId,
        searchAccountId,
        month: c.month,
        status: c.status,
        messagesRead: c.messagesRead,
        transactionalFound: c.transactionalFound,
      })),
    );
  }

  // 3b. Transparency log (section 9): append every message's outcome. The
  //     entries already carry a subject *hash*, never the raw subject.
  if (result.log.length > 0) {
    await db.insert(scanLog).values(
      result.log.map((entry) => ({
        userId,
        messageRef: entry.messageRef,
        sender: entry.sender,
        subjectHash: entry.subjectHash,
        action: entry.action,
        reason: entry.reason,
      })),
    );
  }

  // 3c. Newly learned extraction templates (section 6.2 step 4). These are
  //     only ever senders not already in `templates` (the pipeline guards
  //     on that), so they're pure inserts. vendor + direction ride along
  //     in the jsonb so a repeat message skips AI on the next run.
  if (result.newExtractionTemplates.length > 0) {
    await db.insert(extractionTemplates).values(
      result.newExtractionTemplates.map((t) => ({
        userId,
        sender: t.sender,
        template: {
          amountLocation: t.amountLocation,
          dateLocation: t.dateLocation,
          vendorLocation: t.vendorLocation,
          vendor: t.vendor,
          direction: t.direction,
        },
      })),
    );
  }

  // 3d. Write kept transactions to the workbook, deduped on source_ref
  //     against what's already there (section 5.1: "re-running a scan ...
  //     never duplicates rows").
  const candidates = result.kept.map((k) => buildTransactionFromScanResult(k));
  const existingRefs = await existingSourceRefs(store, spreadsheetId);
  const { toWrite } = dedupeBySourceRef(
    candidates,
    existingRefs.map((source_ref) => ({ source_ref })),
  );
  if (toWrite.length > 0) {
    const rows = toWrite.map((c) => buildTransactionRow(c));
    await store.appendRows(spreadsheetId, "transactions", rows.map(transactionToRow));
  }

  return {
    monthsProcessed: result.checkpoints.length,
    transactionsWritten: toWrite.length,
    transactionsSkippedAsDuplicate: candidates.length - toWrite.length,
    logEntriesWritten: result.log.length,
    aiCallCount: result.aiCallCount,
    interrupted: result.interrupted,
  };
}

async function loadCheckpoints(db: Db, userId: string, searchAccountId: string): Promise<ScanCheckpoint[]> {
  const rows = await db
    .select()
    .from(scanCheckpoints)
    .where(and(eq(scanCheckpoints.userId, userId), eq(scanCheckpoints.searchAccountId, searchAccountId)));
  return rows.map((r) => ({
    searchAccountId: r.searchAccountId,
    month: r.month,
    status: r.status,
    messagesRead: r.messagesRead,
    transactionalFound: r.transactionalFound,
  }));
}

async function loadFingerprints(db: Db, userId: string): Promise<SenderFingerprint[]> {
  const rows = await db.select().from(senderFingerprints).where(eq(senderFingerprints.userId, userId));
  return rows.map((r) => ({
    senderDomainOrAddress: r.senderDomainOrAddress,
    vendor: r.vendor ?? undefined,
    isTransactional: r.isTransactional,
  }));
}

async function loadTemplates(db: Db, userId: string): Promise<ExtractionTemplate[]> {
  const rows = await db.select().from(extractionTemplates).where(eq(extractionTemplates.userId, userId));
  return rows.map((r) => ({
    sender: r.sender,
    amountLocation: r.template.amountLocation,
    dateLocation: r.template.dateLocation,
    vendorLocation: r.template.vendorLocation,
    vendor: r.template.vendor,
    direction: r.template.direction,
  }));
}

async function existingSourceRefs(store: WorkbookStore, spreadsheetId: string): Promise<string[]> {
  const grid = await store.readTab(spreadsheetId, "transactions");
  const header = grid[0] ?? [];
  const sourceRefCol = header.indexOf("source_ref");
  if (sourceRefCol === -1) return [];
  return grid.slice(1).map((row) => row[sourceRefCol] ?? "");
}
