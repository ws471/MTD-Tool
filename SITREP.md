# SITREP — MTD Tool 1.0 handover

Date: 2026-07-10. References: `mtd-tool-build-brief.md` v1.3 (sections cited
below), `DECISIONS.md`, `README.md`. State verified fresh for this report on a
clean checkout: **120 tests passing, typecheck clean, lint 0 errors / 1
warning** (unused `_title` in one UI file). The build runs in two tracks per
the 2026-07-07 offline-first decision: everything buildable without live
credentials is done; the credentialed track waits on provisioning (below).

## Milestone status vs the section 12 acceptance tests

| # | Milestone | Status |
|---|-----------|--------|
| 1 | Foundation | **Not started** (blocked). The Postgres schema, workbook-creation logic, and Settings shell exist and are tested offline, but the core of the acceptance test — Google sign-in, two-account workspace isolation, workbook created in the user's own Drive — has no code at all: no OAuth client construction, no sign-in route, no `TEST_MODE` path anywhere in `src/`. |
| 2 | CSV import | **Complete** (offline). All criteria automated against the three fixture CSVs: layout inference, sign conventions, zero new rows on re-upload, Starling credits/transfers excluded, saved mappings load a same-layout file silently. |
| 3 | Triage | **Complete** (offline). Supplier counts/totals, vendor rules, batched writes, exact undo, Stage 2/3 writes all tested; keyboard interaction ported from the mockup. Workbook writes ran against the in-memory fake, not real Sheets (risk 1). |
| 4 | Aggregator | **Complete** (offline). Amazon drill-in with correct line items, per-item splits summing exactly to the charge, PayPal receipt filed under the underlying merchant with the via-PayPal tag. |
| 5 | Email scan | **In progress.** The pipeline passes every criterion offline (the brief explicitly permits a mocked mail layer here): zero marketing kept, checkpoints with forced-interruption resume tested, per-message transparency log entries, zero duplicates on a second run, known senders classified with zero AI calls (call counts asserted). Missing: persisting scan-log entries to the Postgres `scan_log` table and the live scan-route orchestrator — deliberately deferred to the credentialed phase. |
| 6 | Duplicates, Revenue, Data, Export | **In progress** (one amber). Pair-up and suppression, invoice-PDF pre-fill, Data snapshot, export figures matching the workbook SUMIFS to the penny for both a quarterly and an annual period, and pre-flight checks are all green offline. The QuickBooks CSV "documented import-format check" has **not** been done (amber, below). |
| 7 | Plan and sessions | **In progress.** Plan renders correct dates/deadlines from the constants table and Up Next counts match the underlying (dev-seed) data. "Catch-up card resumes from the true checkpoint" cannot genuinely pass until real sessions and persisted checkpoints exist (depends on milestones 1 and 5). |
| — | E2E gate (§13) | **Not started.** Requires all of the above plus `TEST_MODE`; must pass twice consecutively from clean state. |

## Green / amber / blocked

**Green:** tax engine, CSV import, triage, aggregator, duplicates, revenue,
data, export figures + pre-flight, scan-pipeline logic (including the settled
revenue-direction filter), all eight UI screens, fixture set, test suite.

**Amber:**
- **QuickBooks CSV format.** QuickBooks' import docs were unreachable at build
  time (two network failures), so a generic 3-column fallback was implemented.
  It is isolated in `src/lib/export/quickbooks.ts` behind
  `QUICKBOOKS_FORMAT_STATUS = "amber_unverified"`, which renders a visible
  warning badge in the Export UI. Will owns verifying against a real
  QuickBooks Sole Trader import; the fix is a single-file change plus flipping
  the constant.
- **Tax constants partially unverified:** the 2025-26 Class 2 voluntary rate
  (£3.50, flagged `voluntaryRateVerified: false` in
  `src/lib/tax/constants.ts`), the 2025-26 dividend rates (carried from the
  brief, not independently fetched), and the MTD (£50k/£30k/£20k) and VAT
  (£90k) thresholds (not re-verified against GOV.UK).
- **Doc drift:** README says 117 tests; the suite is now 120.

**Blocked (on provisioning, not on code defects):** milestone 1 auth, the
milestone 5 orchestrator/`scan_log` persistence, the real Google Sheets
`WorkbookStore`, milestone 7's true-checkpoint resume, and the E2E gate.

## Every open item in DECISIONS.md

1. QuickBooks CSV format unverified — Will confirms; flip
   `QUICKBOOKS_FORMAT_STATUS` and update the DECISIONS entry.
2. 2025-26 Class 2 voluntary rate unconfirmed — re-check before relying on it
   for a 2025-26 filing.
3. MTD and VAT registration thresholds not independently re-verified — check
   before shipping UI copy stating them as fact.
