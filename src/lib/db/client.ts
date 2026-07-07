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
  var __mtdDb: ReturnType<typeof drizzle<typeof schema>> | undefined;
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

function getDb(): ReturnType<typeof drizzle<typeof schema>> {
  if (!globalThis.__mtdDb) {
    globalThis.__mtdDb = drizzle(getPool(), { schema });
  }
  return globalThis.__mtdDb;
}

/**
 * Lazy proxy: the pool + drizzle instance are built on first *use*, not
 * at import. So a module that imports `db` (auth/workspace, the mail
 * orchestrator) doesn't require POSTGRES_URL merely to load — only to
 * actually run a query. This is what lets those modules be unit-tested
 * against an injected pglite db without the real Postgres env being set.
 */
export const db: ReturnType<typeof drizzle<typeof schema>> = new Proxy(
  {} as ReturnType<typeof drizzle<typeof schema>>,
  {
    get(_target, prop) {
      const real = getDb() as unknown as Record<string | symbol, unknown>;
      const value = real[prop];
      return typeof value === "function" ? value.bind(real) : value;
    },
  },
);
