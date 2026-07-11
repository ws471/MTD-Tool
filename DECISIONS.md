# Decisions

Choices made where the brief (`mtd-tool-build-brief.md`, v1.3) is silent, per
section 14.1: "choose the option most consistent with the mockup and the
workbook, and record the choice ... rather than stopping." Also logs
escalations per the working instructions for this build (offline-first,
Sonnet-executed, per user message 2026-07-07).

## Build sequencing

- **Offline-first slice.** The brief's own completion bar (hard rule 1,
  section 14.3) requires milestones 1, 5, 6, 7 and the E2E gate to run
  against real Google Cloud, Vercel, and test-account infrastructure that
  only the user can provision. Per the user's explicit instruction
  (2026-07-07), this build proceeds in two tracks: everything buildable and
  testable without live credentials now, then the credentialed milestones
  once the user hands over the section 14.3 env vars. **Milestones 1, 5, 6,
  7 and the E2E gate are NOT claimed as green until that infrastructure is
  live and the tests actually run against it.**
- **Runtime AI model.** Section 8 says "one key" but not which model. Per
  user instruction, the app's own runtime classifier/extractor calls use a
  Sonnet-class model (`claude-sonnet-5`), not Opus, batched per the brief's
  cost rules (section 8). This is a running-cost decision, distinct from
  which model built the app.

## Stack choices (extending section 3, not contradicting it)

- **ORM: Drizzle**, over raw `pg` queries or another ORM. Typed schema,
  lightweight, works identically against `@vercel/postgres` in production
  and a local/embedded Postgres in tests — no code-path fork needed.
- **Postgres primary keys: app-generated UUID** (`randomUUID()`) rather than
  a DB-side `gen_random_uuid()` default. Avoids a `pgcrypto` extension
  dependency, so the schema applies unmodified against any Postgres,
  including the embedded `pglite` instance used in offline schema tests.
- **Test runner: Vitest**, not Jest. Faster, native ESM/TS, no transform
  config needed for a Next.js App Router project.
- **CSV parsing: `csv-parse`.** Well-maintained, streaming-capable, handles
  the sign-convention and column-order variance section 6.3 describes.
- **Mail layer real implementation: `imapflow` + `mailparser`.** Matches
  section 3's "IMAP with per-account app passwords" requirement; swappable
  behind the `MailAccount` interface (`src/lib/mail/types.ts`), with the
  Gmail-API-behind-OAuth fallback the brief names left as a second
  implementation of the same interface (not built now — no live use case
  yet, and section 14.2 says do not gold-plate).
- **Fixture-backed offline tests for every module that touches Google
  Sheets, IMAP, or Anthropic.** Each such boundary is defined as a
  TypeScript interface with (a) a real implementation used in production and
  (b) an in-memory/fixture-driven fake used in tests. This is what makes the
  CSV import, tax engine, triage, aggregator, duplicates, and export logic
  fully testable without any of the section 14.3 infrastructure.

## Tax constants (section 7.3)

