/**
 * Milestone 7 acceptance test (section 12.7): Plan and sessions, against a
 * REAL Google Sheet + REAL Postgres.
 *
 * Checks:
 *   1. Quarterly + annual renderings show the correct dates and deadlines
 *      from the constants table (planQuarters / planAnnual).
 *   2. The "Up next" checklist counts match the underlying workbook data
 *      (upNextChecklist over the canonical ledger read back from the
 *      real sheet).
 *   3. The catch-up card resumes from the TRUE checkpoint: after a partial
 *      scan writes real scan_checkpoints, catchUpResumePoint's promised
 *      resume month is exactly where the scan orchestrator actually picks
 *      up on resume (Plan view == orchestrator behaviour).
 *
 * Leaves one orphan workbook per run (section 13 teardown policy).
 *
 * Usage: npx tsx scripts/milestone7-plan.ts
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
const SCAN_RANGE = { from: new Date(2025, 7, 1), to: new Date(2026, 4, 31) };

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
  const { gridToTransactions, gridToRevenue, transactionToRow, revenueToRow } = await import(
    "../src/lib/workbook/rows"
  );
  const { canonicalTransactions, canonicalRevenue } = await import("../src/lib/export/canonical-ledger.fixture");
  const { planQuarters, planAnnual, upNextChecklist, catchUpResumePoint } = await import("../src/lib/plan/plan-view");
  const { scanAccount } = await import("../src/lib/mail/orchestrator");
  const { FixtureMailAccount } = await import("../src/lib/mail/fixture-account");
  const { FixtureAiExtractor } = await import("../src/lib/ai/fakes");
  const { monthsBetween, monthKey } = await import("../src/lib/mail/scan");
  // The project's own timezone-safe ISO formatter — NOT Date.toISOString(),
  // which converts local-midnight dates to UTC and shifts BST-month dates
  // (Aug/May/Jul) back a day. This is the exact pitfall formatIsoDate exists
  // to avoid (see src/lib/tax/engine.ts).
  const { formatIsoDate: iso } = await import("../src/lib/tax/engine");
  const { db } = await import("../src/lib/db/client");
  const schema = await import("../src/lib/db/schema");
  const { eq, and } = await import("drizzle-orm");

  const t1 = process.env.TEST_ACCOUNT_1_REFRESH_TOKEN;
  if (!t1) throw new Error("TEST_ACCOUNT_1_REFRESH_TOKEN not set");

  const account = await exchangeRefreshTokenForIdentity(t1);
  const workspace = await ensureWorkspace(account.identity, account.authedClient);
  const userId = workspace.userId;
  const userStore = new GoogleSheetsWorkbookStore(account.authedClient);
  const serviceStore = new GoogleSheetsWorkbookStore(buildServiceAccountClient());

  const spreadsheetId = await createUserWorkbook(userStore, {
    title: `MTD Tool M7 - ${account.identity.email}`,
    serviceAccountEmail: serviceAccountEmail(),
  });
  const url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;
  console.log(`Signed in as ${account.identity.email}; workbook ${url}\n`);

  await serviceStore.appendRows(spreadsheetId, "transactions", canonicalTransactions().map(transactionToRow));
  await serviceStore.appendRows(spreadsheetId, "revenue", canonicalRevenue().map(revenueToRow));

  // ---- 1. Quarter + annual dates and deadlines from constants ---------
  console.log("--- 1. Plan: quarter + annual dates/deadlines from constants ---");
  const today = new Date(2026, 6, 7); // 7 Jul 2026
  const quarters = planQuarters("2026-27", today);
  const deadlines = quarters.map((q) => iso(q.deadline));
  check(
    "Quarterly deadlines are 7 Aug / 7 Nov / 7 Feb / 7 May",
    deadlines.join(",") === ["2026-08-07", "2026-11-07", "2027-02-07", "2027-05-07"].join(","),
    deadlines.join(", "),
  );
  check("Q1 is past and Q2 current on 7 Jul 2026", quarters[0]!.status === "past" && quarters[1]!.status === "current");
  const annual = planAnnual("2026-27");
  check(
    "Annual deadlines are 31 Jan / 31 Jul after year end",
    iso(annual.fileAndPayDeadline) === "2028-01-31" && iso(annual.paymentOnAccountDeadline) === "2028-07-31",
    `${iso(annual.fileAndPayDeadline)} / ${iso(annual.paymentOnAccountDeadline)}`,
  );

  // ---- 2. Up-next counts match the real workbook data -----------------
  console.log("\n--- 2. Plan: Up-next counts match workbook data ---");
  const txns = gridToTransactions(await serviceStore.readTab(spreadsheetId, "transactions"));
  const revenue = gridToRevenue(await serviceStore.readTab(spreadsheetId, "revenue"));
  const steps = upNextChecklist(txns, revenue, "2026-27");
  const byKey = Object.fromEntries(steps.map((s) => [s.key, s]));
  check("Import count == transactions written (13)", byKey.import!.count === 13, `${byKey.import!.count}`);
  check("Revenue count == revenue rows written (5)", byKey.revenue!.count === 5, `${byKey.revenue!.count}`);
  check("Triage count == undecided suppliers (2: Foshan + Screwfix)", byKey.triage!.count === 2, `${byKey.triage!.count}`);
  check("Export (2026-27) not ready — 2 unsorted", byKey.export!.count === 2 && !byKey.export!.done);

  // ---- 3. Catch-up resumes from the TRUE checkpoint -------------------
  console.log("\n--- 3. Sessions: catch-up resumes from the true checkpoint ---");
  // Clean scan state, then run a PARTIAL scan (2 months) to write real checkpoints.
  await db.delete(schema.scanCheckpoints).where(eq(schema.scanCheckpoints.userId, userId));
  await db.delete(schema.scanLog).where(eq(schema.scanLog.userId, userId));
  await db.delete(schema.extractionTemplates).where(eq(schema.extractionTemplates.userId, userId));
  await db.delete(schema.searchAccounts).where(eq(schema.searchAccounts.userId, userId));
  const [sa] = await db
    .insert(schema.searchAccounts)
    .values({ userId, email: "will@productandbrands.com", encryptedAppPassword: "fixture" })
    .returning();
  const searchAccountId = sa!.id;

  const mail = () => new FixtureMailAccount("productandbrands", FIXTURES_ROOT);
  const STOP_AFTER = 2;
  const partial = await scanAccount({
    userId,
    searchAccountId,
    account: mail(),
    store: serviceStore,
    spreadsheetId,
    range: SCAN_RANGE,
    ai: new FixtureAiExtractor(FIXTURES_ROOT),
    stopAfterMonths: STOP_AFTER,
  });
  check("Partial scan stopped after 2 months", partial.interrupted && partial.monthsProcessed === STOP_AFTER);

  // Read the REAL checkpoints back and compute where the Plan screen says the scan will resume.
  const cpRows = await db
    .select()
    .from(schema.scanCheckpoints)
    .where(and(eq(schema.scanCheckpoints.userId, userId), eq(schema.scanCheckpoints.searchAccountId, searchAccountId)));
  const resume = catchUpResumePoint(SCAN_RANGE, cpRows);

  const allMonths = monthsBetween(SCAN_RANGE.from, SCAN_RANGE.to).map(monthKey);
  const expectedResumeMonth = allMonths[STOP_AFTER]; // first month after the 2 done ones
  check("Resume point read from real checkpoints", resume.monthsDone === STOP_AFTER, `${resume.monthsDone} done`);
  check(
    `Plan promises resume from the true next month (${expectedResumeMonth})`,
    resume.resumeMonth === expectedResumeMonth,
    `plan says ${resume.resumeMonth}`,
  );

  // Now actually resume the scan and confirm the orchestrator picks up from
  // exactly there — the months it newly processes are precisely the ones
  // the Plan view promised were still outstanding.
  const resumed = await scanAccount({
    userId,
    searchAccountId,
    account: mail(),
    store: serviceStore,
    spreadsheetId,
    range: SCAN_RANGE,
    ai: new FixtureAiExtractor(FIXTURES_ROOT),
  });
  check(
    "Orchestrator resumed exactly the months the Plan view had outstanding",
    resumed.monthsProcessed === allMonths.length - STOP_AFTER && !resumed.interrupted,
    `resumed ${resumed.monthsProcessed}, expected ${allMonths.length - STOP_AFTER}`,
  );
  const afterResume = catchUpResumePoint(
    SCAN_RANGE,
    await db
      .select()
      .from(schema.scanCheckpoints)
      .where(and(eq(schema.scanCheckpoints.userId, userId), eq(schema.scanCheckpoints.searchAccountId, searchAccountId))),
  );
  check("After resume, the catch-up card reports complete", afterResume.complete && afterResume.resumeMonth === null);

  console.log(`\nOrphaned test workbook (manual sweep — section 13):\n  ${url}`);
  console.log(`\n${failures.length === 0 ? "ALL CHECKS PASSED" : `${failures.length} CHECK(S) FAILED`}`);
  if (failures.length > 0) {
    console.log(failures.map((f) => `  - ${f}`).join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("Milestone 7 script errored:", e);
  process.exit(1);
});
