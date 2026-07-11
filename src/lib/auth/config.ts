import { readFileSync } from "node:fs";

/**
 * The exact scopes the app requests (section 3; scope strings per
 * DECISIONS.md "Google OAuth scopes"): identity is `openid` +
 * `userinfo.email` only (no profile — nothing in the UI shows a name or
 * avatar), plus `drive.file` so onboarding can create the workbook in the
 * user's own Drive. All three are non-sensitive, so no Google
 * verification review is needed.
 */
export const OAUTH_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/drive.file",
] as const;

export interface AuthEnv {
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  GOOGLE_SERVICE_ACCOUNT_JSON?: string;
  POSTGRES_URL?: string;
  ENCRYPTION_KEY?: string;
}

/**
 * True when the credentialed backend is configured. When false the app
 * runs in the offline dev mode: the fixture-seeded in-memory workbook,
 * no sign-in (see DECISIONS.md "UI" — dev-seed module). This keeps
 * `npm run dev` working with no `.env.local`, exactly as before
 * milestone 1 existed.
 */
export function authConfigured(env: AuthEnv = process.env as AuthEnv): boolean {
  return Boolean(
    env.GOOGLE_OAUTH_CLIENT_ID &&
      env.GOOGLE_OAUTH_CLIENT_SECRET &&
      env.GOOGLE_SERVICE_ACCOUNT_JSON &&
      env.POSTGRES_URL &&
      env.ENCRYPTION_KEY,
  );
}

export interface ServiceAccount {
  clientEmail: string;
  privateKey: string;
}

/**
 * GOOGLE_SERVICE_ACCOUNT_JSON accepts either the JSON key file's contents
 * or a path to it (.env.example). A path never starts with `{`, which is
 * how the two are told apart.
 */
export function parseServiceAccount(raw: string): ServiceAccount {
  const text = raw.trim().startsWith("{") ? raw : readFileSync(raw.trim(), "utf8");
  const parsed = JSON.parse(text) as { client_email?: string; private_key?: string };
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key");
  }
  return { clientEmail: parsed.client_email, privateKey: parsed.private_key };
}

export function serviceAccount(env: AuthEnv = process.env as AuthEnv): ServiceAccount {
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not set");
  return parseServiceAccount(raw);
}
