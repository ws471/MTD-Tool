/**
 * Milestone 1 acceptance test (brief section 12.1): two fresh Google
 * accounts sign in and each gets an isolated workspace with a correctly
 * structured workbook created in and owned by their own Drive with the
 * service account as editor; neither can reach the other's data.
 *
 * Runs against LIVE infrastructure through the real app:
 *   1. Apply the schema:        npm run db:push
 *   2. Start the app with .env.local loaded (TEST_MODE=1):  npm run dev
 *   3. Run this script:         npm run test:milestone1
 *      (BASE_URL overrides http://localhost:3000)
 *
 * Refuses to run unless every required environment variable is set. Uses
 * the TEST_MODE headless auth path (section 13), so no interactive
 * consent is needed.
 */
import { google } from "googleapis";
import { OAuth2Client, JWT } from "google-auth-library";
import {
  WORKBOOK_TABS,
  TRANSACTIONS_HEADERS,
  REVENUE_HEADERS,
  VENDOR_RULES_HEADERS,
  SA103_BOXES_HEADERS,
} from "../src/lib/workbook/types";
import { parseServiceAccount } from "../src/lib/auth/config";
import { loadEnvLocal } from "./env-local";

loadEnvLocal();

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";

const REQUIRED_ENV = [
  "GOOGLE_OAUTH_CLIENT_ID",
  "GOOGLE_OAUTH_CLIENT_SECRET",
  "GOOGLE_SERVICE_ACCOUNT_JSON",
  "POSTGRES_URL",
  "ENCRYPTION_KEY",
  "TEST_MODE",
  "TEST_MODE_SECRET",
  "TEST_ACCOUNT_1_REFRESH_TOKEN",
  "TEST_ACCOUNT_2_REFRESH_TOKEN",
] as const;

interface TestSession {
  account: 1 | 2;
  cookie: string;
  userId: string;
  email: string;
  workbookId: string;
  workbookCreated: boolean;
}

let failures = 0;
function check(name: string, ok: boolean, detail?: string): void {
  if (ok) {
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.error(`  FAIL  ${name}${detail ? ` - ${detail}` : ""}`);
  }
}

async function signIn(account: 1 | 2): Promise<TestSession> {
  const res = await fetch(`${BASE_URL}/api/test-auth`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: process.env.TEST_MODE_SECRET, account }),
  });
  if (!res.ok) {
    throw new Error(`test-auth for account ${account} failed: ${res.status} ${await res.text()}`);
  }
  const setCookie = res.headers.get("set-cookie") ?? "";
  const cookie = setCookie.split(";")[0] ?? "";
  if (!cookie.startsWith("mtd_session=")) {
    throw new Error(`test-auth for account ${account} set no session cookie`);
  }
  const body = (await res.json()) as Omit<TestSession, "account" | "cookie">;
  return { account, cookie, ...body };
}

async function me(cookie: string | null): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${BASE_URL}/api/me`, {
    headers: cookie ? { cookie } : {},
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function verifyWorkbookStructure(session: TestSession, saAuth: JWT): Promise<void> {
  const sheets = google.sheets({ version: "v4", auth: saAuth });
  const drive = google.drive({ version: "v3", auth: saAuth });

  const meta = await sheets.spreadsheets.get({ spreadsheetId: session.workbookId });
  const tabTitles = (meta.data.sheets ?? []).map((s) => s.properties?.title);
  check(
    `account ${session.account}: workbook has exactly the canonical tabs`,
    JSON.stringify([...tabTitles].sort()) === JSON.stringify([...WORKBOOK_TABS].sort()),
    `got: ${tabTitles.join(", ")}`,
  );

  const headerChecks: [string, readonly string[]][] = [
    ["transactions", TRANSACTIONS_HEADERS],
    ["revenue", REVENUE_HEADERS],
    ["vendor_rules", VENDOR_RULES_HEADERS],
    ["sa103_boxes", SA103_BOXES_HEADERS],
  ];
  for (const [tab, expected] of headerChecks) {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: session.workbookId,
      range: `${tab}!1:1`,
    });
    const got = (res.data.values?.[0] ?? []) as string[];
    check(
      `account ${session.account}: ${tab} header row matches schema`,
      JSON.stringify(got) === JSON.stringify(expected),
      `got: ${got.join(", ")}`,
    );
  }

  const file = await drive.files.get({
    fileId: session.workbookId,
    fields: "owners(emailAddress),permissions(emailAddress,role)",
  });
  const owners = (file.data.owners ?? []).map((o) => o.emailAddress?.toLowerCase());
  check(
    `account ${session.account}: workbook is owned by the user's own Drive`,
    owners.includes(session.email.toLowerCase()),
    `owners: ${owners.join(", ")}`,
  );
  const saEmail = parseServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_JSON!).clientEmail;
  const saPerm = (file.data.permissions ?? []).find(
    (p) => p.emailAddress?.toLowerCase() === saEmail.toLowerCase(),
  );
  check(
    `account ${session.account}: service account is editor (writer), not owner`,
    saPerm?.role === "writer",
    `service account permission: ${saPerm?.role ?? "none"}`,
  );
}

