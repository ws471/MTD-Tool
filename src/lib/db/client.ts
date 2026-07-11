import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

/**
 * Lazy Postgres client. Stashed on globalThis so Next.js dev-mode module
 * reloads don't leak pools (same pattern, for the same reason, as the
 * dev-seed cache — see DECISIONS.md "UI").
 */
const globalForDb = globalThis as unknown as { __mtdDb?: Db };

export function getDb(): Db {
  if (!globalForDb.__mtdDb) {
    const url = process.env.POSTGRES_URL;
    if (!url) throw new Error("POSTGRES_URL is not set");
    globalForDb.__mtdDb = drizzle(new Pool({ connectionString: url, max: 5 }), { schema });
  }
  return globalForDb.__mtdDb;
}
