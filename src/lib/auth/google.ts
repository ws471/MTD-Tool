import { OAuth2Client, JWT } from "google-auth-library";

/**
 * Section 3: "sign-in requests identity plus the drive.file scope
 * (non-restricted)". The brief names the two scope areas but not the
 * literal strings; openid + userinfo.email is the minimal Google pairing
 * classified non-sensitive (matches the brief's own "no verification
 * review needed" claim) — userinfo.profile (name/photo) is deliberately
 * left out since nothing in the brief or mockup displays a name/avatar,
 * only the account email. See DECISIONS.md "Google OAuth scopes".
 */
export const GOOGLE_OAUTH_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/drive.file",
];

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

export function buildOAuth2Client(redirectUri?: string): OAuth2Client {
  return new OAuth2Client({
    clientId: requireEnv("GOOGLE_OAUTH_CLIENT_ID"),
    clientSecret: requireEnv("GOOGLE_OAUTH_CLIENT_SECRET"),
    redirectUri,
  });
}

/**
 * `access_type: "offline"` + `prompt: "consent"` so Google always returns
 * a refresh token, not just an access token — needed because "the user's
 * token is not stored" (section 3) but a *fresh* drive.file grant is
 * required at workbook-creation time on every first run, and the
 * interactive flow only gets one shot at the consent screen per sign-in.
 */
export function buildAuthUrl(client: OAuth2Client, state: string): string {
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: GOOGLE_OAUTH_SCOPES,
    state,
  });
}

/** Works for both an interactively-obtained client and a refresh-token-seeded one — client.request() auto-refreshes the access token as needed. */
async function fetchIdentity(client: OAuth2Client): Promise<GoogleIdentity> {
  const res = await client.request<{ sub?: string; email?: string; name?: string }>({
    url: "https://www.googleapis.com/oauth2/v3/userinfo",
  });
  const { sub, email, name } = res.data;
  if (!sub || !email) throw new Error("Google userinfo response missing sub/email");
  return { sub, email, name: name ?? email };
}

/** Interactive sign-in (production): exchanges the consent-screen authorization code for tokens, then fetches identity. */
export async function exchangeCodeForIdentity(
  client: OAuth2Client,
  code: string,
): Promise<{ identity: GoogleIdentity; authedClient: OAuth2Client }> {
  const { tokens } = await client.getToken(code);
  client.setCredentials(tokens);
  const identity = await fetchIdentity(client);
  return { identity, authedClient: client };
}

/**
 * TEST_MODE headless path (section 13): exchanges a pre-captured refresh
 * token for a fresh access token + identity, mirroring what the
 * interactive flow produces, so downstream onboarding logic
 * (ensureWorkspace) is identical either way — it never knows which path
 * it was called from.
 */
export async function exchangeRefreshTokenForIdentity(
  refreshToken: string,
): Promise<{ identity: GoogleIdentity; authedClient: OAuth2Client }> {
  const client = buildOAuth2Client();
  client.setCredentials({ refresh_token: refreshToken });
  const identity = await fetchIdentity(client);
  return { identity, authedClient: client };
}

interface ServiceAccountJson {
  client_email: string;
  private_key: string;
}

function parseServiceAccountJson(): ServiceAccountJson {
  const raw = requireEnv("GOOGLE_SERVICE_ACCOUNT_JSON");
  return JSON.parse(raw) as ServiceAccountJson;
}

/** The service account added as editor on every user's workbook (section 3) — used for all reads/writes after creation. */
export function buildServiceAccountClient(): JWT {
  const { client_email, private_key } = parseServiceAccountJson();
  return new JWT({
    email: client_email,
    key: private_key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets", "https://www.googleapis.com/auth/drive"],
  });
}

export function serviceAccountEmail(): string {
  return parseServiceAccountJson().client_email;
}
