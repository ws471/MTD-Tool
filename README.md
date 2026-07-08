# MTD Tool 1.0

Retrospective bookkeeping and MTD/Self Assessment record-keeping for UK
sole traders. See `mtd-tool-build-brief.md` (canonical build spec),
`mtd-tool-v6.html` (canonical design/interaction reference),
`ledger-workbook-draft.xlsx` (canonical workbook schema), and
`DECISIONS.md` (every choice made where the brief was silent, plus known
gaps).

## Status

Built in two tracks per the brief's own completion bar (hard rule 1,
section 14.3):

- **Offline-buildable slice — done.** Everything that needs no live
  Google Cloud / Vercel / Anthropic credentials: the Postgres schema, the
  workbook module (with an in-memory fake standing in for Google Sheets),
  the tax engine, CSV import, the email scan pipeline (fixture mailbox
  standing in for IMAP), the aggregator/duplicates/triage/revenue/export
  logic, and all eight UI screens (wired to real business logic via an
  in-memory dev-seed built from the fixtures — see "Running locally"
  below). 153 tests passing, clean typecheck, 0 lint errors.
- **Milestone 1 (Foundation) — green.** Auth (Google OAuth interactive +
  TEST_MODE headless path), the Postgres schema pushed to the real Neon
  database, and per-user workbook creation in the user's own Drive with
  the service account as editor. The section 12.1 isolation acceptance
  test passes end-to-end against real Google + Postgres infrastructure
  via `npx tsx scripts/milestone1-isolation.ts` (see DECISIONS.md
  "Milestone 1"). Note: no UI screen has been rewired to this real
  backend yet — the eight screens still render from the in-memory
  dev-seed; connecting them is later work.
- **Milestone 5 (Email scan) — green.** The scan orchestrator
  (`src/lib/mail/orchestrator.ts`) ties the pipeline to real Postgres
  (checkpoints, transparency log, learned templates) and real workbook
  writes. The section 12.5 acceptance test passes end-to-end against real
  Neon Postgres + a real Google Sheet + the live Anthropic API via
  `npx tsx scripts/milestone5-scan.ts` (fixture mailbox stands in for
  IMAP, per section 14.3). See DECISIONS.md "Milestone 5".
- **Milestone 6 (Duplicates, Revenue, Data, Export) — green.** The app's
  own figures equal the workbook's live summary formulas to the penny for
  a quarterly and an annual period, duplicate suppression is reflected in
  the live sheet totals, and the fixture invoice PDF is parsed by the live
  Anthropic API to pre-fill a revenue entry. Section 12.6 acceptance test
  passes via `npx tsx scripts/milestone6-checks.ts`. (The QuickBooks CSV
  path stays AMBER — format unverified, tracked separately.) See
  DECISIONS.md "Milestone 6".
- **Milestone 7 (Plan and sessions) — green.** Quarterly and annual
  renderings show the correct dates/deadlines from the constants, the
  Up-next checklist counts match the workbook data, and the catch-up card
  resumes from the true `scan_checkpoints` state — the resume month the
  Plan view promises is exactly where the scan orchestrator picks up.
  Section 12.7 acceptance test passes via `npx tsx scripts/milestone7-plan.ts`.
  See DECISIONS.md "Milestone 7".
- **Section 13 end-to-end gate — GREEN. Build complete per the brief's
  own definition.** The full scripted run (sign in → onboard → add the
  mocked mail account → import all three CSVs → full scan → resolve
  duplicates → triage everything by rules plus scripted decisions →
  revenue from the fixture invoice plus one manual entry → assert
  Export figures against the expected-outcome tables and the workbook's
  own summary formulas) passes **twice consecutively from clean state**,
  with identical figures both times, against real Google OAuth/Sheets,
  real Neon Postgres, and the live Anthropic API. Run via
  `npx tsx scripts/e2e-gate.ts`. Building this gate surfaced and fixed
  five real bugs invisible to every offline test (a marketing-detection
  false-positive that silently dropped real receipts, a wrong-amount
  extraction bug on multi-item orders, a Sheets API rate limit, an
  unhandled Postgres pool error that crashed the whole process, and a
  documented Sheets numeric-formatting quirk) — see DECISIONS.md
  "Section 13 end-to-end gate" for all five.
- **UI wired to the real backend — Plan, Duplicates, Triage, Revenue's
  manual entry, Data, Export, and Settings.** Session-aware
  (`src/lib/app/context.ts` + `src/middleware.ts`), backed by real
  Postgres + real Google Sheets, verified live via a TEST_MODE session
  in the browser preview (freshly onboarded real user renders correctly
  empty; a manual revenue entry round-trips through the real Sheet;
  sign-out actually clears the session). See DECISIONS.md "UI wired to
  the real backend."