4. 2025-26 dividend rates carried from the brief, not fetched.
5. Real `WorkbookStore` (googleapis Sheets + Drive) stubbed behind the
   interface, never exercised against a live spreadsheet.
6. Google OAuth sign-in/consent flow **not written** (a previous claim of
   "written but untested" was corrected on 2026-07-07 — it does not exist).
7. `TEST_MODE` headless auth path not scaffolded — only the env vars are
   documented in `.env.example`.
8. Real IMAP against a live mailbox — after handover per §14.3.
9. Persisting `ScanLogEntry` rows to Postgres — milestone 5 wiring.
10. **Gap found writing this report:** brief §14.5 requires DECISIONS.md to
    record the accepted absence of an encryption-key rotation story in v1.0 —
    that entry is missing. One-line fix.

## What the credentialed run still needs from you

1. **Google Cloud project** with an OAuth client and a service account.
   **Publish the consent screen to "In production" before capturing any
   tokens** — otherwise the refresh tokens expire after 7 days and the
   unattended gate breaks a week later.
2. **Two test Google accounts**, refresh tokens captured once by hand (no
   capture script exists — use Google's OAuth Playground) requesting exactly
   `openid`, `.../auth/userinfo.email`, `.../auth/drive.file`. Raw token
   strings into `TEST_ACCOUNT_1_REFRESH_TOKEN` / `TEST_ACCOUNT_2_REFRESH_TOKEN`.
3. **Vercel Pro project with Postgres** (Pro plan needed for the 800s
   `maxDuration` ceiling on scan routes).
4. **Anthropic API key** (single platform key; runtime model is
   Sonnet-class per DECISIONS).
5. **Encryption key** — generation command is in the README.
6. **QuickBooks format confirmation** — run one real import into QuickBooks
   Sole Trader; you own this, it is not to be guessed further.
7. After handover: **Gmail app passwords** for live-mailbox testing.

All values go in `.env.local`; `.env.example` documents each one inline.

## Onboarding from clean

1. Clone the repo. If your checkout lives inside a cloud-sync folder (Drive,
   OneDrive, Dropbox), run `npm install` in a plain local folder and copy —
   not symlink — `node_modules` in (see README / DECISIONS → Environment).
   Otherwise a plain `npm install` works.
2. Read `mtd-tool-build-brief.md` (v1.3 — the only canonical brief; ignore
   `_archive/`), then `DECISIONS.md` end to end.
3. `npm test` (expect 120 passing), `npm run typecheck`, `npm run lint`.
4. `npm run dev` → http://localhost:3000. No `.env.local` needed — the UI
   runs on the fixture-seeded in-memory workbook (`src/lib/dev/seed.ts`).
5. `npm run fixtures:generate` only if you edit `scripts/generate-fixtures.ts`
   (the fixtures are committed).
6. Credentialed phase: provision the list above, `cp .env.example .env.local`
   and fill it in, then proceed in order — milestone 1 (OAuth + `TEST_MODE` +
   real workbook creation), milestone 5 orchestrator/persistence, re-run the
   6/7 acceptance tests against live Sheets, then the §13 E2E gate twice from
   clean.

## Top five risks for a reviewer to check

1. **Nothing has ever written to a real Google Sheet.** §14.3 says Sheets
   cannot be mocked, yet every green milestone's workbook assertions ran
   against the in-memory fake (sanctioned by the offline-first decision).
   Batched-write behaviour, API quotas, formula rendering, and
   service-account-as-editor semantics are unproven; check that
   `google-store.ts` matches the fake's contract exactly before trusting
   milestones 2–4 to stay green.
2. **Documentation has overstated progress once already.** Two DECISIONS
   entries claimed OAuth/`TEST_MODE` were "written but untested" when neither
   existed; corrected 2026-07-07. Verify all status claims — including this
   report's — against code, not prose. (README's 117 vs actual 120 tests is
   the same failure mode in miniature.)
3. **Filing figures depend on partially unverified constants.** The flagged
   items in `src/lib/tax/constants.ts` (risk of a wrong Class 2 rate or
   threshold flowing straight into a filed return) need GOV.UK re-verification
   before any real-money use.
4. **The QuickBooks amber gate is soft.** The unverified format shows a
   warning badge but the button still works — a user can download and import
   a possibly wrong file. Decide whether amber should disable the export; and
   note `quickbooks.test.ts` passing does not mean the format is right.
5. **Duplicate-suppression semantics carry the whole export.** The SUMIFS
   `<>FALSE` clause (`src/lib/workbook/schema.ts`, commented per §14.5), its
   code mirror (`isCountedTowardTotals`), and the open-duplicate tri-state
   (`dup_group` set, `dup_primary` empty) are recorded decisions, not brief
   text. A future "simplification" to `= TRUE` silently drops every
   non-duplicate row from totals; confirm figures, pre-flight, and the
   Duplicates screen all read the same tri-state.
