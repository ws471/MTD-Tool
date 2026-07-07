import { describe, it, expect, beforeEach, afterEach } from "vitest";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { applyTestSchema } from "@/lib/db/test-ddl";
import * as schema from "@/lib/db/schema";
import { InMemoryWorkbookStore } from "@/lib/workbook/memory-store";
import { createUserWorkbook } from "@/lib/workbook/create";
import { gridToTransactions } from "@/lib/workbook/rows";
import { FixtureMailAccount } from "./fixture-account";
import { FixtureAiExtractor } from "@/lib/ai/fakes";
import { scanAccount } from "./orchestrator";

/**
 * Milestone 5 offline coverage: exercises the real scan orchestrator
 * against an embedded Postgres (pglite) + the in-memory workbook + the
 * fixture mailbox — the same pipeline the live milestone-5 script runs,
 * but with no network. The live script (scripts/milestone5-scan.ts) then
 * proves the identical logic against real Neon Postgres + a real Google
 * Sheet.
 */
const FIXTURES_ROOT = path.resolve(__dirname, "../../../fixtures");
// Fixture mailbox spans Aug 2025 - May 2026; this covers all of it.
const FULL_RANGE = { from: new Date(2025, 7, 1), to: new Date(2026, 4, 31) };

describe("scanAccount orchestrator (milestone 5, offline)", () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let store: InMemoryWorkbookStore;
  let spreadsheetId: string;
  let userId: string;
  let searchAccountId: string;
  let ai: FixtureAiExtractor;

  beforeEach(async () => {
    client = new PGlite();
    db = drizzle(client, { schema });
    await applyTestSchema(client);

    userId = randomUUID();
    await db.insert(schema.users).values({
      id: userId,
      googleSub: `sub_${userId}`,
      email: "will@productandbrands.com",
      name: "Will",
    });
    const [account] = await db
      .insert(schema.searchAccounts)
      .values({ userId, email: "will@productandbrands.com", encryptedAppPassword: "enc" })
      .returning();
    searchAccountId = account!.id;

    store = new InMemoryWorkbookStore();
    spreadsheetId = await createUserWorkbook(store, {
      title: "MTD Tool - Will",
      serviceAccountEmail: "svc@example.iam.gserviceaccount.com",
    });

    ai = new FixtureAiExtractor(FIXTURES_ROOT);
  });

  afterEach(async () => {
    await client.close();
  });

  function run(stopAfterMonths?: number) {
    return scanAccount({
      userId,
      searchAccountId,
      account: new FixtureMailAccount("productandbrands", FIXTURES_ROOT),
      store,
      spreadsheetId,
      range: FULL_RANGE,
      ai,
      stopAfterMonths,
      db,
    });
  }

  async function transactionCount(): Promise<number> {
    const grid = await store.readTab(spreadsheetId, "transactions");
    return gridToTransactions(grid).length;
  }

  it("writes transactions, checkpoints and a transparency-log row per message", async () => {
    const summary = await run();

    expect(summary.transactionsWritten).toBeGreaterThan(0);
    expect(await transactionCount()).toBe(summary.transactionsWritten);

    // A checkpoint per processed month, all marked done.
    const checkpoints = await db
      .select()
      .from(schema.scanCheckpoints)
      .where(eq(schema.scanCheckpoints.searchAccountId, searchAccountId));
    expect(checkpoints.length).toBe(summary.monthsProcessed);
    expect(checkpoints.every((c) => c.status === "done")).toBe(true);

    // Every message the account holds is logged (section 9): kept + discarded.
    const logRows = await db.select().from(schema.scanLog).where(eq(schema.scanLog.userId, userId));
    expect(logRows.length).toBe(summary.logEntriesWritten);
    expect(logRows.length).toBeGreaterThan(summary.transactionsWritten); // includes discarded marketing etc.
    // Transparency log stores a subject *hash*, never the raw subject.
    expect(logRows.every((r) => /^[0-9a-f]{64}$/.test(r.subjectHash))).toBe(true);
  });

  it("keeps zero marketing messages (section 6.2)", async () => {
    await run();
    const marketing = await db
      .select()
      .from(schema.scanLog)
      .where(eq(schema.scanLog.reason, "marketing"));
    expect(marketing.length).toBeGreaterThan(0);
    expect(marketing.every((r) => r.action === "discarded")).toBe(true);
  });

  it("a plain re-run is a no-op — checkpoints mark every month done", async () => {
    const first = await run();
    const countAfterFirst = await transactionCount();
    expect(countAfterFirst).toBe(first.transactionsWritten);

    // Same range again with checkpoints intact: runAccountScan skips every
    // already-done month, so nothing is even fetched — zero written.
    const second = await run();
    expect(second.monthsProcessed).toBe(0);
    expect(second.transactionsWritten).toBe(0);
    expect(await transactionCount()).toBe(countAfterFirst);
  });

  it("a forced full re-scan (checkpoints cleared) still writes zero duplicates (dedupe on source_ref)", async () => {
    const first = await run();
    const countAfterFirst = await transactionCount();
    expect(countAfterFirst).toBe(first.transactionsWritten);

    // Simulate the user forcing a full re-scan: drop the checkpoints so the
    // pipeline re-fetches and re-classifies every month. Now the ONLY thing
    // stopping duplicate rows is the source_ref dedupe against the workbook.
    await db.delete(schema.scanCheckpoints).where(eq(schema.scanCheckpoints.userId, userId));

    const second = await run();
    expect(second.monthsProcessed).toBeGreaterThan(0); // it really did re-process
    expect(second.transactionsWritten).toBe(0); // ...but wrote nothing new
    expect(second.transactionsSkippedAsDuplicate).toBeGreaterThan(0); // dedupe caught them
    expect(await transactionCount()).toBe(countAfterFirst);
  });

  it("resumes after a forced interruption without redoing done months", async () => {
    const first = await run(1); // stop after 1 new month
    expect(first.interrupted).toBe(true);
    expect(first.monthsProcessed).toBe(1);
    const doneMonths = await db
      .select()
      .from(schema.scanCheckpoints)
      .where(eq(schema.scanCheckpoints.searchAccountId, searchAccountId));
    expect(doneMonths.length).toBe(1);

    // Resume: picks up the remaining months, doesn't reprocess the done one.
    const second = await run();
    expect(second.interrupted).toBe(false);
    const allCheckpoints = await db
      .select()
      .from(schema.scanCheckpoints)
      .where(eq(schema.scanCheckpoints.searchAccountId, searchAccountId));
    // Distinct months, no duplicate checkpoint rows for the interrupted month.
    const months = allCheckpoints.map((c) => c.month);
    expect(new Set(months).size).toBe(months.length);
    expect(allCheckpoints.length).toBe(first.monthsProcessed + second.monthsProcessed);
  });

  it("persists learned extraction templates so a later run skips AI for a known sender", async () => {
    await run();
    const templates = await db
      .select()
      .from(schema.extractionTemplates)
      .where(eq(schema.extractionTemplates.userId, userId));
    expect(templates.length).toBeGreaterThan(0);
    // vendor + direction must round-trip in the jsonb (the whole point of
    // the schema extension) so the next run can skip AI / filter revenue.
    for (const t of templates) {
      expect(t.template).toHaveProperty("vendor");
      expect(t.template).toHaveProperty("direction");
    }
    // The invoice-notice sender is learned with direction "revenue".
    const revenueSender = templates.find((t) => t.template.direction === "revenue");
    expect(revenueSender?.sender).toBe("invoicing@productandbrands.com");
  });

  it("never writes a revenue-direction notice as a transaction (section 6.7)", async () => {
    await run();
    const grid = await store.readTab(spreadsheetId, "transactions");
    const txns = gridToTransactions(grid);
    expect(txns.some((t) => t.source_ref === "msg_invoice_orbital_phase2")).toBe(false);
    // It is still recorded in the transparency log as seen-and-excluded.
    const excluded = await db
      .select()
      .from(schema.scanLog)
      .where(eq(schema.scanLog.reason, "revenue notice, excluded"));
    expect(excluded.some((r) => r.messageRef === "msg_invoice_orbital_phase2")).toBe(true);
  });
});