async function verifyCrossAccessDenied(from: TestSession, target: TestSession): Promise<void> {
  // The other user's token must not be able to open this workbook:
  // drive.file only grants access to files this app created with THIS
  // user, and no broader scope is ever requested.
  const client = new OAuth2Client({
    clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
  });
  client.setCredentials({
    refresh_token:
      from.account === 1
        ? process.env.TEST_ACCOUNT_1_REFRESH_TOKEN
        : process.env.TEST_ACCOUNT_2_REFRESH_TOKEN,
  });
  const sheets = google.sheets({ version: "v4", auth: client });
  try {
    await sheets.spreadsheets.get({ spreadsheetId: target.workbookId });
    check(`account ${from.account} cannot open account ${target.account}'s workbook`, false, "read unexpectedly succeeded");
  } catch (err) {
    const code = (err as { code?: number }).code ?? 0;
    check(
      `account ${from.account} cannot open account ${target.account}'s workbook`,
      code === 403 || code === 404,
      `error code: ${code}`,
    );
  }
}

async function main(): Promise<void> {
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    console.error(
      `Refusing to run: missing environment variables: ${missing.join(", ")}\n` +
        "This test requires live Google Cloud, Postgres and TEST_MODE credentials (brief section 13, 14.3).",
    );
    process.exit(2);
  }

  console.log(`Milestone 1 isolation test against ${BASE_URL}\n`);

  console.log("Signing in both test accounts via the TEST_MODE path...");
  const s1 = await signIn(1);
  const s2 = await signIn(2);
  console.log(`  account 1: ${s1.email} workbook ${s1.workbookId} (created: ${s1.workbookCreated})`);
  console.log(`  account 2: ${s2.email} workbook ${s2.workbookId} (created: ${s2.workbookCreated})`);
  console.log(`  workbook URLs (for the periodic orphan sweep, section 13):`);
  console.log(`    https://docs.google.com/spreadsheets/d/${s1.workbookId}`);
  console.log(`    https://docs.google.com/spreadsheets/d/${s2.workbookId}\n`);

  console.log("Workspace isolation:");
  check("the two accounts are distinct users", s1.userId !== s2.userId);
  check("the two accounts have distinct workbooks", s1.workbookId !== s2.workbookId);
  check("the two accounts are distinct Google identities", s1.email !== s2.email);

  const me1 = await me(s1.cookie);
  const me2 = await me(s2.cookie);
  check(
    "each session sees only its own workspace",
    me1.body.workbookId === s1.workbookId &&
      me2.body.workbookId === s2.workbookId &&
      me1.body.userId !== me2.body.userId,
  );
  const anon = await me(null);
  check("no session gets 401", anon.status === 401);
  const tampered = await me(s1.cookie.replace(/.$/, (c) => (c === "A" ? "B" : "A")));
  check("a tampered session cookie gets 401", tampered.status === 401);

  console.log("\nWorkbook structure and ownership (via service account):");
  const sa = parseServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_JSON!);
  const saAuth = new JWT({
    email: sa.clientEmail,
    key: sa.privateKey,
    scopes: [
      "https://www.googleapis.com/auth/spreadsheets",
      "https://www.googleapis.com/auth/drive",
    ],
  });
  await verifyWorkbookStructure(s1, saAuth);
  await verifyWorkbookStructure(s2, saAuth);

  console.log("\nCross-account access (must be denied both ways):");
  await verifyCrossAccessDenied(s1, s2);
  await verifyCrossAccessDenied(s2, s1);

  console.log(failures === 0 ? "\nMILESTONE 1: ALL CHECKS PASSED" : `\nMILESTONE 1: ${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("\nMILESTONE 1: ABORTED -", err instanceof Error ? err.message : err);
  process.exit(1);
});