- **Class 2 voluntary rate correction.** The brief lists £3.50/week; GOV.UK
  (fetched 2026-07-07: gov.uk/self-employed-national-insurance-rates and the
  2026-27 employer rates-and-thresholds guidance) states **£3.65/week** for
  2026-27. Corrected in `src/lib/tax/constants.ts`. The 2025-26 figure
  (kept at the brief's £3.50) could not be confirmed from a fetchable GOV.UK
  page in this pass and is flagged `voluntaryRateVerified: false` in code —
  re-check before relying on it for a 2025-26 filing.
- **Dividend rates confirmed for 2026-27** (10.75% / 35.75% / 39.35%) via
  GOV.UK fetch. The 2025-26 figures (8.75% / 33.75% / 39.35%) are carried
  over from the brief's own phrasing ("from April 2026") rather than
  independently fetched, since GOV.UK's dividend page only surfaces the
  current year.
- **Personal allowance (£12,570), higher-rate threshold (£50,270), and
  Class 4 thresholds** confirmed identical across both years via GOV.UK
  fetch, consistent with the announced freeze to April 2031.
- **Not independently re-verified this pass:** MTD thresholds
  (£50k/£30k/£20k) and the VAT registration threshold (£90k). Carried over
  from the brief. A GOV.UK MTD-for-IT guidance fetch did not surface the
  threshold table content. Re-verify before shipping any UI copy that states
  these as fact.

## Data model

- (none yet beyond what the brief specifies exactly)

## Export

- **QuickBooks CSV format not independently re-verified this pass —
  milestone 6's QuickBooks path is AMBER, not green.** Section 6.9
  requires the format "verified against QuickBooks Sole Trader's current
  import spec at build time" and separately flags that import path as
  unstable. Two WebFetch attempts against QuickBooks' published
  CSV-import documentation both failed on network errors (`ECONNRESET`,
  timeout). Implemented the standard, well-documented 3-column generic
  bank-transaction CSV shape (Date, Description, Amount; MM/DD/YYYY;
  negative for money out) as the best-available fallback.
  - **Per Will's instruction (2026-07-07): held open deliberately, not
    blocking the credentialed milestones.** Will owns confirming the
    format against a real QuickBooks Sole Trader import — not to be
    guessed further in this build.
  - **Isolated into its own file so correcting it is a single-file
    change.** `generateQuickBooksCsv` and a new `QUICKBOOKS_FORMAT_STATUS`
    constant (`"amber_unverified" | "green"`) now live in
    `src/lib/export/quickbooks.ts`, split out of the shared
    `src/lib/export/generators.ts` (which now holds only the
    format-agnostic `generateGenericMtdCsv`). The column mapping, header
    row, date format, and sign convention are entirely contained there —
    nothing outside that file needs to change once Will confirms the real
    format.
  - **Status threaded to the UI as a code-enforced gate, not just a
    comment.** `QUICKBOOKS_FORMAT_STATUS` is passed from
    `src/app/(app)/export/page.tsx` into `ExportClient`, which renders an
    amber "unverified format" badge on the QuickBooks CSV button plus an
    explanatory note, so the amber state is visible in the product, not
    just in this file. Flip the constant to `"green"` (and update this
    entry) once verified — that one change removes the UI warning too.
  - `quickbooks.test.ts` asserts the constant stays `"amber_unverified"`
    and covers the CSV shape's own internal consistency — it does NOT
    assert conformance to QuickBooks' real import spec, and a green test
    run here must not be read as milestone-6 QuickBooks-path green.
## Aggregator splits (correctness fix, Will's direction 2026-07-11)

- **Split parents are superseded, never deleted.** Found on review: the
  previous split.ts doc comment claimed "the caller deletes the original
  row", but no delete method exists on `WorkbookStore` (deliberately) and
  `buildSplitRows` had no production caller — so any future wiring of the
  split path would have left the parent row in place, and a parent that
  was or later became `business` was double-counted in export totals and
  the summary SUMIFS (both count every `business` row not suppressed as
  a duplicate; a £34.30 charge split into £21.50 + £12.80 would total
  £68.60). A parent left `unprocessed` instead would permanently block
  pre-flight. Settled per Will: supersession matching the duplicate
  pattern's retained-but-excluded semantics.
  - **Mechanism: a fifth `status` value, `"superseded"`.** Excluded from
    totals with zero changes to the filter logic or the canonical SUMIFS
    (both count only `status = "business"`), excluded from pre-flight
    (neither `unprocessed` nor `not_sure`; the patch clears
    `needs_review`), retained in the sheet for audit with
    `review_notes: "Superseded by N split rows"`. This extends the 5.1
    status value list but adds no column, so the canonical workbook
    schema and its formulas are untouched. Not reused: `dup_primary =
    FALSE`, which would have made split parents masquerade as confirmed
    duplicates on the Duplicates screen.
  - **`supersedeSplitParent` (split.ts) builds the patch**; it must be
    applied in the same batched write that appends the split rows.
    `buildSplitRows` is unchanged in behaviour.
  - **Split rows reference their parent through `source_ref` itself**
    (`${parent}::item<N>`); `parentSourceRefOf` (split-ref.ts, client-
    safe) recovers it. The Data screen shows the relationship both ways:
    split rows carry a "split item" marker (parent ref in the tooltip),
    superseded parents show a struck-through status tag and "replaced by
    its split rows".
  - **No test had ever put a parent+splits combination through totals**
    (milestone 4's tests asserted only that split rows sum to the
    charge), and the E2E gate has never run. Regression coverage added:
    figures.test.ts (counted exactly once, including the documented
    £68.60 failure mode), preflight.test.ts, match.test.ts (fixture
    order end-to-end into figures), split.test.ts (patch shape, parent
    recovery), plus `npm run test:milestone4-live` — a live-sheet script
    asserting the sheet's own computed SUMIFS agree (needs the section
    14.3 credentials; not yet run).
