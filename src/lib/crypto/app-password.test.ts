import { describe, it, expect, beforeAll } from "vitest";
import { randomBytes } from "node:crypto";
import { encryptAppPassword, decryptAppPassword } from "./app-password";

describe("app-password encryption (AES-256-GCM, section 3)", () => {
  beforeAll(() => {
    // A deterministic test key so the module has a valid 32-byte ENCRYPTION_KEY.
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  });

  it("round-trips a password unchanged", () => {
    const secret = "abcd efgh ijkl mnop"; // Gmail app passwords are 16 chars in 4 groups
    expect(decryptAppPassword(encryptAppPassword(secret))).toBe(secret);
  });

  it("produces a different ciphertext each time (random IV), same plaintext", () => {
    const a = encryptAppPassword("same-secret");
    const b = encryptAppPassword("same-secret");
    expect(a).not.toBe(b);
    expect(decryptAppPassword(a)).toBe("same-secret");
    expect(decryptAppPassword(b)).toBe("same-secret");
  });

  it("never stores the plaintext in the encrypted value", () => {
    const encrypted = encryptAppPassword("supersecretpassword");
    expect(encrypted).not.toContain("supersecretpassword");
  });

  it("throws on a tampered ciphertext rather than returning garbage", () => {
    const encrypted = encryptAppPassword("hello");
    const [iv, tag] = encrypted.split(":");
    // Flip the ciphertext to a different valid-base64 value.
    const tampered = `${iv}:${tag}:${Buffer.from("goodbye").toString("base64")}`;
    expect(() => decryptAppPassword(tampered)).toThrow();
  });

  it("throws under a different key (cross-workspace / wrong key can't silently decrypt)", () => {
    const encrypted = encryptAppPassword("hello");
    process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
    expect(() => decryptAppPassword(encrypted)).toThrow();
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64"); // restore for other tests
  });

  it("rejects a key that isn't 32 bytes", () => {
    const saved = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = Buffer.alloc(16, 1).toString("base64");
    expect(() => encryptAppPassword("x")).toThrow(/32 bytes/);
    process.env.ENCRYPTION_KEY = saved;
  });
});
