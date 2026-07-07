/**
 * Milestone 1 acceptance test (section 12.1): "two fresh Google accounts
 * sign in and each gets an isolated workspace with a correctly
 * structured workbook created in and owned by their own Drive with the
 * service account as editor; neither can reach the other's data."
 *
 * Runs the TEST_MODE headless path directly (not over HTTP — this script
 * calls the same functions the /api/auth/test-mode route calls, since
 * standing up a server is unnecessary ceremony for this check) against
 * real Google OAuth, real Google Sheets/Drive, and real Postgres. Not a
 * vitest test: per section 12, live-infrastructure checks are "a
 * scripted manual check", not part of the offline automated suite.
 *
 * Usage: npx tsx scripts/milestone1-isolation.ts
 * Requires .env.local populated (see README "Provisioning the
 * credentialed phase").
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

async function main() {
  // Imported after env is loaded, since these modules read env vars at
  // call time (buildOAuth2Client etc.) or module-load time (db/client.ts).
  const { exchangeRefreshTokenForIdentity } = await import("../src/lib/auth/google");
  const { ensureWorkspace } = await import("../src/lib/auth/workspace");
  const { GoogleSheetsWorkbookStore } = await import("../src/lib/workbook/google-store");
  const { db } = await import("../src/lib/db/client");
  const { users } = await import("../src/lib/db/schema");
  const { eq } = await import("drizzle-orm");

  const failures: string[] = [];
  function check(label: string, ok: boolean, detail?: string) {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
    if (!ok) failures.push(label);
  }

  console.log("--- Account 1 ---");
  const t1 = process.env.TEST_ACCOUNT_1_REFRESH_TOKEN;
  const t2 = process.env.TEST_ACCOUNT_2_REFRESH_TOKEN;
  if (!t1 || !t2) throw new Error("TEST_ACCOUNT_1_REFRESH_TOKEN / TEST_ACCOUNT_2_REFRESH_TOKEN not set");

  const account1 = await exchangeRefreshTokenForIdentity(t1);
  console.log(`Signed in as ${account1.identity.email} (sub ${account1.identity.sub})`);
  const workspace1 = await ensureWorkspace(account1.identity, account1.authedClient);
  console.log(`Workspace 1: userId=${workspace1.userId} workbookId=${workspace1.workbookId}`);
  console.log(`  https://docs.google.com/spreadsheets/d/${workspace1.workbookId}`);

  console.log("\n--- Account 2 ---");
  const account2 = await exchangeRefreshTokenForIdentity(t2);
  console.log(`Signed in as ${account2.identity.email} (sub ${account2.identity.sub})`);
  const workspace2 = await ensureWorkspace(account2.identity, account2.authedClient);
  console.log(`Workspace 2: userId=${workspace2.userId} workbookId=${workspace2.workbookId}`);
  console.log(`  https://docs.google.com/spreadsheets/d/${workspace2.workbookId}`);

  console.log("\n--- Assertions ---");

  check("Two distinct sign-in identities", account1.identity.sub !== account2.identity.sub);
  check("Two distinct workspace rows in Postgres", workspace1.userId !== workspace2.userId);
  check("Two distinct workbooks (spreadsheetIds)", workspace1.workbookId !== workspace2.workbookId);

  // Re-running ensureWorkspace for the same identity must be a no-op
  // (return the same workbookId, not create a second workbook) — proves
  // the "sign in creates or opens a workspace" idempotency from 4.1.
  const reSignIn1 = await ensureWorkspace(account1.identity, account1.authedClient);
  check(
    "Re-signing in as account 1 reopens the same workbook, doesn't create a second one",
    reSignIn1.workbookId === workspace1.workbookId,
  );

  // Each user row in Postgres is correctly scoped to its own identity.
  const [dbUser1] = await db.select().from(users).where(eq(users.id, workspace1.userId)).limit(1);
  const [dbUser2] = await db.select().from(users).where(eq(users.id, workspace2.userId)).limit(1);
  check("Postgres user 1 matches account 1's identity", dbUser1?.googleSub === account1.identity.sub);
  check("Postgres user 2 matches account 2's identity", dbUser2?.googleSub === account2.identity.sub);
  check(
    "workbookId persisted to Postgres for both users",
    dbUser1?.workbookId === workspace1.workbookId && dbUser2?.workbookId === workspace2.workbookId,
  );

  // The service account (added as editor at creation) can read both
  // workbooks — proves "service account as editor" actually took effect.
  const { buildServiceAccountClient } = await import("../src/lib/auth/google");
  const serviceStore = new GoogleSheetsWorkbookStore(buildServiceAccountClient());
  try {
    const boxes1 = await serviceStore.readTab(workspace1.workbookId, "sa103_boxes");
    check("Service account can read workbook 1 (editor grant took effect)", boxes1.length > 1, `${boxes1.length} rows`);
  } catch (e) {
    check("Service account can read workbook 1 (editor grant took effect)", false, String(e));
  }
  try {
    const boxes2 = await serviceStore.readTab(workspace2.workbookId, "sa103_boxes");
    check("Service account can read workbook 2 (editor grant took effect)", boxes2.length > 1, `${boxes2.length} rows`);
  } catch (e) {
    check("Service account can read workbook 2 (editor grant took effect)", false, String(e));
  }

  // The core isolation claim: account 1's own OAuth client cannot open
  // account 2's workbook (it was never shared with account 1), and vice
  // versa — "neither can reach the other's data" read at the Drive
  // permissions level, not just app-level query scoping.
  const store1 = new GoogleSheetsWorkbookStore(account1.authedClient);
  const store2 = new GoogleSheetsWorkbookStore(account2.authedClient);

  let account1ReadAccount2 = false;
  try {
    await store1.readTab(workspace2.workbookId, "sa103_boxes");
    account1ReadAccount2 = true;
  } catch {
    account1ReadAccount2 = false;
  }
  check("Account 1's own token CANNOT read account 2's workbook", !account1ReadAccount2);

  let account2ReadAccount1 = false;
  try {
    await store2.readTab(workspace1.workbookId, "sa103_boxes");
    account2ReadAccount1 = true;
  } catch {
    account2ReadAccount1 = false;
  }
  check("Account 2's own token CANNOT read account 1's workbook", !account2ReadAccount1);

  console.log(`\n${failures.length === 0 ? "ALL CHECKS PASSED" : `${failures.length} CHECK(S) FAILED`}`);
  if (failures.length > 0) {
    console.log(failures.map((f) => `  - ${f}`).join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("Milestone 1 isolation script errored:", e);
  process.exit(1);
});
