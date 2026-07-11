import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Minimal .env.local loader for CLI entry points (drizzle.config.ts and
 * the milestone/E2E scripts), which run outside Next.js and so don't get
 * its automatic env-file handling. Never overrides variables already set
 * in the real environment; silently does nothing if the file is absent
 * (the scripts do their own missing-variable refusal with a proper
 * message). No dotenv dependency; the format subset here (KEY=value,
 * optional single/double quotes, # comments) covers .env.example.
 */
export function loadEnvLocal(dir: string = process.cwd()): void {
  const path = resolve(dir, ".env.local");
  if (!existsSync(path)) return;
  for (const rawLine of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}
