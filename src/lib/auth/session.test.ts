import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { createSessionToken, verifySessionToken, deriveSessionKey } from "./session";

const KEY = deriveSessionKey(randomBytes(32).toString("base64"));

describe("session tokens", () => {
  it("round-trips a user id", () => {
    const token = createSessionToken("user_123", KEY, 1_000_000);
    expect(verifySessionToken(token, KEY, 1_000_100)).toBe("user_123");
  });

  it("rejects an expired token", () => {
    const token = createSessionToken("user_123", KEY, 1_000_000, 3600);
    expect(verifySessionToken(token, KEY, 1_000_000 + 3600)).toBeNull();
  });

  it("rejects a tampered payload", () => {
    const token = createSessionToken("user_123", KEY, 1_000_000);
    const [payload, sig] = token.split(".") as [string, string];
    const forged = Buffer.from(
      JSON.stringify({ uid: "user_456", exp: 2_000_000 }),
      "utf8",
    ).toString("base64url");
    expect(verifySessionToken(`${forged}.${sig}`, KEY, 1_000_100)).toBeNull();
    expect(verifySessionToken(`${payload}.AAAA${sig.slice(4)}`, KEY, 1_000_100)).toBeNull();
  });

  it("rejects a token signed with a different key", () => {
    const otherKey = deriveSessionKey(randomBytes(32).toString("base64"));
    const token = createSessionToken("user_123", otherKey, 1_000_000);
    expect(verifySessionToken(token, KEY, 1_000_100)).toBeNull();
  });

  it("rejects garbage", () => {
    expect(verifySessionToken("", KEY)).toBeNull();
    expect(verifySessionToken("not-a-token", KEY)).toBeNull();
    expect(verifySessionToken("a.b.c", KEY)).toBeNull();
  });

  it("derives distinct signing keys from distinct master keys, deterministically", () => {
    const master = randomBytes(32).toString("base64");
    expect(deriveSessionKey(master).equals(deriveSessionKey(master))).toBe(true);
    expect(
      deriveSessionKey(master).equals(deriveSessionKey(randomBytes(32).toString("base64"))),
    ).toBe(false);
  });

  it("refuses a master key that is not 32 bytes", () => {
    expect(() => deriveSessionKey(randomBytes(16).toString("base64"))).toThrow(/32 bytes/);
  });
});
