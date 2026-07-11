import { describe, it, expect } from "vitest";
import { testModeEnabled, checkTestAuthRequest } from "./test-mode";

const FULL_ENV = {
  TEST_MODE: "1",
  TEST_MODE_SECRET: "s3cret",
  TEST_ACCOUNT_1_REFRESH_TOKEN: "rt-1",
  TEST_ACCOUNT_2_REFRESH_TOKEN: "rt-2",
};

describe("TEST_MODE gate (section 13: refuses to run unless flag AND secret are set)", () => {
  it("is off with no env at all", () => {
    expect(testModeEnabled({})).toBe(false);
  });

  it("is off when only the flag is set (no secret)", () => {
    expect(testModeEnabled({ TEST_MODE: "1" })).toBe(false);
  });

  it("is off when only the secret is set", () => {
    expect(testModeEnabled({ TEST_MODE_SECRET: "s3cret" })).toBe(false);
  });

  it("is off when the flag has any value other than '1'", () => {
    expect(testModeEnabled({ TEST_MODE: "true", TEST_MODE_SECRET: "s3cret" })).toBe(false);
  });

  it("is on when both flag and secret are set", () => {
    expect(testModeEnabled(FULL_ENV)).toBe(true);
  });
});

describe("test-auth request checking", () => {
  it("answers 404 (not 403) when TEST_MODE is off, revealing nothing", () => {
    const res = checkTestAuthRequest({ TEST_MODE_SECRET: "s3cret" }, "s3cret", 1);
    expect(res).toEqual({ ok: false, status: 404, reason: "not found" });
  });

  it("rejects a wrong secret with 403", () => {
    const res = checkTestAuthRequest(FULL_ENV, "wrong", 1);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(403);
  });

  it("rejects a non-string secret", () => {
    expect(checkTestAuthRequest(FULL_ENV, undefined, 1).ok).toBe(false);
    expect(checkTestAuthRequest(FULL_ENV, 42, 1).ok).toBe(false);
  });

  it("rejects an account other than 1 or 2 with 400", () => {
    const res = checkTestAuthRequest(FULL_ENV, "s3cret", 3);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);
  });

  it("rejects with 400 when the account's refresh token is not provisioned", () => {
    const res = checkTestAuthRequest(
      { TEST_MODE: "1", TEST_MODE_SECRET: "s3cret" },
      "s3cret",
      2,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(400);
      expect(res.reason).toContain("TEST_ACCOUNT_2_REFRESH_TOKEN");
    }
  });

  it("returns the right account's refresh token on success", () => {
    expect(checkTestAuthRequest(FULL_ENV, "s3cret", 1)).toEqual({ ok: true, refreshToken: "rt-1" });
    expect(checkTestAuthRequest(FULL_ENV, "s3cret", 2)).toEqual({ ok: true, refreshToken: "rt-2" });
  });
});
