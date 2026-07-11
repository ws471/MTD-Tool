import { OAuth2Client } from "google-auth-library";
import { OAUTH_SCOPES } from "./config";

/**
 * Google OAuth client construction and the two token flows the app uses:
 * the interactive code exchange (production sign-in) and the
 * refresh-token exchange (TEST_MODE headless path, section 13). Both end
 * in the same place: an authenticated OAuth2Client holding a short-lived
 * access token with the drive.file grant, plus the identity claims.
 * The user's tokens are used within the request and never stored
 * (section 3).
 */

export function newOAuthClient(redirectUri?: string): OAuth2Client {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Google OAuth client is not configured");
  }
  return new OAuth2Client({ clientId, clientSecret, redirectUri });
}

export function buildSignInUrl(client: OAuth2Client, state: string): string {
  return client.generateAuthUrl({
    scope: [...OAUTH_SCOPES],
    state,
    // No offline access in production: the user's session token is used
    // once at onboarding and never stored (section 3). The TEST_MODE
    // refresh tokens are captured out of band (section 13).
    access_type: "online",
    prompt: "select_account",
  });
}

export interface GoogleIdentity {
  sub: string;
  email: string;
}

/** Exchanges an auth code, verifies the id_token, returns client + identity. */
export async function exchangeCode(
  client: OAuth2Client,
  code: string,
): Promise<{ client: OAuth2Client; identity: GoogleIdentity }> {
  const { tokens } = await client.getToken(code);
  client.setCredentials(tokens);
  if (!tokens.id_token) throw new Error("Google token response had no id_token");
  const ticket = await client.verifyIdToken({
    idToken: tokens.id_token,
    audience: process.env.GOOGLE_OAUTH_CLIENT_ID,
  });
  return { client, identity: identityFromClaims(ticket.getPayload()) };
}

/**
 * TEST_MODE path: builds an authenticated client from a stored refresh
 * token and resolves the account's identity from a fresh id_token (the
 * refresh grant returns one when the original consent included openid).
 */
export async function clientFromRefreshToken(
  refreshToken: string,
): Promise<{ client: OAuth2Client; identity: GoogleIdentity }> {
  const client = newOAuthClient();
  client.setCredentials({ refresh_token: refreshToken });
  const { credentials } = await client.refreshAccessToken();
  if (!credentials.id_token) {
    throw new Error(
      "Refresh grant returned no id_token - was the token captured with the openid scope?",
    );
  }
  const ticket = await client.verifyIdToken({
    idToken: credentials.id_token,
    audience: process.env.GOOGLE_OAUTH_CLIENT_ID,
  });
  return { client, identity: identityFromClaims(ticket.getPayload()) };
}

function identityFromClaims(claims: { sub?: string; email?: string } | undefined): GoogleIdentity {
  if (!claims?.sub || !claims.email) {
    throw new Error("Google id_token is missing sub or email");
  }
  return { sub: claims.sub, email: claims.email };
}
