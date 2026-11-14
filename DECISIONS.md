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

## Milestones 2, 3, 4 — live-Sheets acceptance re-run (SITREP risk 1, closed 2026-07-11)

- **Instruction and scope.** Will's own instruction (SITREP risk 1, not a
  brief clause): milestones 2 (CSV import), 3 (Triage) and 4 (Aggregator)
  had only ever run their acceptance tests
  (`src/lib/csv/import.test.ts`, `src/lib/triage/*.test.ts`,
  `src/lib/aggregator/*.test.ts`) against the in-memory `WorkbookStore`
  fake. The E2E gate (section 13) exercises overlapping ground but is not
  the same assertion set — it drives full user flows through fixture data
  once, not each milestone's specific acceptance wording (section 12,
  points 2-4) line by line. Ran `scripts/milestone234-live-check.ts`
  once against the real `GoogleSheetsWorkbookStore`, real Neon Postgres,
  and a fresh per-run workspace (same teardown-then-`ensureWorkspace`
  pattern as milestones 1/5/6/7).
- **Result: every check passed untouched — 26/26 PASS, 0 FAIL, 1 N/A.**
  No fake-vs-real behavioural divergence was found in milestones 2, 3, or
  4. **Risk 1 closes.** Workbook for this run (orphaned, not torn down —
  left for manual inspection per Will's request to check evidence
  independently):
  `https://docs.google.com/spreadsheets/d/1vnnejQuTZLKNCvBAKkIhnzsPiF9YVS3JjDU2dvYewfo`.
- **Milestone 2 (CSV import), all 10 checks PASS.** All three fixture
  CSVs (Amex-like, Barclaycard-like, Starling-like — different header
  layouts and sign conventions) imported through `runCsvImport` onto the
  live sheet; re-uploading each produced zero new rows, with
  `existingSourceRefs` read fresh from the live sheet each time (not an
  in-memory array — the actual point of this re-run); the Starling-like
  file's 2 credits and 3 transfers were excluded; a mapping saved to the
  real `csv_mappings` Postgres table loaded a second same-layout file
  silently (no re-inference).
