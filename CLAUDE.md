# My Fit Brain Assessments — project rules for Claude Code

My Fit Brain (MFB) is a unit of MeDa Partners Pvt Ltd. This repo is the MFB Assessments platform.
It replaces the earlier "Dr Neha Mehta Relationship & Intimacy Assessment Platform". That brand, its
design system (plum / magenta / gold, Playfair Display, Inter) and its copy are retired.
Dr. Neha Mehta now appears ONLY as an endorsement line.

This file is the single rulebook. `.agents/` and any other agent context must point here, not repeat or
contradict it. Task briefs live in `docs/tasks/` and are executed one at a time.

---

## Permanent rule: never delete data

Never delete database data and never write SQL that deletes, drops or truncates anything without asking the
owner first and getting a yes for that specific file. This protects **production**; on the staging database
(fake data only, see "Database rules") Claude may run anything. The one-time reset of Task 11 (file
`20261026000000_reset_question_bank.sql`) was allowed once and is over. Every SQL file that would remove
something must say so in plain words at its top. Verification SQL is `select` only.

---

## Standing rules for every step (owner, 2026-11-20)

- Build on the current `main` (production code). Never reuse `archive/fms-2026-11-20` or any old Task 12/13 work.
- Never commit directly on `main`: each step gets its own branch, started from the previous step's branch (or
  `main`). Nothing is merged into `main` or pushed unless the owner asks.
- Work on STAGING. Additive SQL only. Never delete data or write deleting SQL without the owner's explicit
  permission. After each step, name the SQL file(s) to paste into production once the owner has tested.
- Production stays untouched until the whole flow works (owner, 2026-11-20): each step's SQL files are collected
  in `docs/deploy/production-log.md` under "To paste later, in order". (The whole flow went live on 2026-11-21;
  new SQL files are collected there again, and the owner pastes them.)
- Make every screen responsive: phones, tablets and laptops (owner, 2026-11-20).
- Standing permission (owner, 2026-11-20): a CHECK rule / allowed-values list may be replaced by a WIDER one (new
  outcomes, events, statuses) when a step needs it, as long as no rows are removed or changed. Say so in the step's
  summary every time. Every other kind of deleting still needs the owner's explicit yes.
- Keep screens simple: plain words, one main button at a time, details collapsed.
- Build only what the current step asks. STOP after each step with: what changed, how to test it (with test
  logins), and any SQL.
- Words on screens: **Purchase**, **Purchase journey**, **Mark as call done**.

---

## Repository layout

```
MyFitBrain/
├─ CLAUDE.md                  this file
├─ README.md · SUPABASE_SETUP_GUIDE.md · skills-lock.json
├─ package.json               npm workspaces root: clients, admin, packages/* (ONE lockfile, here)
├─ .agents/                   points to CLAUDE.md only
├─ admin/                     Next.js app — staff portal
├─ clients/                   Next.js app — client portal
├─ packages/
│  └─ questionnaire/          @mfb/questionnaire — the one engine: light validation, flow, scoring, report,
│                             counsellor view, plain-language descriptions, the AI prompt constant
├─ brand/                     MFB Brand Kit v1 — MASTER files, never served directly
│  ├─ 01_Logo/{SVG,PNG,PDF}/  web (first choice) · raster fallback · print
│  ├─ fonts/                  Poppins (Regular/Medium/SemiBold/Bold), DM Sans (Regular/Medium/Bold) TTF
│  ├─ favicon.ico · favicon-64.png · apple-touch-icon-180.png · android-chrome-*.png · app-icon-1024.png
│  ├─ mfb-tokens.css · mfb-tokens.json · tailwind.mfb.js · MFB_Palette_Codes.txt
│  ├─ MFB_Brand_Guidelines_v1.pdf · MFB_Palette_Sheet.png
│  └─ MFB_Assessment_Report_Template_A4.pdf
├─ docs/
│  ├─ spec/                   MFB Assessments Developer Spec v1.1 (.docx) — product, flow, safety
│  ├─ questionnaires/         README.md (the JSON format and the system), ai-prompt.md (behind Copy AI prompt),
│  │                          intimacy.json · mind.json (starting drafts converted from the workbooks)
│  ├─ questionbank/           the two developer workbooks (.xlsx) and decisions.md — history only
│  ├─ deploy/                 vercel.md (two Vercel projects), new-supabase-project.md (exact SQL order),
│  │                          staging.md (staging DB + dashboard checklist), production-log.md (files on prod)
│  ├─ tasks/                  task briefs, findings and verify SQL per task
│  └─ rebrand-audit.md        produced by task 01
└─ supabase/
   ├─ migrations/             paste-ready SQL, one BEGIN … COMMIT per file (never edit an applied one)
   ├─ baseline/               schema-only export of production (no data), the starting point of staging
   ├─ go-live/                one-time go-live steps to paste on production (not migrations; staging never runs them)
   ├─ staging-migrate.ps1     applies new migrations / runs one SQL file on STAGING only
   ├─ staging-mcp-login.ps1   STAGING only: gives the analysis connector's read-only login a password (local dev)
   ├─ prod-readonly.ps1       OWNER ONLY: read-only production backup and check runs
   ├─ seed-staging.sql        fake staging data (staff logins, questionnaires, clients, purchases)
   └─ .env.db                 PROD_DB_URL, STAGING_DB_URL, STAGING_STAFF_PASSWORD — git-ignored, never print
```

### Brand files inside the apps

Next.js serves only each app's own `public/`. Each app keeps COPIES of what it needs:

| Copy in each app | From master |
|---|---|
| `<app>/public/brand/logo/*.svg` | `brand/01_Logo/SVG/` (only the files the app uses) |
| `<app>/public/` favicon.ico, apple-touch-icon-180.png, android-chrome-*.png | `brand/` |
| `<app>/app/fonts/*.ttf` | `brand/fonts/` |
| `<app>/styles/mfb-tokens.css` | `brand/mfb-tokens.css` |
| `admin/assets/report-pdf/*.png` (report PDF logos) | `brand/01_Logo/PNG/` (Endorsed, Horizontal, Founder seal, FullColour) |

Never edit a copy so it differs from the master. If a master changes, update both apps.

---

## Source of truth

| File | Wins on |
|---|---|
| `docs/spec/` Developer Spec v1.1 | Product, flow, safety, report layout |
| The published version's JSON in the database (`questionnaire_versions.definition`) | Every question, option, value, rule and report line |
| `docs/questionnaires/README.md` | The JSON format, the rules, how scoring works |
| `brand/MFB_Brand_Guidelines_v1.pdf` | Logo use, colour, type, voice, photography |
| `brand/MFB_Assessment_Report_Template_A4.pdf` | Report PDF layout |

Never invent questions, values or report text. If something is not covered, stop and ask rather than guess.

---

## Apps and domains

| Folder | Purpose | Domain | Dev port |
|---|---|---|---|
| `clients/` | OTP login, registration, test choice, payment, assessment, thank-you | `https://www.myfitbrain.app` | 3000 |
| `admin/` | Super admin, coordinators, counsellors | `https://admin.myfitbrain.app` | 3001 |

- The folder is `clients/`; it is served at `www.myfitbrain.app` (`myfitbrain.app` redirects to www).
- Both Vercel projects need `NEXT_PUBLIC_CLIENTS_URL=https://www.myfitbrain.app` and
  `NEXT_PUBLIC_ADMIN_URL=https://admin.myfitbrain.app` (`lib/site.ts`; production builds fall back to these).
- One Supabase project for both apps. No custom backend: logic runs in Next.js Server Actions / route
  handlers and Postgres functions.
- Stack: Next.js 16 (App Router, Turbopack), React 19, TypeScript 5, Tailwind v4, Supabase
  (`@supabase/ssr`, `@supabase/supabase-js`), lucide-react.
- Tailwind v4: tokens are mapped with `@theme` in `globals.css`. `brand/tailwind.mfb.js` is reference only;
  never add a JS Tailwind config.

---

## Products

- **MFB Intimacy Assessment** — code `IA`, report ID `MFB-IA-YYYY-NNNNN`
- **MFB Mind Assessment** — code `MA`, report ID `MFB-MA-YYYY-NNNNN`
- **On / Off** (Admin → Questionnaires, super admins only; `questionnaires.is_active`, migration
  `20261031000002_questionnaire_active.sql`): Off = nobody can buy it (the pay link says "not available right
  now", the order route refuses with PAUSED, Home hides it). Paid purchases can still be started and running
  assessments finished.
- Any new questionnaire = one row in `questionnaires` (code, names, report prefix; Admin → Questionnaires →
  New questionnaire) plus its JSON versions. No code change.
- Each costs ₹3,500 and includes the assessment and one consultation. No price anywhere except the payment
  step, the public /pricing page and the client's own payment receipt (completed screen: amount paid, date,
  method, Razorpay ID). The payment step and /pricing show ₹3,500 next to the regular price ₹7,000 struck
  through, with "Introductory price" (owner decision 2026-10-31; `REGULAR_PRICE_PAISE` is display only, never
  charged). Keep it only while ₹7,000 is the real regular price. The package offer card on Home (after the report
  presentation, step 6) is a payment step too and shows the package price, the advance and the amount to pay. /pricing
  also lists the Counselling package (price, advance, you pay; read from Admin → Settings) because the payment
  gateway wants every product published.
- "What you get" (payment step, Home cards, /pricing; `pay.features` in `clients/lib/i18n.ts`, EN + HI):
  the assessment, one consultation, report review and guidance with your counsellor, personalised action
  plan, follow-up support, educational resources and guidance. No "diagnostic" or "treatment" wording.
- Home: paid, not started shows a "Paid" pill, the paid date and Start; a test the client already paid for
  shows "already paid" instead of Buy now. No "Install app" button (the browser's own prompt still works).
- Display line under each name: "Designed by Dr. Neha Mehta".
- One person per assessment. A partner takes and pays for their own; reports are never linked.
- The report is for the care team only. The client never sees it in the app; the counsellor downloads the
  PDF from the admin and shares it on WhatsApp when the client asks. No sharing feature in the system.

## Questionnaires (Task 11 — the simple system)

**One JSON per version is the only format.** Spec: `docs/questionnaires/README.md`. The engine
`@mfb/questionnaire` holds the logic once; nothing in code belongs to one questionnaire.

- **Admin flow:** Questionnaires → **Copy AI prompt** → paste it into any AI together with the questions →
  the AI returns one JSON → **Import JSON** (creates the draft, or replaces the open draft) → the page shows
  the whole questionnaire in plain language (what opens what, values, counsellor notes, report lines) →
  **Publish** (the previous live version retires). No review step, no approval tick. **Copy JSON** gives a
  version back for editing. Super admins import and publish; counsellors read; coordinators have no access to Questionnaires (owner, 2026-11-20: menu, page guard and every action).
- **The JSON:** `title`, optional `subtitle` / `closing` / `disclaimer` / `ranges` / `plan`, and `sections` →
  `questions` → `options` (`id`, `text {en, hi}`, `value` number or `null`, optional counsellor `note`).
  Rules (`show_when`), the complete list: `question is / is_not / includes`, `section score_at_least /
  score_at_most`, `all`, `any`. An unanswered question or hidden section counts as false, never "unknown".
- **Scoring (fixed, in code):** higher value = more difficulty; each answer = % of its own question's value
  range; section score = average; fewer than half the shown questions with a value → "Not enough answers";
  range = first `up_to` ≥ score; main area = highest-scoring section; plan row = the main area's range.
- **Built in (code, never in the JSON):** a safety section at the end of every questionnaire — the crisis
  question (Yes → support screen with Tele-MANAS at once, `attempt_alerts` row, report shows a support
  message first and hides the plan and focus) and the home-safety question (Yes → alert). Texts EN + HI in
  `packages/questionnaire/src/defaults.ts`. The validator never relaxes this.
- **Validation is light.** Import is blocked only for invalid JSON, no questions, duplicate ids, a rule
  pointing to an id that does not exist (and a question without options). Everything else is a warning in
  plain English shown at the top of the page and never blocks: missing Hindi (English is used), missing
  report lines, no plan, a rule reading a later question (it counts as false), ranges not reaching 100
  (defaults used).
- **The AI prompt** lives once in `docs/questionnaires/ai-prompt.md`; `npm run prompt -w @mfb/questionnaire`
  regenerates the code constant and a test fails when they differ. The prompt never includes the safety
  questions, never asks for identity, and carries the copy rules below.
- **Versions:** `draft` → `live` → `retired`. One live and one draft per questionnaire. Published versions
  never change (trigger). Attempts pin the version they were paid on; publishing never touches a running
  assessment. Status changes only through the admin (`publish_questionnaire_version`).
- **Client details** (typed answers, owner-approved 2026-10-27): a per-questionnaire list of open questions
  asked after the safety questions, one per screen, answer required, up to 1,000 characters
  (`DETAIL_MAX_LENGTH`). No options, values, rules, scoring or report text. The list lives in
  `questionnaires.client_details`, **not** in a version: Admin → Questionnaires → Client details edits it at
  any time (super admins), and it applies at once, also to running assessments. Each answer
  is stored in `attempt_details` with a copy of the question as it was asked. The JSON may carry an optional
  `client_details` list; publishing a version that has one replaces the questionnaire's list, and Copy JSON
  includes the current list.
- Clients read questionnaire names and their own attempt rows; never definitions, answers or results (RLS).
- Registration already asks age, gender and relationship status; questionnaires never ask them again. Age
  under 18 is stopped at registration.

## Client flow

**Pay first, log in later.** Public pay link `/pay/<code>`, e.g. `/pay/IA` (phone only, ₹3,500; or the same page from
Home, phone fixed to the signed-in number) → success screen with the masked number → phone OTP login (number
filled in) → registration (name, gender, age, relationship status, city, state, email; under 18 →
AGE_STOP, no account; only the minimal `age_stops` record is kept, and the number's paid purchases are flagged
refund needed) → Home claims every paid,
unclaimed purchase of the verified number → **Start** creates the attempt and its report ID → one-line
consent → one question per screen, in the order of the JSON → built-in safety questions →
client details (typed, required; the questionnaire's current list) → submit ("nothing can be changed after this") → thank-you screen ("Your counsellor will go through your
results with you"). The client never sees a report in the app.

- Every answer is saved at once (`attempt_answers`); the server decides the next question from the stored
  answers and the pinned version. Changing a routing answer clears answers to questions that are no longer
  shown. Back reopens the previous visible question. Client details are saved at once too
  (`attempt_details`); Back from the first one returns to the last safety question.
- Single choice = cards; options with `value: null` ("Not applicable", "Unsure") = smaller secondary buttons;
  multiple choice = checkboxes with `max_choices`.
- The report is built once at submit, **always in English** (owner decision 2026-11-06; the client may answer
  in Hindi, `attempts.language` keeps that), and stored in `attempt_results.report` with the engine result.
  Never re-scored. The one rebuild: the PDF route turns a report stored in Hindi before that decision into
  English from the pinned version and the stored result (same scores, English texts; nothing is written).
- URLs and titles carry no test name: `/pay/<code>` (the questionnaire code, e.g. `/pay/IA`, any case; shown with
  Copy pay link in Admin → Questionnaires; title and link preview "My Fit Brain"), `/assessment/<uuid>`. The unused column
  `questionnaires.pay_code` is removed by `20261031000001_drop_pay_code.sql`.
- Client app shell: `components/PageChrome.tsx` = sticky header + bottom tab bar (`BottomNav`: Home `/`,
  Profile `/profile`). Payment and assessment screens hide the tab bar. Sign out lives on Profile. Home
  lists the client's assessments: paid, not started → Start; unfinished → Continue; completed → View
  details (thank-you + receipt).
- Public pages (no sign-in; skipped by `proxy.ts`): the pay links `/pay/*`, and the policy pages (required by
  Razorpay; English only; listed in `lib/legal.ts`): /pricing, /terms, /privacy, /refund-policy (no refunds, no cancellations), /contact. Business
  address, email and phone live in `lib/legal.ts`. The brand `Footer` links to all five. Update the pages when what
  we collect or who sees it changes.
- **Policy tick box** (owner, 2026-12-07; `components/PolicyConsent.tsx`, `consent` in `lib/i18n.ts`, EN + HI): one
  required box, links open in a new tab. Registration: "I have read and agree to the Terms & Conditions and Privacy
  Policy." Both payment screens (pay page, package offer card): "… Terms & Conditions, Privacy Policy and Refund
  Policy." The payment screens do NOT mention refunds; the Refund Policy page states it (assessment, package, part
  payments, UPI / bank transfer). The server refuses without it: `/api/payments/order` and `/api/package/order`
  answer `CONSENT_REQUIRED` unless `agreed: true`; `completeRegistration()` returns `terms` (after the under-18 stop,
  which needs no tick). **Nothing about the tick is stored** (owner: the box is the gate). Manual payments by staff
  have no tick.
- **Policy pages never mention a refund for under-18 clients** (owner, 2026-12-07; the team handles it inside the
  system). Privacy says the minimal under-18 record is kept "for our records". The under-18 rules are to be decided
  later.
- Prefer canonical Tailwind classes (`min-h-11`, not `min-h-[44px]`); keep arbitrary values only for sizes
  off the 4px scale (font sizes, `calc()`, safe-area).

### Attempts and payments

- Tables (migration `20261026000001_questionnaires.sql`, checks `docs/tasks/11-verify.sql`): `questionnaires`,
  `questionnaire_versions`, `attempts` (pinned `version_id`, status paid / in_progress / completed,
  `language`, `report_id`), `attempt_answers` (`option_ids text[]`), `attempt_results` (result + report,
  written once), `attempt_alerts` (crisis / home_safety, one per attempt and kind). `report_counters` is the
  gap-free report-number table (kept from before). Migration `20261027000000_client_details.sql` (checks
  `docs/tasks/12-client-details-verify.sql`) adds `questionnaires.client_details` and `attempt_details`
  (typed answer + question as asked; locked once completed; RLS `can_view_reports()`). Every new table has RLS; all writes go through the
  server (service role) in `clients/lib/assessment/` and `admin/lib/services/`.
- Completed attempts and results are frozen by triggers; assessments and payments are never deleted.
- Payments: Razorpay Standard Checkout (`clients/lib/payments/`, migration `20261020000000_payments.sql`).
  The server creates the order for the fixed price (`ASSESSMENT_PRICE_PAISE`), the browser only opens the
  checkout, and the server marks a payment paid only after checking the checkout signature and fetching
  the payment from Razorpay (order, amount, currency, status; authorized payments are captured). The
  signed webhook (`/api/payments/webhook`: payment.captured, order.paid, payment.failed) does the same
  when the browser never returns. Order and verify need no sign-in.
- A purchase whose number already belongs to a registered client (signed in before) is linked to that client
  when the order is created (`clientByPhone`); otherwise at the first Home load with that verified number.
  Home also asks Razorpay about the number's "not completed" orders of the last 48 hours
  (`recoverOpenPayments`) and marks paid any that were paid there but never confirmed here.
- A payment row is a **purchase owned by a phone** (migration `20261031000000_pay_first.sql`, checks
  `docs/tasks/13-pay-first-verify.sql`): `phone` (E.164), `client_id` + `claimed_at` empty until someone
  logs in with that verified number (claimed on every Home load), `refund_status` needed → refunded,
  `ip_hash` (keyed hash, rate limit only: 5 orders per phone and 20 per IP per hour). Owner (phone, client)
  may change only before Start (trigger). One purchase → one attempt, created on **Start** only through
  `public.create_paid_attempt()` (per-payment advisory lock; the report number and the insert in one
  transaction, so report IDs have no gaps even on a double tap). Never call `next_report_id()` separately
  from the insert.
- Admin → Payments (`/payments`): super admins and coordinators only (nav, page guard and RLS
  `can_view_payments()`); counsellors never see payments. Each row shows two pills, Payment (Paid / Not
  paid / Payment failed / Refund needed / Refunded) and Assessment (Not logged in / Not started / In progress
  / Completed). The filters: Paid (all money received, not refunded; matches the Received card), then calling
  lists, one stage per purchase (`paymentStage`): Paid, not logged in · Logged in, not started · In progress
  · Completed · Payment not made ("Paid on a later try" when the number paid for the same test afterwards) ·
  Refund needed · Refunded. Rows not linked to a client show the name of the client registered with that
  number, if any. A paid purchase that is not started can be moved to another number (logged in
  `payment_moves`) or marked refunded (after refunding in the Razorpay dashboard).
- **The Payments page, for the accounts and calling teams** (owner, 2026-12-11; admin app only, no SQL):
  - **Three lists** at the top (`PaymentKindSwitch`): **All · Assessment payments · Package payments**
    (`/payments`, `?type=assessment`, `?type=package`; the old `/payments/packages` redirects; an old link to an
    assessment list such as `?status=not_logged_in` still opens it). The two kinds stay in their own tables
    (`payments`, `package_payments`), each read by its own service under the staff member's rights
    (`listPayments`, `listPackagePayments`); the All list joins them in the app, newest first
    (`lib/services/payment-entries.ts`, `PaymentEntry`). Never a SQL union, never package logic in `payments`.
  - **Money cards** for the list on screen, all time whatever the filters: All = Received · Assessment payments ·
    Package payments · Manual payments; Assessment = Received and the three calling lists (as before); Package =
    Received · Razorpay · Manual · Payment not made (`paymentSummary()`, `packagePaymentSummary()`). Received =
    paid and not refunded, in both kinds. The list's heading says what the list on screen received, every page of
    it: "22 payments · ₹77,000 received".
  - **One light row** above the list (`PaymentFilterBar`): the search box and a **Filters** button with the number
    in use. The button opens a side sheet: **Status** (with counts), **Method** (All · Razorpay · Manual · UPI ·
    Bank transfer · Other), **Date** (All time · Today · Last 7 days · Last 30 days · This month · Pick dates),
    then Show payments / Clear all. Filters in use show as chips with their own remove. **Statuses per list**
    (`statusesFor()`): the assessment stages (Paid, not logged in · Logged in, not started · In progress ·
    Completed) exist only in Assessment payments; Package has Paid · Payment not made · Refund needed · Refunded;
    All has those plus Cancelled. Changing the list keeps the search, method and dates.
  - **Dates** are read on one date everywhere: the date paid, else the date tried (a ready period and picked
    dates alike; `dateBounds()`, `dateRangeFilter()`). Picked dates win over a period.
  - **One table** for all three (`PaymentsTable`): Date · Client · Assessment / Package / Payment for · Amount ·
    Method · Reference ID · Proof · Status. It never scrolls sideways (the page column is at most about 1,120px:
    Reference ID and Proof join when there is room; cards below that). A row opens its side sheet: the assessment
    payment's (with Move / Mark refunded / Cancel), or the package payment's (read only: client, coordinator,
    package, Open purchase, method, reference, proof, recorded by, accounts check). Sheets share
    `components/payments/sheet-parts.tsx`.
  - **Export to Excel** downloads the list on screen (list, search and filters; the dialog says which and how many
    rows), built on request (`/payments/export`, `admin/lib/xlsx.ts`, no library, nothing stored): the assessment
    columns as before, package columns for Package payments, the shared columns with a Type column for All.
  - All the rules of lists, filters and addresses are pure and tested: `admin/lib/payment-filters.ts`,
    `admin/test/payment-filters.test.ts`.
- Google Sheets feed (read only): `GET /api/integrations/google-sheets/payments` in the admin app returns
  purchase_id (the payments row id, the sheet's key), payment_time (paid, else tried; India time), test code,
  status, payment, assessment, name, mobile (the same values as the Excel export, both use
  `lib/payment-fields.ts`) and last_update, newest payment first. An unpaid try followed by a later try for
  the same number and test is left out and listed in `removed` (`lib/integrations/sheets-rows.ts`). `Authorization: Bearer` + `GOOGLE_SHEETS_SYNC_TOKEN` (64 characters, server env
  only, checked timing-safe before any read; unset → 401 for all). Optional `from` (inclusive) / `to`
  (exclusive), ISO 8601 with a zone: purchases whose payment, assessment or client (`updated_at`) or
  under-18 record (`last_at`) changed in the window (`readPaymentsForSync`). Over 20,000 rows → 422.
- **Offline payments** (UPI to our number, bank transfer, other; no cash; migration
  `20261103000000_offline_payments.sql`, checks `docs/tasks/18-offline-payments-verify.sql`): super admins and
  coordinators press **Add manual payment** on a client's profile (staff see "manual payment" and
  "Reference ID" everywhere; code and database keep `offline`) (live, switched-on questionnaire; the fixed price,
  read-only; method; date paid; reference required; proof JPG/PNG/WebP/PDF ≤ 4 MB required, type checked from the
  bytes; optional note). The proof is uploaded to Google Drive FIRST; if that fails nothing is saved. Then a paid row
  in `payments` (`provider = 'offline'`, `reference`, `recorded_by`, `proof_file_id`, `proof_url`, order and payment ID
  `offline_<id>`), linked to the client, so Home shows Start at once. A reference already used is a warning, never a
  block. **Cancel payment** (offline, paid, not started; reason required): status `cancelled`, the row stays with
  who / when / why. Razorpay payments keep Mark refunded. The Payments list shows both, with method (Razorpay / UPI
  / Bank transfer / Other), reference, proof link and recorded by; manual payments carry a solid teal **Manual**
  pill. Filters for method (Razorpay, Manual = every manual payment, UPI, Bank transfer, Other) and a date range
  (date paid, else created); the Excel export follows them (now in the Filters sheet, see "The Payments page").
- **Google Drive** (proofs; all Google code in `admin/lib/google/drive.ts`, `uploadProof(file, paymentId)`): a
  **service account** (no OAuth, nothing stored in the database), scope `drive`, `supportsAllDrives`, uploads into
  `GOOGLE_DRIVE_FOLDER_ID` (a Shared Drive where the service account is Content manager). File name = payment ID +
  date, never the client's name. Env (admin, server only): `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`
  (literal \n become newlines), `GOOGLE_DRIVE_FOLDER_ID`. Missing env → "Proof storage is not set up. Ask a super
  admin."; failed upload → "Proof could not be uploaded. Please try again."; Google's real error is logged on the
  server only. No Google settings page; coordinators see nothing about Google.
- Report IDs identify assessments; they are **not** GST invoice numbers (open: a gap-free invoice series per
  financial year, April–March, for paid payments only). Checkout name/description: "My Fit Brain" / "MFB
  Assessment" only. Keys: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (server-side
  env only). No stub or test switch exists in code.
