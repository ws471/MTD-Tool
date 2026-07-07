import type { PGlite } from "@electric-sql/pglite";

/**
 * Test-only DDL for the section 5.2 schema, applied to an embedded pglite
 * instance so persistence logic (schema.test.ts, the scan orchestrator
 * test) can run offline with no live Postgres.
 *
 * These statements are hand-written rather than generated from schema.ts,
 * so they can drift from what drizzle-kit actually pushes — that drift
 * once masked a real bug (tax_years' double primary key; see DECISIONS.md
 * "Milestone 1"). Kept in ONE place (here) so both tests share a single
 * copy to keep in sync. When you change schema.ts, mirror it here and,
 * ideally, re-run `drizzle-kit push` against a real Postgres to confirm
 * the two still agree.
 */
export function testCreateTableStatements(): string[] {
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

/** Applies every CREATE TABLE to a fresh pglite instance. */
export async function applyTestSchema(client: PGlite): Promise<void> {
  for (const stmt of testCreateTableStatements()) {
    await client.exec(stmt);
  }
}