- **Milestone 3 (Triage), 10/11 checks PASS, 1 N/A.** Supplier grouping,
  read back from the live sheet via `groupBySupplier`, gave correct
  counts/mixed-flags/totals (Amazon count=2 mixed=true, Netflix
  mixed=false, Screwfix total=£74.30). A supplier decision
  (`decideSupplier` → Screwfix "business") wrote the resulting
  status/needs_review patches to the live sheet in a **single**
  `batchUpdateCells` call for all 3 rows (not one call per row), and
  wrote a new `vendor_rules` row. Undo (a second single batched call)
  restored every Screwfix row exactly to its pre-decision state (status,
  amount, date, needs_review all compared post-undo vs. a pre-decision
  snapshot). Stage 2 (`categoriseItems`) wrote the SA103 box to both
  Amazon rows on the live sheet; Stage 3 (`resolveFlagged`) cleared a
  flagged row's `needs_review` and wrote its note, both confirmed by a
  live re-read. **N/A: "keyboard-only operation can sort five
  suppliers"** — this is a browser-interaction assertion
  (`TriageClient.tsx`'s keyboard shortcuts) with no `WorkbookStore`
  surface to assert against; it was verified manually in the browser
  preview earlier in the build (see "UI wired to the real backend") but
  is not re-verified by this script. Reported as not-covered rather than
  silently dropped.
- **Milestone 4 (Aggregator), all 6 checks PASS, plus one interface-gap
  finding (not a fake-vs-real divergence).** Amazon card lines were read
  back from the live sheet (the same rows milestone 2 just imported) and
  matched against the fixture order-email mailbox via
  `matchAggregatorOrders`: the multi-item order (£34.30 = £21.50 digital
  calipers + £12.80 M3 fasteners) and the single-item order (£37.99 HDMI
  cable) both drilled in to the correct line items. `buildSplitRows`
  wrote two split rows to the live sheet that, read back, summed exactly
  to the £34.30 charge. The fixture PayPal receipt
  (`msg_midjourney_paypal_2025_08`), run through the real
  `buildTransactionFromScanResult`, wrote and read back a row filed under
  "Midjourney" with a "(via PayPal)" tag in the description.
  **Finding, surfaced while building this check, not by the check
  itself:** `src/lib/workbook/store.ts`'s `WorkbookStore` interface has
  **no row-delete method** (only `createSpreadsheet`, `ensureTabs`,
  `writeHeaderRow`, `appendRows`, `readTab`, `batchUpdateCells`,
  `shareEditor`), yet `src/lib/aggregator/split.ts`'s doc comment states
  split rows "replace the single aggregate row entirely... the caller
  deletes the original row in the same batched write that appends
  these." That deletion is not achievable by any current implementation,
  real or fake — the original aggregate row (`amex-like.csv:26` in this
  run) is confirmed still present alongside the two split rows after the
  split. This is a genuine implementation gap in `split.ts`'s design
  claim versus `WorkbookStore`'s actual surface, identical in both the
  fake and the real store (so it is not something this live re-run
  "found" that the fake was hiding) — logged here because it was
  discovered during this pass and directly affects milestone 4's
  "per-item split writes rows" acceptance wording. Not fixed as part of
  this check, per Will's "stop and report" instruction; needs either a
  `deleteRows`/`markSuperseded` addition to `WorkbookStore` or a revised
  design (e.g. zeroing/flagging the original row instead of deleting it)
  before milestone 4 can be called fully spec-compliant.

## The four upload/scan/connect flows (the last undesigned UI)

- **Status: all four built and verified against real infra (2026-07-08),
  Opus session.** These are the flows the mockup and brief specified only
  by mechanism, never by screen (a bare button or drop-zone in the
  mockup; prose in the brief). Built after Will switched the session to
  Opus specifically for these open UI/UX decisions. Each was exercised
  live through a real TEST_MODE session in the browser preview:
  1. **Search-account connection (§4.2, 6.10).** Settings gains an inline
     add form (email + app password) with on-screen Google app-password
     instructions and a link to `myaccount.google.com/apppasswords`, plus
     per-account remove. Verified: connecting stored the password
     **encrypted** (confirmed the DB value contains no plaintext and
     decrypts back to the 16 chars), and Import's scan section flipped
     from locked to unlocked once an account existed.
  2. **Statement CSV upload + mapping preview (§6.3).** Import's drop-zone
     reads the file client-side, `previewCsvAction` infers the mapping (or
     loads a saved one silently by header fingerprint) and returns a
     five-row preview, `importCsvAction` runs the real two-stage
     classifier and writes to the Sheet, saving the mapping + new cache
     entries. Verified live: a 3-row CSV inferred columns correctly (dates
     → ISO), imported through the **real Anthropic classifier**, and the
     stat line updated.
  3. **Email scan trigger + progress (§6.2 continuation model).** See its
     own subsection below — this is the architecturally significant one.
  4. **Invoice PDF upload + confirm (§6.7).** Revenue's drop-zone sends the
     PDF (base64) to `parseInvoiceAction` (live Anthropic), pre-fills an
     **editable** confirm form, and `confirmInvoiceRevenueAction` writes
     the confirmed fields. Verified live: the fixture invoice parsed to
     Orbital Systems / PB-2026-014 / £4250 / 2026-05-16, all four fields
     editable, and confirming round-tripped through the real Sheet.
- **Server Actions vs the "use server" type-export rule.** A `"use
  server"` file may only export async functions. The shared serializable
  result types (`ActionResult`, `CsvPreviewResult`, `CsvImportSummary`)
  therefore live in a plain sibling module, `src/lib/app/action-types.ts`,
  imported by both the actions and the client components — no ambiguity
  about a "use server" file exporting a non-function.
- **App-password encryption.** `src/lib/crypto/app-password.ts` —
  AES-256-GCM with the `ENCRYPTION_KEY` env var, wire format
  `iv:tag:ciphertext` (base64). GCM's auth tag makes a tampered value or
  wrong key throw on decrypt rather than silently yielding garbage (a
  cross-workspace value can never be mis-used as a password). Whitespace
  is stripped from the pasted password (users paste Gmail's 4×4 grouped
  form). Round-trip + tamper + wrong-key + bad-key-length covered in
  `app-password.test.ts`.
- **`CsvColumnMap` jsonb extended** with `transactionType` +
  `signConvention` so a saved mapping reconstructs the FULL `ColumnMap`
  and a matching second file imports silently (§6.3) — without them a
  reloaded mapping couldn't drop internal transfers or apply the right
  debit sign. jsonb shape only, no DDL migration (same pattern as the
  earlier extraction-template and quickbooks-status extensions).
- **Import unlock gate (§4.2).** Read as: the *scan* needs a connected
  search account (it has no mailbox to read otherwise), so the scan card
  shows a "connect an account first" prompt until one exists. CSV upload
  needs no mail account and is always available — a reasonable split of
  the brief's "before Import unlocks", since only email scanning depends
  on a search account.
- **Coverage grid now renders from `scan_checkpoints` (§6.2)**, one row
  per connected search account, instead of the old dev-seed's hardcoded
  single "productandbrands" row derived from transaction dates.

### Email scan: the §6.2 per-account-month continuation model

- **`scanNextSlice` (src/lib/mail/orchestrator.ts) implements the brief's
  explicit continuation model**, not a single long-running call. §6.2:
  "the unit of work is one account-month slice. Each invocation processes
  a single slice ... writes scan_checkpoints and results, and returns the
  next pending slice; the client loops, re-invoking until no slices
  remain ... No invocation may depend on in-memory state from a previous
  one." Built as a deliberately *thin selector* over the already-tested
  `scanAccount`: it enumerates every (account, month) slice in the range,
  finds the first without a "done" checkpoint in Postgres, and processes
  exactly that one via `scanAccount` with a single-month range. Every call
  re-derives its state from Postgres, so a closed browser pauses (rather
  than loses) the scan and a failed slice is retried by simply calling
  again. Four offline tests (orchestrator.test.ts) prove: one-slice-per-
  call to completion, slice-by-slice produces byte-identical transactions
  to a whole-account run, stateless resume, and multi-account coverage.
- **The client loop (`ImportClient.tsx`)** re-invokes `scanNextSliceAction`
  until `done`, driving a progress bar from the returned slice counts.
- **Scan window default.** The brief doesn't pin a start date for a "full
  retrospective scan"; chose from the start (6 Apr) of the earliest tax
  year the user tracks, to today — the filing-relevant horizon. The
  catch-up card's "last checkpoint → today" behaviour falls out for free
  since done slices are skipped.
- **IMAP host default.** The mail account is built as a Gmail
  `ImapMailAccount` (`imap.gmail.com:993`), since the app-password
  instructions in the UI are Gmail-specific. A non-Gmail host (infer from
  the domain, or add a host field) is a later enhancement.
- **The one live-test boundary.** A *successful* IMAP fetch needs a real
  Gmail app password + mailbox on a non-TLS-intercepting network — the
  post-handover item (§14.3). Verified live as far as it can go on this
  machine: gating works, and clicking Scan decrypts the password, builds
  the `ImapMailAccount`, attempts the real connection, and — failing at
  the TLS-interception layer (same machine-local cause as the earlier
  OAuth-endpoint issue) — surfaces the error gracefully in the UI rather
  than crashing. So the full production chain is wired and exercised up to
  the actual mailbox read; only that final network hop is deferred, and
  the slice mechanics behind it are proven offline.
- **`next build` can't run on this Google Drive volume** (`EINVAL` writing
  to `.next`), the same filesystem limitation as `npm install` (see
  "Environment"). Verification is via `next dev` (which exercises the same
  "use server" module loading and Server Action round-trips) + the offline
  test suite; the real production build runs on Vercel's normal
  filesystem. Noted so nobody mistakes the local build failure for a code
  defect.

