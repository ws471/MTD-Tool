# Finance Tool runbook

Read this first in any new session. The build specification is "Finance Tool: Build brief v3" (draft 2, 8 December 2026). Its hard rules bind every session. The ones most easily broken:

- One row per payment. Lines on the same statement are never merged.
- Rows reach the Sheet only through the kit's commit commands. Never write to the Sheet by hand or through a connector.
- No email before Will's first review of the supplier list.
- Never print, commit or copy the service account key or an app password.
- Any claim that a step works carries the command run and its pasted output, and the code is committed and pushed first.
- British English in the Sheet and dashboard, with no em dashes.
- Never overwrite a decision Will has entered.

## Where things are

- Working copy: `C:\Users\ws\dev\finance-tool`, branch `v3`. It is a git worktree of the repository in `G:\My Drive\Sole Trader\MTD Tool`, which stays on `main`. npm cannot install inside the Google Drive folder, so run everything from the working copy.
- Kit: `src/kit`, run with `npm run kit -- <command>`. Tests: `npm test`. Typecheck: `npm run typecheck`.
- Working cache and config: `%LOCALAPPDATA%\FinanceTool\` (`config.json` holds the Sheet ID and folder paths).
- The Sheet: "Tax Record Master", owned by ws@william.im, written through the service account.
- `src/lib` holds code kept from the earlier build (CSV parsing, aggregator, duplicates, IMAP account, tax-year engine). `src/lib/workbook` and `src/lib/csv/import.ts` still use the old row model and are replaced as the kit commands are built.
- `DECISIONS.md`, `README.md` history and `mtd-tool-build-brief.md` describe the earlier build and are kept for reference only.

## Build order and position

Update this list in the same commit as the step it records. A session that has lost track rebuilds its position from this list, the Run log tab and `git log`, never from its own earlier summary.

1. [x] Sheets write proof. Service account route works.
2. [x] Branch preparation. Old app removed, surviving tests pass.
3. [x] Sheet structure. `init-sheet` and `check-sheet`.
4. [ ] One account (stop). Parse Starling and write the rows. Will checks twenty rows. Importer built and tested on fixtures; not yet run on real statements (statements folder was empty on 8 December 2026).
5. [ ] All statements and coverage (stop). `coverage` command built and tested on fixtures; importers for Barclaycard, Amex, PayPal and Wise not yet built.
6. [ ] Linking and invoice matching.
7. [ ] Supplier list with suggestions (stop). Will does the first review. Commands built and tested on fixtures; not yet run on real rows.
8. [ ] Decisions and investigations.
9. [ ] Mail index and targeted search. Gmail app passwords needed here.
10. [ ] Second review support.
11. [ ] Gaps report.
12. [ ] Allowability check.
13. [ ] Summary for 2025-26.
14. [ ] Dashboard. Page and Apps Script written; page checked on sample data; not yet installed in the Sheet.
15. [ ] 2026-27 run.

## Kit commands built so far

- `config [--sheet <url>] [--key <path>] [--statements <dir>] [--invoices <dir>]` saves and shows paths.
- `init-sheet [--dry-run]` builds tabs, headers, dropdowns and formulas. Safe to run again: it never clears a tab that holds rows and stops if a tab has different headers.
- `import-statements --account starling [--dry-run]` parses every Starling CSV in the statements folder, rejects any that does not reconcile, and commits the rest. Safe to run again: rows already on the Sheet are skipped.
- `check-sheet` proves the Sheet's formulas with probe rows. Runs only while Transactions is empty.
- `coverage [--dry-run]` re-reads the statements folder and rewrites the Coverage tab: covered, part (a break between statements falls in the month), missing, or blank for a month that has not started. It also compares overlapping exports line by line and exits with an error if they disagree. Only Starling exports are parsed so far, so the other accounts show as missing.
- `next-suppliers [--size <n>]` prints the next descriptor groups with no name, as JSON. The session names them and suggests a mark, an expense type and a basis.
- `commit-suppliers --file <json>` checks a batch of names (a list of `key`, `name`, `suggestedMark`, `suggestedType`, `basis`) and saves it to `suppliers.json` in the working cache. A batch with any problem is rejected whole.
- `build-suppliers [--write]` groups payments and refunds by descriptor and checks the charge count against Transactions. With `--write`, and only once every group is named, it writes the Suppliers tab (kit columns only: Will's Mark, Expense type and Note are never touched, and no row is removed) and fills the Supplier column on Transactions.

The supplier commands are built ahead of steps 5 and 6 and tested on fixtures only. Run them for real only after linking, because linking is what turns card funding and transfers into roles the supplier list leaves out.

## Dashboard

- `dashboard/Dashboard.html` is the review page. Opened outside the Sheet it runs on built-in sample data and saves nothing. `node dashboard/preview-server.mjs` serves it on port 4173.
- `dashboard/Code.gs` is the Apps Script side: it reads the tabs by header name and writes only Will's review entries. It has not yet been installed in the Sheet or run. To install: Extensions, Apps Script, then add Code.gs and an HTML file named Dashboard.
- Code.gs expects the Coverage tab to hold a month in column A and the words covered, part or missing under each account, and Questions options separated by a vertical bar. The `coverage` command writes them that way; the `link` command must too.
- Will asked on 8 December 2026 to see the dashboard before testing on real statements, so it was built ahead of its place in the build order.

## Sheet conventions

- Amounts on Transactions are positive for money out and negative for money in, whatever the role. The Summary reverses the sign for income.
- Money in is imported with the role money in. Linking and invoice matching turn it into a transfer, a refund or income.
- Formula columns (tinted blue) are array formulas in the header cell. Never write below them.
- Yellow headers mark the columns Will fills in during review.
- Checkbox columns read back as FALSE on every empty row. Commit commands must write to explicit row ranges worked out from column A, never with values.append, which would land below the last checkbox.
- Dropdown options live on the Lists tab, which `init-sheet` rewrites on each run. Expense types live on the Categories tab.

## Open items for Will

1. Exchange rate for dollar income and the Wise fee: Wise's rate (assumed) or an HMRC published rate.
2. Which of Barclaycard, Amex and PayPal give CSV statements and which give PDF only.
3. The path of the invoice folder. The statements folder is `G:\My Drive\Sole Trader\TAX\Statements`.
4. The name of the tool.
5. Running the GOV.UK checker to confirm 2026-27 is not mandated.
6. Whether a separate browser task should download the credit card statements.
