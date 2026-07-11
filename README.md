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
  below). 146 tests passing, clean typecheck, 0 lint errors.
- **Credentialed milestones — code for milestone 1 written, nothing yet
  run against live infrastructure.** The Google OAuth sign-in flow, the
  TEST_MODE headless auth path, and real workbook creation in the user's
  Drive are implemented (`src/lib/auth/`, `src/app/api/auth/`,
  `src/app/api/test-auth/`) with their gating and token logic unit-tested
  offline, and the milestone 1 isolation test is scripted
  (`npm run test:milestone1`). Milestones 1, 5, 6, 7 and the section 13
  end-to-end gate are **not** claimed as green until their tests run
  against real Google Cloud, Vercel Postgres, and (for milestone 5) a
  live or local-IMAP mailbox. See "Provisioning the credentialed phase"
  below.

## Running locally (offline slice)

```bash
npm install
npm run fixtures:generate   # regenerates fixtures/ — already committed, only needed if you edit scripts/generate-fixtures.ts
npm test                    # 146 tests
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
   scope) and a service account. Add the app's callback URLs as
   authorised redirect URIs on the OAuth client:
   `http://localhost:3000/api/auth/callback` for local runs and
   `https://<your-vercel-domain>/api/auth/callback` for production.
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

### Running the milestone 1 acceptance test

With `.env.local` filled in (including `TEST_MODE=1`):

```bash
npm run db:push          # apply the Drizzle schema to Postgres
npm run dev              # start the app (or a deployed URL via BASE_URL)
npm run test:milestone1  # two-account isolation test (section 12.1)
```

The script refuses to run if any required variable is missing, signs both
test accounts in through the TEST_MODE headless path, and verifies
workspace isolation, workbook structure, Drive ownership, and that
cross-account access is denied in both directions. It logs the created
workbook URLs for the periodic orphan sweep (section 13).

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
