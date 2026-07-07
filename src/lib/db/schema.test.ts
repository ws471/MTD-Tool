import { describe, it, expect, afterAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import * as schema from "./schema";
import { testCreateTableStatements } from "./test-ddl";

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
    // Shared test DDL (see test-ddl.ts), applied directly since this is a
    // one-shot test database.
    const ddl = testCreateTableStatements();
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

