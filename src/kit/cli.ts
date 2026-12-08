/**
 * The Finance Tool kit. No AI in here: parsing, linking, matching,
 * arithmetic and writing only (build brief v3, section 7).
 *
 *   npm run kit -- config [--sheet <url-or-id>] [--key <path>] [--statements <dir>] [--invoices <dir>]
 *   npm run kit -- init-sheet [--dry-run]
 *   npm run kit -- check-sheet
 *   npm run kit -- import-statements --account starling [--dry-run]
 *   npm run kit -- coverage [--dry-run]
 *   npm run kit -- next-suppliers [--size <n>]
 *   npm run kit -- commit-suppliers --file <json>
 *   npm run kit -- build-suppliers [--write]
 */
import { existsSync, readFileSync } from "node:fs";
import { cacheDir, configPath, loadConfig, requireSheetConfig, saveConfig, type KitConfig } from "./config";
import { GoogleSheetsPort, spreadsheetIdFrom } from "./sheets-client";
import { runInit } from "./init-sheet";
import { checkSheet } from "./check-sheet";
import { formatImportReport, importStarling, planStarlingImport, readStatementFiles } from "./import-statements";
import { buildCoverageReport, formatCoverageReport, writeCoverage } from "./coverage";
import { buildSupplierGroups, loadNaming, namingPath, nextUnnamed, readRecords, saveNaming, supplierRows, validateNaming, writeSuppliers } from "./suppliers";
import { TAX_YEARS, tab } from "./sheet-spec";
import { logRun, newRunId } from "./transactions";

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

  if (command === "coverage") {
    const dir = loadConfig().statementsDir;
    if (!dir) {
      console.error("The statements folder is not configured. Run: npm run kit -- config --statements <dir>");
      return 1;
    }
    const dryRun = args.includes("--dry-run");
    const runId = newRunId();
    // Only Starling exports are parsed so far. Other accounts show as missing until their importers exist.
    const plan = planStarlingImport(readStatementFiles(dir), runId);
    const statements = [...plan.accepted, ...plan.rejected];
    const report = buildCoverageReport(statements, [...TAX_YEARS], new Date().toISOString().slice(0, 10));
    console.log(`Run ${runId}${dryRun ? " (dry run, nothing written)" : ""}`);
    console.log(`Statements read: ${statements.length}. Files that are not a known export: ${plan.ignored.length}.`);
    for (const line of formatCoverageReport(report)) console.log(line);
    if (!dryRun) {
      const port = openSheet();
      await writeCoverage(port, report);
      await logRun(port, {
        "Run ID": runId,
        Started: new Date().toISOString(),
        Command: "coverage",
        "Rows read": statements.length,
        "Rows written": report.grid.months.length,
        "Rows rejected": report.rejected.length,
        Result: report.mismatches.length > 0 || report.rejected.length > 0 ? "part" : "ok",
        Note: `${report.missing.length} months missing, ${report.part.length} with a break, ${report.mismatches.length} lines that do not agree between overlapping exports`,
      });
      console.log("Coverage tab rewritten.");
    }
    return report.mismatches.length > 0 ? 1 : 0;
  }

  if (command === "next-suppliers" || command === "commit-suppliers" || command === "build-suppliers") {
    const port = openSheet();
    const transactions = await readRecords(port, tab("Transactions"));
    const { groups, excluded } = buildSupplierGroups(transactions);
    const store = loadNaming(cacheDir());

    if (command === "next-suppliers") {
      const size = Number(flag(args, "size") ?? 40);
      const unnamed = groups.filter((g) => !store[g.key]).length;
      console.log(JSON.stringify({ groups: groups.length, unnamed, batch: nextUnnamed(groups, store, size) }, null, 2));
      return 0;
    }

    if (command === "commit-suppliers") {
      const file = flag(args, "file");
      if (!file || !existsSync(file)) {
        console.error("Give the batch of names with --file <json>.");
        return 2;
      }
      const { problems, entries } = validateNaming(JSON.parse(readFileSync(file, "utf8")), groups);
      if (problems.length > 0) {
        console.error("commit-suppliers stopped. Nothing was saved.");
        for (const p of problems) console.error(`  - ${p}`);
        return 1;
      }
      for (const { key, ...naming } of entries) store[key] = naming;
      saveNaming(cacheDir(), store);
      console.log(`Names saved: ${entries.length}. Groups still unnamed: ${groups.filter((g) => !store[g.key]).length} of ${groups.length}.`);
      console.log(`Working file: ${namingPath(cacheDir())}`);
      return 0;
    }

    const write = args.includes("--write");
    const { rows, unnamed } = supplierRows(groups, store);
    const excludedText = Object.entries(excluded).map(([role, n]) => `${n} ${role}`).join(", ") || "none";
    console.log(`Transactions read: ${transactions.length}. Left out of the supplier list by role: ${excludedText}.`);
    console.log(`Descriptor groups: ${groups.length}. Suppliers after naming: ${rows.length}. Groups still unnamed: ${unnamed.length}.`);
    const charges = rows.reduce((n, r) => n + r.charges, 0) + unnamed.reduce((n, g) => n + g.charges, 0);
    const counted = transactions.length - Object.values(excluded).reduce((a, b) => a + b, 0);
    console.log(`Charges on the supplier list: ${charges}. Spending rows on Transactions: ${counted}. ${charges === counted ? "Counts agree." : "COUNTS DO NOT AGREE."}`);
    if (charges !== counted) return 1;
    if (!write) {
      console.log("Nothing written. Run again with --write once every group is named.");
      return 0;
    }
    if (unnamed.length > 0) {
      console.error(`build-suppliers stopped. ${unnamed.length} groups have no name yet. Run next-suppliers.`);
      return 1;
    }
    const runId = newRunId();
    const result = await writeSuppliers(port, rows, transactions);
    await logRun(port, {
      "Run ID": runId,
      Started: new Date().toISOString(),
      Command: "build-suppliers",
      "Rows read": transactions.length,
      "Rows written": result.added + result.updated,
      "Rows rejected": 0,
      Result: "ok",
      Note: `${result.added} suppliers added, ${result.updated} updated, ${result.transactionsNamed} payments given a supplier name`,
    });
    console.log(`Run ${runId}. Suppliers added: ${result.added}. Updated: ${result.updated}. Payments given a supplier name: ${result.transactionsNamed}.`);
    return 0;
  }

  console.error("Usage: npm run kit -- <config | init-sheet [--dry-run] | check-sheet | import-statements --account starling [--dry-run] | coverage [--dry-run] | next-suppliers [--size <n>] | commit-suppliers --file <json> | build-suppliers [--write]>");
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