- **Four flows deliberately NOT wired, by explicit instruction.** Search-
  account connection, CSV upload with mapping preview, scan-trigger with
  progress, and invoice-PDF upload-and-confirm — none of these have an
  actual screen designed in the mockup or the brief (both specify the
  underlying mechanism, never the layout), so this is paused for a
  design pass before building them, rather than four bundled UI/UX
  decisions made along the way. Their buttons/drop-zones are disabled
  with copy reflecting that the screen isn't built, not that credentials
  are missing. Live-mailbox IMAP testing (the real `ImapMailAccount`)
  also waits on these, plus a post-handover app password. Aggregator
  order-splitting is not exercised by the E2E gate (not one of section
  13's listed gate steps); it has its own offline acceptance test
  (milestone 4).

## Running locally (offline slice)

```bash
npm install
npm run fixtures:generate   # regenerates fixtures/ — already committed, only needed if you edit scripts/generate-fixtures.ts
npm test                    # 153 tests
npm run typecheck
npm run lint
npm run dev                 # http://localhost:3000 — UI backed by the fixture-seeded in-memory workbook
```

No `.env.local` is required to run the app locally: the UI reads from
`src/lib/dev/seed.ts`, an in-memory workbook built from the committed
fixtures (see `DECISIONS.md` → "UI"). Nothing under `src/lib/dev/` is used
in production; it exists purely so the UI is inspectable and testable
without live infrastructure.

### A note on `node_modules` and this repo's location

If this repo lives inside a cloud-sync folder (Google Drive, OneDrive,
Dropbox Desktop), `npm install` may fail with `EBADF`/`ENOTEMPTY`/`EPERM`
errors — the sync client's file watcher races npm's rapid create/delete/
rename operations for the thousands of small files under `node_modules`.
Workaround (see `DECISIONS.md` → "Environment"): run `npm install` in a
plain local folder outside the synced tree, then copy (not symlink — the
synced folder's virtual filesystem doesn't support NTFS reparse points)
the resulting `node_modules` into the project.

## Provisioning the credentialed phase

Per section 14.3 of the brief, before the credentialed milestones (1, 5,
6, 7, E2E) can run:

1. **Google Cloud project** with an OAuth client (identity + `drive.file`
   scope) and a service account. **Enable the Google Sheets API and the
   Google Drive API** on the project (APIs & Services → Library) — without
   both, workbook creation fails with a 403 `accessNotConfigured`.
2. **Publish the OAuth consent screen to "In production"** before
   capturing any test refresh tokens — non-sensitive scopes don't need
   Google review, but a consent screen left in "Testing" status expires
   refresh tokens after 7 days regardless of scope (section 3, v1.3).
3. **Two test Google accounts** for milestone 1's workspace-isolation
   test, with their refresh tokens captured once by hand for the
   `TEST_MODE` headless auth path (section 13).
4. **Vercel Pro project with Postgres** (`maxDuration` on scan routes
   needs the Pro plan's 800s ceiling — section 3).
5. **Anthropic API key** (single platform key — section 3, 6.10).
6. **Encryption key** for app-password storage — generate with:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

Copy `.env.example` to `.env.local` and fill in the values once the above
exists. See `.env.example` for the full list with inline explanations.

Real app passwords and live-mailbox testing happen after handover — the
fixture mailbox (`fixtures/mail/`) stands in during the build (section
14.3).

## Environment variables

See `.env.example` — every variable is documented inline there with its
purpose and the brief section that specifies it.

## Project structure

```
src/lib/tax/         tax year & MTD quarter derivation, tax constants (section 7)
src/lib/workbook/    canonical workbook structure, WorkbookStore interface
                      (real Google Sheets impl + in-memory fake), dedupe
src/lib/csv/         CSV import: fingerprinting, column inference, two-stage classifier
src/lib/mail/        mail-layer interface (real IMAP impl + fixture fake),
                      four-stage scan pipeline, month-by-month checkpointed orchestration
src/lib/ai/          Anthropic-backed classifier/extractor (real) + fixture-driven fakes
src/lib/aggregator/  multi-item order matching/splitting, PayPal merchant resolution
src/lib/duplicates/  duplicate detection and resolution
src/lib/triage/      three-stage triage state transitions
src/lib/revenue/     invoice parsing interface + manual entry
src/lib/export/      figures computation (matches the workbook's SUMIFS formulas
                      exactly), pre-flight checks, QuickBooks/generic CSV generators
src/lib/db/          Drizzle Postgres schema (section 5.2)
src/lib/dev/         dev-only: in-memory fixture-seeded workbook + Server Actions,
                      used only by the UI in local dev — never imported by
                      production code paths
src/app/(app)/       the eight UI screens (Plan, Import, Duplicates, Triage,
                      Revenue, Data, Export, Settings), ported from mtd-tool-v6.html
fixtures/            deterministic fixture set (section 13): 3 CSVs, ~40-message
                      mailbox, 1 invoice PDF, expected-outcome tables
scripts/             fixtures generator
```

## Build order

Followed brief section 12's order for the offline-buildable portion:
foundation (schema, workbook) → CSV import → triage → aggregator → email
scan → duplicates/revenue/data/export → UI. Commit history reflects each
milestone with its own test run.