- Auth in the clients app uses `supabase.auth.getClaims()` (`proxy.ts` → `lib/supabase/middleware.ts`, and
  `lib/auth.ts` `getAuthUser()`), which verifies the token locally with asymmetric JWT signing keys.

### Purchases and the purchase journey (step 1, owner 2026-11-20)

- Migrations `20261120100000_purchases.sql` then `20261120110000_payment_attempts.sql`; checks
  `docs/tasks/21-purchases-verify.sql` and `docs/tasks/21b-payment-attempts-verify.sql`; behaviour test
  `supabase/staging/staging-test-purchases.sql` (rolled back). The `payments` table is not changed.
- One table `purchases` holds **purchases** (Paid / Refunded / Cancelled) and **payment attempts** (`not_paid`: tried
  on the pay page, not paid; never called a purchase). One open attempt per phone and assessment: every new payment
  of that phone and assessment, paid or not, Razorpay or manual, joins it; when one is paid the attempt becomes the
  purchase (same row, same coordinator). Without an open attempt a payment starts its own row. One paid payment per
  purchase: a second paid payment is kept as "Refund needed" while the purchase is open, else becomes its own purchase
  (see "Repeat tries and payments"). An older attempt replaced by a later row is closed
  (`closed_at`) and never shown. `payment_attempts` (view, caller's rights) lists attempts with first / last try and
  `last_try_status` (failed / not_completed) for the Payment call of step 2 (30 min after a try still unpaid, at once
  when failed). `purchase_payments` links payments and keeps "Accounts check: pending" for manual payments; the
  screen shows "Verified by coordinator" (who recorded it).
- **Purchase journey** (`purchase_stages`): Payment → Assessment → Presentation booking → Report presentation → Package
  call, each with planned time, actual time and status (waiting / open / done). Payment and Assessment actual times
  come from real data by triggers on `payments` and `attempts` (never block a payment or a submit). Planned times
  (owner 2026-11-20, filled as the calls are created in later steps): Assessment = paid + 2 working hours
  (Assessment call due); Presentation booking = assessment completed + 2 working hours (Booking call due); Report
  presentation = the booked slot; Package call = presentation done + 2 working hours. Actual: assessment completed,
  booked, counsellor marks done, coordinator marks done.
- **Coordinator per client** (phone, `client_coordinators`): new phone → round robin among active coordinators
  (`coordinator_round_robin`), also for an unpaid try; returning phone → same coordinator. Admin → Team (`/team`; the old `/coordinators` redirects there) shows each
  coordinator's clients; **Move clients** moves all of them, with their purchases and attempts, to another active
  coordinator (`move_coordinator_clients`, logged in `coordinator_client_moves`). **Make inactive** is refused while
  a coordinator still has clients: "Move their clients first." (service and trigger `profiles_keep_clients`). The
  round robin for a phone whose coordinator is inactive stays only as a safety fallback.
- `add_working_hours(at, hours)`: Mon–Sat 9:00–18:00 India time, Sunday off (Fri 17:30 + 2 h = Sat 10:30).

### Repeat tries and payments (owner, 2026-11-23)

- Migration `20261123000000_repeat_payments.sql`, checks `docs/tasks/34-repeat-payments-verify.sql`, behaviour test
  `supabase/staging/staging-test-repeat-payments.sql` (rolled back). Wider allowed values (standing permission):
  `purchases.closed_reason`, `calls.outcome`, `call_logs.event` + `not_needed`.
- Same phone + same assessment, decided by the **latest row** (`purchase_latest()`; rows closed as replaced / not needed
  are left out). **Open purchase** (`purchase_is_open()`, `purchase_open_for()`) = the latest row is Paid and its journey
  still runs: no package paid for it, no Assessment / Booking / Package call closed as Not interested, not refunded or
  cancelled (owner, 2026-11-23; `20261123300000_purchase_finished.sql`, checks `docs/tasks/35-purchase-finished-verify.sql`,
  behaviour test `supabase/staging/staging-test-purchase-finished.sql`). A finished purchase stays as it is (its other
  calls and the package offer are untouched); a new try or payment from that number starts a new purchase.
  1. Latest row unpaid → a new try or payment joins that row (as before).
  2. Latest row OPEN → no second payment. The pay page (signed in or public link) asks the database on the server before
     any Razorpay order (`pay_page_try_blocked()`): public link → the neutral "Please log in with this number to
     continue." with Log in, the same for every blocked number (privacy: the public link never confirms that a number
     bought anything; the API answer is `kind: 'login'`); signed in → Home, which shows the real status. The try is only a history line on the open purchase
     (`purchase_blocked_tries`; journey "Tried again – blocked, already paid <date>"); no row, no Payment call. Blocked
     tries count towards the order rate limit. The manual payment form refuses ("This client already has an open
     purchase for this assessment.", before the proof upload); Move to another number refuses a number with an open
     purchase. Home shows "already paid" instead of Buy now. **Safety net only:** a payment that still arrives paid (two
     tabs at once) stays on the open purchase (`purchase_payments.extra_paid_at`), `refund_status = 'needed'`, no second
     journey; the purchase always speaks with its first payment (`purchase_refresh`). Moved to another number, an extra
     payment gets its own row.
  3. Latest row FINISHED → a new try starts a new row with a normal Payment call; a payment starts a new journey
     (retakes).
- Unpaid rows made before this rule while the phone already had an open purchase were fixed once: tries moved onto the
  open purchase as history, the extra row and its open Payment call closed "Not needed – client already paid on <date>".
- No "Close purchase" and no nurture features (owner, 2026-11-23: built on staging, then removed before production).
- Manual payments have no refund feature: a manual "Refund needed" (safety net) is handled outside the system
  (owner, 2026-11-23).
- Packages: unchanged.
- Admin → **Purchases** (`/purchases`, super admins all, coordinators only their own clients' rows; RLS
  `purchases_select`). Tabs **Unpaid** (open attempts and those closed as Not interested: tried, client,
  assessment, tries, status, call, coordinator) · **Paid** (date, client, assessment, amount, status, stage now,
  call, coordinator) · **All**. Each row shows its open call and due time. Coordinators open on Unpaid when they
  have any, else Paid; super admins on All. A row opens a right-side panel (`?open=<id>`, full width on phones):
  a short top (client, phone, assessment, amount, status, coordinator), then ONE **purchase journey** of our team's
  five tasks in fixed order: 1. Payment call · 2. Assessment call · 3. Booking call · 4. Report presentation
  (counsellor) · 5. Package call. Each task: who, Planned (due / slot) and Actual, late in coral-deep, status done
  ✓ · open ● · upcoming ○ (greyed) · not interested ✕ · **not needed** (struck through, "Not needed – client <did X>
  at <time>": the call closed by itself with no call attempt, or was never made). Nested under each task, in time
  order: every call attempt (choice, reason, full note, who, follow-up) and the client's steps (tries and payment;
  assessment started / completed; presentation booked; marked done; package paid); open task expanded, others
  collapsed. The task's buttons (Mark as call done, Copy pay link, Book presentation, Report presentation done,
  Cancel booking, Add package payment) sit on its row. Built by `buildJourney()` (`admin/lib/journey.ts`, tests
  `admin/test/journey.test.ts`), shown by `components/purchases/JourneyView.tsx`. Payments (assessment and package,
  with proof links) collapsed below. No separate Call history section. Cards below wide screens (xl), a table on
  wide screens.
- **Purchases on a client's page** (owner, 2026-12-11; `/clients/<id>`, `components/purchases/ClientPurchases.tsx`;
  no SQL): a **Purchases** section above Assessments, for super admins and coordinators (`canViewPurchases()`;
  counsellors do not get the section). Each assessment row of that client, newest first (purchases, open tries and
  tries closed as Not interested, like the All tab; linked to the client, or not linked yet and made with the client's
  number: `listClientPurchases()`, `clientRowsFilter()`): assessment, amount, paid date, "Now: <stage>", presentation
  and package lines, coordinator, open call, status pill. A row opens the SAME right-side panel as Purchases
  (`PanelLink` + `PanelHost`, `loadPurchasePanelAction('clients', id)`, `?open=<id>`); a save inside it renders the
  client's page again. Right under its assessment row, super admins see the started **Package** (name, sessions,
  amount, paid so far, started; "Started" / "Fully paid"), which opens in CRM (`listPackagePurchases(client)`). The
  database decides as everywhere: a coordinator gets rows only for their own clients ("No purchases to show. You see
  the purchases of your own clients.") and never a Package row. The row pieces shared with the Purchases page live in
  `components/purchases/row-parts.tsx` (`stageText`, `rowTime`, `triesText`, `PresentationLine`, `CallDue`).
- **Client records** (`/clients`, owner, 2026-12-11): no View column; the whole row opens the client (the name is the
  link and covers the row, as on Purchases); location, email and "Added by" wrap, so the table never scrolls sideways.
  The client's page has no "New client" button (Create client is on the list); its only action is Add manual payment.

### Calls and My tasks (step 2, owner 2026-11-20)

- Migrations `20261120120000_calls.sql` then `20261120130000_calls_go_live.sql` (same session, at go-live); checks
  `docs/tasks/23-calls-go-live-verify.sql` (replaces 22); behaviour test `supabase/staging/staging-test-calls.sql`
  (rolled back). Tables `calls` (one per row of purchases and kind, status open / closed, outcome, `closed_note`
  when a rule closed it) and `call_logs` (call history; never changed or removed, trigger); `call_settings` holds
  `go_live_at` (one row). RLS: whoever sees the purchase sees its calls. The outcome and event lists are CHECK
  rules; widening one is covered by the standing permission (say so in the summary). Cleanup
  `20261121000000_calls_cleanup.sql`: outcome `before_go_live` (calls closed by the go-live rule), event `reopened`.
- **Payment call** (on an unpaid attempt): starts 30 minutes after the first try if still unpaid, or at once when a
  payment actually failed; due 2 working hours after it starts. **No call ever starts before go-live** (trigger
  `calls_start_at_go_live`, `20261122000000_payment_calls_go_live.sql`, checks `docs/tasks/33-payment-calls-go-live-verify.sql`):
  a try in the 7 days before go-live gets its Payment call at go-live, due 2 working hours later. One per attempt; a new try adds a history line.
  Closes by itself when the attempt becomes a Paid purchase. **Reopens** (owner, 2026-11-20) when a try after it
  closed (Done or Not interested) fails, or is still unpaid 30 minutes later: due 2 working hours after that, history
  line "Tried again – failed, <time>" (event `try_failed`) and "Payment call reopened" (event `reopened`); a new try also joins and reopens an attempt closed as Not
  interested.
- **Assessment call** (on a Paid purchase): starts at the paid time, due 2 working hours after payment; closes by
  itself when the assessment is completed (stays open while only started); not made when already completed.
  Journey: Assessment planned = its first due time, actual = completed time. **Go-live rule** (owner, 2026-11-20):
  paid in the 7 days before go-live → starts at go-live, due 2 working hours later (not late); paid earlier → no
  automatic call (closed with the note "Paid more than 7 days before go-live: no automatic call."), it stays under
  Paid as "Assessment not started" for Admin to decide; calls already worked before go-live keep their times.
- The Unpaid side panel has **Copy pay link** (`<clients URL>/pay/<code>`) for Payment calls; Paid rows show
  "Assessment not started" / "Assessment started" while at the Assessment stage.
- **Add assessment payment** (owner, 2026-11-23): on every Payment call row in My tasks and in the side panel of an
  unpaid row (next to Copy pay link), like Add package payment. The same form and rules as "Add manual payment"
  (`OfflinePaymentDialog` with `purchase`; method, date, reference, proof to Google Drive FIRST, fixed price), but the
  assessment and the number are the row's (`recordAssessmentPayment()` in `lib/services/offline-payments.ts`; the row is
  read under RLS, so coordinators only for their own clients). The number need not be registered: the payment is then
  claimed at the first login, like a pay-link payment. The database joins it to that unpaid row, which turns Paid (its
  Payment call closes as paid). No SQL.