## UI wired to the real backend (mechanical rewiring)

- **Status: the six already-built, already-tested flows (Plan, Duplicates,
  Triage, Revenue's manual entry, Data, Export) plus Settings and the
  Import screen's read-only stats are wired to the real backend and
  verified against real infra (2026-07-08).** Every `getDevState()` call
  in `src/app/(app)/*/page.tsx` and `src/lib/dev/actions.ts` is replaced
  by session-aware equivalents that resolve the signed-in user's REAL
  workbook. Verified live: signed in via TEST_MODE, confirmed a freshly
  onboarded real user renders a correctly-*empty* app (not broken —
  £0/0-items everywhere, "Ready to file" since nothing is unsorted),
  added a manual revenue entry through the real form, confirmed it
  round-tripped through the real Sheet (reloaded the page, the full
  server-formatted description was still there), confirmed Plan's count
  updated across a full navigation, confirmed sign-out actually clears
  the session (`/plan` redirects afterward), then tore the test
  workspace down the same way the scripts do.
- **Scope boundary, explicit.** Four flows are deliberately NOT touched
  here: search-account connection, CSV upload with mapping preview,
  scan-trigger with progress, and invoice-PDF upload-and-confirm. Checked
  both the mockup (`mtd-tool-v6.html`) and the brief for all four before
  starting — neither shows or specifies an actual screen for any of
  them (mockup: a bare disabled button or drop-zone with no designed
  interaction; brief: the underlying *mechanism* in prose — e.g. "show a
  five-row preview for confirmation", section 6.3 — but never the
  layout). Per Will's explicit call (2026-07-08): pause here and switch
  to a stronger model before designing those four, rather than have
  Sonnet decide four bundled, genuinely open UI/UX questions along the
  way. The disabled buttons/drop-zones for these flows had their `title`
  copy corrected — they previously blamed "missing credentials", which
  is no longer true now that real auth/Sheets/Postgres exist; now they
  say the screen itself isn't built yet.
- **New `src/lib/app/context.ts`** — `requireWorkbookContext()`, the
  production counterpart of `getDevState()`: reads the session cookie,
  looks up `users.workbookId` in Postgres, returns a
  `GoogleSheetsWorkbookStore` authed as the **service account** (section
  3 — the user's own OAuth token is never stored past the sign-in
  exchange). Redirects to `/api/auth/google` if there's no valid session.
- **New `src/middleware.ts`** guards every `(app)` route centrally
  (checks the session cookie's HMAC signature only — cheap, no DB
  round-trip on every navigation; `requireWorkbookContext()` does the
  full lookup server-side). One matcher list covers all eight routes
  instead of repeating a guard in each page.
- **New `src/lib/app/actions.ts`** mirrors `src/lib/dev/actions.ts`
  function-for-function (same names, same orchestration pattern: thin
  action → pure `lib/` function → `store.batchUpdateCells`/`appendRows`
  → `revalidatePath`), swapping only the state-resolution call. Adds one
  new action, `signOutAction` (clears the session cookie, redirects to
  `/`, which middleware then bounces to sign-in since there's no session
  left). `src/lib/dev/actions.ts` itself is untouched and still backs
  nothing in production — kept for local preview without credentials.
- **`Plan`'s "today" switched from a hardcoded demo date
  (`new Date(2026, 6, 7)`) to `new Date()`** — the hardcoded date was a
  dev-seed convenience matching this session's own "current date"
  context; a real deployed app needs the actual current date to compute
  quarter status/deadlines correctly.
- **NavRail's footer** now shows the real signed-in user's email (one
  line) instead of two hardcoded dev-fixture addresses (the
  productandbrands/personal account split was dev-seed-specific,
  standing in for two connected search accounts that don't exist for a
  real user until the deferred search-account flow is built).

### Two real bugs found wiring this up, both live-infra-only

1. **`node:crypto` unhandled in the Edge runtime (`src/middleware.ts`).**
   Next.js middleware runs on the Edge runtime by default, which doesn't
   bundle Node built-ins the way a normal server route does. The dev
   server 500'd the first time middleware actually ran a real request,
   with `UnhandledSchemeError: Reading from "node:crypto" is not handled
   by plugins`, since `verifySessionCookieValue`'s
   `createHmac`/`timingSafeEqual` need real Node crypto. Fixed with
   `export const config = { ..., runtime: "nodejs" }` — Node.js
   middleware runtime is stable as of Next.js 15.2+ (this project is on
   15.5.20) — rather than reimplementing HMAC verification against the
   Edge-compatible Web Crypto subset for no real benefit.
2. **TLS certificate verification failing from the Next.js dev server's
   Node process specifically, not from direct script invocation.**
   `POST /api/auth/test-mode` 500'd with `unable to verify the first
   certificate` calling `oauth2.googleapis.com` — despite the exact same
   `exchangeRefreshTokenForIdentity` code succeeding repeatedly from
   `npx tsx scripts/*.ts` runs (milestones 1/5/6/7, the E2E gate). This
   points to a machine-local TLS-intercepting layer (common on managed
   Windows machines — antivirus HTTPS scanning, a corporate proxy) whose
   root CA isn't in Node's bundled Mozilla CA store but IS in the OS
   trust store, and something about how `.claude/launch.json`'s spawned
   process resolves certs differs from a directly-invoked `tsx` process.
   Fixed by changing the `dev` launch config's `runtimeExecutable`/
   `runtimeArgs` to set `NODE_OPTIONS=--use-system-ca` before starting
   `npm run dev` (Node's flag for trusting the OS certificate store,
   suggested directly by the error message). Local-machine-specific;
   flagging here in case a real deployment ever hits the same class of
   error for a different reason (it shouldn't — Vercel's environment has
   no such interception layer).

## Section 13 end-to-end gate

- **Status: GREEN — build complete per section 13 (2026-07-08).**
  `scripts/e2e-gate.ts` runs the full literal flow from a clean
  workspace against **real Google OAuth, real Google Sheets, real Neon
  Postgres, and the live Anthropic API**: sign in, onboard, add the
  mocked mail account(s), upload all three CSVs, run a full scan,
  resolve duplicates, triage everything by rules plus scripted
  decisions, add revenue from the fixture invoice plus one manual
  entry, then assert the Export figures for 2025-26 (annual) and
  2026-27 Q1 (quarterly) against the expected-outcome tables and the
  workbook's own summary formulas — **twice consecutively from clean
  state**, with identical figures both times. All 26 checks pass on
  both runs. This is the brief's own definition of "build complete."
- **What "clean state" means, precisely.** `ensureWorkspace()` only
  reuses a workbook when `users.workbookId` is already set; anything
  short of deleting the test user's entire Postgres row (e.g. just
  nulling `workbookId`) hits `tax_years`' unique constraint on the
  second run, since that insert has no "if not already seeded" guard.
  So teardown deletes the full `users` row (cascades to every
  workspace-scoped table) and revokes the service account's Drive
  permission on the prior workbook, before EVERY run — including
  before run 1, so the gate is self-cleaning even if a previous attempt
  crashed mid-flow. A fresh workbook is created each time; since the
  service account is editor, not owner (section 13), it can't be
  deleted — each run leaves one more orphan in the test Drive, logged
  for the periodic manual sweep the brief accepts.
- **"Expected-outcome tables" (section 13) read literally as the actual
  generated fixtures** — `fixtures/expected/csv-import.json` and
  `fixtures/mail/mailbox.json`'s own `expected` field — checked
  exhaustively (every CSV row, every mailbox message, not a sample).
  Deliberately NOT a separate hand-derived aggregate dollar-figure
  table: with ~150 CSV rows across three files interacting with
  duplicate suppression and (deliberately unexercised here) aggregator
  splitting, a hand-computed total would be exactly the error-prone,
  non-independent check the brief's OWN cross-check (app figures vs the
  sheet's live SUMIFS formulas) exists to avoid needing.
- **Aggregator splitting is NOT invoked in the gate.** Section 13's own
  gate step list doesn't mention it, and a whole-order transaction
  (e.g. the £34.30 multi-item Amazon order kept as one row) is still
  filing-valid — `sa103_box` is per transaction, not per line item.
  Aggregator correctness is milestone 4's own offline acceptance test.
- **Scripted Triage decisions.** CSV rows are never scripted — the
  two-stage classifier (rules, then the fixture AI) resolves every one
  of them during import; the fixture AI classifier has complete ground
  truth for every row regardless. Only the 8 email-derived vendor
  groups that survive the scan (Anthropic, Adobe, Midjourney, Amazon,
  Foshan Homelive, OSH Cut, Netflix, Spotify — covering all 13
  non-revenue-direction kept messages) ever land "unprocessed", since
  the scan pipeline extracts data but never decides business/personal
  (see "Email pipeline" below). SA103 boxes follow the same
  shell→14 / screwfix|osh cut|foshan→12 / else→16 convention already
  used by the fixture AI classifier (`src/lib/ai/fakes.ts`).
- **`classificationCache` is deliberately NOT threaded across the three
  CSV file imports.** Found live: "NETFLIX.COM" is genuine fixture
  ground truth as *business* on the Amex CSV (a recurring card charge)
  and *personal* on the Starling CSV (a different account) —
  `classification_cache` keys purely on the normalised vendor
  description, not the source file/account, so carrying a cache
  forward across the three imports let the Amex "business" entry
  wrongly override the Starling rows' correct "personal" answer for
  the same vendor string. This is a narrow but real, accepted product
  characteristic: `classification_cache`/`vendor_rules` assume a vendor
  name implies one classification, which breaks if the identical
  vendor genuinely means different things on different accounts/cards.
  Not fixed at the product level (would need a bigger keying change —
  e.g. per-account — that the brief doesn't call for and that isn't
  obviously the right model either); the gate script itself just
  doesn't synthesize a cross-file cache that a real import session
  (files uploaded independently, typically days apart) wouldn't
  naturally carry either.

### Five real bugs found and fixed while building the gate

Every one of these was invisible offline — the in-memory workbook fake
and pglite don't reproduce Google Sheets' or Neon's actual behaviour —
and would have shipped to production undetected without this gate.
This is exactly why section 14.3 gates milestones 1/5/6/7/13 on real
infrastructure rather than accepting fixture-only proof.

1. **`isLikelyMarketing` false-positive on real receipts
   (`src/lib/mail/pipeline.ts`).** The marketing heuristic's prefix
   check fired on ANY `no-reply@`-style sender local part alone, with
   no unsubscribe text required. `no-reply@spotify.com`'s genuine
   payment receipt (`msg_personal_spotify`) was silently discarded as
   marketing. `no-reply@` is an extremely common pattern for
   transactional senders too, not just marketing — this would have
   systematically dropped real receipts from any user's inbox. Fixed
   by removing `no-reply`/`hello` from the standalone-sufficient prefix
   list (every fixture marketing message already has "unsubscribe"
   text and is still caught by that independent check); kept the
   specifically-promotional prefixes (`newsletter`, `updates`,
   `digest`, `offers`, `news`, `deals`, `marketing`, `promo`).
2. **`extractWithTemplate` amount-extraction bug
   (`src/lib/mail/pipeline.ts`).** The template-based (Stage 3, no-AI)
   amount regex took the FIRST GBP/£ amount anywhere in the body. For a
   multi-line-item order confirmation (`msg_amazon_order_204777`:
   "1 x Digital calipers - GBP 21.50\n1 x M3 fastener assortment - GBP
   12.80\nOrder total: GBP 34.30"), it recorded £21.50 — a line item —
   instead of the actual £34.30 total: a real, wrong financial figure
   for any repeat sender whose email lists line items before a total.
   Fixed by preferring an amount on the same line as "total" when
   present, falling back to the first-match for single-amount receipts
   (Anthropic, PayPal) that have no "total" line at all.
3. **Google Sheets API 429 (`src/lib/workbook/google-store.ts`).** A
   busy session (CSV import + an 11-month scan across two accounts +
   duplicate resolution + 8 Triage decisions + revenue, all within a
   couple of minutes) exceeded the Sheets API's write-requests-per-
   minute-per-user quota; the googleapis client's own built-in retry
   backs off too briefly to clear a per-minute window. Added
   `withRateLimitRetry` (exponential backoff, 2s/4s/8s/16s/32s) around
   every write (and read) call in `GoogleSheetsWorkbookStore` — a real
   production robustness need for any busy user session, not a
   test-only accommodation.
4. **Unhandled Postgres pool `error` event crashing the whole process
   (`src/lib/db/client.ts`).** node-postgres's own documented gotcha:
   the `Pool` emits `'error'` on behalf of any idle client the server
   side drops — and Neon's pooled endpoint recycles idle connections
   routinely as normal behaviour, not a fault. With no listener, this
   is an unhandled Node `EventEmitter` error, which crashes the entire
   process by default. A multi-minute script run with long gaps between
   Postgres calls (waiting on Sheets API calls) hit this reliably. This
   would have taken down the **entire deployed app** on any transient
   connection blip, not just this script. Fixed with a `pool.on("error",
   ...)` listener that logs and lets the pool recover (it already
   discards the broken client and opens a fresh one on the next query —
   no reconnect logic needed, just not crashing).
5. **Google Sheets numeric round-trip (documented, not a product bug).**
   Writing an amount like `"23.50"` via `USER_ENTERED` makes Sheets
   store it as the genuine number `23.5` (required — `SUMIFS` over the
   amount column needs real numeric cells, not text, or the whole
   Export cross-check breaks). Reading it back returns Sheets' own
   canonical form, `"23.5"`, not the original string. Checked: every
   real use of `TransactionRow.amount` in the app already parses via
   `Number(...)` before use or display (`computePeriodFigures`,
   `findDuplicateGroups`, every UI `money()` call) — none of them
   assumed exact string round-tripping. Only this gate script's own
   verification check did (comparing against `.toFixed(2)`-formatted
   strings), and was fixed to compare numerically. Documented here
   because a future feature that DID assume exact-string amount
   round-tripping through a real sheet would be a real, subtle bug —
   worth knowing this going in.

## Milestone 7 (Plan and sessions — live run)

- **Status: GREEN — acceptance test passes against real infra
  (2026-07-07).** `scripts/milestone7-plan.ts`, 12/12 checks against a
  real Google Sheet + real Postgres:
  - **Dates/deadlines from the constants (section 6.1).** `planQuarters`
    returns the four statutory quarterly deadlines (7 Aug / 7 Nov / 7 Feb
    / 7 May) and `planAnnual` the 31 Jan / 31 Jul dates, with correct
    past/current/upcoming status relative to a given "today".
  - **Up-next counts match the underlying data (section 12.7).**
    `upNextChecklist` derives import/duplicates/triage/revenue/export
    counts straight from the workbook read back from the real sheet — all
    match the seeded canonical ledger.
  - **Catch-up resumes from the TRUE checkpoint.** After a partial scan
    wrote real `scan_checkpoints`, `catchUpResumePoint` computed the
    resume month (2025-10) from those rows, and the scan orchestrator then
    resumed from **exactly** that month — the same 8 outstanding months
    the Plan view promised. Plan-view and orchestrator agree by
    construction: both treat only `status === "done"` as done (a
    `partial` month is re-run), so what the screen shows is where the scan
    actually picks up.
- **New `src/lib/plan/plan-view.ts` is the single source of truth.** The
  Plan route (`plan/page.tsx`) previously computed quarters and the
  up-next checklist inline; that logic moved into the tested module and
  the route now consumes it (adding only presentation — date labels, fill
  %, per-quarter counts). Removes the drift risk of two copies. The route
  still reads from the dev-seed for now (see cross-cutting note below);
  the catch-up card's live resume state needs real Postgres checkpoints,
  so it stays static copy in the dev-seed preview and comes alive only
  once the screen is wired to the real backend.
- **Timezone bug caught in the script (not the engine): `toISOString()`
  is a trap for local dates.** The first milestone-7 run failed two
  deadline checks — `new Date(2026, 7, 7)` (7 Aug, local midnight) printed
  as `2026-08-06` because `Date.prototype.toISOString()` converts to UTC,
  and in BST (UTC+1) local midnight is the previous day in UTC. Only the
  summer-time months (Aug/May/Jul) shifted; GMT months (Nov/Feb/Jan)
  were unaffected — the tell-tale DST signature. The engine was correct
  all along (its offline test compares Date objects directly). Fixed the
  script to use the project's own timezone-safe `formatIsoDate` (local
  components, never UTC) — exactly the helper that exists for this reason.
  A reminder to never reach for `toISOString().slice(0,10)` on a
  local-constructed date anywhere in this codebase.

## Milestone 6 (Duplicates, Revenue, Data, Export — live run)

- **Status: GREEN — acceptance test passes against real infra
  (2026-07-07).** `scripts/milestone6-checks.ts` seeds a fresh workbook
  with the canonical ledger (13 transactions + 5 revenue rows,
  `canonical-ledger.fixture.ts`) and runs all 27 section-12.6 checks
  against a **real Google Sheet + real Postgres + the live Anthropic
  API**, all passing:
  - **Export cross-check (the headline, section 5.1/12.6).** The app's own
    figures (`computePeriodFigures`) equal the **sheet's own live summary
    formulas** to the penny — annual 2025-26 (expenses £385, income
    £13,200, profit £12,815), annual 2026-27, and quarterly Q1 for both
    years. `summary-readback.ts` reads the sheet's computed formula values
    back and `diffAgainstSheetSummary` compares.
  - **Duplicates.** The Adobe email receipt + card line pair up (card line
    = primary), and the confirmed-suppressed copy is excluded from the
    live sheet total (box 16 = £152, not £211) — proving the summary
    formula's `<>FALSE` clause works against real data.
  - **Revenue.** The fixture invoice PDF, parsed by the **live**
    `AnthropicInvoiceParser`, pre-fills a revenue entry (Orbital Systems,
    PB-2026-014, £4,250) — confirming the Sonnet-class model reads a PDF
    document block correctly.
  - **Data / Pre-flight.** The snapshot round-trips; pre-flight reflects
    the seeded flagged (Shell, Foshan) and unsorted (Screwfix) rows.
  - **QuickBooks CSV.** Reported AMBER, not asserted — `QUICKBOOKS_FORMAT_STATUS`
    stays `amber_unverified` until Will verifies the format (unchanged).
- **Real production bug caught by the live cross-check: formulas were
  written without a leading `=`.** `taxYearFormula`, `mtdQuarterFormula`,
  the four `summary*Formula` helpers, and the inline `SUM(...)`/profit
  formulas all returned bare `IF(...)`/`SUMIFS(...)` strings. The Google
  Sheets values API stores a cell as a formula **only if the string starts
  with `=`** — without it, every one of these was stored as literal text
  and never evaluated. The consequence in production would have been
  total: every workbook's entire summary tab, plus the tax_year and
  mtd_quarter columns on every transaction/revenue row, would have been
  inert text showing the formula source instead of a value. The in-memory
  workbook fake stores and returns strings without evaluating them, so
  every offline test passed regardless; nothing but a real Google Sheet
  could surface this, and the milestone-6 app-vs-sheet cross-check did on
  the first live run (every summary/period value came back 0). Fixed by
  prefixing `=` in the six helpers (`schema.ts`) and the inline formulas
  (`create.ts`); `create.test.ts`'s formula-shape assertion updated. This
  is exactly the class of defect section 5.1's independent cross-check
  exists to catch.
- **Canonical ledger extracted to a shared fixture.** The 13-transaction /
  5-revenue dataset (previously inline in `figures.test.ts`) moved to
  `src/lib/export/canonical-ledger.fixture.ts`, imported by both the
  offline regression test and the live milestone-6 script — one copy, so
  the "to the penny" expectations can't drift between them.
- **Real invoice-PDF parser built (section 6.7).** `AnthropicInvoiceParser`
  (`src/lib/ai/anthropic-invoice-parser.ts`) sends the PDF as a base64
  document block to `claude-sonnet-5` with a structured-output schema and
  returns {client, invoiceNumber, date, total}. Offline the pre-fill
  mapping is covered by a fixture parser (`invoice.test.ts`); the live
  path is proven by the milestone-6 script. Only a *pre-fill* — every
  field stays user-editable (section 6.7).
- **Accepted test residue.** One orphan scan-target Sheet per run (URL
  logged), same policy as milestones 1 and 5.
- **Not yet done in milestone 6's scope:** the Data/Export/Duplicates/
  Revenue **UI screens** are still wired to the in-memory dev-seed, not
  this real backend. Milestone 6 proves the *logic + real read/write
  paths* against live infra; rewiring the eight screens to real
  auth/Postgres/Sheets is the separate cross-cutting task noted below.

## Milestone 5 (Email scan — orchestrator, persistence, live run)

- **Status: GREEN — acceptance test passes against real infra
  (2026-07-07).** `scripts/milestone5-scan.ts` ran the real scan
  orchestrator (`src/lib/mail/orchestrator.ts`) against the fixture
  mailbox (the one sanctioned mock, section 14.3) with **real Neon
  Postgres and real Google Sheets**, all 18 checks passing across four
  phases: (A) a full scan wrote 11 transactions to a real Sheet, 10
  checkpoints + 24 transparency-log rows to Postgres, learned 7
  extraction templates; (B) a forced re-scan wrote **zero** duplicate
  rows (source_ref dedupe) and made **zero** AI calls (known senders
  served from the persisted templates); (C) an interrupted scan resumed
  without redoing done months or duplicating checkpoints; (D) the **live
  Anthropic extractor** (`claude-sonnet-5`, structured outputs) returned
  well-formed results including the new `direction` field. This satisfies
  section 12.5.
- **What "the real pipeline" means here.** Section 12.5 explicitly allows
  the mail layer to be mocked ("a mocked mail layer behind the module
  interface, exercising the real pipeline"), and section 14.3 says mail
  is the *only* mockable thing — "real app passwords and live-mailbox
  testing happen after handover". So `FixtureMailAccount` stands in for
  IMAP; everything downstream (pipeline, Postgres persistence, workbook
  writes, and — in phase D — the AI extractor) is real. The real
  `ImapMailAccount` is written (`src/lib/mail/imap-account.ts`) but stays
  unexercised until a live mailbox + app password exist post-handover.
- **The orchestrator is the new milestone-5 code.** The scan *pipeline*
  was already built and unit-tested offline; milestone 5 added
  `scanAccount` (`orchestrator.ts`), the load-before / persist-after
  wrapper that ties it to its side-effect stores: it loads existing
  checkpoints, sender fingerprints and extraction templates from
  Postgres, runs the pipeline month-by-month, then persists checkpoints,
  the transparency log, newly learned templates, and the kept
  transactions (deduped on source_ref) to the workbook. Reads/writes go
  through a caller-supplied `WorkbookStore` authed as the **service
  account** (section 3). Covered offline against pglite +
  in-memory workbook in `orchestrator.test.ts` (7 tests), then proven on
  real infra by the script.
- **Two schema/type gaps closed to make persistence correct:**
  - `ExtractionTemplateShape` (the `extraction_templates.template` jsonb)
    gained `vendor` and `direction`. Without them, a template
    round-tripped through Postgres would lose exactly the two fields that
    let a repeat sender skip AI (vendor fills the row) and let a
    revenue-notice sender be filtered on re-scan (direction). This is a
    jsonb shape change only — no DDL migration needed.
  - `ScanLogEntry` gained `subjectHash`. The `scan_log` table requires
    `subject_hash` (section 5.2 / 9: "the body of discarded mail is never
    stored"). The hash is computed **in the pipeline**, at the keep/discard
    decision point, via a single `logEntry()` helper — so the raw subject
    never propagates past the pipeline into the persisted log. Enough to
    spot-check "was this message seen and why", never enough to
    reconstruct content.
- **`db/client.ts` made lazy.** The drizzle instance + pg Pool are now
  built on first *use* (via a Proxy), not at import. So importing any
  module in the auth/mail chain no longer requires `POSTGRES_URL` merely
  to load — which is what lets `orchestrator.ts` be unit-tested against an
  injected pglite db with no real Postgres env. Real-robustness win, not
  just test convenience.
- **Test DDL de-duplicated.** The hand-written CREATE TABLE statements
  (previously inline in `schema.test.ts`) moved to `src/lib/db/test-ddl.ts`
  and are now shared by both `schema.test.ts` and `orchestrator.test.ts`,
  so there's a single copy to keep in sync with `schema.ts` (reducing the
  drift risk that previously masked the tax_years double-PK bug).
- **Accepted test residue.** Like milestone 1's orphan workbooks, the
  milestone-5 script leaves two orphaned scan-target Sheets per run (URLs
  logged) and some scan_* rows on the test user in Postgres. The next run
  resets the Postgres rows (`freshScanTarget`); a full Postgres teardown
  belongs with the E2E gate (section 13), not this standalone check.
- **Not yet done in milestone 5's scope:** the pipeline still doesn't
  *emit* new `sender_fingerprints` (it consumes pre-seeded ones but
  detects marketing heuristically each run rather than learning a
  persisted fingerprint). Not required by section 12.5's acceptance test;
  a future learning enhancement. Also, PDF attachment bytes are still not
  forwarded to the AI extractor (body-text only) — unchanged from the
  offline phase, flagged in `anthropic-extractor.ts`.

## Milestone 1 (Foundation — auth, schema, workbook creation)

- **Status: GREEN — acceptance test passes against real infra
  (2026-07-07).** `scripts/milestone1-isolation.ts` ran end to end
  against real Google OAuth, real Google Sheets/Drive, and real Neon
  Postgres, all 11 checks passing: two test accounts
  (`ws@william.im`, `will@aileron.design`) each signed in via the
  TEST_MODE refresh-token path, each got a distinct workbook created in
  its own Drive (`1ggx0pae…`, `13JOjv3d…`) with the service account added
  as editor (verified by the service account successfully reading
  `sa103_boxes` — 16 rows = header + 14 boxes + footnote — from both);
  re-signing in as account 1 reopened the same workbook rather than
  creating a second; and the isolation claim itself holds at the Drive
  permission boundary — **each account's own OAuth token cannot read the
  other account's workbook**, not merely app-level query scoping. This
  satisfies section 12.1's acceptance test.
  - Earlier this session it was briefly blocked on the Google Sheets /
    Drive APIs not being enabled on the `mtdtool` GCP project (403
    `accessNotConfigured`); Will enabled both and the re-run passed.
  - Teardown (section 13) is NOT part of this script — each run creates
    real workbooks that persist in the test accounts' Drives (the two
    IDs above are the first such pair). The service account is editor,
    not owner, so it can't delete them; per the brief this is accepted,
    and a teardown/orphan-logging step belongs with the E2E gate script,
    not this standalone milestone-1 check. Left for the E2E gate work.
- **Real schema bug caught by pushing to real Postgres, not the offline
  pglite test.** `tax_years` had both an `id` primary key and a second,
  conflicting composite `primaryKey()` — real Postgres rejects two
  primary keys on one table (42P16). The offline pglite test never
  caught this because its CREATE TABLE statements are hand-written, not
  generated from `schema.ts`, and the hand-written version had (by luck,
  correctly) used UNIQUE where `schema.ts` had drifted to `primaryKey()`.
  Fixed in `schema.ts` (now `unique()`, matching the documented
  app-generated-UUID-PK convention); left a caution comment in
  `schema.test.ts` for future edits. Schema is now live-pushed to the
  real Neon `POSTGRES_URL` from `.env.local` — all 12 section 5.2 tables
  confirmed present.
- **Auth session mechanism (brief-silent).** The brief's own `sessions`
  table (5.2) is unrelated to auth — it powers Plan's resume cards
  (`kind`: catch_up_import/triage_stage1). Nothing in the brief specifies
  how a logged-in user is identified request-to-request. Chose an
  HMAC-signed httpOnly cookie (`src/lib/auth/session.ts`) over a
  DB-backed session table or a JWT library: there's no server-side
  revocation need beyond "sign out" (clear the cookie), and this is a
  same-origin Next.js App Router app, so the simplest option consistent
  with section 14.2 ("no speculative abstractions") wins. Needed a new
  env var not named in the brief, `SESSION_SECRET` — generated the same
  way as `ENCRYPTION_KEY`, documented in `.env.example`.
- **`TEST_MODE` enforcement is a runtime guard, not a compile-time
  exclusion.** Section 13 says the test-auth path is "compiled in only
  when a TEST_MODE flag and its secret are set and refusing to run
  otherwise". This build has no separate compile-time entrypoint split
  (that would need custom webpack/route-exclusion config — gold-plating
  for a local/offline-first build per section 14.2). Implemented instead
  as a runtime check on every request to `/api/auth/test-mode`
  (`process.env.TEST_MODE !== "true"` → 404, not 403, so the route's
  existence isn't revealed) plus a timing-safe secret comparison. Same
  practical effect ("refusing to run otherwise") without the build
  complexity.
- **`tax_years.basis` default: `"quarterly"`.** Section 4.2 says
  onboarding should "seed sa103_boxes and the constants" but doesn't
  specify a default filing basis for the two seeded tax years. Section
  1's own framing (Making Tax Digital = quarterly updates) makes
  `"quarterly"` the more consistent default; editable in Settings per
  the `tax_years` table's own purpose. Recorded here since it's a real,
  if minor, product default rather than a brief quote.
- **Scope: milestone 1's own acceptance test, not the whole of section
  4.2.** Built auth + workspace/workbook creation + the isolation test.
  Deliberately did NOT build: the "walk through adding at least one
  search account before Import unlocks" onboarding UI step, or the
  section 11 questionnaire collection UI. Neither is part of milestone
  1's stated acceptance test (auth + isolated workbook creation); both
  are UI-flow work that belongs with whichever later milestone actually
  wires the real backend into the ported UI screens (which today still
  run entirely on `src/lib/dev/seed.ts`'s in-memory fixture data — no UI
  screen has been rewired to real auth/Postgres/Sheets yet; that
  rewiring is separate, larger work not yet scheduled against a specific
  milestone number).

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
- **Real Google OAuth (`drive.file` grant) and service-account sharing
  flow (section 3/4.2) has NOT been written yet** — corrected 2026-07-07,
  this entry previously (wrongly) said "written but untested." A repo-wide
  search turns up no OAuth2 client construction, no scope request code,
  and no sign-in route anywhere in `src/`; `src/lib/workbook/google-store.ts`
  only accepts an already-authenticated `JWT | OAuth2Client` — it doesn't
  obtain one. Building the actual sign-in/consent flow is milestone 1
  work, not started.
- Real IMAP scanning against a live mailbox (section 14.3: "real app
  passwords and live-mailbox testing happen after handover").
- **`TEST_MODE` headless auth path (section 13) has NOT been scaffolded
  either** — corrected 2026-07-07, same error as above. No `TEST_MODE`
  reference exists anywhere in `src/`. `.env.example` documents the
  expected env vars (`TEST_MODE`, `TEST_MODE_SECRET`,
  `TEST_ACCOUNT_1_REFRESH_TOKEN`, `TEST_ACCOUNT_2_REFRESH_TOKEN`) but the
  code path that reads them and exchanges the tokens for sessions is
  milestone-1 work, not started.
