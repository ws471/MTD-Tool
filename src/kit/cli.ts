/**
 * The Finance Tool kit. No AI in here: parsing, linking, matching,
 * arithmetic and writing only (build brief v3, section 7).
 *
 *   npm run kit -- config [--sheet <url-or-id>] [--key <path>] [--statements <dir>] [--invoices <dir>]
 *   npm run kit -- init-sheet [--dry-run]
 *   npm run kit -- check-sheet
 *   npm run kit -- import-statements --account starling [--dry-run]
 */
import { existsSync } from "node:fs";
import { cacheDir, configPath, loadConfig, requireSheetConfig, saveConfig, type KitConfig } from "./config";
import { GoogleSheetsPort, spreadsheetIdFrom } from "./sheets-client";
import { runInit } from "./init-sheet";
import { checkSheet } from "./check-sheet";
import { formatImportReport, importStarling, readStatementFiles } from "./import-statements";

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

function openSheet(): GoogleSheetsPort {
  const { spreadsheetId, serviceAccountKeyPath } = requireSheetConfig(loadConfig());
  return new GoogleSheetsPort(spreadsheetId, serviceAccountKeyPath);
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);

  if (command === "config") {
    const patch: KitConfig = {};
    const sheet = flag(args, "sheet");
    if (sheet) patch.spreadsheetId = spreadsheetIdFrom(sheet);
    const pairs: [string, keyof KitConfig][] = [
      ["key", "serviceAccountKeyPath"],
      ["statements", "statementsDir"],
      ["invoices", "invoicesDir"],
    ];
    for (const [name, field] of pairs) {
      const value = flag(args, name);
      if (!value) continue;
      if (!existsSync(value)) {
        console.error(`Not found: ${value}`);
        return 1;
      }
      patch[field] = value;
    }
    const config = Object.keys(patch).length > 0 ? saveConfig(patch) : loadConfig();
    console.log(`Config file: ${configPath()}`);
    console.log(`Sheet ID: ${config.spreadsheetId ?? "(not set)"}`);
    console.log(`Service account key path: ${config.serviceAccountKeyPath ?? "(not set)"}`);
    console.log(`Statements folder: ${config.statementsDir ?? "(not set)"}`);
    console.log(`Invoice folder: ${config.invoicesDir ?? "(not set)"}`);
    return 0;
  }

  if (command === "init-sheet") {
    const dryRun = args.includes("--dry-run");
    const plan = await runInit(openSheet(), { dryRun });
    if (plan.problems.length > 0) {
      console.error("init-sheet stopped. Nothing was written.");
      for (const p of plan.problems) console.error(`  - ${p}`);
      return 1;
    }
    console.log(dryRun ? "init-sheet dry run. Nothing was written." : "init-sheet done.");
    console.log(`Tabs created (${plan.report.created.length}): ${plan.report.created.join(", ") || "none"}`);
    console.log(`Tabs already present (${plan.report.existing.length}): ${plan.report.existing.join(", ") || "none"}`);
    console.log(`Tabs deleted (${plan.report.deleted.length}): ${plan.report.deleted.join(", ") || "none"}`);
    console.log(`Tabs seeded (${plan.report.seeded.length}): ${plan.report.seeded.join(", ") || "none"}`);
    console.log(`Structure requests: ${plan.requests.length}. Value ranges written: ${plan.values.length}.`);
    return 0;
  }

  if (command === "check-sheet") {
    const results = await checkSheet(openSheet());
    for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : `: ${r.detail}`}`);
    const failed = results.filter((r) => !r.pass).length;
    console.log(`${results.length - failed} of ${results.length} checks passed.`);
    return failed === 0 ? 0 : 1;
  }

  if (command === "import-statements") {
    const account = flag(args, "account");
    if (account !== "starling") {
      console.error("Only --account starling is built so far.");
      return 2;
    }
    const dir = loadConfig().statementsDir;
    if (!dir) {
      console.error("The statements folder is not configured. Run: npm run kit -- config --statements <dir>");
      return 1;
    }
    const dryRun = args.includes("--dry-run");
    const report = await importStarling(openSheet(), readStatementFiles(dir), { dryRun, cacheDir: cacheDir() });
    for (const line of formatImportReport(report, dryRun)) console.log(line);
    const failed = report.rejected.length > 0 || (report.commit?.problems.length ?? 0) > 0;
    return failed ? 1 : 0;
  }

  console.error("Usage: npm run kit -- <config | init-sheet [--dry-run] | check-sheet | import-statements --account starling [--dry-run]>");
  return 2;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    const e = err as { code?: number; message?: string };
    console.error(`FAILED: ${e.code ?? ""} ${e.message ?? String(err)}`);
    process.exit(1);
  },
);