- Calls are made and closed by the payment and assessment triggers (`calls_sync_purchase`) and by `calls_sync()`,
  which the admin runs when My tasks or Purchases opens (the 30-minute rule; no scheduler). Start and due times
  always come from the events, never from when the sync ran.
- **Mark as call done** (`call_mark()`, service role; `lib/services/calls.ts` checks the role and reads the call
  under RLS first). The SAME choices on every call, Payment, Assessment, Booking and Package (owner, 2026-11-23;
  `20261123400000_call_choices.sql`, checks `docs/tasks/36-call-choices-verify.sql`, behaviour test
  `supabase/staging/staging-test-call-choices.sql`): **Talked to client** (`talked`) · **Not picked / Call later**
  (`not_picked`), both with a follow-up date and time within 2 working days (18 working hours; the call stays open
  with that due time; quick buttons **In 2 hours** (working hours, the default) · **Tomorrow** (next working day,
  same time; Monday after a Saturday) · **Pick date & time**; `followUpIn2Hours` / `followUpTomorrow` in
  `admin/lib/calls.ts`, rounded up to the quarter hour) · **Not interested** (only after at least 2 calls, else "At
  least 2 calls are needed first."; reason Too costly / Not now / Wrong number / Other). A note (up to 2,000
  characters) on every choice. **No Done**: a call closes only by itself when the client does the step (paid ·
  assessment completed · presentation booked · package paid) or with Not interested (refunded / cancelled and the
  go-live rules close calls as before). Older history keeps Done / Call later / Client agreed – will pay with their old
  words. Not interested on a Payment call closes the attempt (`purchases.closed_reason = 'not_interested'`); it
  stays under Unpaid with that status. Not interested on an Assessment, Booking or Package call finishes the purchase
  (see "Repeat tries and payments").
- Admin → **My tasks** (`/tasks`, coordinators their own clients, super admins all): ONE list in due-time order,
  late ones first; no sections (owner, 2026-11-20). Filters at the top: **All · Late only · Upcoming** (with
  counts; `?show=late|upcoming`), plus a coordinator filter for super admins. Row = call name, client name or
  phone, assessment, one context line ("2 tries, last 4:19 pm" / "Paid 19 Nov · assessment not started"), due
  time ("Today, 4:19 pm" / "Tomorrow, …"; coral-deep "Late · was due …"), button Mark as call done. A row opens
  the same right-side panel as Purchases.
- Working hours exist twice and must match: SQL `add_working_hours` and `addWorkingHours` in `admin/lib/calls.ts`
  (tests `admin/test/calls.test.ts` use the same cases as the verify file).

### Counsellor availability (step 3, owner 2026-11-20)

- Migration `20261121000001_counsellor_availability.sql`, checks `docs/tasks/24-availability-verify.sql`, behaviour
  test `supabase/staging/staging-test-availability.sql` (rolled back). Super admins only: page, reads (RLS
  `is_super_admin()`), writes (`availability_add` / `availability_remove`, service role, which check the role again).
  Counsellors and coordinators cannot see or change availability.
- **Default, stored once** in `availability_settings` (one row; a Settings screen can change it later, nothing is
  hard-coded in screens): 30-minute slots, Monday–Saturday (`work_days` = ISO weekdays), 9:00–18:00, no gap, lunch
  13:00–13:30 → 17 slots a day (9:00 … 12:30, 13:30 … 17:30). Sunday off. Times are India time.
- **Changes** (`availability_changes`, per counsellor and date): Mark off (whole day, or a time range; optional
  reason) or custom slots (a time range that is a whole number of slots, split into slots; e.g. Sunday 10:00–12:00,
  18:00–18:30). Today or later only. Undo sets `removed_at / removed_by_name` (refused when any of its slots is
  booked); the row stays, so the history (who added, who undid, when) is complete. Never deleted or rewritten
  (trigger).
- `counsellor_slots(counsellor, from, to)` is the ONE place that turns the default and the changes into slots with
  Free / Booked / Off (a default slot wins over a custom one at the same time; Booked wins over Off). Booking must use
  it. `availability_booked()` reads the active presentation bookings (step 4).
