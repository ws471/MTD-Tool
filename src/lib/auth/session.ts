import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed, httpOnly session cookie identifying the logged-in user by their
 * Postgres users.id. The brief's own `sessions` table (5.2) is a
 * different thing — it powers Plan's resume cards (kind:
 * catch_up_import/triage_stage1), not auth — so auth sessions needed
 * their own, brief-silent mechanism. Chose the simplest option
 * consistent with a same-origin Next.js App Router app (section 14.1):
 * an HMAC-signed cookie over a session table/JWT library, since there's
 * no per-session state to revoke server-side beyond "sign out" (clearing
 * the cookie) — see DECISIONS.md "Milestone 1".
 */

export const SESSION_COOKIE_NAME = "mtd_session";
export const SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

function sign(userId: string): string {
  return createHmac("sha256", requireEnv("SESSION_SECRET")).update(userId).digest("base64url");
}

export function createSessionCookieValue(userId: string): string {
  return `${userId}.${sign(userId)}`;
}

/** Returns the userId if the cookie value is validly signed, else null. */
export function verifySessionCookieValue(value: string | undefined | null): string | null {
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot === -1) return null;
  const userId = value.slice(0, dot);
  const mac = value.slice(dot + 1);
  const expectedMac = sign(userId);

  const macBuf = Buffer.from(mac);
  const expectedBuf = Buffer.from(expectedMac);
  if (macBuf.length !== expectedBuf.length || !timingSafeEqual(macBuf, expectedBuf)) return null;
  return userId;
}
