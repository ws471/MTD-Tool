import { timingSafeEqual } from "node:crypto";

/**
 * Gate for the TEST_MODE headless auth path (section 13): compiled in
 * only when the TEST_MODE flag AND its secret are both set, refusing to
 * run otherwise. Pure functions over an env snapshot so the refusal
 * behaviour is unit-testable offline.
 */

export interface TestModeEnv {
  TEST_MODE?: string;
  TEST_MODE_SECRET?: string;
  TEST_ACCOUNT_1_REFRESH_TOKEN?: string;
  TEST_ACCOUNT_2_REFRESH_TOKEN?: string;
}

export function testModeEnabled(env: TestModeEnv = process.env as TestModeEnv): boolean {
  // Both the flag and the secret must be present; a flag with no secret
  // is a misconfiguration and stays OFF (section 13: "a TEST_MODE flag
  // and its secret ... refusing to run otherwise").
  return env.TEST_MODE === "1" && Boolean(env.TEST_MODE_SECRET);
}

export type TestAuthCheck =
  | { ok: true; refreshToken: string }
  | { ok: false; status: 404 | 403 | 400; reason: string };

/**
 * Validates a test-auth request against the env. Returns 404 (not 403)
 * when TEST_MODE is off, so production reveals nothing about the
 * endpoint's existence.
 */
export function checkTestAuthRequest(
  env: TestModeEnv,
  providedSecret: unknown,
  account: unknown,
): TestAuthCheck {
  if (!testModeEnabled(env)) {
    return { ok: false, status: 404, reason: "not found" };
  }
  if (typeof providedSecret !== "string" || !safeEqual(providedSecret, env.TEST_MODE_SECRET!)) {
    return { ok: false, status: 403, reason: "bad secret" };
  }
  if (account !== 1 && account !== 2) {
    return { ok: false, status: 400, reason: "account must be 1 or 2" };
  }
  const token =
    account === 1 ? env.TEST_ACCOUNT_1_REFRESH_TOKEN : env.TEST_ACCOUNT_2_REFRESH_TOKEN;
  if (!token) {
    return { ok: false, status: 400, reason: `TEST_ACCOUNT_${account}_REFRESH_TOKEN is not set` };
  }
  return { ok: true, refreshToken: token };
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
