import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

/**
 * Real Postgres connection (section 3, 5.2) — only imported by
 * credentialed-phase code (src/lib/auth, real Server Actions), never by
 * src/lib/dev/* which uses the in-memory workbook and never touches
 * Postgres at all.
 *
 * `globalThis`-cached (same pattern as src/lib/dev/seed.ts's dev-state
 * cache) so Next.js dev-mode module reloads don't open a fresh pool per
 * request — Postgres connection limits are finite even on Neon's pooled
 * endpoint.
 */
declare global {
  var __mtdPgPool: Pool | undefined;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

function getPool(): Pool {
  if (!globalThis.__mtdPgPool) {
    globalThis.__mtdPgPool = new Pool({ connectionString: requireEnv("POSTGRES_URL") });
  }
  return globalThis.__mtdPgPool;
}

export const db = drizzle(getPool(), { schema });
