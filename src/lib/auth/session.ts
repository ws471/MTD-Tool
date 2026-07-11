import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

/**
 * Stateless signed session token: base64url(payload).base64url(hmac).
 * The Postgres `sessions` table is NOT auth state — the brief (5.2)
 * reserves it for the Plan screen's resume cards — so auth sessions live
 * entirely in a signed httpOnly cookie, keyed off ENCRYPTION_KEY.
 *
 * The signing key is derived from ENCRYPTION_KEY with HKDF rather than
 * used raw, so the app-password encryption key (its documented purpose,
 * section 14.3) and the session-signing key are cryptographically
 * distinct even though only one secret is provisioned. Recorded in
 * DECISIONS.md ("Auth").
 */

export const SESSION_COOKIE = "mtd_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

interface SessionPayload {
  uid: string;
  exp: number; // unix seconds
}

export function deriveSessionKey(encryptionKeyBase64: string): Buffer {
  const master = Buffer.from(encryptionKeyBase64, "base64");
  if (master.length !== 32) {
    throw new Error("ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  }
  return Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), "mtd-tool session signing", 32));
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function sign(payload: string, key: Buffer): string {
  return b64url(createHmac("sha256", key).update(payload).digest());
}

export function createSessionToken(
  userId: string,
  key: Buffer,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  ttlSeconds: number = SESSION_TTL_SECONDS,
): string {
  const payload: SessionPayload = { uid: userId, exp: nowSeconds + ttlSeconds };
  const encoded = b64url(Buffer.from(JSON.stringify(payload), "utf8"));
  return `${encoded}.${sign(encoded, key)}`;
}

/** Returns the user id for a valid, unexpired token; null otherwise. */
export function verifySessionToken(
  token: string,
  key: Buffer,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string | null {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const givenSig = token.slice(dot + 1);
  const expected = sign(encoded, key);
  const a = Buffer.from(givenSig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  let payload: SessionPayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SessionPayload;
  } catch {
    return null;
  }
  if (typeof payload.uid !== "string" || typeof payload.exp !== "number") return null;
  if (payload.exp <= nowSeconds) return null;
  return payload.uid;
}
