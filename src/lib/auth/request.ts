import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { deriveSessionKey, verifySessionToken, SESSION_COOKIE, SESSION_TTL_SECONDS } from "./session";

/**
 * Request-side session helpers, kept separate from session.ts so the
 * pure token logic stays importable (and unit-testable) outside a
 * Next.js request context.
 */

/** Anti-CSRF state cookie for the OAuth round-trip (signin -> callback). */
export const OAUTH_STATE_COOKIE = "mtd_oauth_state";

export async function currentUserId(): Promise<string | null> {
  const encryptionKey = process.env.ENCRYPTION_KEY;
  if (!encryptionKey) return null;
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySessionToken(token, deriveSessionKey(encryptionKey));
}

export function setSessionCookie(res: NextResponse, token: string): void {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
}
