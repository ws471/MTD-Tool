import { describe, it, expect } from "vitest";
import { authConfigured, parseServiceAccount, OAUTH_SCOPES } from "./config";

const FULL = {
  GOOGLE_OAUTH_CLIENT_ID: "id",
  GOOGLE_OAUTH_CLIENT_SECRET: "secret",
  GOOGLE_SERVICE_ACCOUNT_JSON: "{}",
  POSTGRES_URL: "postgres://x",
  ENCRYPTION_KEY: "k",
};

describe("authConfigured", () => {
  it("is false with an empty env (offline dev mode)", () => {
    expect(authConfigured({})).toBe(false);
  });

  it("is false when any one variable is missing", () => {
    for (const key of Object.keys(FULL) as (keyof typeof FULL)[]) {
      expect(authConfigured({ ...FULL, [key]: undefined })).toBe(false);
    }
  });

  it("is true with all five set", () => {
    expect(authConfigured(FULL)).toBe(true);
  });
});

describe("service account parsing", () => {
  it("parses inline JSON", () => {
    const sa = parseServiceAccount(
      JSON.stringify({ client_email: "sa@project.iam.gserviceaccount.com", private_key: "pk" }),
    );
    expect(sa.clientEmail).toBe("sa@project.iam.gserviceaccount.com");
    expect(sa.privateKey).toBe("pk");
  });

  it("rejects JSON missing the required fields", () => {
    expect(() => parseServiceAccount("{}")).toThrow(/client_email|private_key/);
  });
});

describe("OAuth scopes (DECISIONS.md: exactly these three, no profile)", () => {
  it("requests openid, userinfo.email and drive.file only", () => {
    expect([...OAUTH_SCOPES]).toEqual([
      "openid",
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/drive.file",
    ]);
  });
});
