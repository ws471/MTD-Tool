import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Where the kit keeps its working cache and the paths Will gives it once
 * (build brief section 3.5). Holds paths only: never the key's contents.
 */
export interface KitConfig {
  spreadsheetId?: string;
  serviceAccountKeyPath?: string;
  statementsDir?: string;
  invoicesDir?: string;
}

export function cacheDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.FINANCE_TOOL_HOME) return env.FINANCE_TOOL_HOME;
  const base = env.LOCALAPPDATA;
  if (!base) throw new Error("LOCALAPPDATA is not set. Set FINANCE_TOOL_HOME to choose the working cache folder.");
  return path.join(base, "FinanceTool");
}

export function configPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(cacheDir(env), "config.json");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): KitConfig {
  const file = configPath(env);
  if (!existsSync(file)) return {};
  return JSON.parse(readFileSync(file, "utf8")) as KitConfig;
}

export function saveConfig(patch: KitConfig, env: NodeJS.ProcessEnv = process.env): KitConfig {
  const next = { ...loadConfig(env), ...patch };
  mkdirSync(cacheDir(env), { recursive: true });
  writeFileSync(configPath(env), JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

export function requireSheetConfig(config: KitConfig): { spreadsheetId: string; serviceAccountKeyPath: string } {
  const { spreadsheetId, serviceAccountKeyPath } = config;
  if (!spreadsheetId || !serviceAccountKeyPath) {
    throw new Error(
      "The Sheet or the service account key is not configured. Run: npm run kit -- config --sheet <url> --key <path>",
    );
  }
  if (!existsSync(serviceAccountKeyPath)) {
    throw new Error(`Service account key not found at ${serviceAccountKeyPath}`);
  }
  return { spreadsheetId, serviceAccountKeyPath };
}
