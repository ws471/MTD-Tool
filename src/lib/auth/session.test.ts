import { describe, it, expect, beforeAll } from "vitest";
import { createSessionCookieValue, verifySessionCookieValue } from "./session";

describe("session cookie signing (milestone 1)", () => {
  beforeAll(() => {
    process.env.SESSION_SECRET = "test-secret-do-not-use-in-prod";
  });

  it("round-trips a userId through a signed cookie value", () => {
    const cookie = createSessionCookieValue("user_123");
    expect(verifySessionCookieValue(cookie)).toBe("user_123");
  });

  it("rejects a tampered userId", () => {
    const cookie = createSessionCookieValue("user_123");
    const [, mac] = cookie.split(".");
    const tampered = `user_999.${mac}`;
    expect(verifySessionCookieValue(tampered)).toBeNull();
  });

  it("rejects a tampered signature", () => {
    const cookie = createSessionCookieValue("user_123");
    const tampered = cookie.slice(0, -1) + (cookie.endsWith("A") ? "B" : "A");
    expect(verifySessionCookieValue(tampered)).toBeNull();
  });

  it("rejects malformed or missing values", () => {
    expect(verifySessionCookieValue(undefined)).toBeNull();
    expect(verifySessionCookieValue(null)).toBeNull();
    expect(verifySessionCookieValue("")).toBeNull();
    expect(verifySessionCookieValue("no-dot-separator")).toBeNull();
  });

  it("rejects a cookie signed with a different secret", () => {
    const cookie = createSessionCookieValue("user_123");
    process.env.SESSION_SECRET = "a-different-secret";
    expect(verifySessionCookieValue(cookie)).toBeNull();
    process.env.SESSION_SECRET = "test-secret-do-not-use-in-prod";
  });
});