- Admin → **Counsellor availability** (`/availability?c=<counsellor>&m=<YYYY-MM>&d=<date>`): pick a counsellor →
  month view (Monday first) with free / booked / off per date → a date opens a right-side panel: that day's slots
  (a booked slot shows the client's name), Mark off and Add custom slots (past dates read only), the active changes
  with Undo, the history (collapsed).

### Booking call and Book presentation (step 4, owner 2026-11-21)

- Migration `20261121100000_presentation_booking.sql`, checks `docs/tasks/25-booking-verify.sql`, behaviour test
  `supabase/staging/staging-test-booking.sql` (rolled back). Wider allowed values (standing permission):
  `calls.kind` + `booking`, `calls.outcome` + `booked`, `call_logs.event` + `presentation_booked`,
  `booking_cancelled`.
- **Booking call** (on a Paid purchase): starts when the assessment is completed, due 2 working hours later; same
  Mark as call done rules. Journey: Presentation booking planned = its first due time. Same go-live rule as the
  Assessment call (completed more than 7 days before go-live → no automatic call; in the 7 days before → starts at
  go-live). Closed (outcome `booked`) when a presentation is booked; ended when the purchase is refunded/cancelled.
- **Book presentation** (button on the Booking call's My tasks row and in the side panel; also in the panel of a
  paid, completed, unbooked purchase whose Booking call is closed): one dialog with the FREE future slots of all
  active counsellors in the **next 3 working days only** (owner, 2026-11-21; `booking_last_day()`: today counts when
  it is a working day, working days = `availability_settings.work_days`; migration
  `20261121500000_booking_three_working_days.sql`, checks `docs/tasks/29-booking-window-verify.sql`;
  `free_presentation_slots()` never lists a later slot and `presentation_book()` refuses one, for every role), by date
  then counsellor; the first 2 dates with free slots are "Preferred", the third selectable without a reason → confirm
  (client, assessment, counsellor, date and time) → `presentation_book()`.
- `presentation_bookings` (counsellor, date, slot, booked by / at; cancel who / when / why). The DATABASE refuses a
  double booking: unique (counsellor, date, start) and unique (purchase) among active bookings, plus a per-counsellor-
  day lock. Coordinators book only for their own clients, super admins for anyone. Never deleted (trigger).
- On booking: the slot is Booked for everyone; Presentation booking actual = booked at; Report presentation planned
  = the slot; the Booking call closes with "Presentation booked: <counsellor>, <date time>". Purchases (Paid tab)
  and the side panel show the presentation.
- **Cancel booking**: super admins only, reason required (3–300). Frees the slot, journey back to Presentation
  booking, Booking call reopens (due 2 working hours) with a "Booking cancelled" history line. No no-show or meeting
  link.
- **Reschedule presentation** (owner, 2026-12-04; migration `20261204000000_presentation_reschedule.sql`, checks
  `docs/tasks/46-presentation-reschedule-verify.sql`, behaviour test
  `supabase/staging/staging-test-presentation-reschedule.sql`, rolled back): the client's **coordinator** (own clients)
  and **super admins**; **never a counsellor** (nor CRM or PC). A booked presentation not marked done (also after its
  time has passed) moves to another FREE slot of any active counsellor in the same window as booking (next 3 working
  days), with a required reason (3–300). `presentation_reschedule()` (service role; the service reads the booking under
  RLS first) changes the same booking row (who booked it and when stay; the keep-trigger allows it only inside the
  function, marker `mfb.presentation_move`) and keeps every move in `presentation_booking_moves` (from, to, why, who,
  when, names as they were; never changed or removed; RLS = whoever sees the booking). The old slot is free at once;
  Report presentation planned = the new slot; the Booking call is not touched; a new counsellor gets access to the
  client, the first keeps it. Button **Reschedule** (`BookPresentationButton` with `reschedule`: the same slot picker,
  "Now:" line, confirm with Now / New and "Why reschedule?") on task 4 of the purchase side panel (Purchases, My tasks)
  and on the super admins' "Presentations not marked done" rows. Journey: "Presentation booked" keeps the slot first
  booked; each reschedule is a "Rescheduled" line under Report presentation (from → to, reason, who).

### Report presentation done and the Package call (step 5, owner 2026-11-21)

- Migration `20261121200000_presentation_done.sql`, checks `docs/tasks/26-presentation-done-verify.sql`, behaviour
  test `supabase/staging/staging-test-presentation.sql`, end-to-end journey `supabase/staging/staging-e2e-journey.sql`
  (both rolled back). Wider allowed values (standing permission): `calls.kind` + `package`.
- Admin → **My presentations** (`/presentations`): counsellors see only their own booked presentations, super admins
  all with a counsellor filter. Upcoming and Past: date and time, client, assessment, coordinator; **Open report**
  links to `/attempts/<id>` (report access unchanged: super admins and counsellors). Reads run on the service role
  after the role check, filtered to the counsellor (`lib/services/presentations.ts`).
- **Report presentation done** (`presentation_mark_done()`, confirm dialog): the booked counsellor from the slot's
  start onwards (not before), super admins at any time; once. Saves when and who on the booking; journey Report
  presentation actual = marked time; creates the **Package call** for the client's coordinator, due 2 working hours
  later; journey Package call planned = that due time. A presentation marked done can no longer be cancelled.
- **Package call**: same Mark as call done rules as every call (since 2026-11-23). Context line
  "Presentation done <date> by <counsellor>". (Step 5 closed it with Done = "Client agreed"; older rows may still
  hold outcome `done`, shown as "Client agreed".)
- My tasks (super admins): extra filter **Presentations not marked done** (slot time passed, not marked), each with
  the button. Purchases (Paid tab) and the side panel show "Presentation done <date>" and the Package call status;
  super admins can also mark done (or cancel the booking) from the panel.

### Package offer and package payment (step 6, owner 2026-11-21)

- Migration `20261121300000_packages.sql`, checks `docs/tasks/27-packages-verify.sql`, behaviour test
  `supabase/staging/staging-test-packages.sql`; the full journey `staging-e2e-journey.sql` now ends with the paid
  package. Wider allowed values (standing permission): `purchases.kind` + `package`, `calls.outcome` +
  `package_paid`, `call_logs.choice` + `agreed` (with a follow-up), four `package_*` events.
- **The ₹3,500 assessment payments are not touched**: package payments live in their own table `package_payments`
  with their own functions, routes and store (`clients/lib/package/`). Never add package logic to `payments`.
- **Package settings** (`packages`, one active row; Admin → Settings, super admins): name, sessions (8), frequency
  text ("1 session every week"), price (₹35,000). Never hard-coded. Every payment keeps a copy of the package as it
  was offered.
- **Amount** = package price − the amount paid for that assessment purchase (₹35,000 − ₹3,500 = ₹31,500), always
  calculated in the database (`package_balance()`, `package_offer()`); no expiry. The client app's offer is the full
  amount only and exists once the report presentation is marked done, until anything is paid for the package (the
  team can collect it in parts: see "Package part payments, handover to CRM and the CRM role").
- **Client app**: Home shows the offer card ("Your report presentation is done · A plan made for you · 8 sessions ·
  1 session every week", package price, already paid (advance), you pay now, Pay) and, once paid, "Payment received.
  Our team will contact you to schedule your sessions." EN + HI (`pkg` in `clients/lib/i18n.ts`). This card is a
  payment step, so it shows prices. `/api/package/order` and `/api/package/verify` (signed-in client, own offer,
  server amount, signature check, payment fetched from Razorpay); the one webhook URL serves both payment kinds
  (`PaymentDeps.otherOrder`); Home recovers a payment the browser never confirmed. Checkout name and description:
  "My Fit Brain" only. Up to 5 orders an hour per offer.
- **Paid** (Razorpay or manual) → `package_settle()` counts the payment. Until 2026-11-24: one full payment made the
  purchase of kind `package` and closed the Package call (outcome `package_paid`; older rows keep it). Now: see
  "Package part payments, handover to CRM and the CRM role" (the Package purchase is made when paid in total reaches the
  start amount; the call closes as `package_started`). One Package purchase per assessment purchase (unique index).
- **Failed or abandoned try**: failed at once, or still not completed after 30 minutes (`calls_sync()` →
  `package_calls_sync()`): a history line on the Package call, and a closed call (Not interested) reopens, due
  2 working hours later.
- **Add package payment** (button on the Package call's My tasks row and in the purchase's side panel; coordinators
  for their own clients, super admins): the same form and rules as the manual assessment payment
  (`admin/lib/services/packages.ts`, `PackagePaymentDialog`): the amount (a part is allowed since 2026-11-24), method,
  date, reference, proof to the SAME Google Drive folder first, then `package_payment_add()`; "Verified by
  coordinator", "Accounts check: Pending". No cancel for package payments yet.
- **Package call choices**: the same as every call since 2026-11-23 (Talked to client · Not picked / Call later ·
  Not interested). Until then: Client agreed – will pay (`agreed`), Call later / Not picked, Not interested; those
  older lines stay in the history.
- **Where it shows**: Package purchases are NOT in the coordinators' Purchases tabs (assessment rows only, `kind =
  'assessment'` in every list); super admins have the type **Package** in Purchases. Payments has the list
  **Package payments** (`/payments?type=package`, see "The Payments page"; super admins all, a coordinator their
  own clients by RLS, counsellors none). The assessment purchase's side panel shows "Package paid ₹31,500 on <date>
  (<method>)".
- Staging end-to-end: `supabase/staging/staging-e2e-package-setup.sql` makes two fake clients at the offer stage;
  `admin/test/staging-e2e-package-manual.test.ts` (only with `RUN_STAGING_E2E=1`) records a manual package payment
  with a real proof upload.

### Package part payments, handover to CRM and the CRM role (owner, 2026-11-24)

- Migration `20261124000000_package_part_payments_crm.sql`, checks `docs/tasks/37-package-part-payments-crm-verify.sql`
  (27 updated), behaviour test `supabase/staging/staging-test-package-part-payments.sql` (rolled back). Wider allowed
  values (standing permission): `profiles.role` + `crm`, `calls.outcome` + `package_started`, `call_logs.event` +
  `package_part_paid`, `package_started`, the `package_payments` amount rule (a part amount is allowed). No existing
  access rule was dropped or changed: new rules were added next to them. **The client app is not changed.**
- **Package amounts** (Admin → Settings, "Package payments in parts", super admins; `packages.first_min_paise`,
  `start_paise`, `milestones`; `package_amounts_save()`; never hard-coded): first payment minimum ₹1,000 · start
  amount ₹10,000 (paid in total to hand over to CRM) · milestones, paid in total before a session: ₹10,000 / 1,
  ₹15,000 / 2, ₹25,000 / 3, ₹31,500 / 4. Milestones are stored and shown only (enforced later, in the CRM phase); one
  already paid past counts as met. They are read from Settings when shown (not copied per package).
- **Part payments**: "Add package payment" takes an amount in whole rupees, never more than the remaining balance (the
  form and `package_payment_add()` both check). **The start amount in at most 2 payments** (owner, 2026-11-25): the
  first at least the first minimum (₹1,000), the second at least the rest of the start amount (₹10,000 − ₹1,000 =
  ₹9,000: "The second payment must be at least ₹9,000 (₹10,000 in total to start sessions)."); after the start any
  amount. The package amount (price − advance) is fixed by the first payment that counts (`counted_at`). The dialog and
  the purchase panel show Package ₹31,500 · Paid so far · Remaining · "₹X more needed to start sessions".
- **Below the start amount: the Pending payment call** (owner, 2026-11-25; migration
  `20261125000000_package_pending_payment_call.sql`, checks `docs/tasks/38-package-pending-payment-call-verify.sql`, the
  part-payment behaviour test updated; wider allowed values: `calls.kind` + `pending_payment`, `calls.outcome` +
  `part_paid`). A first payment that leaves the total below the start amount needs a follow-up in the dialog ("When
  will the client pay the rest? Next call", default Tomorrow, within **3 working days** = 27 working hours,
  `pending_follow_up_last()` / `PENDING_FOLLOW_UP_WORKING_HOURS`; stored in `package_payments.follow_up_at`). Then the
  Package call closes ("Done · Part payment received") and the **Pending payment call** (kind `pending_payment`, the
  client's coordinator) opens, due at that follow-up, context line "Paid ₹1,000 of ₹10,000 · ₹9,000 pending". Mark as
  call done on it: the same choices, follow-ups within 3 working days (every other call: 2). Add package payment sits
  on it (My tasks row and journey task 6). It closes as "Package started" when the start amount is reached (the Package
  call stays "Part payment received"). The journey shows it as task 6, only when it exists. **Not interested** on a
  Package or Pending payment call with any package amount paid: super admins only (`call_mark()`; the dialog says so to
  a coordinator); closed that way it finishes the purchase (`purchase_is_open()`).
- **At the start amount** (`package_start_if_due()`): the Package purchase is made (kind `package`, status `paid` =
  "Started – with CRM", `amount_paise` = the whole package amount, `paid_at` = when it started), every counted payment
  is linked to it, the Package call closes (outcome `package_started`, "Package started"), the client gets a CRM
  person. Lowering the start amount in Settings starts the packages already paid up to it.
- **Overpayment**: more than the remaining balance is refused in the form and the database; a Razorpay payment that
  still arrives (the client paid the full amount in the app after a part was collected) is kept apart as "Refund
  needed" and counts for nothing. This replaces "a second payment = Refund needed": payments are allowed until the
  total reaches the package amount.
- **Client app (unchanged)**: the offer is the full amount by Razorpay and exists only while nothing is paid for the
  package; a full payment there is paid in full and handed over the same way. Between a first part payment and the
  start amount the client's Home shows nothing about the package; once started it shows "Payment received" per payment.
- **CRM role** (`crm`; Admin → Team: add, reset password, Make inactive): one CRM per client (phone, `client_crms`,
  `crm_round_robin`): round robin for a new client, the same CRM for a returning one; **Move clients** (`move_crm_clients()`,
  logged in `crm_client_moves`, never changed) before Make inactive ("Move their clients first.", service and trigger
  `profiles_keep_crm_clients`). A package that starts while no CRM is active waits (`purchases.crm_id` empty, "Not
  assigned yet") and is assigned when a CRM is added or made active (trigger `profiles_crm_assign`).
- **Who adds package payments**: the client's coordinator until the package starts; after that the client's CRM;
  super admins always (`packageBalanceFor()`, `package_payment_add()`).
- **CRM sees only** (Admin → **CRM**, `/crm`; a CRM their own clients, super admins all with a CRM filter): client
  name, phone, package, started on, paid so far, remaining, next milestone ("₹15,000 before session 2" / "Fully paid").
  A row opens a side panel: the package journey (sessions, see "Package sessions"), the milestones and the package
  payments with proof links (both collapsed), and Add package payment while something remains. **In the database**: `crm_packages()` (checks the signed-in user) is the
  only way a CRM login reads a client's name; RESTRICTIVE rules close `clients`, `attempts`, `attempt_answers`,
  `attempt_details`, `attempt_results`, `attempt_alerts`, `attempt_conclusions` and `questionnaire_versions` for a CRM
  login; `package_payments`: only those of their own clients' packages. In the app a CRM has two menu items, My tasks (their
  CRM calls) and CRM; every other page sends them to `/crm` (`isCrm()`, `CRM_HOME` in `admin/lib/roles.ts`).
- **Coordinator after the handover**: the assessment purchase is read-only, labelled "Package started – with CRM"; they
  see the payments they collected ("Collected before the handover"), never the payments made after it
  (`package_payments.after_handover`, RESTRICTIVE rule) and no Package purchase row (RESTRICTIVE rule on `purchases`:
  Package rows are for super admins). My tasks no longer lists the call.
- Staging: fake CRM logins `crm@example.com`, `crm2@example.com` (`supabase/staging/staging-add-crm-logins.sql`); six
  fake clients at the Package call stage (`supabase/staging/staging-part-payments-setup.sql`).

### Package sessions (CRM sessions, owner 2026-11-28; on production since 2026-11-30)

Built step by step, all four done on staging (2026-11-29): 1 sessions and booking · 2 CRM calls · 3 counsellor and
session notes · 4 CRM dashboard and end-to-end checks. **Counsellor availability is not changed**: sessions use the same slots as report presentations.

- **Step 1** — migrations `20261128000000_package_sessions.sql` then `20261128000001_package_sessions_keep_fix.sql`;
  checks `docs/tasks/39-package-sessions-verify.sql`; behaviour test `supabase/staging/staging-test-package-sessions.sql`
  (rolled back). Wider rule (standing permission): `client_counsellors_source` (+ assigned by a session,
  `client_counsellors.session_id`).
- `package_sessions` (Package purchase, session number, counsellor, date and slot, Booked / Done, booked by / at;
  unique per package and number, unique per counsellor slot; never deleted) and `package_session_moves` (every
  reschedule: from, to, who, when; never changed). RLS: super admins all, a CRM their own clients' packages
  (`crm_package_ids()`); coordinators none; counsellors through `my_sessions()` only (step 3).
- **A session slot is booked for everyone**: `availability_booked()` reads presentations and sessions, so the
  availability screen, Book presentation and Mark off / Undo all see it. Same per-counsellor-day lock as presentations.
- **Rules, all in the database** (`package_session_book()`, `package_session_move()`; the reasons come from
  `package_session_blocked()` and `package_session_day_reason()`):
  - payment: paid in total ≥ the session's milestone from Settings (`package_session_required()`; TS twin
    `sessionRequiredPaise()` in `admin/lib/sessions.ts`, same cases in both tests): the milestone of that session or
    of the nearest earlier one; after the last milestone the full amount ("₹5,000 needed to unlock Session 2.");
  - one at a time: "Session 1 must be marked done first.";
  - dates: this calendar week (Mon–Sun, `week_monday()`) and next week only; one session per calendar week;
  - gap: date ≥ previous session's date + 5 days ("Needs 4 days after Saturday's session.");
  - a free future slot of an active counsellor (`counsellor_slots()`); Sunday only with custom slots;
  - **Reschedule**: a booked session, to another free slot (any active counsellor) in the SAME calendar week, same gap
    rule; a direct change of a session's slot is refused (trigger).
- The counsellor gets access to the client when a session is booked or moved to them (trigger → `client_counsellors`).
  **Move clients** (counsellor) also moves upcoming sessions (same time, clash list, `counsellor_client_moves.session_ids`);
  Make inactive is refused while a counsellor has upcoming sessions.
- **Who**: the client's CRM for their own clients, super admins for everyone (`package_session_staff()`; the service
  checks `crm_package_ids()` under RLS first). Reads: `crm_package_sessions()` (checks the signed-in user; counsellor
  names and reschedules, nothing else), `package_session_options()` (server only: the dates of the window with the
  reason each is not allowed, and the free slots).
- **CRM side panel** (`components/crm/CrmPackagePanel.tsx`): ONE **Package journey** (`buildPackageJourney()` in
  `admin/lib/sessions.ts`, tests `admin/test/sessions.test.ts`; shown by the same `JourneyView`, new status `locked`):
  Sessions 1–8 with Planned (the slot) and Actual (done), 🔒 locked sessions with the amount needed, and under each
  session, in time order: booked, rescheduled, done, and the package payments made while it was the next session.
  **Book session** on the next session's row (the main button when it can be booked; else Add package payment),
  **Reschedule** on a booked one. One dialog for both (`components/sessions/BookSessionButton.tsx`): every date of the
  window, with free slots by counsellor or the reason it is not allowed.
- Not in this phase: client no-show, reschedule to next week, client self-booking, anything after 8 sessions. A booked
  session whose week has passed without being marked done cannot be moved.
- Staging: five fake clients with started packages, all with `crm@example.com`
  (`supabase/staging/staging-crm-sessions-setup.sql`; phones +91 99999 00801–00805, a range no behaviour test uses).

**Step 2 — CRM calls** (migrations `20261128100000_crm_calls.sql` then `20261128100001_reminder_due_now.sql`; checks
`docs/tasks/40-crm-calls-verify.sql`; behaviour test `supabase/staging/staging-test-crm-calls.sql`, rolled back). Wider
allowed values (standing permission): `calls.kind` + the CRM kinds, `calls.outcome` + `session_booked`, `session_done`,
`call_logs.choice` + `confirmed`, `call_logs.event` + `session_booked`, `session_done`, `session_rescheduled`.

- CRM calls sit on the **Package purchase**, in the same `calls` / `call_logs` tables. The rule "one call per purchase
  and kind" is kept, so a per-session call carries its session in the stored kind: `welcome`, `reminder_<n>`,
  `session_booking_<n>`, `instalment_<n>` (+ `calls.session_no`). Screens always use the plain kind: `callKind()` in
  `admin/lib/calls.ts` strips the number (`CrmCallKind`, `CRM_CALL_KINDS`, `COORDINATOR_CALL_KINDS`).
- **Welcome call**: made when the package starts (trigger on `purchases`); due 2 working hours later; closes when
  Session 1 is booked. Packages already started when the file runs get the call their sessions ask for.
- **Reminder call**: one per booked session (`reminder_times()`): session before 11:00 am or on a Sunday → shows
  4:00 pm, due 6:00 pm on the previous working day (Mon–Sat); 11:00 am or later → shows 9:00 am, due 11:00 am on the
  session day. `calls.created_at` = when it shows: My tasks lists a call only from then. Booked after that due time →
  shows at once, due by the session's start (never late at birth). **Talked to client closes it** (stored as choice
  `confirmed`, outcome `done`); it also closes when the session is marked done. A reschedule moves it to the new time
  and reopens it when it was closed (`crm_reminder_set()`).
- **Session booking call** / **Instalment call**: made when a session is marked done, by the milestones at that moment
  (next session paid → Session booking; not paid → Instalment, "₹X needed for Session N"); due 2 working hours later;
  both close when the next session is booked. After the last session: no call.
- All of it follows the sessions through `crm_calls_sync(package)` (triggers on `purchases` and `package_sessions`;
  idempotent). No scheduler, and `calls_sync()` is not needed for CRM calls.
- **Mark as call done** on CRM calls (`call_mark()`): Talked to client · Not picked / Call later (follow-up within
  2 working days); **no Not interested**; only the client's CRM or a super admin.
- Payment, Assessment and Booking calls are never made on a Package purchase (`calls_before_system_trigger()`, and
  `calls_sync()` only visits assessment purchases).
- **Who sees them**: the client's CRM (RLS `calls_select_crm`) and super admins; coordinators none. `crm_tasks()`
  (checks the signed-in user) feeds My tasks.
- **My tasks** (`/tasks`): a CRM sees their CRM calls (menu: My tasks · CRM); super admins see coordinators' and CRM
  calls in one list, with one staff filter (coordinators and "CRM: name"); `listTasks()` reads the coordinators' kinds
  only, `listCrmTasks()` the CRM calls. Row buttons: Book session (Welcome, Session booking, Instalment, when the
  session can be booked), Add package payment (Instalment), Reschedule (Reminder), Mark as call done. A row opens the
  package on `/crm`.
- **CRM side panel**: the call to make now in a box above the journey (name, session, Due / Late, Mark as call done; a
  Reminder call made for later says from when it is in My tasks); every call with its attempts is nested under its
  session in the Package journey (`PackageCall`, `openPackageCall()` in `admin/lib/sessions.ts`; tests
  `admin/test/crm-calls.test.ts`).

**Step 3 — My sessions, Session done and session notes** (migration `20261129000000_session_notes.sql`; checks
`docs/tasks/41-session-notes-verify.sql`; behaviour test `supabase/staging/staging-test-session-notes.sql`, rolled
back). New table and functions only; no allowed-values list touched.

- **My sessions** (`/sessions`, menu for counsellors and super admins): a counsellor's own package sessions, super
  admins all with a counsellor filter. Upcoming and Past: time, client (links to the client's page), "Session N of 8".
  Read through `my_sessions()` (checks the signed-in user; counsellors have no read rule on `package_sessions`).
- **Session done** (`package_session_mark_done(session, notes, by)`; `SessionDoneButton`): the session's counsellor
  from the start of the session, super admins at any time, once. ONE required notes box, "Session notes", hint "What
  was discussed, homework, plan for next time" (1–10,000 characters; `checkSessionNotes()`). It saves the notes and
  marks the session done in one step; the Reminder call closes and the next CRM call is made (step 2 triggers).
- **Session notes** (`session_notes`, one row per session, with the session number, date and counsellor's name as they
  were; never changed or removed, also not by the writer). **Who reads them, in the database:** super admins and the
  counsellors who have access to that client (`counsellor_client_ids()`: a presentation or a session booked with them,
  or Move clients), plus a RESTRICTIVE rule "report roles only" (`can_view_reports()`). **Never CRM, coordinators or
  the client**: the notes are in their own table so a CRM, who reads the sessions, cannot reach them. Always read with
  the staff member's own session (`sessionNotesOf()`), never with the service role.
- Shown in date order with session number and counsellor (`SessionNotesList`): on the client's page (`/clients/<id>`,
  report roles, only when there are notes) and under every row of My sessions ("Session notes of this client (n)"), so
  the counsellor of the next session reads the earlier ones.
- After the last session is done: no call is made, Book session says "All 8 sessions are completed.", and the CRM
  panel shows "All 8 sessions completed".
- Not built: a "sessions not marked done" list for admins. Notes stay non-editable (owner, 2026-11-29).
- Public Privacy page (`clients/app/privacy/page.tsx`, "Who can see it"; owner's words, 2026-11-29): "Session notes
  written by your counsellor are kept private and seen only by the counsellors working with you." The only change in
  the client app in this phase.

**Step 4 — CRM dashboard and end-to-end checks** (migration `20261129100000_crm_dashboard.sql`; checks
`docs/tasks/42-crm-dashboard-verify.sql`; end-to-end test `supabase/staging/staging-e2e-crm-sessions.sql`, rolled back).
One new function; nothing existing changed.

- **CRM dashboard** (`/crm`): each row also shows **Sessions** ("3/8"), **Next session** ("Session 2 · Thu, 3 Dec 2026,
  10:00–10:30 am" · "Not booked" · "All completed") and **Open call** (its name with Due / Late; a Reminder call made
  for later says from when it shows), next to Next milestone / "Fully paid". Read from `crm_package_progress()` (checks
  the signed-in user; sessions and CRM calls only) and joined to `crm_packages()` in `listCrmPackages()`.
- **End-to-end test**: one whole journey per starting amount (₹10,000 · ₹20,000 · ₹30,000 · ₹31,500, and one client
  who pays more early), each checked against the exact sequence of calls from Welcome to the Reminder call of
  Session 8; then, through the real booking functions: the gap (Saturday → Monday refused, Thursday allowed), the
  same-week reschedule (the Reminder call moves), the Reminder times (Tue 10:00 am → Mon 4–6 pm; Tue 2:00 pm → Tue by
  11:00 am; Sunday → Sat 4–6 pm), a Sunday with and without custom slots, the dashboard values, and that a CRM reads no
  session notes, reports, answers or client records.

**Session feedback: removed** (owner, 2026-12-03). The CRM no longer asks the client for feedback or a rating after a
session; there is no Final feedback call and booking the next session never waits for feedback. Built 2026-11-30
(`20261130000000_session_feedback.sql`), taken out by `20261203000000_remove_session_feedback.sql` (checks
`docs/tasks/44-remove-session-feedback-verify.sql`; owner-approved delete): it drops the table `session_feedback` with
every saved rating and text, deletes every Final feedback call with its call history, drops the feedback functions,
puts `call_mark()`, `crm_calls_sync()`, `crm_tasks()`, `package_session_book()`, `package_session_options()` and
`crm_package_progress()` back to their bodies from before, and narrows the allowed-values lists back (no
`final_feedback`, no `feedback_received`). The app code is the revert of commit 32e3bf0. Do not build feedback or
ratings again unless the owner asks. On production since 2026-12-03, 4:40 pm IST (no feedback rows existed there).

### Process coordinator (PC) and Team follow-ups (owner, 2026-12-03)

- Migration `20261203100000_pc_follow_ups.sql`, checks `docs/tasks/45-pc-follow-ups-verify.sql` (9 rows), behaviour
  test `supabase/staging/staging-test-pc-follow-ups.sql` (rolled back). Wider allowed values (standing permission):
  `profiles.role` + `pc`. **No new table and no new column**; no existing rule dropped or changed. The client app is
  not changed.
- **The PC** follows up with the team, not with clients: she sees whose tasks are late and by how much, then calls that
  coordinator, CRM or counsellor. **She types nothing into the system**: Team follow-ups is read only (no buttons that
  change anything, no notes, no links into client pages). Of a client she sees the **name and the last 4 digits of the
  number** only ("Mobile ending 4521"; owner, 2026-12-03), never the whole number.
- **PC role** (`pc`, shown as "Process Coordinator"; Admin → Team: add, reset password, Make inactive; she has no
  clients, so no Move clients). In the app a PC has ONE menu item, Team follow-ups; every other page sends her to
  `/follow-ups` (`isPc()`, `PC_HOME`, and `limitedHome(role)` in `admin/lib/roles.ts`, which also serves the CRM role).
- **In the database** a PC login reads no client data: RESTRICTIVE rules `<table>_not_pc` (`pc_login()`) close
  `clients`, `attempts`, `attempt_answers`, `attempt_details`, `attempt_results`, `attempt_alerts`,
  `attempt_conclusions` and `questionnaire_versions`; no rule gives her purchases, payments, calls, call history,
  sessions, session notes, presentations or availability. Her only read is `pc_tasks()` (checks the signed-in user:
  an active PC or super admin, anyone else gets no rows).
- **`pc_tasks()`** = every open task of the team, one row each: whose it is, what it is, the client's **name only**
  (a number never registered shows as "Number ending 1234"), its due time, how many call attempts were made and the
  last one (time and choice). **Never** a phone number, amount, assessment name, note or report. Four sources:
  - coordinators: open Payment, Assessment, Booking, Package and Pending payment calls (due = the call's due time,
    so its latest follow-up);
  - CRM: open Welcome, Reminder, Session booking and Instalment calls that already show in My tasks;
  - counsellors: report presentations booked and not marked done, and package sessions booked and not marked done
    (due = the END of the slot).
- Admin → **Team follow-ups** (`/follow-ups?team=&person=`; the PC and super admins, `canViewFollowUps()` in
  `admin/lib/services/follow-ups.ts`): three tiles (Late now · People late "n of m" · Longest late), a team
  switch (underlined tabs, names only: Whole team · Coordinators · CRM · Counsellors; "All" on phones), a **Team** list
  (first row **All members**, selected by default; then every active member with a late count and bar, or "No late
  tasks"; most late first; a tap shows only that person, All members shows everyone again), and the tasks grouped by
  person, with no heading: the late ones open, then a collapsed **Upcoming tasks (n)** ("2 due today · 3 later") at the
  bottom of that person's card. **No Late / Due today / Upcoming / All open filter** (owner, 2026-12-04: "as simple as
  possible"). Each task: what it is, the client's name and
  "Mobile ending 4521", one
  context line ("No call made yet" / "2 calls made · last: Not picked / Call later, 2 Dec, 4:10 pm" / the slot ·
  "not marked done"), and how late it is in words with "was due …". A task with no owner (a package waiting for a
  CRM) sits under "Not assigned yet". The page reads again every minute while it is in view (`components/follow-ups/AutoRefresh.tsx`).
- **A task opens the client's journey** (owner, 2026-12-03; `?open=<task id>`, right-side panel
  `components/follow-ups/FollowJourneyPanel.tsx`, READ ONLY, no buttons): a coordinator's call or a report presentation
  → the **assessment purchase journey** (the same `buildJourney()` / `JourneyView` as Purchases); a CRM call or a
  package session → the **package journey** (`buildPackageJourney()`, as on CRM) (`followJourneyKind()`). Top: name,
  "Mobile ending 4521", the purchase in one line (status and coordinator; or sessions done, paid of the package, CRM),
  then the task itself (who, how late, calls so far). The task is marked "The late task" in the journey and the panel
  scrolls to it. The journey shows what Purchases / CRM show: every step, call attempts with their notes, payments
  in one line each; **no** phone number, proof links, payments list, assessment name, reports, answers or session notes.
- **How it is read** (`admin/lib/services/follow-ups.ts`): the list from `pc_tasks()` with her own session; then, with
  the service role after the role check, the purchase behind each task and the number's last 4 digits (`taskRefs()`;
  the whole number never leaves the server). A journey opens only for a task that is in the list `pc_tasks()` gave
  this person (`followUpJourney()`), read with the service role through `readPurchaseDetail()` (shared with
  `getPurchase()`) or the package reads (`readPackageCalls()` shared with `packageCalls()`). No SQL change.
- **Late is counted in working time** (Mon–Sat 9:00–18:00 India time, `workingMinutesBetween()` in
  `admin/lib/follow-ups.ts`): "25 min late", "3 h late", "2 working days late"; three strengths of the same coral
  (under 2 h · under 1 working day · 1 working day or more), always with an icon and words, never colour alone. All
  the page's logic is pure and tested (`admin/test/follow-ups.test.ts`).
- Staging: fake PC login `pc@example.com` (`supabase/staging/staging-add-pc-login.sql`).

### Custom payment plans (owner, 2026-12-05; on production since 2026-12-05)

- Migration `20261205100000_package_plans.sql`, checks `docs/tasks/48-package-plans-verify.sql` (10 rows), behaviour
  test `supabase/staging/staging-test-package-plans.sql` (rolled back). New table and functions; six existing functions
  get the same body plus ONE change (they read the client's own plan before Settings): `package_balance`,
  `package_settle`, `package_session_blocked`, `crm_calls_sync`, `crm_tasks`, `crm_packages`. No allowed-values list
  touched; nothing removed. **The client app is not changed.**
- Every package follows the standard plan from Settings unless a super admin makes a **custom payment plan** for that
  client's package: a list of instalments, each **"pay ₹X before Session N"**, any sessions, any number of instalments
  (half before Session 1 and half before Session 5; three parts; one per session; everything first). **Only
  instalments**: the package price, the advance and the number of sessions never change. No calendar pay-by date
  (owner): an instalment is tied to a session.
- **Rules** (form `parsePlan()` in `admin/lib/package-plan.ts` and database `package_plan_save()`, same messages, same
  test cases): at least one instalment; the first is before Session 1; sessions go up, 1 to the package's sessions;
  whole rupees above zero; together **exactly** the package amount (₹31,500); a reason (3–300 characters).
- **Who and when**: super admins only (`package_plan_save()` / `package_plan_clear()`, service role, role checked again),
  from the moment the report presentation is done, **before or after the handover to CRM**, until the package is paid
  in full. The client's coordinator and CRM only read it.
- `package_plans` (by the **assessment** purchase, so a plan can exist before the Package purchase): instalments as
  typed, milestones (their running total, the same shape as `packages.milestones`), `start_paise` (= the first
  instalment), reason, who and when. One plan in use per purchase (`ended_at` empty); a new plan ends the old one
  ("Replaced by a new plan"), **Back to the standard plan** ends it with its own reason. Never changed or removed
  (trigger). RLS: whoever sees the assessment purchase (super admins, the client's coordinator), and a CRM for their
  own clients' packages (`crm_plan_purchase_ids()`); counsellors and the PC none; no write rule.
- **What follows the plan at once** (`package_plan_apply()`):
  - the **start amount** = the first instalment (`package_balance().start_paise`): "₹X more needed to start sessions",
    the Pending payment call ("Paid ₹2,000 of ₹15,750"), the second payment's minimum; the first payment minimum is never
    more than the start amount. A package already paid up to the new start amount **starts when the plan is saved**
    (Package purchase, CRM, Welcome call);
  - **which session is locked** and for how much (`package_session_required(session, total, purchase)`,
    `package_plan_milestones(purchase)`; the 2-argument versions still answer for the standard plan): the milestone of
    that session or of the nearest earlier instalment; after the last instalment the full amount;
  - the CRM's **Session booking / Instalment call** after a session is done, its "₹X needed for Session N", the CRM
    dashboard's next milestone. An open call keeps its name when the plan changes; its line and buttons follow the
    amount needed now (Add package payment shows on any CRM call whose session still needs money).
  - Sessions already booked or done stay as they are. A plan may ask for more than is paid: the next session is then
    locked until it is paid; the package stays started.
- **Screens**: `components/packages/PaymentPlan.tsx` in the purchase side panel (inside the Package card; Purchases, My
  tasks) and in the CRM side panel (in place of the old Milestones list): "Payment plan" with a **Standard** / **Custom**
  pill, each instalment "₹15,750 before Session 5 · paid / ₹X to pay", and for a custom plan who made it, when and why.
  Super admins: **Make custom plan** / **Change plan** → a dialog with one row per instalment (amount, "Pay before
  Session N"; the first row is Session 1), Add instalment (filled with what is left), a line that says how much is
  still to add or too much, the reason, **Save plan**, and **Back to the standard plan** when a custom plan is in use.
  The standard plan is shown in the same words (`instalmentsOf()` turns Settings' milestones into instalments).
- **Journeys**: a plan made, changed or ended is a line ("Custom payment plan made · ₹15,750 before Session 1 · … ·
  Reason: …", who) under the Package call or the Pending payment call (purchase journey) and under the session that
  was next then (package journey); `planEvents()`. Team follow-ups shows the same lines and uses the plan's amounts.
- Services: `lib/services/package-plans.ts` (`savePackagePlan`, `clearPackagePlan`, `plansOfPurchases`), actions in
  `app/purchases/package-actions.ts` (both guarded by Read-only mode). `packageState()` carries `plan`, `plans` and
  `milestones` (the plan in force). Tests `admin/test/package-plan.test.ts`.
- Staging has two demo plans: Sana Test (two halves, before the handover) and Uma Test (three parts after the handover).

### Read-only mode (owner, 2026-12-05)

- Migration `20261205000000_read_only_mode.sql`, checks `docs/tasks/47-read-only-mode-verify.sql`. New tables only;
  nothing existing changed. Made for entering the team's Google Sheet data into the system without the team changing
  the same purchases at the same time.
- Admin → Settings → **Read-only mode** (super admins only): Switch on (with a confirm) / Switch off, shows who
  switched it and when. `read_only_mode` (one row; every active staff member reads it, RLS `is_active_staff()`),
  `read_only_mode_log` (every switch; super admins read it; never changed or removed); only `read_only_set()` (service
  role, checks for an active super admin) changes it.
- While on: every admin page shows a teal banner (`ReadOnlyBanner` in `AdminShellClient`): to the team "Data is being
  updated. You can only read for now." with "note it in your own notes and add it once the update is done"; to super
  admins "Read-only mode is on. Nobody can add or change anything." **Nobody can save, super admins included**
  (owner, 2026-12-05: "admin also need to first switch it off"); the switch is the one save that still works. Every
  server action that saves starts with `readOnlyRefusal()` (`lib/services/read-only.ts`): the team gets
  `READ_ONLY_MESSAGE`, a super admin `READ_ONLY_MESSAGE_SUPER_ADMIN` ("Switch it off in Settings first."), shown where
  the form shows its errors. **Buttons stay visible and are not greyed out** (owner): the refusal comes on Save.
  Actions that only read are listed in `admin/test/read-only.test.ts`, which fails for any new save action without
  the guard. The client app, Razorpay payments and the webhook, and the automatic calls (triggers, `calls_sync()`) are
  not affected. (The migration's comments still say super admins may change data: written before this decision; the
  database part is the same either way.) One more action is not guarded, on purpose: **Disconnect** on the Analysis
  page (`disconnectAnalysisAction`; a sign-out of the analysis connector, not business data). The connector's sign-in
  and renewals keep working too; the Team switch **Analysis access** is a save and is refused.

### Analysis connector (read-only MCP), step 1: report views (owner, 2026-12-12; on production since 2026-12-14)

- The plan, the 24 tools and the five steps: `docs/tasks/50-analysis-mcp-research.md` (section 13 = what step 1
  built). Seniors will ask questions about the business from their own Claude ("how many came", "is Reetu calling on
  time"). **Read only; a client is a name + the last 4 digits of the number; no reports, answers, notes.**
- Migration `20261212000000_analysis_views.sql`, checks `docs/tasks/50-analysis-views-verify.sql` (28 rows),
  behaviour test `supabase/staging/staging-test-analysis-views.sql` (36 rows, rolled back). Additive only: nothing
  existing changed, no row written. On production since 2026-12-14, 11:06 am IST (row 61 of the production log).
- **Schema `analysis`**: 17 report views (`staff`, `questionnaires`, `people`, `clients`, `purchases`, `stages`,
  `assessment_payments`, `package_payments`, `calls`, `call_attempts`, `call_events`, `presentations`, `packages`,
  `sessions`, `open_tasks`, `under_18_stops`, `settings`) and 6 read-only functions (`counsellor_days(from, to)` for
  the tools; `purchase_flags`, `working_due`, `reminder_due`, `package_next`, `safe_text` for the views). Money in
  paise, times as stored; the connector turns them into rupees and India time. `analysis._people` (the numbers) is
  inside only. Step 4 added an 18th view, `client_counsellors` (see below).
- **Login `mcp_reader`**: SELECT on those views, EXECUTE on those functions, nothing else; sessions start read only
  with a 15-second limit. It cannot log in until the owner sets a password by hand (never in a file). The apps'
  logins (`anon`, `authenticated`, `service_role`) have nothing in `analysis`. Never add `analysis` to the exposed
  schemas of the Supabase API.
- **Never in a view** (the verify file checks it from what each view really reads): full number, email, relationship
  status, exact age, answers / results / reports, client details, alerts, conclusions, session notes, a note or
  reason typed by staff, proof links, reference or Razorpay IDs. Gateway and rule text goes through `safe_text()`.
  A new view or column must keep to this; add it to the verify lists.
- **The views repeat rules of the screens and must match them**: `purchases.stage_now` = `stageText()`
  (`admin/components/purchases/row-parts.tsx`); payment words = `paymentLabel` / `paymentStage` / `receivedOf`;
  `open_tasks` = `pc_tasks()`; `packages` = `crm_packages()` + `crm_package_progress()` (the behaviour test
  compares the last two row for row). Change a screen rule → change the view in a NEW migration.
- **On time**: `calls.response` (called_on_time · called_late · closed_before_due · closed_after_due · open_overdue
  · open_not_due · no_call_due) is measured against the call's first due time; `call_attempts.on_time` against the
  due time in force then (first due time, or the follow-up before it). Who owned a call in the past is not kept;
  who made each attempt is.
- **Never give the connector a tool that runs SQL written by the AI.** It runs only our fixed queries. Supabase
  leaves a few things open to every database login (`pg_net` web calls and its tables, a few old functions such as
  `link_client_phone`), which cannot be closed for one login only.
- Next: step 5 (real Claude on staging, then production). It waits for the owner. (Steps 2, 3 and 4 are below.)

### Analysis connector, step 2: the server and the first six tools (owner, 2026-12-12; on `main` since 2026-12-14)

- What was built: `docs/tasks/50-analysis-mcp-research.md` section 14. Admin app only; **no SQL file**. The only
  database action: the STAGING login `mcp_reader` got a password (`supabase/staging-mcp-login.ps1`, staging only;
  it also writes `ANALYSIS_DB_URL` into `admin/.env.development.local`; rerun it for a new password).
- **Address**: `POST /api/mcp` (`admin/app/api/mcp/route.ts`), the MCP protocol with `@modelcontextprotocol/server`
  2.x (`createMcpHandler`; a fresh server per request, nothing kept between two questions; serves the 2026-07-28
  standard and the older one). Who may ask is decided FIRST, before the protocol or the database is touched: since
  step 3 by the pass of the sign-in (below). Step 2's developer key (`ANALYSIS_DEV_TOKEN`, `devKeyAllowed()`) is
  gone; nothing reads that setting.
- **Database**: `lib/analysis/db.ts` connects with the `postgres` driver as `mcp_reader` through the shared pooler,
  port 6543 (`ANALYSIS_DB_URL`; `prepare: false`), every question in ONE read-only transaction (`read()`). It refuses
  any address that does not sign in as `mcp_reader` (`isReaderAddress()`) and never uses the apps' Supabase keys or
  `lib/supabase/*`. Counts are cast `::int`, money sums `::float8` in the query (the driver gives big numbers as text).
- **Tools** (`lib/analysis/tools/`, one file each, listed in `tools/index.ts`): `get_guide`, `get_overview`,
  `get_call_report`, `get_open_tasks`, `list_purchases`, `list_staff`. A tool = plain inputs (zod, every input
  described) + its fixed queries + a PURE function that turns rows into the answer (`render…`, tested with sample
  rows). Answers are words and small Markdown tables, in India time and rupees; a client is
  `clientLabel()` = "Name (mobile ending 4521)"; next to a client an assessment is its CODE (IA / MA), not its name.
  Shared inputs in `tools/inputs.ts`: `period` or `from` / `to` (`lib/analysis/dates.ts`), a staff member by name
  (`matchStaff()`), `limit` (50, up to 200). A wrong input throws `AskAgain` (its message goes to the person); any
  other failure answers "could not be read just now" and logs the reason on the server only (`server.ts`).
- **Every tool is registered in one place** (`buildServer()` in `lib/analysis/server.ts`) with the same read-only
  marks and a title. A new tool: its own file, added to the list in `tools/index.ts`; name `get_…` / `list_…` /
  `find_…` / `compare_…`, never a word that sounds like a change.
- **The words are the screens' own**: stages from `JOURNEY_STAGE_LABELS` / `PACKAGE_STARTED_LABEL`, call names from
  `CALL_KIND_LABELS`, choices from `CALL_CHOICE_LABELS`, roles from `ROLE_LABELS`, lateness from
  `lateMinutes()` / `lateText()` of `lib/follow-ups.ts` (working time), rupees from `rupees()`. Never retype them.
- **Call report, three counts with their own dates**: given = `shows_at` in the period; became due = `first_due_at`
  in the period, by `response`; made = attempts in the period under `made_by`. On time = called on time ÷ (on time
  + late + never called + overdue); `closed_before_due` needs no call; `no_call_due` is left out everywhere.
- **Tests**: `admin/test/analysis.test.ts` (dates, words, answers) and `admin/test/analysis-connector.test.ts` (the
  pass check; a real MCP client (`@modelcontextprotocol/client`, dev dependency) against the route in both protocol
  versions; and the locks: it reads the connector's code and fails when a query is not one `SELECT` on the report
  views, names another schema, calls a function outside a short list, is built from text (`sql.unsafe`, `sql(…)`),
  or holds more than a plain value in a `${…}`). A new view or function a tool reads must be added to that test's
  lists.
- **Try it** (staging data): `npm run dev:admin`, then `node admin/scripts/analysis-ask.mjs` (lists the tools) or
  `node admin/scripts/analysis-ask.mjs get_call_report "staff=Test Coordinator" period=all_time`. The script signs in
  like Claude does (step 3).

### Analysis connector, step 3: the sign-in (owner, 2026-12-12; on production since 2026-12-14)

- What was built: `docs/tasks/50-analysis-mcp-research.md` section 15. Migration `20261212100000_analysis_signin.sql`,
  checks `docs/tasks/51-analysis-signin-verify.sql` (22 rows), behaviour test
  `supabase/staging/staging-test-analysis-signin.sql` (94 rows, rolled back). Wider allowed values (standing
  permission): `profiles.role` + `analyst`. Additive; no existing rule dropped or changed. The client app is not
  changed. On production since 2026-12-14 (row 62 of the production log).
- **Who may use the connector** (`analysis_may_use()`): an ACTIVE staff member who is a **super admin** or an
  **analyst**, or anyone else on the team with **Analysis access** switched on by a super admin (Admin → Team, button
  "Analysis access"; `analysis_access`, one open row per person, ended on switch off, never deleted;
  `analysis_access_set()`). With the switch a coordinator, counsellor, CRM or PC keeps their role and pages, and sees
  the WHOLE business through Claude (the dialog says so). Checked on every question: Make inactive or switch off =
  cut off at once.
- **Analyst role** (`analyst`, "Analyst"; Team: add, reset password, Make inactive; no clients). One menu item,
  **Analysis**; every other page sends them to `/analysis` (`isAnalyst()`, `ANALYST_HOME`, `limitedHome()`;
  `hasAnalysisByRole()`). In the database an analyst login reads no client data: RESTRICTIVE rules
  `<table>_not_analyst` (`analyst_login()`) on the same eight tables as the PC role; no rule gives purchases,
  payments, calls or sessions. They see numbers only through Claude.
- **The sign-in is OAuth 2.1 for a public app, written by us** (`admin/lib/connect/`; no library, no app secret):
  - `/.well-known/oauth-protected-resource` (+ `/api/mcp`) and `/.well-known/oauth-authorization-server`: addresses
    only. **No registration address**: apps cannot add themselves.
  - `POST /api/mcp` without a good pass → 401 with `WWW-Authenticate: Bearer resource_metadata="…"`
    (`challengeHeader()`); when the check itself cannot run → 503, never "bad pass".
  - **Allow screen** `/auth/analysis` (under `/auth`, which the session proxy lets through; the page asks for the
    sign-in itself and the login page comes back to it: `afterLogin()` follows ONLY a `next` that starts with
    `/auth/analysis?`). Its two buttons are a plain form to `POST /auth/analysis/allow`, which accepts a post only
    from our own page (Origin), checks the request again, and for Allow makes a code and sends the browser back.
  - `POST /api/oauth/token`: code → pass, and renewal. Form only, 8 KB at most.
  - **Closed list of apps** (`lib/connect/apps.ts`, `appFor()`): an app is known by its EXACT return address. Claude
    = `https://claude.ai/api/mcp/auth_callback` (or claude.com) with a Claude client id (an https address on
    claude.ai / claude.com, or the typed id `my-fit-brain-analysis`). Claude Code and the test client `mfb-dev`
    (loopback return address) exist only under `next dev` (`devAppsAllowed()`). Adding an app = one entry there,
    with its exact return address; never a pattern.
  - **Ankush OS** (the MD's own app, owner 2026-12-20): client id `ankush-os` + the return address
    `https://os.ankushmehta.in/api/connect/mfb/callback`, both exact, in production too (not the vercel.app
    address). A public app like Claude: no client secret, PKCE S256. The person still signs in with their own staff
    login and needs analysis access; the Allow screen and the connections list name it "Ankush OS". No SQL.
  - **PKCE S256 required**; code 5 minutes, one use; pass 1 hour; renewal key 30 days, replaced on every renewal, the
    previous one good for 2 more minutes, then reuse ends the connection; a code used twice ends its pass. The
    database keeps only SHA-256 fingerprints (`fingerprint()`), never a code, pass or key.
  - A pass is NOT a staff session: it works only at `/api/mcp`, and the tools still read only as `mcp_reader`.
- **Database**: `analysis_codes` and `analysis_passes` have RLS on and NO rule (nobody reads them through the API);
  only the functions touch them: `analysis_code_add`, `analysis_code_redeem`, `analysis_pass_renew`,
  `analysis_pass_check`, `analysis_pass_end` (service role; `lib/services/analysis-passes.ts` calls these five and
  nothing else, a test checks it). For a signed-in staff member: `analysis_my_access()`, `analysis_connections()`
  (own; a super admin all; no fingerprints). `lib/services/analysis-access.ts`: my access, connections, Disconnect,
  the Team switch (super admin checked in the service and again in the database).
- **Analysis page** (`/analysis`, menu item "Analysis" for whoever may use the connector; the shell gets the answer
  as a promise, like the read-only banner): the steps to connect, the address (`ADMIN_URL` + `/api/mcp`) with Copy,
  "Your connections" / "Who is connected" (super admins) with **Disconnect** (own; a super admin anyone's), ended
  connections collapsed with the reason in plain words (`endedText()`).
- **The tools know who asks** (`ToolContext.caller`: pass, profile id, name, role). It never changes what a tool
  may read; the usage log (step 4) is written from it.
- `NEXT_PUBLIC_ADMIN_URL` is the connector's address and the lock of every pass (`resource`): it must be the live
  address on Vercel.
- **Tests**: `admin/test/analysis-signin.test.ts` (apps list, requests, Allow buttons, exchange, login return, role),
  `admin/test/analysis-connector.test.ts` (pass check, both protocol versions, locks). The real Claude app is tried
  in step 5 (how Claude names itself at sign-in is not documented; the return address is the lock).
- Staging: fake analyst login `analyst@example.com` (`supabase/staging/staging-add-analyst-login.sql`).
  `node admin/scripts/analysis-ask.mjs` signs in as a fake staging login through the real Allow screen
  (`--as=<email>`, `--fresh`, `--renew`, `--cancel`).
- Next: step 5 (real Claude on a public staging address, then production). It waits for the owner.

### Analysis connector, step 4: all 24 tools and the usage log (owner, 2026-12-14; on production since 2026-12-14)

- What was built: `docs/tasks/50-analysis-mcp-research.md` section 16. Migration `20261212200000_analysis_usage.sql`,
  checks `docs/tasks/52-analysis-usage-verify.sql` (15 rows), behaviour test
  `supabase/staging/staging-test-analysis-usage.sql` (rolled back). Additive: one table, one report view, its
  functions, one access rule. **No allowed-values list touched; nothing existing dropped or changed.** Admin app only;
  no new page, no new server action. The client app is not changed. On production since 2026-12-14 (row 63 of the
  production log).
- **The 24 tools in five groups** (`GROUPS` in `lib/analysis/tools/index.ts`; `get_guide` and the lock test list them
  in this order): The whole business (`get_overview`, `get_funnel`, `get_trend`) · Clients and purchases
  (`get_purchase_summary`, `list_purchases`, `list_not_interested`, `get_client_summary`, `find_clients`,
  `get_client_timeline`) · The team and its calls (`list_staff`, `get_team_scorecard`, `get_call_report`,
  `get_open_tasks`, `list_calls`, `list_call_attempts`) · Money (`get_payment_summary`, `list_payments`,
  `list_pending_money`) · Presentations, packages and sessions (`list_presentations`,
  `get_counsellor_availability`, `list_packages`, `list_sessions`, `get_session_summary`); `get_guide` first.
  `get_…` gives numbers, `list_…` / `find_…` the rows behind them.
- **Shared pieces, use them in a new tool** (`tools/inputs.ts`, `format.ts`, `dates.ts`):
  - a list has `limit` + `page` (`pageInput`, `pageOf()`, `LIMIT … OFFSET …`, `pageNote()`); its totals come from
    their own query and cover everything that matches; paging stops at row 10,000 (`PAGE_ROWS_MAX`);
  - a client is asked for by name, last 4 digits or both (`clientInput`, `clientFilter()`); a whole number throws
    `AskAgain`; several matches → the tool lists them and asks which one;
  - a staff member must fit the tool (`findStaff()` + `staffAs(staff, ['counsellor', 'crm'], 'a counsellor or a CRM
    person')`);
  - over time: `everyInput`, `defaultEvery()` (days up to a month, weeks up to four months, then months),
    `bucketsIn()` / `bucketOf()` (India dates, weeks from Monday); the stretch before: `previousPeriod()`;
  - "usual" = `median()`; a team member's delay in working time (`workingSpan()`, `lateText()`); payment words
    `paymentStateLabel()` / `methodText()`; slots `slotText()` / `slotStateLabel()`; how a call closed `closedHow()`.
- **Each tool says which date it places things on** (payments: the day paid, else tried; calls: the first due time;
  presentations and sessions: the slot date; purchases: paid, else the first try). Keep that line in the answer.
- **Money "by person" = whose clients paid** (the coordinator, or the CRM after the handover), not who took the
  money; who recorded a manual payment is shown as "Recorded by".
- **City, state, gender and age band only as counts** (`get_client_summary`); never next to a client.
- **The 18th report view**, `analysis.client_counsellors` (which counsellor has which client today): for
  `list_staff`, `find_clients` and the scorecard. Checks 50 and 51 allow it in their "exactly these views" rows.
- **The usage log.** `public.analysis_usage`: one line per question (who, taken from the pass; tool; the inputs as
  given, shortened by `plainInputs()`; outcome answered / asked_again / failed; rows shown; size; time). **Never the
  answer.** RLS with one rule (super admins read); never changed or removed (trigger). Written only by
  `analysis_usage_add()` (service role) through `recordUse()` in `lib/services/analysis-usage.ts`; read for the
  page by `usageForAdmins()` (own session; `analysis_usage_people()` + the latest 50 lines).
  - `buildServer(caller, clock, onUse)` measures each question and awaits `onUse` for 2 seconds at most; a failing
    log never costs the answer. **`lib/analysis` never names the usage service or a Supabase client** (a test checks
    it): the route passes `recordUse` in.
  - A question the protocol refuses before the tool runs (an input outside the allowed words) is not logged.
  - Admin → Analysis shows super admins the card **Questions asked** (per person: last 7 and 30 days, last asked;
    collapsed: the latest questions with the tool's title and inputs in plain words, `lib/analysis/usage-text.ts`).
    Analysts and the rest of the team do not see it and cannot read the table, not even their own lines.
- **Tests**: `admin/test/analysis-tools.test.ts` (helpers, inputs, every new answer from sample rows);
  `admin/test/analysis-connector.test.ts` also checks the 24 names in order, that every tool file is among the files
  the lock reads, that every question is logged, and the lock on the usage service. A new tool: its file, its place
  in `GROUPS`, its name in that test's list, and any new view in the test's `VIEWS`.
- **Try it**: `node admin/scripts/analysis-ask.mjs` lists the tools with their inputs; it reads each tool's inputs, so
  numbers, yes / no and lists can be typed (`get_trend metrics=assessments_paid,money_received every=week`).
- Next: step 5, below.

### Analysis connector, step 5: the real Claude test and the go-live (owner, 2026-12-14)

- What was prepared: `docs/tasks/50-analysis-mcp-research.md` section 17. **The production steps, for the owner:
  `docs/deploy/analysis-connector-go-live.md`** (backup, the three SQL files with their checks, the password of
  `mcp_reader`, `ANALYSIS_DB_URL` on Vercel, the live check, giving access, switching it off). **No SQL file in
  this step.** Admin app only.
- **Go-live, 2026-12-14**: the three SQL files on production at 11:06 am IST (rows 61–63 of the production log;
  run by Claude with the owner's permission for this go-live only, after the backup `prod-2026-12-14-1104`; checks
  49, 50, 51, 52 all true), then `main`. **Still the owner's**: the password of `mcp_reader` and `ANALYSIS_DB_URL` on
  Vercel (steps 3 and 4 of the runbook), a Redeploy, and the first real question from Claude. Until then the
  connector answers "not set up". From then on the owner runs production SQL again.
- **Claude's servers call the connector**, so a test needs a public https address and a production build (only then
  is Claude the one app that may sign in). Vercel previews sit behind Vercel's sign-in wall, so the test ran from
  the developer's computer through Cloudflare's quick tunnel (owner's choice; `cloudflared.exe` in
  `D:\Tech\Meda\tools\cloudflared\`, outside the project). How: `docs/deploy/staging.md`.
- **The real Claude app, 2026-12-14: the sign-in works; Cloudflare's quick tunnel does not carry Claude.** Claude
  names itself `https://claude.ai/oauth/mcp-oauth-client-metadata` with the return address our list expects, and
  got its pass three times. Its questions never arrived: `trycloudflare.com` answers 403 to every caller named
  `Claude-User`, `ClaudeBot` or `anthropic-ai`, and Claude then says "You signed in … but it then refused
  Claude's request". The live address (Vercel) does not block those names. **Anything put in front of the connector
  (a tunnel, a firewall rule against AI bots) must let `Claude-User` through**; the rehearsal checks it first.
  Owner's decision: no second tunnel; the first real question is asked on live.
  - `node admin/scripts/staging-public.mjs <address>`: the staff portal as a production build on STAGING data,
    built for that address (`NEXT_PUBLIC_ADMIN_URL` is part of the build). It refuses to start unless every
    setting names the staging project. It builds into `admin/.next`: stop it before a normal build.
  - `node admin/scripts/analysis-preflight.mjs <address> --as=<staging login>`: the rehearsal of what the Claude
    app does (401 and the notes, Allow screen with Claude's own return address, code, pass, the 24 tools, one
    question, renewal). Staging only; run it after any change to `lib/connect` or the routes of the sign-in.
- **The password of `mcp_reader` is never typed into the SQL Editor** (the editor saves it; the database log keeps
  `ALTER ROLE … PASSWORD` lines, `log_statement = ddl`). `node admin/scripts/analysis-login-password.mjs
  "--pooler=<Transaction pooler address>"` makes it on the owner's computer and walks through three steps: an
  `ALTER ROLE` line with the password's fingerprint only (SCRAM-SHA-256) for the SQL Editor, then ONE sign-in as
  `mcp_reader` (read only) from the owner's computer to show that the password works, and only then the value of
  `ANALYSIS_DB_URL` for Vercel, copied and not shown (so a screenshot gives nothing away). It saves nothing.
  `--show` shows the value instead of copying it; `--print` prints both at once and connects to nothing. Why the
  check (2026-12-14): the owner's first try put a line and a value from two different runs in place, and nothing
  said so until the Vercel log showed "The database refused the read-only login". Tests
  `admin/test/analysis-login-password.test.ts`.
- **The pooler learns a new password within a few seconds** (staging, 2026-12-14: refused 1 second after the
  `ALTER ROLE` line, accepted after 3; after a minute's wait the first login works). So a login that is still
  refused minutes later is a wrong password, not a delay.
- **"Not set up" has three reasons, named in the Vercel log** (`[analysis connector] <tool> failed: …`):
  `ANALYSIS_DB_URL is not set.` · `… must sign in as mcp_reader.` · `The database refused the read-only login…`.
- **Supabase's pooler blocks the whole project after refused logins**: about ten in a few minutes, and every new
  pooler connection is refused for a while ("too many authentication failures"), `staging-migrate.ps1` and
  `prod-readonly.ps1` included. The apps do not use the pooler. So: never try wrong `mcp_reader` passwords in a
  loop; and the connector does not try again for 5 minutes after a refused login (`REFUSED_PAUSE_MS`,
  `isLoginRefused()` in `lib/analysis/db.ts`; it answers "not set up", not "try again"; tests
  `admin/test/analysis-db.test.ts`).
- **Switching the connector off**: one connection or one person at once (Disconnect, Analysis access, Make
  inactive); everyone within seconds by giving `mcp_reader` a new password that is not put in Vercel; for good by
  removing `ANALYSIS_DB_URL` and redeploying. `ALTER ROLE mcp_reader NOLOGIN` does NOT work through the pooler
  (tried on staging).
- **A refused sign-in leaves one line in the server log**, `[analysis sign-in] …` (the name the app gave and its
  return address, through `logText()`; never a code, pass, key or verifier). It is how we learn what a real app
  calls itself; a new app is still added only as one entry in `lib/connect/apps.ts`.
- The Analysis page's steps use the words of today's Claude app (Customize → Connectors → + Add → Add custom
  connector → Continue → Connect); on a Team plan the plan's owner adds the connector once.
- Open for the owner: a line naming Anthropic on the public Privacy page (2026-12-14: not now, decide at go-live);
  which Claude plan the seniors use.

### Counsellor access and moving a counsellor's clients (step 8, owner 2026-11-21)

- Migration `20261121600000_counsellor_clients.sql`, checks `docs/tasks/30-counsellor-clients-verify.sql`, behaviour
  test `supabase/staging/staging-test-counsellor-clients.sql` (rolled back).
- **A counsellor sees only their own clients** (client record, assessments, answers, results, client details, alerts,
  conclusion, PDF, My presentations). A client is assigned (`client_counsellors`) when a presentation is booked with
  that counsellor (trigger on `presentation_bookings`; also when a super admin marks an old purchase's presentation done,
  and once at go-live for old clients with a paid assessment, see "Before the system"); the assignment stays after the
  presentation and after a cancel.
  Super admins see everyone; coordinators and clients unchanged. Enforced by RESTRICTIVE rules on `clients`,
  `attempts`, `attempt_answers`, `attempt_details`, `attempt_results`, `attempt_alerts`, `attempt_conclusions`
  (`counsellor_login()`, `counsellor_client_ids()`, `counsellor_attempt_ids()`); every counsellor read of client data
  goes through RLS, and service-role writes check visibility first (`saveConclusion`). Counsellors add no clients.
- **Move clients** (Team, super admins; same as coordinators): all of a counsellor's clients go to another active
  counsellor (`move_counsellor_clients()`): access moves (old rows get `ended_at`, never deleted), upcoming booked
  presentations (booked, not done, slot not started) move to the new counsellor at the same date and time. When the
  new counsellor is not free at any of those times (`counsellor_move_clashes()`, via `counsellor_slots()`), nothing
  moves and the dialog lists the clashing presentations. Past presentations keep their counsellor. Logged in
  `counsellor_client_moves` (from, to, by, when, client and booking ids; never changed).
- **Make inactive** is refused with "Move their clients first." while a counsellor has clients or upcoming
  presentations (service and trigger `profiles_keep_counsellor_clients`). An inactive counsellor gets no bookings and
  sees nothing at once.

### Before the system (owner, 2026-11-21)

- No historical data: no "Record past presentation", CSV import, "Assign counsellor" or old-payment options. Old
  clients stay as they are; only purchases after go-live run the flow.
- Migrations `20261121700000_before_system.sql`, `20261121700001_before_system_planned.sql`,
  `20261121800000_admin_presentation_done.sql`; checks `docs/tasks/31-before-system-verify.sql` and
  `docs/tasks/32-admin-presentation-verify.sql`; behaviour tests `supabase/staging/staging-test-before-system.sql`
  and `staging-test-admin-presentation.sql` (rolled back).
- `before_system(purchases)` (also a column in the API): paid more than 7 days before go-live (`call_settings`); a
  try never paid: its latest try more than 7 days before go-live. Such a purchase never gets an automatic Payment,
  Assessment or Booking call (trigger `calls_before_system` on `calls`; open ones were closed with "Before the system:
  no automatic call."), plans nothing and is never due or late.
  Purchases shows "Before the system" as its stage; the journey shows "Before the system" on tasks 1–3.
- **Book presentation by hand** (owner decision 2026-11-21, `20261121900000_old_purchases_bookable.sql`): an old paid
  purchase with a completed assessment shows Book presentation in its side panel (the main button; super admins and
  the client's coordinator; same slots and rules as any booking). No Booking call is made for it. Once booked it is
  the normal flow: the counsellor marks it done, then the Package call and the offer.
- **Mark report presentation done** (super admins; for a presentation that already happened outside the system; side
  panel, task 4 of an old paid purchase with a completed assessment and no booking; `AdminPresentationDoneButton`, `presentation_mark_done_admin()`): the counsellor (the
  only active one pre-selected) and the date it happened (today by default, earlier allowed), no slot. Stored as a
  `presentation_bookings` row with `marked_by_admin`, `start_time / end_time` empty and `done_at` set, so everything
  after it is the normal flow with no special code: journey "Done · Marked by admin", the package offer in the client
  app (₹35,000 − ₹3,500 = ₹31,500), the Package call for the client's coordinator (due 2 working hours later),
  Razorpay and manual package payment, and the client assigned to that counsellor. **A presentation row may have no
  slot**: `start_time` is nullable everywhere (`presentationLabel` shows only the date).
- The package offer exists only once a report presentation is marked done (`package_offer()`, unchanged).
- **Go-live, once** (`supabase/go-live/assign-old-clients.sql`, pasted after every migration; it calls
  `go_live_assign_old_clients()`): every existing client (phone) and purchase gets the only active coordinator; every
  existing client with a paid assessment is assigned to the only active counsellor (`client_counsellors.at_go_live`),
  so the counsellor keeps seeing old reports. It stops and changes nothing unless there is exactly one active
  coordinator and one active counsellor. Not a migration: staging (two of each) never runs it.

### Counsellor flow (admin)

- Client → attempt (`/attempts/<id>`): super admins and counsellors see the **counsellor view** (alerts and
  the notes triggered by the client's answers at the top; plan and main area; each section's score, range,
  answered / skipped counts; notable answers, highest first; all answers grouped by section) and **Download
  PDF**, plus the client's typed **client details** below it (never in the PDF). Coordinators see the
  safety alerts only (RLS `can_view_reports()` on answers, results and client details).
- The counsellor view is computed from the pinned version, the stored answers and the stored result
  (`counsellorView` in `@mfb/questionnaire`); nothing is re-scored.
- **Counsellor's conclusion** (migration `20261105000000_attempt_conclusions.sql`, checks
  `docs/tasks/20-conclusions-verify.sql`): at the bottom of `/attempts/<id>`, super admins and counsellors
  write free text about a **completed** assessment and edit it at any time (plain text, up to 20,000
  characters, an empty line = new paragraph; `admin/lib/conclusion.ts`, `lib/services/conclusions.ts`). One
  row per attempt in `attempt_conclusions` with the first author and the last editor (name kept as it was);
  a save is refused when someone else saved in between. Never deleted (trigger). Read only under
  `can_view_reports()`; coordinators and clients never see it in the apps, never in any notification. **Printed
  last in the report PDF as "Overall Summary & Suggested Support Plan"**, always in English, also in a Hindi
  report (owner decisions 2026-11-06), so it is written for the client to read; left out when none is saved.
  Lines "• Label: text" print as bullets with a bold label; a short line above them as a subheading.
- **Draft with AI** (owner request 2026-11-06): a button on the conclusion fills the editor with a Google
  Gemini draft in English (about 250 words, addressed to the client as "you"), in the counsellors' own
  shape: a summary paragraph ("Your responses indicate…", concerns, context from the client's words,
  strengths) · "Suggested Support Plan" with 4–5 "Label: sentence" points · a closing paragraph (progress
  across the sessions; a fitting doctor's follow-up only when the client reported something physical or
  medical). The input is always English (a Hindi report is rebuilt in English for the AI only). Nothing is saved until the counsellor reads, edits and saves.
  Prompt, compact markdown input and answer format in `admin/lib/ai/conclusion-prompt.ts` (tests
  `admin/test/ai-conclusion.test.ts`), the call in `admin/lib/ai/gemini.ts` (Interactions API, plain fetch, `store: false`), the service in
  `lib/services/ai-conclusion.ts`. Sent: age, gender, relationship status, the report's areas / plan / focus,
  the top 12 answers, counsellor notes and the client-details answers. Never the name, phone, email, city or
  report ID; a crisis is sent only as "needs support first", home safety only as "individual sessions only".
  Env (admin, server only): `GEMINI_API_KEY` (billing-enabled project; unset = no button), optional
  `GEMINI_MODEL` (default `gemini-3.8-flash`; when busy it retries once on stable `gemini-3.6-flash`). Listed on
  /privacy as a service provider.
- **Assessments** (`/assessments`, sidebar, all staff): every attempt with its client, newest first; status
  chips (Paid, not started · In progress · Completed, plus **Needs conclusion** for super admins and
  counsellors), a test filter and search (name, mobile, email, report ID). Alerts show as pills; the
  conclusion column only for report roles. Opening a row shows what the role allows.
- Report PDFs are never stored: built on request by `admin/app/attempts/[id]/pdf/route.ts` with
  `@react-pdf/renderer` from the stored report, `Cache-Control: no-store`, file name = report ID. Six parts
  (cover · snapshot · plan · what sessions will work on · next step · overall summary & suggested support
  plan = the saved counsellor's conclusion, in English; empty parts left out). The cover's Prepared for shows the
  name with "Age 30 · Female" under it (owner, 2026-12-04): read from the client record at download
  (`clients.age`, `clients.gender`, as given at registration), not stored in the report; "Prefer not to say" and
  missing values are left out (`clientDetailsLine()` in `admin/lib/report-pdf/client-line.ts`). Layout per
  `brand/MFB_Assessment_Report_Template_A4.pdf` in `admin/lib/report-pdf/`. Colours from
  `brand/mfb-tokens.json`, fonts from `admin/app/fonts`, logos from `admin/assets/report-pdf/`. Hindi PDFs
  use `NotoSansDevanagari-Regular.ttf` / `-Bold.ttf` (static, OFL, licence beside them) in `admin/app/fonts/`
  as a font LIST: Noto first, then DM Sans / Poppins for the Latin letters Noto lacks (name, report ID).
  Never set Hindi text in DM Sans or Poppins alone: DM Sans and Poppins-SemiBold have no Devanagari, and
  the PDF prints garbled letters (seen on 2026-11-06, before the font was added).
  Runtime files must live inside the app (`next.config.ts` traces them into the deployment).

---

## Brand — MFB Brand Kit v1

### Colour

Use tokens, never raw hex in components. Hex lives only in `mfb-tokens.css` and the `@theme` block.

| Token | Hex | Use |
|---|---|---|
| teal | `#145A5A` | Primary: headings, nav, key surfaces |
| night | `#0E4242` | Dark sections, footer, admin nav, hover on teal |
| mist | `#E8F2F0` | Soft fills, selected states, info boxes, pills |
| coral | `#E8745A` | The bindu: dots, icons, focus ring. Never buttons or small text |
| coral-deep | `#B9502F` | Primary buttons (white text), small coral text |
| coral-light | `#F2A58E` | Accents on teal backgrounds only (large text) |
| cream | `#FBF7F2` | Page background |
| white | `#FFFFFF` | Cards, forms, modals |
| sand | `#E6DED3` | Borders, dividers |
| ink / ink-soft / ink-muted | `#1A2A2A` / `#3D5050` / `#5E7474` | Text / secondary / captions |

- Balance per screen: about 60% cream/white, 25% teal, 10% ink, 5% coral.
- Contrast: body text ≥ 4.5:1. White text only on teal, night or coral-deep.
- Service colours (rose, rose-deep, plum, slate, lake) belong to other MFB service lines. Do not use them
  in this product. This product is the MFB Assessments line: Deep Teal.
- Report ranges are shown calmly, never red: a teal bar with the % and the range word.

### Type

- Headings: Poppins — H1 SemiBold 40–48px teal or ink; H2 SemiBold 28–32px teal; H3 Medium 20–22px ink.
- Body: DM Sans Regular 16–18px ink-soft; captions 13–14px ink-muted. Buttons: Poppins SemiBold 16px.
- Times: always 12-hour with am / pm, never 24-hour (owner, 2026-11-21): `hm()` / `slotRange()` in
  `admin/lib/availability.ts`, `hour12: true` in every `Intl` time format, `TimeSelect` instead of a native time input.
  A slot is shown as its whole range: "Sun, 22 Nov 2026, 9:00–9:30 pm" (`presentationLabel`, SQL `presentation_label`).
- Self-hosted with `next/font/local`; fallback Arial.
- Hindi: Noto Serif Devanagari (headings), Noto Sans Devanagari (body), line-height × 1.15 under `:lang(hi)`.

### Logo (`brand/01_Logo/`)

Seven versions × five colour treatments. Before using any logo, list `brand/01_Logo/SVG/` and map the
real file names; never guess a path.

| Version | Use in this product |
|---|---|
| Horizontal | App headers (clients + admin), login screens |
| Horizontal + tagline | Brand moments only (e.g. login hero). Min 180px wide |
| Stacked / Stacked + tagline | Square or tall spaces (empty states, splash) |
| Icon | Favicon, app icon, collapsed admin nav, watermark (8–10% opacity, cropped at a corner) |
| Endorsed ("Founded by Dr. Neha Mehta") | Test selection, payment, booking confirmation, report header |
| Founder seal | Report footer and certificates only. Never in ads or general UI |

| Colour treatment | When |
|---|---|
| Full colour | On cream or white (default) |
| Reverse | On teal or night (e.g. admin sidebar, dark footer) |
| Mono teal / Black / White | One-colour contexts only |

- Minimum sizes: horizontal 120px wide, horizontal + tagline 180px, stacked 80px, icon 16px.
- Clear space: one bindu width on every side; the master files already include it — do not crop.
- Never stretch, recolour, rotate, add effects, rearrange, retype the wordmark, place on busy or
  mid-grey backgrounds, or turn the bubble into a brain.
- Use SVG on the web, PDF in generated PDFs, PNG only where SVG is not supported (email).
- Always `alt="My Fit Brain"`. The endorsed version's alt: "My Fit Brain, founded by Dr. Neha Mehta".

**Logo files.** Each version has its own folder: `brand/01_Logo/SVG/<Folder>/MFB_<Name>_<Treatment>.svg`.
Folders/names: `Horizontal`, `Horizontal_Tagline`, `Stacked`, `Stacked_Tagline`, `Icon`,
`Endorsed_FoundedBy`, `Founder_Seal`. Treatments: `FullColour`, `Reverse`, `MonoTeal`, `Black`, `White`
(e.g. `Horizontal/MFB_Horizontal_FullColour.svg`). `Service_Lines/` holds other MFB service-line lockups;
do not use them here. In the apps, render logos only through `components/brand/Logo.tsx`, which maps
variant × tone to these names. Apps keep a flat copy in `public/brand/logo/` of only the files they render,
so copy the master file there before using a new combination.

### Components

- Buttons: pill. Primary = Coral Deep, white text, one per screen. Secondary = 2px teal outline.
  Bindu Coral is never a button background. The old orange-to-pink gradient is retired.
- Cards: white, 1px sand border, 14px radius, soft shadow `0 6px 24px rgba(20,90,90,0.08)`.
- Pills / labels: mist background, teal text, fully rounded.
- Bindu dot: one coral dot above a headline, max one per screen.
- Icons: lucide outline, rounded ends, 2px stroke, teal. Never mix filled and outline. No brains, pills,
  crosses or medical symbols.
- Touch targets ≥ 44px. Assessment column max 640px; report max 760px; header 56px sticky with logo
  left and `EN | हिं` toggle right.
- Photography (if ever used): real Indian people, natural light, calm. Never head-in-hands, dark/rainy
  scenes, brain illustrations, or a real client.

### Tagline and lines

- Brand line: "Space to speak." — capital S, full stop. Never translated inside the logo.
- Campaign lines allowed: "Talk to someone who understands." · "Understood, in your language."
- Retired everywhere: "We Care For Your Emotions", "Science with a human touch".
- Footer (apps and the report PDF): "Space to speak. · My Fit Brain". No "a unit of MeDa Partners" in the UI or
  the PDF (owner decision 2026-10-31). Only the policy pages (terms, privacy, refund, contact) name the company,
  as "operated by MeDa Partners Pvt Ltd", because the payment gateway requires it.

---

## Copy rules (hard)

- Voice: calm, kind expert. Short sentences, everyday words. Warm, never cute.
- Say: qualified counsellor / therapist / psychologist, consultation, support, screening,
  "Your information stays private", "It's okay to start small".
- Never say: licensed, RCI-registered, clinically validated, cure, guaranteed, fix you, diagnosis names,
  "crazy", "mental", "victim", "before it's too late".
- No fake urgency, countdowns, streaks, confetti, marketing opt-ins, upsells, fake reviews or
  unverified outcome numbers.
- The assessment is "a structured assessment designed by Dr. Neha Mehta". Never "clinically validated".
- "Founded by Dr. Neha Mehta" / "Designed by Dr. Neha Mehta" only, plus exactly "Dr. Neha Mehta, Consultant
  Psychologist" (the report's DESIGNED_BY line). Every other credential still needs approval. Never claim she
  personally reviews or treats every case.
- Discretion: SMS, WhatsApp, email subjects, payment-gateway descriptor and all notifications say only
  "MFB Assessment". Never "Intimacy". Browser tab titles and page metadata stay generic ("My Fit Brain").
- Report text comes only from the version's JSON (titles, range names, meaning and focus lines, closing,
  disclaimer) plus the fixed headings and safety texts in `defaults.ts`. Never generate free text. The one
  exception is the last PDF part, the counsellor's saved conclusion (an AI draft only becomes text there after a
  counsellor saves it).

## Safety (never weaken)

- Under 18 → AGE_STOP screen at registration, end, no client record. The server (never only the browser) keeps
  a minimal record in `age_stops` (verified number, name typed, age entered, when; owner decision 2026-10-31,
  migration `20261031000004_age_stops.sql`) and flags the number's paid purchases refund needed. Nothing else
  from the form is saved. Admin → Under 18 (super admins, coordinators; RLS `can_view_payments()`) lists them;
  Payments shows "Under 18 · name" on their purchases.
- Crisis question = Yes → immediate calm support screen (Tele-MANAS 14416 / 1-800-891-4416, `tel:` links),
  `attempt_alerts` row for the team, report shows the support message first with no plan and no focus lines.
  Coordinator calls within 4 working hours (after 8 PM → by 10 AM next day).
- Home-safety question = Yes → `attempt_alerts` row; individual sessions only; counsellor sees it at the top
  (112 / 181).
- Counsellor `note`s on options are for the care team only, never printed. Flags never change the plan.

## Data and privacy

- Never collect or store free text from clients, with one exception approved by the owner (2026-10-27): the
  client-details answers at the end of an assessment (`attempt_details`, up to 1,000 characters, read only by
  super admins and counsellors, never in the report, the PDF or any notification). Nothing reads these
  texts automatically, except that "Draft with AI" sends them to Gemini when a counsellor presses it; a crisis can
  only be raised by the built-in safety question.
- Scoring runs server-side only. The browser submits option ids; the server loads the pinned version,
  scores, and writes results.
- Every attempt stores its questionnaire version.
- Secrets live in env vars or Supabase Vault. Never commit keys or put them in SQL or code comments.
- Nothing in UI, reports, metadata or code comments may contain a diagnosis name, medical claim, cure or
  guarantee word, price (outside payment), or an unapproved credential.
- DPDP (India) / GDPR: consent before health information; no marketing opt-in on the consent screen.
- Testing phase only: the Renflair API key sits in `20261013000001_renflair_sms_hook.sql`. The owner
  removes it before any push. Do not modify or flag it.

## Database rules

- Never edit an applied migration. Add a new timestamped file in `supabase/migrations/`.
- **Two databases** (`docs/deploy/staging.md`): production `tmifixelvfdtutsakwor` (real data) and staging
  `ndlqjmcpmkkulpinwbxe` (fake data only). Connection strings in `supabase/.env.db` (git-ignored; never print
  them, never pass them on a command line — the scripts hand them to Docker as environment variables).
- **Every database change** = a new file in `supabase/migrations/`, paste-ready (one `BEGIN … COMMIT`), plus
  a separate verification SQL file (`select` only). Then:
  1. **Staging: Claude applies it** — `powershell -File supabase/staging-migrate.ps1` (runs only the files
     staging does not have yet), and runs the verify file with `-Run <file>`. Anything may run on staging.
  2. **Production: Claude never connects to change anything.** Tell the owner exactly: "paste file X into the
     production SQL Editor" (in order), and add X under "To paste later, in order" in
     `docs/deploy/production-log.md`; move it to "Already on production" with the date once the owner
     confirms it ran.
- `PROD_DB_URL` is for read-only, schema-only exports (`supabase db dump`, no data) and nothing else. Never
  read production client data. No local database. Exception, run by the OWNER only: `supabase/prod-readonly.ps1`
  (read-only sessions) takes full backups into `D:\Tech\Meda\backups\` (outside the repo, never in git) and prints
  check files on production. Go-live steps: `docs/deploy/go-live-runbook.md`.
- Never delete data or write deleting SQL without asking first (see the permanent rule at the top).
- Gender, relationship status, staff roles and age limits come only from `lib/options.ts` in each app
  (stored values = English strings; labels via i18n).
- Every new table gets RLS in the same migration.
- **A rule asks its helper once per read** (since `20261211000000`): write `(SELECT public.is_super_admin())`,
  `(SELECT public.get_current_staff_profile_id())`, `(SELECT auth.uid())`, never the bare call (the bare call runs
  for every row). `docs/tasks/49-access-rules-verify.sql` row 1 fails for any rule written the old way: run it
  after every migration that adds a rule.
- Roles: `super_admin`, `coordinator`, `counsellor`, `crm` (since 20261124000000), `pc` (since 20261203100000),
  `analyst` (since 20261212100000). Counsellor-only data (answers, results) lives in tables clients and coordinators
  cannot read (`can_view_reports()`); a CRM, PC or analyst login reads none of it.
- Never trust client metadata for authorisation; check `profiles` / `clients` by `auth.uid()`.
- The schema `analysis` and the login `mcp_reader` belong to the analysis connector (see "Analysis connector"):
  views only, no tables, no access rules; grant `mcp_reader` nothing outside that schema. The connector's sign-in
  tables (`analysis_access`, `analysis_codes`, `analysis_passes`) and its usage log (`analysis_usage`) are in
  `public`, reached only through their functions; never give `mcp_reader` or a browser login a way to read codes
  or passes, and never give `mcp_reader` the usage log.

## Do not touch without an explicit task

`admin/lib/auth.ts`, `clients/lib/phone.ts`, Supabase client helpers, existing RLS policies,
existing migrations, `.env*` files.

## Working conventions

- Windows + PowerShell. Stop dev servers before renaming or moving folders.
- Work on a branch per task; commit in small logical chunks with conventional messages.
- Install from the repo root (`npm install`); never add a lockfile inside an app. Root scripts:
  `dev:clients`, `dev:admin`, `build`, `lint`, `test`. Package: `npm run prompt -w @mfb/questionnaire`.
- Before finishing any task: `npm run lint` and `npm run build` pass in every app you touched, and
  `npm test` passes when a package changed.
- Deploy: two Vercel projects from this repository (Root Directory `clients` / `admin`, install
  `cd .. && npm ci`, include files outside the root). Full steps, env vars and checks:
  `docs/deploy/vercel.md`; a new Supabase project: `docs/deploy/new-supabase-project.md` (exact SQL order).
  Next.js 16 uses `proxy.ts` (the old `middleware.ts` name is deprecated).
- Security headers live in each app's `next.config.ts` (HSTS, nosniff, frame and permissions policy;
  admin also `noindex`). Local-network origins are trusted in development only.
- **Speed** (checked 2026-11-21): every Supabase call is a network trip (~300 ms from a developer's computer, even
  for a call that does nothing; a few ms when the Vercel function region is Mumbai `bom1`, next to the databases in
  `ap-south-1`). A page's time ≈ the number of trips that wait for one another, so:
  - start every read that does not need another read's result at the same time (`Promise.all`); a page should need
    about 3 waves: sign-in → the page's reads → names;
  - never `await` work the page does not show: `calls_sync()` runs with `after()` (a call that reaches its
    30 minutes shows on the next load; paid / completed / booked are instant through the triggers);
  - after a server action that calls `revalidatePath` for the current page, do not also call `router.refresh()`
    (it renders the whole page a second time). Keep `router.refresh()` only after `fetch` to an API route.
- **Admin speed, step 1** (owner, 2026-12-11; admin app only, no SQL; on `main` since 2026-12-11):
  - **Side panels open in the browser** (`admin/components/panel/`). A row is a `PanelLink`: a click changes only the
    address (`?open=<id>`, `history.pushState`), the page is not loaded again. The page wraps its panel in
    `PanelHost`, which shows the panel's frame at once (the client's name, grey placeholders) and asks ONE read-only
    server action for that panel (`app/<page>/panel-actions.tsx`: Purchases and My tasks, CRM, Team follow-ups).
    Closing changes only the address: no trip to the server. The server still renders the panel when the address
    already names one (a reload, a link from another page, and after every save, because `revalidatePath` renders
    the page again) and passes it to `PanelHost` as `children` with `serverId` and `stamp`; it takes the loaded
    panel's place without being rebuilt (the scroll position stays). A new list page with a side panel uses the
    same three pieces; never a `<Link href="?open=…">` for a row of the same page.
  - **Side panels slide** (owner, 2026-12-11; `components/purchases/SidePanel.tsx`, the one panel of Purchases, My
    tasks, a client's page, CRM, Team follow-ups and Counsellor availability): in from the right and out again in
    200 ms while the backdrop fades, like the side sheet of Payments. One open shows two panels one after the other
    (the placeholder, then the content), so `PanelHost` keeps the slide's clock (`PanelSlideContext`) and the
    second carries on where the first is: never a second slide. Closing slides out first, then changes the address.
    A panel the server drew (a reload) does not slide in. Nothing moves when the device asks for less motion.
  - **A panel loader reads inside a server component, never in the action's own body.** React `cache()` (one staff
    check, one read of the staff names per request) works only while React renders; in an action's body every
    service asks again (measured: 18 database calls in 5 steps, against 8 in 2). So the action only checks the id's
    shape and returns `<…PanelLoader id=… />`; that component does the role check and the reads, and renders
    `PanelNote` ("could not be opened") for a row that is not this staff member's. Each loader is listed in
    `READS` in `admin/test/read-only.test.ts`.
  - **Every click shows at once** (`AdminShellClient`): a click on a link to another page marks the menu item, runs
    a thin bar at the top of the content and swaps the content for placeholders with the page's title until the
    page arrives (15 seconds at most); on phones the menu drawer closes at once. A tab or filter of the same page
    shows only the bar. A filter that changes the page from code uses `useGo()` (`components/nav-signal.ts`), not
    `router.push`. There are no `loading.tsx` files (the shell is part of every page, not a layout).
  - **Shared lookups** (`admin/lib/services/lookups.ts`): `staffNames()` and `questionnaireNames()` are read once
    per request and started with `preload()` next to the main read. The linked client's name and each try's
    assessment status come inside the purchases / tasks query (`clients!purchases_client_id_fkey(full_name)`,
    `payments(…, attempts(status))`; same values as the old separate reads, checked for super admin and
    coordinator). `nameLookup()` reads only what a row did not bring (numbers not linked to a client).
  - The read-only banner does not hold a page back: `AdminShell` passes the answer as a promise and the banner shows
    when it arrives. Every save still checks the switch on the server (`readOnlyRefusal()`).
  - Measured on staging with a production build: opening a side panel was 17–23 database calls in 4 steps with the
    whole page loaded again, now 7–9 calls in 2–3 steps for the panel alone, its frame at once; closing was a full
    reload, now no call; My tasks 15 → 11 calls (super admin), 9 → 7 (coordinator), 4 steps → 3.
  - Not done: Vercel Pro (cold starts) and Supabase Pro (owner, 2026-12-11: later, while the team is testing).
- **Admin speed, step 2: access rules ask once per read** (owner's yes, 2026-12-11; on production since 2026-12-11,
  12:10 pm IST; SQL only, no app code). Migration `20261211000000_access_rules_once_per_query.sql`, checks
  `docs/tasks/49-access-rules-verify.sql` (5 rows), behaviour test `supabase/staging/staging-test-access-rules.sql`
  (rolled back).
  - 33 of the 75 access rules called their helper once per row (`public.is_super_admin()`); they now call it once
    per read (`(SELECT public.is_super_admin())`), as the newer rules (CRM, PC, counsellor access) already did.
    Helpers: `is_super_admin`, `get_current_staff_profile_id`, `is_active_staff`, `can_view_payments`,
    `can_view_reports`, `counsellor_login`, `crm_login`, `pc_login`, `auth.uid` (each: no arguments, one
    answer, STABLE). **Who sees or changes what is the same; no data touched; no rule added or dropped.**
  - The file retypes no rule: it takes each rule as the database holds it, rewrites only the helper calls, reads the
    rule back and stops with nothing changed unless only those calls differ. Running it twice changes nothing.
  - The behaviour test reads every table and view in public as every staging login (staff of every role, clients, a
    signed-in stranger, a visitor not signed in), then writes the rules the old way inside the transaction and reads
    again: the same rows for everyone (16 logins × 43 tables and views); the helpers ran 1,242 times against 33,591.
  - Measured before (rolled-back trial): the Purchases list read 36 → 18 ms in the database (super admin), 22 → 15 ms
    (coordinator). The gain grows with the number of rows.
  - `staging-test-counsellor-clients.sql` has one row that says false on today's staging data ("c2 (no bookings)
    sees no clients"): the second fake counsellor now has a client. Staging data, not the rules.

## Status

- Done: Phase 1 (phone OTP via Renflair Auth hook, clients and staff tables with RLS, admin client
  management, coordinator provisioning, bilingual EN/HI UI); folder rename `app/` → `clients/`; brand kit;
  task 01 UI rebrand (`docs/rebrand-audit.md`); task 02 foundation fixes (`docs/tasks/02-findings.md`);
  Razorpay payments (`20261020000000_payments.sql`, checks `docs/tasks/08-payments-verify.sql`); admin
  Payments page (`20261022000000_payments_access.sql`); SMS hook v2 (`20261023000000_sms_hook_v2.sql`,
  debugging `docs/tasks/09-sms-hook-verify.sql`).
- Done: **Task 11 — simple questionnaire system** (`docs/tasks/11-simple-questionnaire-system.md`). Replaces
  tasks 03–06, 08 (question bank), 09 and 10. Run `20261026000000_reset_question_bank.sql` (one-time reset,
  deletes the old question bank and test data — read its header) then `20261026000001_questionnaires.sql`;
  checks `docs/tasks/11-verify.sql`; then import `docs/questionnaires/intimacy.json` and `mind.json` from
  Admin → Questionnaires and publish.
- Open (payments task): GST invoice numbering, its own gap-free series per financial year.
- Done: Hindi PDF font files (`NotoSansDevanagari-*.ttf`) in `admin/app/fonts/` (2026-11-06).
- Open: Intimacy 2.0 workbook (the starting draft comes from v1.1).
- Done: **Client details** (typed answers after the safety questions). Run
  `20261027000000_client_details.sql`, checks `docs/tasks/12-client-details-verify.sql`; then set the list
  in Admin → Questionnaires (or import + publish `intimacy.json`, which carries the six Intimacy questions).
- Done: **Pay first, log in later** (`/pay/<code>`, purchases owned by a phone, claim at login, Start
  creates the attempt). Run `20261031000000_pay_first.sql`, checks `docs/tasks/13-pay-first-verify.sql`.
- Launch cleanup (owner request 2026-10-31, one time): `docs/tasks/17-launch-cleanup.sql` deletes all test
  payments, assessments, clients, under-18 records, coordinators, counsellors and their logins; questionnaires
  and super admins are kept. Checks `docs/tasks/17-launch-cleanup-verify.sql`. Not a migration; never rerun.
- Done: **Offline payments with proof** and proof storage in a Google Shared Drive. Run
  `20261103000000_offline_payments.sql` (replaces the CHECK rules on `payments.provider` / `payments.status` with
  wider ones, owner-approved 2026-11-03; no data removed), then `20261103000001_drop_google_drive_connection.sql`
  (drops only the unused OAuth token table, owner-approved for that step only), checks
  `docs/tasks/18-offline-payments-verify.sql`; then set the three `GOOGLE_*` service-account variables.
- Done: **Staging database** (2026-11-04): built from a schema-only export of production
  (`supabase/baseline/`), all 22 migrations recorded, fake data from `supabase/seed-staging.sql`. Dashboard
  settings still to copy by hand: checklist in `docs/deploy/staging.md`. Files on production:
  `docs/deploy/production-log.md`.
- Done: **Counsellor's conclusion and the Assessments page** (`20261105000000_attempt_conclusions.sql`, on
  production 2026-11-05; checks `docs/tasks/20-conclusions-verify.sql`).
- Set aside on 2026-11-20 (owner decision): Task 12 (Gold journey FMS) and Task 13 (coordinator orders). Never on
  production; removed from staging; the code is only in local branch `archive/fms-2026-11-20` and
  `D:\Tech\Meda\mfb-backup-2026-11-20.bundle`. Do not reuse it unless the owner asks.
- Done: Next.js 16.4.6 in both apps (security advisory on 16.4.2), on `main` 2026-11-20.
- **Done: go-live, 2026-11-21, 5:52:58 pm IST.** Steps 1–11 (purchases, calls, availability, booking, presentation,
  packages, counsellor access, before the system) are on production: 18 files and the one-time go-live step
  (coordinator Reetu, counsellor Preeti, 18 clients assigned), all 110 checks true. Claude ran it with the owner's
  permission for that go-live only; from then on the owner runs production SQL again (Database rules). Backup
  taken just before: `D:\Tech\Meda\backups\prod-2026-11-21-1751\`. Details: `docs/deploy/production-log.md`.
- **Done: repeat tries and payments, 2026-11-23, 3:37 pm IST** (branch `step-repeat-payments`, merged into `main`):
  `20261123000000_repeat_payments.sql` and `20261123300000_purchase_finished.sql` on production, checks 34 and 35 all
  true; Claude ran them with the owner's permission for that go-live only, after a backup
  (`D:\Tech\Meda\backups\prod-2026-11-23-1537\`). From then on the owner runs production SQL again.
- **Done: new call choices and Add assessment payment, 2026-11-23, 4:58 pm IST** (branches `step-call-choices` +
  `step-assessment-payment-button`, merged into `main`): `20261123400000_call_choices.sql` on production, check 36 all
  true; run by Claude with the owner's permission for that go-live only, after a backup
  (`D:\Tech\Meda\backups\prod-2026-11-23-1658`). From then on the owner runs production SQL again.
- **Done: package part payments, handover to CRM, CRM role and page, the Pending payment call and the start amount in
  2 payments, 2026-11-25, 12:10 pm IST** (branches `step-package-part-payments-crm` + `step-package-pending-payment-call`,
  merged into `main`): `20261124000000_package_part_payments_crm.sql` and `20261125000000_package_pending_payment_call.sql`
  on production, run by Claude with the owner's permission for that go-live only, after a backup
  (`D:\Tech\Meda\backups\prod-2026-11-25-1209`); no checks on production (owner's decision). CRM staff: Anushka. From
  then on the owner runs production SQL again.
- **Done: CRM sessions and Session feedback, 2026-11-30, 12:25 pm IST** (branches `step-crm-sessions` +
  `step-session-feedback`, fast-forwarded into `main` and pushed): the seven files (rows 48–54 of
  `docs/deploy/production-log.md`) on production, checks 39–43 all true; rehearsed first on a local copy of the backup.
  Run by Claude with the owner's permission for that go-live only, after a backup
  (`D:\Tech\Meda\backups\prod-2026-11-30-1223`). From then on the owner runs production SQL again.
- **Done: Session feedback removed, 2026-12-03, 4:40 pm IST** (owner request; branch `step-remove-session-feedback`,
  fast-forwarded into `main` and pushed): `20261203000000_remove_session_feedback.sql` on production after the admin app
  was live, check 44 all true (39–42, 37, 38 too); production had no feedback rows. Run by Claude with the owner's
  permission for that go-live only, after a backup (`D:\Tech\Meda\backups\prod-2026-12-03-1639`). From then on the
  owner runs production SQL again.
- **Done: Process coordinator (PC) and Team follow-ups, 2026-12-04, 12:53 pm IST** (branches `step-pc-follow-ups` +
  `step-pc-journey`, fast-forwarded into `main` and pushed): `20261203100000_pc_follow_ups.sql` on production, check 45
  all true (37, 40 too); run by Claude with the owner's permission for that go-live only, after a backup
  (`D:\Tech\Meda\backups\prod-2026-12-04-1252`). Then add the PC login in Admin → Team. From then on the owner runs
  production SQL again.
- **Done: Reschedule presentation and age / gender on the report PDF, 2026-12-04, 4:02 pm IST** (branches
  `step-presentation-reschedule` + `step-report-age-gender`, fast-forwarded into `main` and pushed):
  `20261204000000_presentation_reschedule.sql` on production before the admin app, check 46 all true (25, 30 too); run
  by Claude with the owner's permission for that go-live only, after a backup (`D:\Tech\Meda\backups\prod-2026-12-04-1601`).
  From then on the owner runs production SQL again.
- **Done: Read-only mode, 2026-12-05, 11:43 am IST** (branch `step-read-only-mode`, fast-forwarded into `main` and
  pushed): `20261205000000_read_only_mode.sql` on production before the admin app, check 47 all true (6/6), the switch
  off; run by Claude with the owner's permission for that go-live only, after a backup
  (`D:\Tech\Meda\backups\prod-2026-12-05-1142`). From then on the owner runs production SQL again.
- **Done: custom payment plans, 2026-12-05, 2:32 pm IST** (branch `step-package-plans`, fast-forwarded into `main` and
  pushed): `20261205100000_package_plans.sql` on production before the admin app, check 48 all true (10/10; 27, 37–40,
  42, 47 too); run by Claude with the owner's permission for that go-live only, after a backup
  (`D:\Tech\Meda\backups\prod-2026-12-05-1431`). No custom plan exists on production yet. From then on the owner runs
  production SQL again. After it: the data update from the team's sheet (see `data-update/`, local only).
- **Done: policy tick box, 2026-12-07** (branch `step-policy-consent`, fast-forwarded into `main` and pushed): the
  required Terms / Privacy (/ Refund) tick box at registration and on both payment screens, refund policy covering the
  package, privacy page without an under-18 refund line. Client app only; no SQL.
- **Done: Purchases on a client's page, clickable client rows, 2026-12-11** (branch `step-client-purchases`,
  fast-forwarded into `main` and pushed): admin app only, **no SQL**. Tested on staging with the fake logins.
- **Done: admin speed, steps 1 and 2, 2026-12-11, 12:10 pm IST** (branches `step-admin-speed` +
  `step-access-rules-speed`, fast-forwarded into `main` and pushed). Step 1, admin app only, no SQL: side panels open
  at once and load only their own content, every click shows a loading state, fewer database trips per page. Step 2:
  `20261211000000_access_rules_once_per_query.sql` on production (33 existing access rules ask their helper once per
  read; owner's yes for changing them; same access, no data touched), check 49 all true (5/5; 21, 30, 37, 39–41, 45,
  47, 48 too); run by Claude with the owner's permission for that go-live only, after a backup
  (`D:\Tech\Meda\backups\prod-2026-12-11-1209`). From then on the owner runs production SQL again. See "Admin
  speed" in Working conventions.
- **Done: the Payments page in three lists, and side panels that slide in and out, 2026-12-11** (branches
  `step-payments-page` + `step-smooth-panels`, fast-forwarded into `main` and pushed): All · Assessment payments ·
  Package payments, money cards for each, one Filters button with a side sheet, one table, export of the list on
  screen; the side panel of the other pages slides like the Payments sheet. Admin app only; **no SQL**. Tested on
  staging with the fake logins.
- **Done on production except the owner's two settings: the read-only analysis connector (MCP), 2026-12-14,
  11:06 am IST** (branches `step-analysis-mcp` (research) →
  `step-analysis-views` (step 1) → `step-analysis-server` (step 2) → `step-analysis-signin` (step 3) →
  `step-analysis-tools` (step 4) →
  `step-analysis-go-live` (step 5), fast-forwarded into `main` and pushed): `20261212000000_analysis_views.sql`,
  `20261212100000_analysis_signin.sql` and `20261212200000_analysis_usage.sql` on production before the admin app,
  checks 50 (28/28), 51 (22/22), 52 (15/15) and 49 (5/5) all true (30, 37, 45, 47, 48 too); run by Claude with the
  owner's permission for that go-live only, after a backup (`D:\Tech\Meda\backups\prod-2026-12-14-1104`). From then
  on the owner runs production SQL again. **Still the owner's**: the password of `mcp_reader` and
  `ANALYSIS_DB_URL` on Vercel (`docs/deploy/analysis-connector-go-live.md`, steps 3 and 4), then the first real
  question from Claude; until then the connector answers "not set up". How it was built: Research
  (`docs/tasks/50-analysis-mcp-research.md`) and step 1, the report views and the read-only database login, on
  STAGING since 2026-12-12: `20261212000000_analysis_views.sql`, check 50 all true (28/28), behaviour test 36/36.
  Step 2
  (2026-12-12): the server at `/api/mcp` and the first six tools, tried on staging data through `next dev`; no SQL
  file. Step 3 (2026-12-12): the sign-in (Allow screen, passes, Analysis access per person in Team, the Analyst role,
  the Analysis page) on STAGING: `20261212100000_analysis_signin.sql`, check 51 all true (22/22), behaviour test
  94/94. Step 4 (2026-12-14): the other 18 tools (24 in all) and the
  usage log with the Questions asked card, on STAGING: `20261212200000_analysis_usage.sql`, check 52 all true (15/15),
  behaviour test all true; all 24 tools tried on staging data. Step 5
  (2026-12-14, branch `step-analysis-go-live`): the rehearsal of the Claude app passes on a production build with
  staging data through a public test address; the production steps are written
  (`docs/deploy/analysis-connector-go-live.md`); no SQL file in this step. The real Claude app signed in on staging
  (three passes); its questions could not be tried there, because Cloudflare's free test address blocks Claude's
  servers, so the first real question is asked on the live address. See "Analysis connector".
- Built 2026-12-20 (branch `step-ankush-os-app`, not merged): **Ankush OS may connect to the analysis connector**
  (one entry in `lib/connect/apps.ts`, tests, the Allow screen names the app). Admin app only; no SQL.
- Next: Task 07 — polish.
