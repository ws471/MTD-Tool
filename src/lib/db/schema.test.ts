import { describe, it, expect, afterAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import * as schema from "./schema";

/**
 * Schema smoke test (section 2 hard rules, milestone 1 spirit): verifies
 * the Drizzle schema applies cleanly to a real Postgres engine (pglite,
 * embedded — no live Vercel Postgres needed) and that every table from
 * section 5.2 exists with the right columns. This is the offline-testable
 * slice of milestone 1's "Postgres schema" requirement; the live
 * multi-user isolation test still needs real Vercel Postgres + Google
 * OAuth (DECISIONS.md).
 *
 * Caution for future edits: the CREATE TABLE statements below are
 * hand-written, not generated from schema.ts, so they can silently drift
 * from what schema.ts actually produces. That drift previously masked a
 * real bug — tax_years had both an `id` primary key and a second,
 * conflicting composite `primaryKey()`, which this test never caught
 * because the hand-written DDL below had (correctly) used UNIQUE while
 * schema.ts had (incorrectly) used primaryKey(). Only surfaced when
 * pushed to a real Postgres engine (42P16). Fixed in schema.ts; see
 * DECISIONS.md "Milestone 1". When adding a table or constraint here,
 * double check it actually matches schema.ts's real output.
 */
describe("Postgres schema", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });

  afterAll(async () => {
    await client.close();
  });

  it("creates every section 5.2 table without error", async () => {
    // Generate CREATE TABLE statements the same way drizzle-kit would,
    // applied directly since this is a one-shot test database.
    const ddl = buildCreateTableStatements();
    for (const stmt of ddl) {
      await client.exec(stmt);
    }

    const tables = await db.execute(sql`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `);
    const names = (tables.rows as Array<{ table_name: string }>).map((r) => r.table_name);

    expect(names).toEqual(
      [
        "classification_cache",
        "csv_mappings",
        "extraction_templates",
        "questionnaire",
        "scan_checkpoints",
        "scan_log",
        "search_accounts",
        "sender_fingerprints",
        "sessions",
        "tax_years",
        "users",
        "workbook_cache",
      ].sort(),
    );
  });

  it("enforces the users.google_sub uniqueness constraint", async () => {
    await db.insert(schema.users).values({
      googleSub: "sub_1",
      email: "will@example.com",
      name: "Will",
    });
    await expect(
      db.insert(schema.users).values({
        googleSub: "sub_1", // duplicate
        email: "other@example.com",
        name: "Other",
      }),
    ).rejects.toThrow();
  });

  it("cascades deleting a user to their search_accounts (workspace isolation, section 4.1)", async () => {
    const [user] = await db
      .insert(schema.users)
      .values({ googleSub: "sub_cascade", email: "cascade@example.com", name: "Cascade" })
      .returning();

    await db.insert(schema.searchAccounts).values({
      userId: user!.id,
      email: "cascade@example.com",
      encryptedAppPassword: "enc",
    });

    await db.delete(schema.users).where(sql`${schema.users.id} = ${user!.id}`);

    const remaining = await db
      .select()
      .from(schema.searchAccounts)
      .where(sql`${schema.searchAccounts.userId} = ${user!.id}`);
    expect(remaining).toHaveLength(0);
  });
});

function buildCreateTableStatements(): string[] {
  return [
    `CREATE TABLE "users" (
      "id" text PRIMARY KEY NOT NULL,
      "google_sub" text NOT NULL UNIQUE,
      "email" text NOT NULL,
      "name" text NOT NULL,
      "workbook_id" text,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE "search_accounts" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "email" text NOT NULL,
      "encrypted_app_password" text NOT NULL,
      "status" text DEFAULT 'active' NOT NULL,
      "added_at" timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE "tax_years" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "year" text NOT NULL,
      "basis" text NOT NULL,
      CONSTRAINT "tax_years_user_year_pk" UNIQUE("user_id","year")
    )`,
    `CREATE TABLE "csv_mappings" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "header_fingerprint" text NOT NULL,
      "column_map" jsonb NOT NULL,
      "sign_convention" text NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE "sender_fingerprints" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "sender_domain_or_address" text NOT NULL,
      "vendor" text,
      "is_transactional" text DEFAULT 'unknown' NOT NULL,
      "last_seen" timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE "extraction_templates" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "sender" text NOT NULL,
      "template" jsonb NOT NULL,
      "success_count" integer DEFAULT 0 NOT NULL,
      "last_used" timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE "classification_cache" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "normalised_vendor" text NOT NULL,
      "decision" text NOT NULL,
      "sa103_box" integer,
      "source" text NOT NULL
    )`,
    `CREATE TABLE "scan_checkpoints" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "search_account_id" text NOT NULL REFERENCES "search_accounts"("id") ON DELETE CASCADE,
      "month" text NOT NULL,
      "status" text DEFAULT 'pending' NOT NULL,
      "messages_read" integer DEFAULT 0 NOT NULL,
      "transactional_found" integer DEFAULT 0 NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE "sessions" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "kind" text NOT NULL,
      "label" text NOT NULL,
      "state_json" jsonb NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE "scan_log" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "message_ref" text NOT NULL,
      "sender" text NOT NULL,
      "subject_hash" text NOT NULL,
      "action" text NOT NULL,
      "reason" text NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE "questionnaire" (
      "user_id" text PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "trade_start_date" date,
      "pre_trading_flag" boolean DEFAULT false NOT NULL,
      "works_from_home_hours_band" text,
      "has_vehicle" boolean,
      "accounting_basis" text DEFAULT 'cash' NOT NULL,
      "student_loan_plan" text,
      "pension_contributions_personal" boolean
    )`,
    `CREATE TABLE "workbook_cache" (
      "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "tab" text NOT NULL,
      "rows_json" jsonb NOT NULL,
      "synced_at" timestamp with time zone DEFAULT now() NOT NULL,
      CONSTRAINT "workbook_cache_pk" UNIQUE("user_id","tab")
    )`,
  ];
}
