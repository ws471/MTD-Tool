/**
 * Milestone 5 acceptance test (section 12.5): runs the real scan
 * orchestrator against the fixture mailbox (the one sanctioned mock,
 * section 14.3) but with REAL Neon Postgres and a REAL Google Sheet, so
 * the persistence + workbook-write paths the offline orchestrator test
 * (src/lib/mail/orchestrator.test.ts) exercises against pglite are proven
 * here against live infrastructure.
 *
 * Asserts the section 12.5 criteria: zero marketing kept, checkpoints
 * written, every message logged to the transparency log (with hashed
 * subjects), resume after a forced interruption, a re-run creating zero
 * duplicate rows, and known senders classifying without an AI call.
 *
 * Creates fresh scan-target workbooks in the test account's Drive for
 * deterministic assertions; like the E2E gate (section 13) these are left
 * as orphans (the service account is editor, not owner, so it can't
 * delete them) and their URLs are logged for a periodic manual sweep.
 *
 * Usage: npx tsx scripts/milestone5-scan.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";

function loadEnvLocal(): void {
  const envPath = path.resolve(import.meta.dirname, "..", ".env.local");
  const raw = readFileSync(envPath, "utf8");
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}
loadEnvLocal();

const FIXTURES_ROOT = path.resolve(import.meta.dirname, "..", "fixtures");
// Fixture mailbox for productandbrands spans Aug 2025 - May 2026.
const RANGE = { from: new Date(2025, 7, 1), to: new Date(2026, 4, 31) };

const orphanWorkbooks: string[] = [];
const failures: string[] = [];
function check(label: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(label);
}

async function main() {
  const { exchangeRefreshTokenForIdentity, buildServiceAccountClient, serviceAccountEmail } = await import(
    "../src/lib/auth/google"
  );
  const { ensureWorkspace } = await import("../src/lib/auth/workspace");
  const { GoogleSheetsWorkbookStore } = await import("../src/lib/workbook/google-store");
  const { createUserWorkbook } = await import("../src/lib/workbook/create");
  const { gridToTransactions } = await import("../src/lib/workbook/rows");
  const { scanAccount } = await import("../src/lib/mail/orchestrator");
  const { FixtureMailAccount } = await import("../src/lib/mail/fixture-account");
  const { FixtureAiExtractor } = await import("../src/lib/ai/fakes");
  const { AnthropicEmailExtractor } = await import("../src/lib/ai/anthropic-extractor");
  const { db } = await import("../src/lib/db/client");
  const schema = await import("../src/lib/db/schema");
  const { eq, and } = await import("drizzle-orm");

  const t1 = process.env.TEST_ACCOUNT_1_REFRESH_TOKEN;
  if (!t1) throw new Error("TEST_ACCOUNT_1_REFRESH_TOKEN not set");

  // Sign in (reuses milestone 1's workspace/user row idempotently).
  const account = await exchangeRefreshTokenForIdentity(t1);
  const workspace = await ensureWorkspace(account.identity, account.authedClient);
  const userId = workspace.userId;
  console.log(`Signed in as ${account.identity.email} (userId ${userId})\n`);

  const userStore = new GoogleSheetsWorkbookStore(account.authedClient);
  const serviceStore = new GoogleSheetsWorkbookStore(buildServiceAccountClient());

  // Fresh scan-target workbook + a search_accounts row + clean scan state.
  async function freshScanTarget(label: string): Promise<{ spreadsheetId: string; searchAccountId: string }> {
    const spreadsheetId = await createUserWorkbook(userStore, {
      title: `MTD Tool M5 ${label} - ${account.identity.email}`,
      serviceAccountEmail: serviceAccountEmail(),
    });
    orphanWorkbooks.push(`https://docs.google.com/spreadsheets/d/${spreadsheetId}`);

    // Reset this user's scan-related Postgres state so assertions are clean.
    await db.delete(schema.scanCheckpoints).where(eq(schema.scanCheckpoints.userId, userId));
    await db.delete(schema.scanLog).where(eq(schema.scanLog.userId, userId));
    await db.delete(schema.extractionTemplates).where(eq(schema.extractionTemplates.userId, userId));
    await db.delete(schema.searchAccounts).where(eq(schema.searchAccounts.userId, userId));
    const [sa] = await db
      .insert(schema.searchAccounts)
      .values({ userId, email: "will@productandbrands.com", encryptedAppPassword: "fixture" })
      .returning();
    return { spreadsheetId, searchAccountId: sa!.id };
  }

  const mailAccount = () => new FixtureMailAccount("productandbrands", FIXTURES_ROOT);
  async function txnCount(spreadsheetId: string): Promise<number> {
    return gridToTransactions(await serviceStore.readTab(spreadsheetId, "transactions")).length;
  }

  // ---- Phase A: full clean scan --------------------------------------
  console.log("--- Phase A: full scan (real Postgres + real Sheet) ---");
  const A = await freshScanTarget("A");
  const aiA = new FixtureAiExtractor(FIXTURES_ROOT);
  const summaryA = await scanAccount({
    userId,
    searchAccountId: A.searchAccountId,
    account: mailAccount(),
    store: serviceStore,
    spreadsheetId: A.spreadsheetId,
    range: RANGE,
    ai: aiA,
  });
  console.log(`  ${JSON.stringify(summaryA)}`);

  check("Transactions written to the real Sheet", (await txnCount(A.spreadsheetId)) === summaryA.transactionsWritten && summaryA.transactionsWritten > 0, `${summaryA.transactionsWritten}`);

  const checkpointsA = await db
    .select()
    .from(schema.scanCheckpoints)
    .where(and(eq(schema.scanCheckpoints.userId, userId), eq(schema.scanCheckpoints.searchAccountId, A.searchAccountId)));
  check("Checkpoints written to Postgres, all done", checkpointsA.length > 0 && checkpointsA.every((c) => c.status === "done"), `${checkpointsA.length} months`);

  // Every fixture message the account holds is logged.
  const allMessages = await mailAccount().fetchMessages(RANGE);
  const logRows = await db.select().from(schema.scanLog).where(eq(schema.scanLog.userId, userId));
  const loggedRefs = new Set(logRows.map((r) => r.messageRef));
  check("Every message logged to the transparency log", allMessages.every((m) => loggedRefs.has(m.id)), `${logRows.length} log rows / ${allMessages.length} messages`);
  check("Transparency log stores subject hashes, never raw subjects", logRows.every((r) => /^[0-9a-f]{64}$/.test(r.subjectHash)));

  const keptMarketing = logRows.filter((r) => r.reason === "marketing" && r.action !== "discarded");
  check("Zero marketing messages kept", keptMarketing.length === 0 && logRows.some((r) => r.reason === "marketing"));

  const templatesA = await db.select().from(schema.extractionTemplates).where(eq(schema.extractionTemplates.userId, userId));
  check("Extraction templates persisted with vendor + direction", templatesA.length > 0 && templatesA.every((t) => "vendor" in t.template && "direction" in t.template), `${templatesA.length} templates`);
  check("Revenue-notice sender learned with direction=revenue", templatesA.some((t) => t.sender === "invoicing@productandbrands.com" && t.template.direction === "revenue"));

  const txnsA = gridToTransactions(await serviceStore.readTab(A.spreadsheetId, "transactions"));
  check("Revenue notice NOT written as a transaction (section 6.7)", !txnsA.some((t) => t.source_ref === "msg_invoice_orbital_phase2"));
  check("...but it IS logged as revenue-excluded", logRows.some((r) => r.messageRef === "msg_invoice_orbital_phase2" && r.reason === "revenue notice, excluded"));

  // ---- Phase B: forced re-scan → dedupe + known-sender-skips-AI -------
  console.log("\n--- Phase B: forced full re-scan (same Sheet, checkpoints cleared) ---");
  await db.delete(schema.scanCheckpoints).where(eq(schema.scanCheckpoints.userId, userId));
  const countBeforeB = await txnCount(A.spreadsheetId);
  const aiB = new FixtureAiExtractor(FIXTURES_ROOT);
  const summaryB = await scanAccount({
    userId,
    searchAccountId: A.searchAccountId,
    account: mailAccount(),
    store: serviceStore,
    spreadsheetId: A.spreadsheetId,
    range: RANGE,
    ai: aiB,
  });
  console.log(`  ${JSON.stringify(summaryB)}, AI messages seen: ${aiB.totalMessagesSeen}`);
  check("Re-scan re-processed the months", summaryB.monthsProcessed > 0);
  check("Re-scan wrote ZERO new transaction rows (dedupe on source_ref)", summaryB.transactionsWritten === 0 && (await txnCount(A.spreadsheetId)) === countBeforeB);
  check("Known senders classified WITHOUT any AI call (templates from Postgres)", aiB.totalMessagesSeen === 0, `${aiB.totalMessagesSeen} sent to AI`);

  // ---- Phase C: resume after a forced interruption -------------------
  console.log("\n--- Phase C: interrupt + resume (fresh Sheet) ---");
  const C = await freshScanTarget("C");
  const aiC = new FixtureAiExtractor(FIXTURES_ROOT);
  const partial = await scanAccount({
    userId,
    searchAccountId: C.searchAccountId,
    account: mailAccount(),
    store: serviceStore,
    spreadsheetId: C.spreadsheetId,
    range: RANGE,
    ai: aiC,
    stopAfterMonths: 1,
  });
  check("Interrupted run stopped after 1 month", partial.interrupted && partial.monthsProcessed === 1);
  const resumed = await scanAccount({
    userId,
    searchAccountId: C.searchAccountId,
    account: mailAccount(),
    store: serviceStore,
    spreadsheetId: C.spreadsheetId,
    range: RANGE,
    ai: new FixtureAiExtractor(FIXTURES_ROOT),
  });
  check("Resumed run completed the rest", !resumed.interrupted && resumed.monthsProcessed > 0);
  const checkpointsC = await db
    .select()
    .from(schema.scanCheckpoints)
    .where(and(eq(schema.scanCheckpoints.userId, userId), eq(schema.scanCheckpoints.searchAccountId, C.searchAccountId)));
  const monthsC = checkpointsC.map((c) => c.month);
  check("No duplicate checkpoint rows across interrupt+resume", new Set(monthsC).size === monthsC.length, `${monthsC.length} months`);

  // ---- Phase D: real Anthropic extractor smoke test ------------------
  console.log("\n--- Phase D: real Anthropic extractor smoke test (live API) ---");
  try {
    const realAi = new AnthropicEmailExtractor(process.env.ANTHROPIC_API_KEY);
    const sample = allMessages.slice(0, 3).map((m) => ({
      id: m.id,
      from: m.from,
      subject: m.subject,
      bodyText: m.bodyText,
      hasAttachment: m.attachments.length > 0,
      date: m.date.toISOString().slice(0, 10),
    }));
    const results = await realAi.extractBatch(sample);
    const shapeOk =
      results.length === sample.length &&
      results.every(
        (r) =>
          typeof r.id === "string" &&
          typeof r.isTransactional === "boolean" &&
          (r.direction === "expense" || r.direction === "revenue"),
      );
    check("Live Anthropic extractor returns well-formed results incl. direction", shapeOk, `${results.length} results`);
  } catch (e) {
    check("Live Anthropic extractor returns well-formed results incl. direction", false, String(e));
  }

  // ---- Summary -------------------------------------------------------
  console.log(`\nOrphaned test workbooks (manual sweep — section 13):`);
  orphanWorkbooks.forEach((u) => console.log(`  ${u}`));
  console.log(`\n${failures.length === 0 ? "ALL CHECKS PASSED" : `${failures.length} CHECK(S) FAILED`}`);
  if (failures.length > 0) {
    console.log(failures.map((f) => `  - ${f}`).join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("Milestone 5 scan script errored:", e);
  process.exit(1);
});