- **Formula builders now emit a leading `=` (latent live-Sheets bug).**
  Found writing the live split regression: every formula string in
  workbook/schema.ts and create.ts (`SUMIFS(...)`, the tax_year /
  mtd_quarter `IF(...)`, the summary `SUM(...)` and profit expressions)
  lacked the leading `=`. The Sheets API's USER_ENTERED input would have
  written them all as plain text — a dead summary tab and empty
  tax_year/mtd_quarter columns on every live workbook. Invisible to the
  offline suite because the in-memory store has no formula engine. All
  builders now prepend `=`; to be confirmed against a real sheet in the
  live-Sheets re-verification pass, which should expect more divergences
  of exactly this class.

- **Open duplicate group representation.** The brief doesn't name a column
  for "detected but not yet confirmed/rejected" duplicate candidates.
  Modelled as dup_group set with dup_primary left empty (distinct from
  confirmed: dup_primary TRUE/FALSE, and from rejected: both cleared).
  Export pre-flight's "no open duplicates" check and the Duplicates screen
  both read this same state.

## Email pipeline

- **SETTLED (Will, 2026-07-07): revenue-direction email is filtered, never
  routed to revenue.** Originally found while building the dev-seed UI
  preview: an "invoice sent" notification email (revenue-side, section
  6.7) was being kept by the transactional filter (correctly — it does
  reference money moving) and then turned into a phantom expense
  transaction by `buildTransactionFromScanResult`, showing up in Triage
  as a £4,250 "supplier". Flagged to Will as scope creep against sections
  6.2/6.7. My initial recommendation was to route revenue-direction
  emails into the `revenue` tab; **Will rejected that** — section 6.7 is
  deliberate: revenue comes only from invoice PDFs and manual entry,
  never from scanned email, because a scanned notice is not reliable
  evidence of income received on cash basis, and a phantom revenue row
  would inflate the filed figure. Settled call: **filter, don't route.**
  - **Implementation.** `ExtractedField` and `ExtractionTemplate`
    (`src/lib/mail/pipeline.ts`) both carry a `direction: "expense" |
    "revenue"` field. In `runScanPipeline`, any result — from the AI stage
    or from a cached extraction template — with `direction === "revenue"`
    is excluded from `kept` and logged with `action: "discarded", reason:
    "revenue notice, excluded"` (section 9 transparency: there's a record
    it was seen, just not filed). Nothing is written to the revenue tab
    from email, ever. A revenue-direction sender still gets an extraction
    template cached on first AI parse, so repeat notices from the same
    sender (e.g. our own invoicing address) are filtered cheaply on stage
    3 without a second AI call, same cost discipline as expense senders.
  - `src/lib/ai/anthropic-extractor.ts`'s system prompt and structured-
    output schema updated to require `direction`, defaulting the model's
    reasoning to "expense" for ambiguous/non-transactional mail and
    "revenue" only when the email clearly states the trader issued an
    invoice or received a client payment.
  - `src/lib/dev/seed.ts`'s `invoice_notice`-category workaround filter
    removed — the pipeline itself now does the real job, so the seed no
    longer needs a fixture-category special case.
  - Regression coverage in `src/lib/mail/scan.test.ts`: the fixture
    invoice-notice email is asserted excluded with the exact log reason,
    and a synthetic repeat-sender case asserts the second occurrence is
    filtered via the cached template with zero additional AI calls.
  - Persisting `ScanLogEntry` rows to the `scan_log` Postgres table
    (`src/lib/db/schema.ts`) is real orchestrator wiring for the
    credentialed phase (milestone 5) — not built yet, since no live
    orchestrator exists in the offline slice. The pipeline produces the
    correct log entries now; persisting them is part of picking milestone
    5 back up.

## UI

