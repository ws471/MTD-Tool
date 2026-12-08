/**
 * Build step 1: Sheets write proof.
 *
 * Writes one row and one formula to a "_proof" tab of the given Sheet
 * through the service account, then fetches both back and prints them.
 *
 * Usage:
 *   npx tsx scripts/sheets-proof.ts <spreadsheetId-or-URL> <path-to-service-account-key.json>
 *
 * The key file is read from disk and never printed.
 */
import { readFileSync } from "node:fs";
import { google } from "googleapis";

const TAB = "_proof";

function spreadsheetIdFrom(arg: string): string {
  const m = arg.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  return m?.[1] ?? arg;
}

async function main(): Promise<void> {
  const [sheetArg, keyPath] = process.argv.slice(2);
  if (!sheetArg || !keyPath) {
    console.error("Usage: tsx scripts/sheets-proof.ts <spreadsheetId-or-URL> <service-account-key.json>");
    process.exit(2);
  }
  const spreadsheetId = spreadsheetIdFrom(sheetArg);
  const key = JSON.parse(readFileSync(keyPath, "utf8")) as { client_email: string; private_key: string };

  const auth = new google.auth.JWT({
    email: key.client_email,
    key: key.private_key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  const sheets = google.sheets({ version: "v4", auth });
  console.log(`Service account: ${key.client_email}`);

  const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: "properties.title,sheets.properties.title" });
  console.log(`Sheet title: ${meta.data.properties?.title}`);
  const hasTab = (meta.data.sheets ?? []).some((s) => s.properties?.title === TAB);
  if (!hasTab) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: { requests: [{ addSheet: { properties: { title: TAB } } }] },
    });
    console.log(`Created tab ${TAB}`);
  }

  const stamp = new Date().toISOString();
  const row = [stamp, "proof row", 12.34, 56.78, "=SUM(C1:D1)"];
  const write = await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${TAB}!A1:E1`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [row] },
  });
  console.log(`Wrote: ${write.data.updatedRange}, ${write.data.updatedCells} cells`);

  const [values, formulas] = await Promise.all(
    (["UNFORMATTED_VALUE", "FORMULA"] as const).map((valueRenderOption) =>
      sheets.spreadsheets.values.get({ spreadsheetId, range: `${TAB}!A1:E1`, valueRenderOption }),
    ),
  );
  const got = values?.data.values?.[0] ?? [];
  const gotFormula = formulas?.data.values?.[0] ?? [];
  console.log(`Fetched values:   ${JSON.stringify(got)}`);
  console.log(`Fetched formulas: ${JSON.stringify(gotFormula)}`);

  const rowOk = got[0] === stamp && got[1] === "proof row" && got[2] === 12.34 && got[3] === 56.78;
  const formulaOk = gotFormula[4] === "=SUM(C1:D1)" && Math.abs(Number(got[4]) - 69.12) < 1e-9;
  console.log(`Row round-trip: ${rowOk ? "PASS" : "FAIL"}`);
  console.log(`Formula round-trip (computed ${got[4]}, expected 69.12): ${formulaOk ? "PASS" : "FAIL"}`);
  process.exit(rowOk && formulaOk ? 0 : 1);
}

main().catch((err: unknown) => {
  const e = err as { code?: number; message?: string };
  console.error(`FAILED: ${e.code ?? ""} ${e.message ?? String(err)}`);
  process.exit(1);
});