- **Next.js App Router routes, not the mockup's single-page JS toggling.**
  The mockup (`mtd-tool-v6.html`) is one static HTML file that shows/hides
  `.screen` divs via a `go()` JS function. Hard rule 2 ("copy the mockup")
  is read as governing the *visual design and interaction model* (colours,
  type, spacing, components, keyboard handling, motion, toasts), not the
  literal single-file architecture — the mockup is a design reference, not
  an architecture prescription. Built as one route per screen under
  `src/app/(app)/`, sharing a layout that renders the exact nav rail
  markup/CSS from the mockup. Visual output is pixel-matched (verified via
  the browser preview against the mockup's screenshots); only the
  file/routing structure differs, which is invisible to the user.
- **Server Actions instead of hand-rolled API routes.** All mutations
  (triage decisions, duplicate confirm/reject, revenue entry) are
  `"use server"` functions called directly from client components, with
  `revalidatePath` refreshing server-rendered data. Chosen over API route
  handlers because it needed far less boilerplate for the same behaviour
  and is the idiomatic Next.js App Router pattern for this kind of
  same-origin mutation.
- **Dev-seed module for UI preview without live credentials.**
  `src/lib/dev/seed.ts` builds an in-memory workbook from the real section-
  13 fixtures (CSV import, email scan, revenue, then a handful of
  programmatic Stage-1 triage decisions so Plan/Export have partial
  progress to show, matching the mockup's own "14 of 63 decided" demo
  state). Deliberately skips classification on import — everything lands
  `status: "unprocessed"`, matching a genuinely fresh import, so the
  Triage screen has real work to demo interactively. Exists only under
  `src/lib/dev/` and `src/app/api/dev/` (unused folder, removed) — never
  imported from production code paths.
- **`globalThis` for the dev-seed cache, not a plain module variable.**
  Found while testing Triage interactions: Next.js dev mode reloads server
  route/action modules per request (Fast Refresh), so a plain `let cached`
  silently reset on every navigation — every Server Action mutation
  appeared to "not save" because the very next page load rebuilt the
  in-memory workbook from the fixtures again. Stashing the promise on
  `globalThis` (the standard Next-dev-mode singleton workaround, same
  pattern as the common Prisma-client-in-dev fix) survives module reloads
  within the same Node process. Doesn't affect production, where a real
  Postgres/Sheets backend replaces this module entirely.
- **Revenue-vs-expense gap surfaced by the dev seed, since fixed at the
  pipeline level.** See "Email pipeline" above — an invoice-notice email
  was being turned into a phantom expense transaction. Originally worked
  around with a fixture-category filter in the dev seed only; now fixed
  properly in `runScanPipeline` itself (direction-aware filtering), so
  the dev-seed workaround was removed rather than left redundant.

## Auth (milestone 1, built 2026-07-11; acceptance test pending live credentials)

- **No app-password encryption key rotation story in v1.0.** Accepted per
  the brief's own instruction (section 14.5), recorded here as it
  requires. Rotating `ENCRYPTION_KEY` would require re-entering every
  stored search-account app password. Note the session-signing key
  (below) is derived from the same master key, so rotation would also
  sign everyone out - acceptable for two users, revisit before more.
- **Auth sessions are stateless signed cookies, not database rows.** The
  brief's `sessions` table (section 5.2) is reserved for the Plan
  screen's resume cards, and no other auth-session storage is specified.
  Chosen: an httpOnly cookie holding `base64url(payload).hmac`, 30-day
  expiry, verified server-side on every request (`src/lib/auth/session.ts`).
  The signing key is derived from `ENCRYPTION_KEY` via HKDF
  (`info: "mtd-tool session signing"`) rather than used raw, so the
  app-password encryption key and the session key stay cryptographically
  distinct without provisioning a second secret.
- **User `name` column stores the email.** The app deliberately does not
  request the `userinfo.profile` scope (see "Google OAuth scopes" above),
  so no display name exists at sign-up. `users.name` is NOT NULL per the
  schema; it gets the email, which is also all the mockup's nav rail
  displays.
- **Offline dev mode is preserved by explicit detection, not a build
  flag.** `authConfigured()` (`src/lib/auth/config.ts`) checks the five
  production env vars; when any is missing the app runs exactly as the
  offline slice always has (fixture-seeded dev workbook, no sign-in, no
  Postgres). When all are present, every `(app)` screen requires a
  session and redirects to `/signin`. This keeps `npm run dev` working
  from a bare clone while making it impossible to reach the signed-in
  shell unauthenticated in a provisioned deployment.
- **TEST_MODE refusal answers 404, not 403.** When the flag or secret is
  absent the `/api/test-auth` route reports "not found" rather than
  "forbidden", so a production deployment reveals nothing about the
  endpoint's existence. Refusal behaviour is unit-tested offline
  (`src/lib/auth/test-mode.test.ts`); the happy path needs live Google.
- **The interactive flow requests no offline access.** Section 3: the
  user's token is used once at onboarding and never stored, so
  `access_type: "online"` - there is nothing to refresh later. Only the
  two test-account refresh tokens (captured out of band, section 13)
  exist, held in env vars, never in the database.
- **Sign-in screen extends the mockup's patterns.** The mockup has no
  sign-in screen, so `/signin` is built from its existing card/button/
  type components per hard rule 2's extension clause.
- **Google OAuth client must list the app's redirect URIs.** Provisioning
  note surfaced by the implementation: `http://localhost:3000/api/auth/callback`
  (local) and `https://<vercel-domain>/api/auth/callback` (production)
  need to be authorised redirect URIs on the OAuth client, or the
  interactive flow fails at Google's consent screen. The TEST_MODE path
  does not use a redirect URI.

## Environment

- **`node_modules` cannot live directly under this project's path.** The
  project directory (`G:\My Drive\Sole Trader\MTD Tool`) is a Google Drive
  Desktop virtual filesystem, not a local NTFS volume (`fsutil` reports it
  as a remote-storage-backed FAT32-like provider). `npm install`'s rapid
  create/delete/rename churn for thousands of small files races Drive's
  sync watcher and fails with `EBADF`/`ENOTEMPTY`/`EPERM`. Neither an NTFS
  junction nor a symlink can be created at this location (junction: "Local
  NTFS volumes are required"; symlink: requires admin/Developer Mode,
  unavailable in this session) — Drive's virtual filesystem does not
  support reparse points. Workaround: `npm install` runs in a local scratch
  directory (`C:\Users\ws\AppData\Local\mtd-tool-node-modules-build`)
  against a copy of `package.json`, then the resulting `node_modules` is
  copied (not linked) into the project via `robocopy` — a steady sequential
  copy, unlike npm's churn, which Drive's sync handles fine. Repeat this
  whenever `package.json` changes. `node_modules` stays gitignored as
  normal; this only affects local dev/test, not what's committed.

## Google OAuth scopes (asked by Will, 2026-07-07, ahead of capturing test refresh tokens)

- **Exact scope strings the app will request: `openid`,
  `https://www.googleapis.com/auth/userinfo.email`, and
  `https://www.googleapis.com/auth/drive.file`.** Section 3 only says
  "identity plus `drive.file`" and asserts both are non-restricted/
  non-sensitive (no Google verification review needed) — it doesn't spell
  out the literal identity scope string(s). `openid` + `userinfo.email` is
  the minimal Google scope pair classified non-sensitive that satisfies
  "identity" (matches the brief's own claim that no review is required);
  `userinfo.profile` (name/photo) is deliberately left out — nothing in
  the brief or mockup displays a name or avatar, only the account email
  (see the nav rail in `src/app/(app)/layout.tsx`), so requesting it would
  be unrequested scope creep. **This is a decision, not a brief quote —
  logged here per section 14.1.** When capturing the two test-account
  refresh tokens by hand (via OAuth Playground or similar, since no
  capture helper exists — see below), request exactly these three scopes
  so the tokens match what the app will actually ask for once milestone 1
  is built.
- **No token-capture script exists.** Checked `scripts/` (only
  `generate-fixtures.ts`, unrelated), `package.json`'s `scripts` block
  (no auth-related target), and the README/brief (section 13/14.3 both
  say the two test accounts are "authorised once by hand"). There is
  nothing to run — use Google's OAuth Playground (or an equivalent manual
  flow) with the three scopes above, and place the resulting refresh
  tokens in `.env.local` as `TEST_ACCOUNT_1_REFRESH_TOKEN` and
  `TEST_ACCOUNT_2_REFRESH_TOKEN` (see `.env.example`) — expects the raw
  refresh token string, no wrapping or encoding.

## Open items for the credentialed phase

- Real `WorkbookStore` implementation (googleapis Sheets + Drive) is stubbed
  behind the interface but not exercised against a live spreadsheet.
- **Real Google OAuth and the TEST_MODE headless path are now WRITTEN
  (2026-07-11) but have NOT run against live Google** — no credentials
  exist in the build environment yet. Code: `src/lib/auth/` (config,
  session, google, test-mode, onboarding, request), routes under
  `src/app/api/auth/` and `src/app/api/test-auth/`, sign-in screen at
  `/signin`. What is verified offline: session token signing/expiry/
  tamper rejection, TEST_MODE gating and refusal behaviour, scope list,
  onboarding idempotency and workbook structure (against the in-memory
  store). What is NOT verified: any actual Google round-trip - token
  exchange, id_token verification, Drive ownership, service-account
  sharing. The milestone 1 acceptance test is scripted and ready
  (`npm run test:milestone1`, `scripts/milestone1-isolation-test.ts`)
  and refuses to run without the section 14.3 env vars.
- Real IMAP scanning against a live mailbox (section 14.3: "real app
  passwords and live-mailbox testing happen after handover").
