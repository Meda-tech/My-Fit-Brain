# Task 50 — Read-only analysis connector (MCP): research

Research only. Nothing is built, no SQL was written, nothing changed in the apps or the databases.
Date: 2026-12-12. Branch: `step-analysis-mcp`.

## 1. What the owner asked for

- A connector (an "MCP server") for the My Fit Brain system that senior people in the company add to **their own
  Claude** (web or desktop) and then ask questions in plain words: how many people came, how many are Not interested,
  is Reetu making her calls on time, payments, CRM, sessions, the team.
- **Read only.** Through the connector nobody can get any work done inside the system.
- Easy to share: a person gets access **by logging in** (or another simple way).
- Company people only. They may see the client's **name and the last 4 digits of the number**. No assessment
  reports or anything like them.

## 2. Short answer

Yes. It fits the system well and needs no new paid service.

- One new address in the admin app: `https://admin.myfitbrain.app/api/mcp`.
- A senior opens Claude → Customize → Connectors → Add custom connector → pastes that address → Claude opens **our
  own login page** → they sign in and press **Allow** → done. The same connector then works in Claude on the web,
  the desktop app and the phone.
- The connector offers **24 tools**, all read only (section 7).
- The connector reads the database with **its own login that cannot write and cannot see** full phone numbers,
  reports, answers or notes (section 5).

## 3. What was checked

| What | How |
|---|---|
| Our data | The real shape of the staging database (every table, allowed value, function and write rule), read with a `select`-only file |
| Our code | How the screens already decide "stage now", "late", working hours, call names and labels (`admin/lib/purchases.ts`, `calls.ts`, `follow-ups.ts`, `journey.ts`, `sessions.ts`) |
| Claude | Anthropic's connector documentation: plans, sign-in, limits, read-only tools |
| ChatGPT | OpenAI's custom MCP documentation |
| The MCP standard | The current specification (2026-07-28) and its sign-in rules |
| Building blocks | The official TypeScript MCP library, Vercel's adapter, Supabase's own OAuth server, Better Auth, hosted sign-in services, and a read-only Postgres login through Supabase's pooler |

Main sources:
`claude.com/docs/connectors/building` (+ `/authentication`, `/testing`, `/troubleshooting`),
`support.claude.com/en/articles/11175166`, `platform.claude.com/docs/en/api/ip-addresses`,
`modelcontextprotocol.io/specification/2026-07-28`, `ts.sdk.modelcontextprotocol.io/v2`,
`vercel.com/docs/mcp/deploy-mcp-servers-to-vercel`, `supabase.com/docs/guides/auth/oauth-server`,
`supabase.com/docs/guides/database/connecting-to-postgres`, `developers.openai.com/api/docs/guides/custom-mcp-server`.

## 4. How people connect

### What Claude supports (confirmed)

- **Every Claude plan** can add a custom connector (Free: one only). On a **Team / Enterprise** plan an Owner adds
  it once for the company, then each member presses Connect and signs in.
- **One setup for web, desktop and mobile.** The connector belongs to the Claude account. Nothing is installed on
  anyone's computer. Claude's servers call our address (so the address must be public, HTTPS, port 443).
- **Sign-in ways Claude accepts:** a login page of ours (OAuth), a personal access key pasted once, or no sign-in.
- **Limits:** one answer up to about 150,000 characters; one tool call up to 240 seconds. Far more than we need.
- **Read-only tools:** a tool marked read only can run without Claude asking for confirmation each time; on a Team
  plan the Owner can set "read-only tools: always allow".
- **ChatGPT:** custom connectors are confirmed only for **Business and Enterprise** workspaces, web only. Same kind of
  sign-in. Build for Claude first; ChatGPT is a small addition later (one more allowed app).

### Recommended: sign in with the admin portal login

1. Claude calls our address with no pass → we answer "sign in needed" and say where.
2. Claude opens `admin.myfitbrain.app` in the person's browser. They sign in with their admin email and password
   (the login we already have) and see one screen: **"Allow Claude to read My Fit Brain analysis data? Read only."**
   → Allow.
3. We hand Claude a pass that works **only at the connector's address**. Claude renews it by itself; the person
   stays connected.
4. On every question we check again that the person is still active and still allowed. **Make inactive in Admin →
   Team = access gone at once.**

Who may sign in (to decide, section 10): super admins, plus a new **read-only role** for seniors who should not work
in the admin portal (shown as "Analyst"; they see one page with the connector's address and how to add it).

### Simpler alternative: a personal access key

A super admin creates a key for a named person in Settings; the person pastes address + key into Claude once.
No password to remember. Weaker: the key is a secret that travels by message, and on a Claude Team plan one key is
shared by everyone in the company (we no longer know who asked). Fine as a first test, not as the final way.

### Why not Supabase's own "OAuth server" (checked and rejected)

- **Any** user of the project can complete it, also a client who logs in with phone OTP, unless we refuse them
  ourselves.
- The pass it gives is a **normal staff sign-in token**. For a super admin that token can change client records and
  staff accounts and read reports (checked against our access rules). Claude would hold that token.
- Its Allow screen must live under the project's one "Site URL" (ours is the client app), it is in beta, and its
  pass is not tied to the connector's address as the MCP standard asks.

So: **our own small sign-in step inside the admin app**, with passes that are useless anywhere else. The official MCP
library no longer ships a sign-in server, so this part is ours: four small addresses (who may sign in, authorize,
token, and the "where to sign in" notes), a closed list of allowed apps (Claude's published app ID and its one return
address `https://claude.ai/api/mcp/auth_callback`), PKCE, renewing passes that rotate. No open registration.

## 5. Read only: the locks

| # | Lock | What it stops |
|---|---|---|
| 1 | **No tool that changes anything.** 24 tools, all "read"; each is marked read only for Claude | The AI has nothing to press |
| 2 | **Fixed questions, no free SQL.** Each tool is a tested read with typed inputs | Guessing at tables, clever inputs |
| 3 | **Its own database login** (`mcp_reader`) with rights on **one new schema of report views** and nothing else: no write right anywhere, no right on any real table | Even a bug in our code cannot write, and cannot reach a full phone number, a report, an answer or a note: the login simply cannot see them |
| 4 | **Every read runs inside a read-only transaction with a time limit** | A slow or wrong read hurting the live system |
| 5 | **Passes work only at the connector's address**, are stored only as fingerprints, and are checked against the person's status on every call | A leaked pass being used on the admin portal or the database |
| 6 | **Usage log:** who asked which tool, when, how many rows | Knowing afterwards who looked at what |

Honest note on lock 3: a Postgres login can switch off its own "read-only" default, so that setting is only a guard
rail. The real lock is that the login is **granted nothing to write to**. This is also why there is **no free-SQL
tool**: some old database functions are open to every login, and only fixed reads keep them out of reach.

The connector does write three small things of its own, never business data: sign-in codes, passes, the usage log.

## 6. What is shown and what is never shown

| Shown | Never shown |
|---|---|
| Client **name** and **"mobile ending 4521"** (a number never registered: "Number ending 4521") | The full phone number, email |
| Assessment name and code, dates, amounts, payment status and method | Assessment answers, scores, reports, the PDF, counsellor's conclusion |
| Journey steps and times: tried, paid, logged in, started, completed, booked, presentation done, package, sessions | Client details (typed answers), **session notes** |
| Calls: kind, owner, due, each attempt (who, when, choice, fixed reason, follow-up) | **Call notes** and other text typed by staff (to decide, section 10) |
| Staff names and roles | Staff emails, passwords |
| Package, plan, instalments, sessions (number, counsellor, slot, done) | Payment proof links, Razorpay IDs, reference IDs |
| Counts by city / state / gender / age band (to decide, section 10) | Safety alerts (to decide, section 10) |

Where the data goes: each answer travels through Anthropic's servers and stays in that person's Claude chat history.
So (a) the public Privacy page should name it, like Gemini is named today, and (b) seniors should use a company
Claude plan, or check the privacy setting on a personal one (section 10).

## 7. The tools (24)

Common to all: dates are India dates, `from` / `to` inclusive (default: the last 30 days); money in rupees; times in
India time, 12-hour; a person is named in plain words ("Reetu") and matched to the team list; lists come 50 at a time
(up to 200) with a "next" marker; every tool is marked read only and has a plain title.

(As built in step 4: the four `summarise_…` tools of this plan are named `get_purchase_summary`,
`get_client_summary`, `get_payment_summary` and `get_session_summary`, because every tool name starts with
get / list / find. Section 16 has the tools as they are.)

### A. Start here

| Tool | Answers | Reads |
|---|---|---|
| `get_guide` | What the words mean (purchase, try, stage, open, before the system, late, working hours), which tool answers which question, what is not available, the go-live date | fixed text |
| `list_staff` | Who is in the team: name, role, active, how many clients / packages they have, open and late tasks now | profiles, client_coordinators, client_crms, client_counsellors, calls |

### B. The whole business

| Tool | Answers | Reads |
|---|---|---|
| `get_overview` | The headline numbers for a period, next to the period before: tries, paid purchases, money received (assessment / package, Razorpay / manual), assessments completed, presentations done, packages started, sessions done, Not interested, refunds needed, late tasks now | purchases, payments, package_payments, attempts, presentation_bookings, package_sessions, calls |
| `get_funnel` | "How many came and how far did they get": of the people who tried (or paid) in a period, how many reached each step — paid → logged in → started → completed → presentation booked → presentation done → first package payment → package started → fully paid — with % and the usual time between steps; split by assessment, coordinator, month or source | purchases, purchase_payments, payments, attempts, presentation_bookings, package_payments |
| `get_trend` | One number over time (per day, week or month): tries, paid purchases, money, registrations, assessments started / completed, presentations booked / done, packages started, sessions booked / done, calls made, Not interested; optional split | as above |

### C. Clients and purchases

| Tool | Answers | Reads |
|---|---|---|
| `find_clients` | Find a client by name or last 4 digits; or list clients of a coordinator / CRM / counsellor, by registration date or place | clients, client_coordinators, client_crms, client_counsellors |
| `get_client_timeline` | One client's whole story in time order: tries, payments, assessment started / completed, every call and call attempt, presentation, package payments, sessions | purchases, payments, attempts (times only), calls, call_logs, presentation_bookings, package_payments, package_sessions |
| `list_purchases` | Purchases and unpaid tries, filtered by status (unpaid try · paid · refunded · cancelled · not interested · before the system), stage now, assessment status, coordinator, assessment, dates, open / finished | purchases, purchase_stages, payment_attempts, attempts, presentation_bookings |
| `get_purchase_summary` | "How many are at each stage right now": counts and amounts grouped by status, stage now, assessment, coordinator, source, month | same |
| `list_not_interested` | Everyone marked Not interested: at which call (Payment, Assessment, Booking, Package, Pending payment), the reason (Too costly · Not now · Wrong number · Other), who marked it, when, how many calls were made first; totals by reason, by call and by person | purchases.closed_reason, calls.outcome, call_logs |
| `get_client_summary` | Who our clients are, as counts only: by city, state, gender, age band, month of registration; under-18 stops as a count | clients, age_stops |

### D. The team

| Tool | Answers | Reads |
|---|---|---|
| `list_calls` | Calls, filtered by kind, team, owner, open / closed, result, due date, late now, client; each with its number of attempts and the last one | calls, call_logs, purchases |
| `list_call_attempts` | Every "Mark as call done": who, when, choice, reason, follow-up set, whether it was on time and how late | call_logs, calls |
| `get_call_report` | **"Is Reetu calling on time?"** Per person for a period (and per day if asked): calls given, calls that fell due, calls with at least one attempt, attempts made (talked · not picked · not interested), % on time, usual and worst delay in working time, follow-ups kept, calls the client closed by doing the step, late right now | calls, call_logs, purchases, purchase_stages |
| `get_open_tasks` | What is open and late right now, by person: the same list as Team follow-ups (calls of coordinators and CRM; presentations and sessions not marked done) | calls, presentation_bookings, package_sessions |
| `get_team_scorecard` | One card per coordinator, CRM or counsellor for a period. Coordinator: clients, tries → paid, paid → completed, completed → booked, presentation → package, money collected, manual payments recorded, Not interested. CRM: packages, sessions done against expected, money collected after the handover, packages waiting for money or a booking. Counsellor: presentations and sessions (booked, done, marked late, cancelled, rescheduled), presentations that became packages | all of the above |

### E. Money

| Tool | Answers | Reads |
|---|---|---|
| `list_payments` | The Payments page as a list: All / Assessment / Package, with status, method (Razorpay · Manual · UPI · Bank transfer · Other), dates, who recorded it, accounts check | payments, package_payments (each read on its own, joined in the app, as on the Payments page) |
| `get_payment_summary` | Money received by day / week / month, kind, method, assessment, and who collected it; also tries not paid, failed, share of tries that paid, refunds needed and refunded | same |
| `list_pending_money` | Money still to come or to sort out: packages with a balance (paid so far, remaining, the next instalment and for which session), part payments below the start amount, refunds needed, manual payments whose accounts check is pending | package_payments, package_plans, packages, purchases, purchase_payments |

### F. Presentations, packages, sessions

| Tool | Answers | Reads |
|---|---|---|
| `list_presentations` | Report presentations: slot, counsellor, client, booked by, status (booked · done · cancelled · not marked done), reschedules, marked by admin | presentation_bookings, presentation_booking_moves |
| `list_packages` | Packages: client, CRM, started, plan (standard / custom), paid and remaining, sessions done, next session, next instalment, the open call | purchases (package), package_payments, package_plans, package_sessions, calls |
| `list_sessions` | Sessions: number, counsellor, slot, booked by, done at, reschedules; by counsellor, CRM, client, dates, status | package_sessions, package_session_moves |
| `get_session_summary` | Sessions by counsellor, week, month or session number; how many packages reached each session (drop-off); days between sessions; booked but not marked done | same |
| `get_counsellor_availability` | Per counsellor and day: slots free, booked and off, and how full the days are | counsellor_slots() |

### Later, if wanted

- Ready-made questions ("Daily team check", "Weekly review", "Monthly money report") that appear in Claude as one tap.
- ChatGPT (Business / Enterprise workspaces).

## 8. The meanings the tools will use (same as the screens)

- **Came / tried** = a row started on the pay page or by a manual payment; **paid** = money received and not refunded.
- **Stage now** = exactly what Purchases shows (`currentStage`, `stageText`): Payment · Assessment not started /
  started · Presentation booking · Report presentation · Package call · Package started – with CRM · All done ·
  Before the system.
- **Not interested** = an unpaid try closed that way on the Payment call, or an Assessment / Booking / Package /
  Pending payment call closed that way.
- **Calls given** to a person in a period = calls of their clients that started showing in it; **fell due** = their
  due time is in it.
- **An attempt is on time** when it was made at or before the due time in force then: the call's first due time, or
  the follow-up time set at the attempt before, or 2 working hours after a reopen. **A call is handled on time** when
  its first attempt was on time or the client did the step before it fell due.
- **Late now** = open and past its due time (as My tasks and Team follow-ups). **How late** is counted in working
  time, Mon–Sat 9:00 am–6:00 pm (`workingMinutesBetween`).
- **Received** = paid and not refunded, in both kinds, as on the Payments page.

## 9. Building blocks

| Piece | Choice | Why |
|---|---|---|
| Where it lives | A route in the admin app, `admin/app/api/mcp/route.ts` | Same deploy, same region as the database (Mumbai), reuses the tested rules and labels in `admin/lib`. `/api/*` already skips the login redirect |
| MCP library | `@modelcontextprotocol/server` 2.x (official; current standard 2026-07-28, also serves older Claude connections) + `zod` 4 | Stateless: nothing to keep between requests, no Redis. Optional helper: Vercel's `mcp-handler` 2.x |
| Sign-in | Our own small step in the admin app (section 4) | Passes that work nowhere else; uses the staff login we have |
| Database read | A new login role through Supabase's pooler (`postgres` driver, transaction mode, no prepared statements) | The lock in section 5. Fallback if the pooler gives trouble: read-only database functions called the way the app calls them today |
| Screens | "Allow" screen; Admin → Settings → **Analysis access** (who is connected, last used, Disconnect); the new role in Admin → Team | Plain, one main button |
| Testing | MCP Inspector against local dev on staging data; then real Claude through a public test address (there is no "staging" inside Claude) | |

SQL (additive only, staging first, owner pastes on production):

- a new schema `analysis` with the report views (masked: name + last 4 digits) and a few read-only functions
  (**done, step 1**: `20261212000000_analysis_views.sql`);
- the login role `mcp_reader` with rights on that schema only (its password is set by the owner by hand, never in a
  file) (**done, step 1**, same file);
- three small tables of the connector itself: sign-in codes, passes, usage log (with access rules). **Moved to
  step 3** (2026-12-12): they are designed together with the sign-in code that uses them, so the file never has to
  be changed after it ran;
- if the new role is chosen: a wider allowed-values list for `profiles.role` (standing permission) and "not this
  role" rules next to the existing ones, exactly as was done for the PC role.

New settings (admin, server only): the read-only login's connection string (`ANALYSIS_DB_URL`). (Step 2 also had a
developer key, `ANALYSIS_DEV_TOKEN`, under `next dev` only; step 3 removed it: everyone signs in.)

Files on the "do not touch" list: none need changing. The login page gets one small change (return to the Allow
screen after signing in); `lib/auth.ts`, the Supabase helpers and existing rules stay as they are.

## 10. Decisions for the owner

1. **Sign-in:** the admin login with an Allow screen (recommended), or personal access keys.
2. **Who:** super admins, plus a new read-only role for seniors (recommended), and the first names.
3. **Beyond name + last 4 digits:** may the tools give counts by city / state / gender / age band? (Recommended: yes,
   as counts only; relationship status left out.)
4. **Text typed by staff** (call notes; reasons for a cancelled or rescheduled presentation or a custom plan):
   recommended **no** at first, only the fixed choices.
5. **Safety alerts:** recommended left out completely.
6. **Privacy:** add Anthropic (Claude) to the public Privacy page's service providers; and which Claude plan the
   seniors use (a company Team plan is the cleanest: the Owner adds the connector once and removes a person in one place).
7. **ChatGPT:** later, or never.

## 11. Things found that the owner should know

- **Who owned a call in the past is not kept.** After "Move clients", old calls show under the new coordinator.
  "Calls given to Reetu" therefore means her clients today; "calls made by Reetu" is exact, because every attempt
  keeps who made it.
- **Calls exist only since go-live (21 Nov 2026).** Older purchases are "Before the system" and have no call history.
- **A call's first due time is kept for Assessment, Booking and Package calls** (in the journey). For Payment and CRM
  calls it follows from the rule (start + 2 working hours; Reminder at its fixed time). The build checks this against
  real rows; if one kind cannot be worked out safely, one small added column will keep it from then on.
- Not confirmed by Claude's documentation: a limit on the number of tools (24 is ordinary), and how Claude shows
  structured answers (we return plain text that always works).

## 12. Proposed steps (each on staging, each stops for the owner)

1. SQL: the `analysis` schema and the read-only login; checks and a behaviour test. **Done on staging, 2026-12-12**
   (see "Step 1: what was built" below).
2. The server and the first tools (guide, staff, overview, call report, open tasks, purchases). **Done on staging,
   2026-12-12** (see "Step 2: what was built" below).
3. Sign-in: the Allow screen, passes (with the connector's own tables), Analysis access per person in Team, the new
   Analyst role in Team. **Done on staging, 2026-12-12** (see "Step 3: what was built" below).
4. The remaining tools, tests, usage log. **Done on staging, 2026-12-14** (see "Step 4: what was built" below).
5. Real Claude against staging data; the owner tests; then production SQL, the new setting, and the seniors connect.
   **2026-12-14: rehearsed; the real Claude app signed in on staging; the SQL and the app are on production. Still
   the owner's: the password, the Vercel setting and the first real question** (see "Step 5" below).

## 13. Step 1: what was built (staging, 2026-12-12)

Files: `supabase/migrations/20261212000000_analysis_views.sql` · checks `docs/tasks/50-analysis-views-verify.sql`
(28 rows) · behaviour test `supabase/staging/staging-test-analysis-views.sql` (36 rows, rolled back). Additive only:
nothing existing was changed and no row was written.

**The login `mcp_reader`.** May read the 17 views below and call the 6 functions they need; nothing else is granted
to it. Its sessions start read only, 15 seconds a query. It cannot log in until a password is set by hand.

**The 17 report views** (schema `analysis`; a client is a name + `mobile_ending`; money in paise; times as stored):

| View | One row is | Used for |
|---|---|---|
| `staff` | a staff member (name, role, active) | who is in the team |
| `questionnaires` | an assessment (code, name) | names |
| `people` | a number that ever came (registered or not) | "how many came", finding someone |
| `clients` | a registered client (gender, age band, city, state, coordinator, CRM, counsellors) | client counts and groups |
| `purchases` | an assessment purchase or open try, as on Purchases | the funnel: `stage_now`, tries, assessment, presentation, package, `not_interested_at` |
| `stages` | one of the five journey steps of a purchase | planned and actual times |
| `assessment_payments` | an assessment payment or try | money, methods, failed tries, refunds |
| `package_payments` | a package payment or try | package money, before / after the handover |
| `calls` | a call of the team | `first_due_at`, `response`, `late_now`, attempts |
| `call_attempts` | one "Mark as call done" | who called, `result`, `on_time`, follow-up |
| `call_events` | something that happened to a call by itself | created, paid, booked, reopened ... |
| `presentations` | a report presentation booking | booked, done, not marked done, cancelled, reschedules |
| `packages` | a started package, as on CRM | paid, remaining, sessions, next instalment, open call |
| `sessions` | a package session | booked, done, not marked done, reschedules |
| `open_tasks` | an open task right now, as on Team follow-ups | who is late |
| `under_18_stops` | an under-18 stop (dates only) | counts |
| `settings` | one row: go-live, the package, the working day | the rules behind the answers |

Functions: `counsellor_days(from, to)` (free / booked / off slots per counsellor and day, 93 days at most) for the
tools; `purchase_flags`, `working_due`, `reminder_due`, `package_next`, `safe_text` for the views.

**Never in any view** (checked by the verify file from the database's own records of what each view reads): a full
number, an email, relationship status, exact age, an assessment answer / result / report, a client detail, a safety
alert, a counsellor's conclusion, a session note, a note or reason typed by staff, a proof link, a reference or
Razorpay ID. Text written by the payment gateway or by a rule passes through `safe_text()`, which blanks anything
that looks like an email / UPI id or 6+ digits.

**How "on time" is worked out.**

- `calls.response` says what happened by the call's FIRST due time: `called_on_time` · `called_late` ·
  `closed_before_due` (no call needed: the client did the step) · `closed_after_due` (nobody called before it was
  due; it closed later by itself) · `open_overdue` · `open_not_due` · `no_call_due` (closed by the go-live /
  before-the-system / not-needed rule).
- `call_attempts.on_time`: the attempt was made at or before the due time in force then (the first due time, or the
  follow-up set by the attempt before it).
- A call's first due time is its own due time while nobody changed it. After a follow-up or a reopen it is worked
  out by the rule (checked on staging: start + 2 working hours for 92 of 92 untouched Payment, Assessment, Booking,
  Package, Welcome, Session booking and Instalment calls; Reminder at its fixed time; Pending payment at the date
  promised with the first part payment). No added column was needed.
- How late something is, in working time, is counted by the connector (the same `workingMinutesBetween()` as Team
  follow-ups), not in SQL.

**Same numbers as the screens** (behaviour test, row for row): `open_tasks` = `pc_tasks()` (Team follow-ups);
`packages` = `crm_packages()` + `crm_package_progress()` (CRM); `purchases` = the rows of the Purchases screen with
`before_system` / `is_open` from the database's own functions. `stage_now` repeats `stageText()` of the admin app:
the two must stay the same.

**One rule that must never be broken: the connector runs only our fixed questions, never SQL written by the AI.**
Supabase leaves a few things open to every database login (outbound web calls of `pg_net` and its two tables, and
the old functions `link_client_phone`, `is_super_admin`, `is_active_staff`, `get_current_staff_profile_id`,
`presentation_label`). They cannot be closed for one login only, and a session can switch "read only" off for
itself. None of this is reachable while the connector sends only its own fixed queries; a "run any SQL" tool would
open it.

**Limits to tell the seniors.** Who owned a call in the past is not kept (after Move clients, old calls show under
the new coordinator; who MADE each call attempt is exact). Calls exist only since go-live. `clients` carries city,
state, gender and age band per client so the tools can count by them; the tools give them as counts only.

## 14. Step 2: what was built (staging, 2026-12-12)

The connector's server inside the admin app and its first six tools, tried on staging data. **No SQL file in this
step.** The only database action: the staging login `mcp_reader` got a password (staging only, set by
`supabase/staging-mcp-login.ps1`, which also writes the two settings into `admin/.env.development.local`).

**Where things are** (admin app):

| File | What it is |
|---|---|
| `app/api/mcp/route.ts` | The one address a chat app talks to (`POST /api/mcp`). Decides who may ask FIRST, then hands the question to the server. Nothing is kept between two questions |
| `lib/analysis/auth.ts` | Who may ask. Step 2: a developer key, and only under `next dev`. **A production build refuses every request**, whatever key it carries, until the sign-in of step 3 |
| `lib/analysis/db.ts` | The connector's own way into the database: the login `mcp_reader` through the pooler, every question in one read-only transaction. It refuses any other login in the setting. It never uses the apps' Supabase keys |
| `lib/analysis/server.ts` | Registers every tool the same way: marked read only, with a title; a failure tells the chat nothing about the inside |
| `lib/analysis/guide.ts` | What the connector tells an AI about itself (read only, name + last 4 digits, India time) and the guide's text |
| `lib/analysis/dates.ts`, `format.ts` | Periods in India time; the screens' own words for stages, calls and roles; small tables |
| `lib/analysis/tools/*.ts` | One file per tool: its inputs, its fixed queries, and a pure function that turns rows into the answer |
| `scripts/analysis-ask.mjs` | Ask a tool from the command line (developers; staging data through `next dev`) |

Libraries added to the admin app: `@modelcontextprotocol/server` 2.5 (the official MCP library; it serves both the
current standard, 2026-07-28, and the older one), `postgres` 4.3 (the database driver), `zod` 4; for the tests only,
`@modelcontextprotocol/client` 2.5.

**The six tools** (all read only; answers are a few lines and small tables; a client is "Name (mobile ending 4521)"):

| Tool | Answers | Inputs |
|---|---|---|
| `get_guide` | What the connector shows and never shows, the tools, the periods, what the stages and call words mean, today's date in India | none |
| `get_overview` | For a period: people who came, registered, tries, payments received (assessment, package, total), assessments completed, presentations booked / done, packages started, sessions done, Not interested, under-18 stops, calls made and how many on time. Right now: purchases by stage, Not interested (and at which call), open and late tasks by team | period or dates |
| `get_call_report` | "Is Reetu calling on time?" Per person: new calls given, calls that became due, called on time / called late / never called / not called yet and overdue / the client did the step first, and the on-time share; then the calls each person really made (talked, not picked, not interested, made on time). With a staff member named: the list of their calls | period or dates, staff, team, kind, list_calls |
| `get_open_tasks` | Open and late tasks right now per person (open, late, longest late) and the list, most late first, late counted in working time: the same list as Team follow-ups | team, staff, show (late / all), limit |
| `list_purchases` | Purchases and unpaid tries, newest first: client, assessment (as its code), paid or not, where it stands today, tries, coordinator; totals for everything that matches | period or dates, status, stage, coordinator, assessment, not_interested, limit |
| `list_staff` | The team: role, active, clients today (coordinators and CRM), open and late tasks now | role, include_inactive |

Common to all: periods `today · yesterday · this_week · last_week · last_7_days · last_30_days · this_month ·
last_month · all_time`, or own dates `from` / `to` (YYYY-MM-DD, India dates, both included; own dates win; 366 days
at most); a staff member is named in plain words and matched to the team (an unknown or unclear name gets an answer
that lists the team); a wrong input is explained in plain words; lists are 50 rows (up to 200) and say when they
were cut.

**How the three call counts are dated** (said under every call report): *given* = the day the call came into the
person's list; *became due* = the day of its FIRST due time, by what happened by then; *made* = the day of each
"Mark as call done", under the person who made it. On time = called on time ÷ (called on time + called late + never
called + not called yet and overdue); "the client did the step first" needs no call and is left out of that share.
Calls closed by a rule that were never due (before go-live, not needed) are left out everywhere.

**Read only: the locks now in place** (each one is tested in `admin/test/analysis-connector.test.ts`):

1. No tool changes anything; no tool's name sounds like a change; every tool is marked read only.
2. Every query is written by us. A test reads the connector's code and fails when a query is not one `SELECT` on
   the 17 report views, names another schema, calls a function outside a short list, is built from text
   (`sql.unsafe`, `sql(...)`), or carries anything but a plain value in a `${…}`.
3. The database login can only read those views (step 1), and every question runs in a read-only transaction.
4. The connector accepts no database address but the read-only login's.
5. Nobody gets in without the key; a production build lets nobody in at all (step 2).
6. A failure answers "could not be read just now"; table names, queries and addresses stay in the server log.

**Tested.** `admin/test/analysis.test.ts` (22: periods in India time, staff by name, the screens' words, each tool's
answer from sample rows, with the on-time arithmetic and working-time lateness) and
`admin/test/analysis-connector.test.ts` (31: the key, a real MCP client talking to the route in both protocol
versions, the locks above). By hand on staging through `next dev`: every tool, with the same numbers as step 1's
checks (26 people, 18 registered, 56 assessment payments ₹1,96,000, 22 package payments ₹2,87,600, 59 purchase rows
in the same stages, 23 open tasks).

**How to try it** (a developer's computer, staging data):

1. Once: `powershell -File supabase/staging-mcp-login.ps1` (sets the staging login's password and the two settings).
2. `npm run dev:admin` (port 3001).
3. `node admin/scripts/analysis-ask.mjs` lists the tools; then for example
   `node admin/scripts/analysis-ask.mjs get_overview period=this_month`,
   `node admin/scripts/analysis-ask.mjs get_call_report "staff=Test Coordinator" period=all_time`,
   `node admin/scripts/analysis-ask.mjs get_open_tasks`,
   `node admin/scripts/analysis-ask.mjs list_purchases period=all_time status=not_paid`.
   The MCP Inspector works too: address `http://localhost:3001/api/mcp`, header `Authorization: Bearer <the key>`.

**Decided while building, to confirm with the owner.** Next to a client's name the assessment is shown as its code
(IA / MA), not its full name, in the spirit of the discretion rule; counts by assessment stay possible.

**Left for the later steps.**

- Step 3: the real sign-in (this step's developer key goes away), and telling the tools who is asking.
- Step 4: the other 18 tools; `get_overview` next to the period before; `get_call_report` per day and with the usual
  and worst delay; a "next" marker for long lists; clients per counsellor in `list_staff` (needs one small added
  view: who a counsellor's clients are is not in the views yet); the usage log.
- Step 5: on Vercel, `ANALYSIS_DB_URL` for production's `mcp_reader` (password set by the owner by hand); never
  `ANALYSIS_DEV_TOKEN`.

(Since step 3 the developer key and the "production build refuses everyone" rule described in this section are gone:
see the next section. Lock 5 above now reads: nobody gets in without a pass from the sign-in.)

## 15. Step 3: what was built (staging, 2026-12-12)

The sign-in. A person adds the connector's address in their own Claude, signs in to the staff portal as always,
presses **Allow**, and Claude gets a pass that works only at the connector. **One SQL file**; admin app only; the
client app is not changed.

**Who may use the connector**

- **Super admins** and the new role **Analyst**: always.
- **Anyone else on the team** (coordinator, counsellor, CRM, process coordinator): only when a super admin switches
  **Analysis access** on for that person in Admin → Team. They keep their role and their pages; the switch adds the
  connector only. Through Claude they then see the WHOLE business (every client as a name + last 4 digits, purchases,
  payments, calls, sessions, the team), not only their own clients: the dialog says so before the switch.
- The person must be an active staff member. **Make inactive, or the switch off = Claude is cut off at the next
  question** (checked on every question, not once an hour).

**The Analyst role** (Admin → Team → Add team member → Analyst): for a senior who should not work in the staff
portal. One menu item, **Analysis**; every other page sends them there. In the database an analyst login reads no
client record, assessment, answer, result, alert, conclusion or questionnaire (eight "not this role" rules, as for
the PC role) and no access rule gives it purchases, payments, calls or sessions. They see the numbers only through
Claude.

**What a person does (the Analysis page shows these steps and the address with a Copy button)**

1. In Claude: Settings → Connectors → Add custom connector → name "My Fit Brain", address
   `https://admin.myfitbrain.app/api/mcp`.
2. Press Connect. The browser opens the staff portal: sign in (if not signed in already), then the **Allow screen**:
   "Allow Claude to read My Fit Brain's numbers?", who is signed in, what Claude will read and never read, **Allow** /
   Cancel.
3. Ask Claude in plain words.

**Screens**

| Where | What |
|---|---|
| `/auth/analysis` (the Allow screen) | Opened by Claude. Not signed in → the login page, then back. No analysis access → says so ("A super admin can switch it on for you in Admin → Team") with one button back to Claude. An app we do not know → "This sign-in link cannot be used", and the person is sent nowhere |
| **Analysis** (`/analysis`, menu; everyone who may use the connector, and every analyst) | The steps to connect, the address, example questions; **Your connections** (a super admin: **Who is connected**, everyone's) with connected / last used times and **Disconnect**; ended connections collapsed, each with the reason in plain words |
| Team | A new button **Analysis access** per person (not for analysts): the dialog explains what the person will be able to ask, shows who switched it on and when, **Switch on** / **Switch off**. "Analysis access" shows under the person's name while it is on. Add team member has the role Analyst |

**How the sign-in works** (standard OAuth 2.1 for a public app, written by us: the MCP library ships no sign-in server)

| Address | What it does |
|---|---|
| `/.well-known/oauth-protected-resource` (+ `/api/mcp`), `/.well-known/oauth-authorization-server` | "Sign in at the staff portal; this is how." Addresses only, public |
| `POST /api/mcp` without a good pass | 401 with the note that tells Claude where to sign in |
| `/auth/analysis` + `POST /auth/analysis/allow` | The Allow screen and its two buttons. Allow makes a **code** (5 minutes, one use) and sends the browser back to the app |
| `POST /api/oauth/token` | The app turns the code into a **pass** (1 hour) and a **renewal key** (30 days, replaced at every renewal) |

- **A closed list of apps** (`admin/lib/connect/apps.ts`). No app can register itself. An app is let in by where the
  code is sent back to: Claude = exactly `https://claude.ai/api/mcp/auth_callback` (or the same on claude.com).
  Claude Code and the developer test script are allowed only under `next dev` on a developer's computer.
- **PKCE (S256) is required**: a code is useless to anyone but the app that started the sign-in.
- **Nothing secret is stored.** The database keeps only fingerprints (SHA-256) of codes, passes and renewal keys.
- **A pass works only at the connector.** It is not a staff session: it opens no page of the staff portal and no
  Supabase data. The tools still read only through the read-only login `mcp_reader`.
- **Renewal**: Claude renews by itself. The old renewal key works for 2 more minutes (a retry after a lost answer),
  then using it again ends the connection for safety. A code used twice ends the pass it made.
- **The Allow button** only works from our own page (the browser's Origin is checked; the staff session cookie is not
  sent from another site either).

**Database** (migration `20261212100000_analysis_signin.sql`, checks `docs/tasks/51-analysis-signin-verify.sql`,
behaviour test `supabase/staging/staging-test-analysis-signin.sql`, rolled back). Additive: nothing existing is
changed or removed.

- **Wider allowed-values list** (standing permission): `profiles.role` + `analyst`. No row changed.
- `analysis_access` (the Team switch: who, since when, switched on by; ended when switched off; never deleted),
  `analysis_passes` (one row per connection: person, app, fingerprints, times, why it ended), `analysis_codes`
  (sign-in codes: used once). All with access rules; codes and passes have NO read rule at all: only the functions
  below touch them.
- Eight rules `<table>_not_analyst` next to the existing ones (same tables as for the PC role).
- Functions, server only: `analysis_may_use`, `analysis_access_set` (active super admin only; switching off ends
  that person's passes), `analysis_code_add`, `analysis_code_redeem`, `analysis_pass_renew`,
  `analysis_pass_check` (every question), `analysis_pass_end` (Disconnect: your own, a super admin anyone's). For a
  signed-in staff member: `analysis_my_access()`, `analysis_connections()` (own; a super admin all; never a
  fingerprint).
- The schema `analysis` and the login `mcp_reader` of step 1 are not touched; `mcp_reader` gets nothing new.

**Where things are** (admin app)

| File | What it is |
|---|---|
| `lib/connect/apps.ts` | The closed list of apps |
| `lib/connect/oauth.ts` | The sign-in rules as plain functions: the addresses, what a request must carry, codes and passes, PKCE |
| `lib/connect/paths.ts`, `connections.ts` | The addresses inside the portal; where the login page may return to (only the Allow screen); plain words for an ended connection |
| `lib/services/analysis-passes.ts` | Makes codes and passes and asks the database about them: five fixed functions, nothing else (a test checks it) |
| `lib/services/analysis-access.ts` | My access, the connections list, Disconnect, the Team switch |
| `app/auth/analysis/`, `app/api/oauth/token/`, `app/.well-known/` | The Allow screen, its buttons, the exchange, the notes |
| `app/analysis/`, `components/analysis/DisconnectButton.tsx` | The Analysis page |
| `app/api/mcp/route.ts`, `lib/analysis/auth.ts` | The pass check before every question; who is asking is handed to the tools (`ToolContext.caller`) |

Changed: `lib/options.ts` and `lib/roles.ts` (the role, `limitedHome()`), the shell's menu, the login page (returns
to the Allow screen when it came from there, never to any other address), Team (button, dialog, role).

**Gone: the developer key.** `ANALYSIS_DEV_TOKEN` is read by nothing; there is no way in without the sign-in, on any
build. A developer uses `node admin/scripts/analysis-ask.mjs`, which signs in like Claude does (as a fake staging
login, through the real Allow screen).

**Read-only mode.** The Team switch is a save and is refused while Read-only mode is on. **Disconnect is not**: it
is a sign-out, not business data, and must work at any time. Signing in and renewing keep working too (they are the
connector's own records; the connector itself can only read).

**Tested.**

- Database: check 51, 22 of 22 true; behaviour test, 94 of 94 true (who may use; the switch and who may switch it;
  a code works once, only with the right PKCE secret, app, return address and within 5 minutes; renewal, the
  2-minute grace, reuse ends the pass; Make inactive and switch off stop a pass at once; Disconnect; an analyst login
  reads no client data; nobody reads the codes and passes tables; nothing can be deleted). Checks 30, 37, 45, 47,
  49 and 50 still all true (in check 37 the list of known roles got `analyst`).
- App: `admin/test/analysis-signin.test.ts` (37: the apps list, sign-in requests, the Allow buttons, the exchange,
  the login return, the role) and `admin/test/analysis-connector.test.ts` (38: the pass check, a real MCP client in
  both protocol versions, the locks). 309 tests in all; lint and build pass.
- End to end on staging through `next dev`, with the real pages and the real database: analyst and super admin sign
  in, Allow, ask, renew; Cancel; a coordinator without the switch gets no code; switched on → connects; the same
  code twice → refused and its pass ends; wrong PKCE secret → refused; Disconnect and switch off stop a running
  pass at once; an analyst is sent to Analysis from every other page. **Not tested yet: the real Claude app** (it
  needs a public address; step 5).

**How to try it** (a developer's computer, staging data): `npm run dev:admin`, then

- `node admin/scripts/analysis-ask.mjs` (signs in as analyst@example.com and lists the tools),
  `node admin/scripts/analysis-ask.mjs get_overview period=this_month`,
  `node admin/scripts/analysis-ask.mjs --as=superadmin@example.com list_staff`, `--renew`, `--cancel`, `--fresh`;
- in the browser at `http://localhost:3001`: Team → Analysis access; Analysis; and the Allow screen itself at
  `http://localhost:3001/auth/analysis?response_type=code&client_id=mfb-dev&redirect_uri=http://127.0.0.1:8976/callback&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&state=test`
  (after Allow the browser goes to an address on your own computer where nothing answers: that is expected; the code
  is in the address bar).

**Decided while building, to confirm with the owner.**

1. The list of connections is on the new Analysis page, not in Settings (everyone sees their own there).
2. The usage log (who asked what, when) moves to step 4, with the rest of the tools.
3. Claude Code (the developer tool) can connect only on a developer's computer, not in production.
4. A staff member with the switch sees the whole business through Claude, not only their own clients.

**Left for the later steps.**

- Step 4: the other 18 tools, the usage log, and the points listed at the end of section 14.
- Step 5: the real Claude app against a public staging address; then production: this SQL file and step 1's,
  `ANALYSIS_DB_URL` on Vercel, `NEXT_PUBLIC_ADMIN_URL` must be the live address (it is the connector's address and
  the pass's lock). How exactly Claude names itself when it signs in is not in its documentation; the list accepts
  any Claude name with Claude's exact return address, and step 5 confirms it with the real app. Open: Anthropic on
  the Privacy page; which Claude plan the seniors use; ChatGPT.

## 16. Step 4: what was built (staging, 2026-12-14)

The other 18 tools, the usage log, and the points left over from step 2. The connector now has all **24 tools**.
**One SQL file**; admin app only; the client app is not changed. No new page, no new server action (so nothing new
for Read-only mode).

**The 24 tools, in five groups** (`admin/lib/analysis/tools/index.ts`; `get_guide` lists them the same way)

| Group | Tool | Answers |
|---|---|---|
| Start here | `get_guide` | What the words mean, which tool answers what, what is never shown |
| The whole business | `get_overview` | The headline numbers of a period, **now next to the stretch just before it** with the change |
| | `get_funnel` (new) | "How many came and how far did they get": tried → paid → logged in → started → completed → presentation booked → done → first package payment → package started → fully paid, with the share of all and of the step before, and the usual time each step took. Count from tried or from paid; split by assessment, coordinator, month or how they came |
| | `get_trend` (new) | Up to 6 numbers side by side per day, week or month (16 to choose from: people who came, registrations, tries, assessments paid, money, assessments started / completed, presentations booked / done, packages started, sessions booked / done, calls made, Not interested) |
| Clients and purchases | `get_purchase_summary` (new) | Purchases counted by stage today, status, assessment, coordinator, source or month |
| | `list_purchases` | The rows behind those numbers (now with pages) |
| | `list_not_interested` (new) | Everyone marked Not interested: at which call, the fixed reason, who marked it, how many calls first; totals by reason, call and person |
| | `get_client_summary` (new) | Clients as COUNTS only: gender, age band, state, city, month; people who came; under-18 stops |
| | `find_clients` (new) | A client by name or last 4 digits; or the clients of a coordinator, CRM person or counsellor |
| | `get_client_timeline` (new) | One client's whole story in time order: tries, payments, assessment, every call given and made, presentation, package, sessions |
| The team and its calls | `list_staff` | The team; **a counsellor's clients are now counted too** |
| | `get_team_scorecard` (new) | One row per coordinator, CRM person and counsellor for a period |
| | `get_call_report` | Given, became due, made, on time. **New: how late the late calls were** (usual and longest, in working time; still not called) and **day by day** for one person |
| | `get_open_tasks` | Open and late tasks right now, as Team follow-ups |
| | `list_calls` (new) | Calls one by one: whose, first due, open (how late) or how it closed, calls made |
| | `list_call_attempts` (new) | Every call made: who, when, choice, fixed reason, follow-up, on time or how late |
| Money | `get_payment_summary` (new) | Received in total and by kind, Razorpay / manual, method, assessment, whose clients; per day / week / month; what did not come in |
| | `list_payments` (new) | The Payments page as a list (assessment, package or both) |
| | `list_pending_money` (new) | Package balances, part payments below the start amount, refunds needed, manual payments waiting for the accounts check |
| Presentations, packages and sessions | `list_presentations` (new) | Report presentations by slot: upcoming, done, not marked done, cancelled; reschedules |
| | `get_counsellor_availability` (new) | Free, booked and off slots per counsellor and day (numbers only) |
| | `list_packages` (new) | Started packages: paid, remaining, sessions done, next session or what is needed to book it, the open CRM call |
| | `list_sessions` (new) | Package sessions by slot (never the notes) |
| | `get_session_summary` (new) | Sessions per counsellor and over time; how far packages get (Session 1, 2, 3 …); the usual gap between two sessions |

**Common to the new tools**

- **Pages.** Every list answers 50 rows (up to 200) and says "Showing rows 51 to 100 of 340. For the next rows ask
  again with \"page\": 3". The totals above a list always cover everything that matches, not only the rows shown.
  Paging stops at row 10,000 with a note to ask for a narrower list.
- **A client is found by name, by the last 4 digits, or both** ("Asha 4521"). A whole mobile number is refused with a
  plain note, never searched. When several clients match, the tool lists them and asks which one.
- **A staff member is named in plain words** and must fit the tool ("Reetu is not a counsellor. Use list_staff to see
  who is.").
- **"Usual" = the middle value** (half were faster, half slower); time a team member took is counted in working time.
- Each tool says in its answer which date it places things on, and ends with one or two lines on how to read it.
- The same words as the screens (payment status, stages, call names and choices, slot states); nothing is retyped.
- Still never shown: a whole number, email, relationship status, exact age, answers, reports, notes or reasons typed
  by staff, proofs, reference and gateway IDs. City, state, gender and age band appear only as counts.

**The usage log** (decision 2 of step 3)

- **Every question is written down**: who asked (taken from the pass, never from what the app says), when, which
  tool, the inputs as given (a period, a staff name, a client's name or last 4 digits), whether it was answered,
  how many rows the answer showed, its size and how long it took. **Never the answer itself.** A line is never
  changed or removed.
- Three outcomes: **answered** · **asked again** (the person's own mistake: an unknown name, a whole phone number)
  · **failed** (ours: "could not be read just now"). A question the protocol itself refuses (an input that is not
  one of the allowed words) never reaches a tool and is not logged.
- **Only super admins read it**: Admin → **Analysis** → a new card **Questions asked**: per person, how many in the
  last 7 and 30 days and when they last asked; and (collapsed) the latest 50 questions with the tool's title, the
  inputs in plain words, who, when, rows and seconds. Analysts and everyone else do not see the card and cannot read
  the table.
- The guide tells every user: "Every question asked through this connector is kept in a usage log … that the super
  admins can see."
- **A failing log never costs the answer**: the line is written after the answer is ready, waits 2 seconds at most,
  and an error is only noted on the server.
- The connector's own code cannot write: `lib/analysis` measures the question and hands it to the route, which calls
  the usage service (the apps' server key, one fixed function). A test checks that `lib/analysis` never names it.

**Database** (migration `20261212200000_analysis_usage.sql`, checks `docs/tasks/52-analysis-usage-verify.sql`,
behaviour test `supabase/staging/staging-test-analysis-usage.sql`, rolled back). Additive: nothing existing is
changed or removed; **no allowed-values list is touched**.

- `public.analysis_usage` (the log) with RLS and ONE rule: super admins read. No write rule; a trigger refuses any
  change or removal.
- `analysis_usage_add()` (server only: the one way a line is written; it reads who asked from the pass) and
  `analysis_usage_people()` (the per-person summary; checks for a super admin itself).
- One more report view, the 18th: `analysis.client_counsellors` (which counsellor has which client today; a client
  is a name + last 4 digits). `mcp_reader` may read it; it still gets nothing outside the schema `analysis`.
- Checks 50 and 51 had a line "the login reads exactly the 17 views": both now allow this 18th view.

**Where things are** (admin app)

| File | What it is |
|---|---|
| `lib/analysis/tools/*.ts` | One file per tool (18 new): its inputs, its fixed queries, and a pure `render…` function |
| `lib/analysis/tools/index.ts` | The 24 tools in their five groups |
| `lib/analysis/tools/inputs.ts` | Shared inputs: period, staff, client, limit and page, every (day / week / month) |
| `lib/analysis/format.ts`, `dates.ts` | The words of the screens, tables, rupees, "usual", working time; periods, the stretch before, buckets |
| `lib/analysis/server.ts` | Registers every tool the same way; measures each question (`Use`, `plainInputs`, `tableRows`) |
| `lib/analysis/usage-text.ts` | The plain words of the Questions asked card |
| `lib/services/analysis-usage.ts` | Writes a line; reads the log for super admins (with their own session) |
| `app/api/mcp/route.ts`, `app/analysis/page.tsx` | Hands each question to the log; the Questions asked card |
| `scripts/analysis-ask.mjs` | Now reads each tool's inputs, so numbers, yes / no and lists (`metrics=assessments_paid,money_received`) can be typed |

**The locks are the same, over more code.** 97 fixed queries, each checked by the test of step 2: one `SELECT`, only
the 18 report views (and `counsellor_days`), no other schema, no function outside the short list, never built from
text, only plain values in a `${…}`. The test now fails if a tool file is not among the files it reads.

**Tested.**

- Database: check 52, 15 of 15 true; behaviour test all true (a line keeps who, what and how big; nothing can be
  changed or removed; a super admin reads, nobody else does, not even their own lines; the connector's login reads
  nothing of the log; the new view matches the clients view). Checks 49 (5 of 5), 50 (28 of 28) and 51 (22 of 22)
  and the behaviour tests of steps 1 and 3 still all true.
- App: `admin/test/analysis-tools.test.ts` (33: helpers, inputs, and every new answer built from sample rows),
  `admin/test/analysis-connector.test.ts` (39: the 24 names in order, the locks, every question is logged, a failing
  log never costs the answer, the lock on the usage service), `admin/test/analysis.test.ts`. 348 tests in all;
  lint and build pass.
- On staging through `next dev`, signed in through the real Allow screen: **all 24 tools answered** (more than 50 questions),
  including pages, a client found by name and by 4 digits, an ambiguous name, a whole phone number (refused), a
  staff member in the wrong role (refused). The numbers agree between tools (56 assessment payments ₹1,96,000 and
  22 package payments ₹2,87,600 received; 13 started packages, ₹1,22,900 still to come; 23 open tasks). Each
  question landed in the log, and the Questions asked card shows them to the super admin and not to the analyst.
- One thing seen while testing: when the computer lost its network, two questions answered "This could not be read
  just now" (as designed) and were not logged, because the log could not be reached either.
- **Not tested yet: the real Claude app** (step 5).

**How to try it** (a developer's computer, staging data): `npm run dev:admin`, then for example

- `node admin/scripts/analysis-ask.mjs` (the 24 tools with their inputs);
- `node admin/scripts/analysis-ask.mjs get_funnel period=all_time split_by=coordinator`;
- `node admin/scripts/analysis-ask.mjs get_trend metrics=assessments_paid,money_received period=last_30_days every=week`;
- `node admin/scripts/analysis-ask.mjs get_team_scorecard period=all_time`;
- `node admin/scripts/analysis-ask.mjs get_client_timeline client=Zoya`;
- `node admin/scripts/analysis-ask.mjs list_calls late_now=true "staff=Test Coordinator"`;
- `node admin/scripts/analysis-ask.mjs list_pending_money`; `list_packages show=needs_booking`;
  `list_sessions state=not_marked_done`; `get_counsellor_availability days=3`;
- in the browser at `http://localhost:3001` as superadmin@example.com: Analysis → Questions asked.

**Decided while building, to confirm with the owner.**

1. The usage log keeps the inputs as typed, so a client's name or last 4 digits can be in it (what the person asked
   for). Only super admins read it. It never keeps an answer.
2. An analyst does not see the log, not even their own questions.
3. `get_client_summary` gives city, state, gender and age band as counts (decision 3 of section 10: yes, counts
   only); relationship status is left out everywhere.
4. Money "by person" means whose clients paid (the coordinator, or the CRM after the handover), not who took the
   money: who collected is kept only for manual payments ("Recorded by").
5. Sessions and presentations are placed on their slot date; calls on their first due time; payments on the day paid.

**Left for step 5.**

- The real Claude app against a public staging address; the owner tests with real questions.
- Then production: the three SQL files in order (`20261212000000`, `20261212100000`, `20261212200000`), the
  password of `mcp_reader` set by hand, `ANALYSIS_DB_URL` on Vercel, `NEXT_PUBLIC_ADMIN_URL` = the live address.
- Open: Anthropic on the public Privacy page; which Claude plan the seniors use; ChatGPT.

## 17. Step 5: the real Claude test and the go-live (2026-12-14; SQL and app on production, the owner's two settings still to come)

Step 5 has three parts: (a) everything made ready and rehearsed, **done**; (b) the owner tries the real Claude app
against staging data, **to do**; (c) production, **to do, only when the owner says so**. **No SQL file.** Admin app
only; the client app is not changed.

**What Claude's own documentation says** (read 2026-12-14; it decides what the real app does)

- A connector is added by its address: Customize → Connectors → + Add → Add custom connector (Team and Enterprise
  plans: the plan's owner adds it in Organization settings → Connectors; members press Connect).
- Claude's servers call the connector, not the person's computer: the address must be public, on https, port 443.
  There is no way to point Claude at `localhost`; for a test "a public tunnel" is what the documentation names.
- The return address of the sign-in is exactly `https://claude.ai/api/mcp/auth_callback`: the one our list of apps
  knows. Claude names itself with the address of a document on its own site when the connector says it accepts
  that (ours does), and always uses PKCE S256.
- Discovery and the code-for-pass exchange must answer within 10 seconds; a tool within 4 minutes; an answer up to
  about 150,000 characters (ours is cut at 100,000).
- Not stated there: the exact name Claude gives at sign-in. Our list accepts any name that is an https address on
  claude.ai or claude.com, together with the exact return address; the server log now says what was given when a
  sign-in is refused.

**Made ready**

| File | What it is |
|---|---|
| `admin/scripts/staging-public.mjs` | Runs the staff portal as a **production build on staging data** at a given public address. It takes every setting from `admin/.env.development.local`, refuses to start unless they name the staging project and the read-only login, and blanks settings that exist only for production. |
| `admin/scripts/analysis-preflight.mjs` | The **rehearsal**: does what the Claude app does, step by step, with Claude's own return address: no pass → 401 and where to sign in; the two address notes; the Allow screen (signed out → login; another return address → refused; the developer app → refused on a production build); Allow → code; code → pass (wrong code, a code used twice); hello, the 24 tools, one question; renewal. Staging only. |
| `admin/scripts/analysis-login-password.mjs` | For the owner at go-live: a new password for `mcp_reader`, made on the owner's computer. Three steps in the window: an `ALTER ROLE` line that holds only the password's fingerprint; one read-only sign-in as `mcp_reader` to show the password works; then the value of `ANALYSIS_DB_URL`, copied and not shown. Saves nothing. `--print` prints both and connects to nothing. |
| `admin/lib/analysis/db.ts` | After the database refuses the login, the connector does not try again for 5 minutes (`REFUSED_PAUSE_MS`, `isLoginRefused()`), and says "not set up" instead of "try again". |
| `admin/lib/connect/oauth.ts`, `app/auth/analysis/page.tsx`, `app/api/oauth/token/route.ts` | A refused sign-in leaves one line in the server log (`[analysis sign-in] …`: the name the app gave and its return address, shortened; never a code, pass, key or verifier). |
| `admin/app/analysis/page.tsx` | The steps to connect, in the words of today's Claude app. |
| `docs/deploy/analysis-connector-go-live.md` | **The production steps for the owner**, in order, with the checks, how a person connects, how to switch it off and what to do when something fails. |

**The test address.** Vercel's own preview addresses sit behind Vercel's sign-in wall, and there is no staging
address in DNS, so the test runs from the developer's computer through Cloudflare's free quick tunnel
(owner's choice, 2026-12-14; `cloudflared.exe` kept in `D:\Tech\Meda\tools\cloudflared\`, outside the project).
Nothing is pushed and Vercel and production are not touched. The address lives only while the tunnel runs and
changes when it restarts (how to: `docs/deploy/staging.md`).

**Tested (rehearsal, 2026-12-14).** On a production build with staging data, first on the computer itself and then
through the public address: every step of the rehearsal passed (401 with the sign-in note; both notes; the Allow
screen for Claude and the three refusals; code → pass in about 0.3 seconds; 24 tools, all marked read only; a
question answered; renewal). 354 tests, type check and lint pass.

**Three things found while preparing, and what was done**

1. **A typed password would be kept.** The database log keeps statements like `ALTER ROLE … PASSWORD` (staging:
   `log_statement = ddl`), and the SQL Editor saves what is typed. So the owner never types the password there:
   the helper prints a line with the password's fingerprint only (the form in which the database stores a
   password anyway). Tried on staging: the login works with the password, through the pooler, 5 seconds later.
2. **Supabase's pooler blocks the whole project after refused logins.** About ten refused logins in a few minutes,
   and every new connection through the pooler is refused for a while ("too many authentication failures"), the
   owner's backup and check scripts included. The two apps do not use the pooler and kept working (checked on
   staging). Hence the 5-minute pause in the connector: a wrong password costs one refused login per pause, not
   one per question.
3. **Switching the database login off does not switch the connector off.** `ALTER ROLE mcp_reader NOLOGIN` changed
   nothing through the pooler, even minutes later. What works: a new password (the old one was refused 5 seconds
   later). The runbook's "Switching it off" uses that, and the per-person switches of step 3 (at once).

**The owner's test with the real Claude app (2026-12-14, 10:48 am): the sign-in works, the test address does not**

- The owner added the connector in the Claude desktop app (Plugins → Connectors) and pressed Connect three times.
  Each time, on staging: Claude read the notes, the Allow screen opened, the owner signed in as
  superadmin@example.com and pressed Allow, and **Claude exchanged the code for a pass within seconds** (three
  passes, all for `resource` = the address typed into Claude).
- **How Claude names itself** (now known): `client_id` = `https://claude.ai/oauth/mcp-oauth-client-metadata`,
  return address `https://claude.ai/api/mcp/auth_callback`; the document at that address says
  `token_endpoint_auth_method: none`. Exactly what the list of apps expects; nothing had to be changed.
- Then Claude showed "You signed in to My Fit Brain Analysis, but it then refused Claude's request" and "Server not
  responding". None of the three passes was ever used: Claude's question never reached us.
- **Cause: Cloudflare's free quick tunnel.** Its domain (`trycloudflare.com`) answers 403 "Your request was
  blocked" to every caller whose name (User-Agent) is `Claude-User`, `ClaudeBot` or `anthropic-ai`, before the
  request reaches the tunnel. Shown with `curl`: the same request is 401 from our connector under any other name
  and 403 from Cloudflare under those names. The sign-in got through because a browser and Anthropic's sign-in
  service use other names.
- **The live address does not do this** (checked the public login page and a POST under the same names: Vercel
  answers them all alike). The rehearsal now checks this first for any address it is given.
- Also tried with a fresh pass through the tunnel, all fine: `initialize` in five protocol versions (2024-11-05 …
  2026-07-28), with an Origin header, the "initialized" note (202), `tools/list`, `ping`; GET and DELETE answer 405
  as the standard says for a server without sessions; a client that does not accept both answer formats gets 406.
- Decision (owner, 2026-12-14): no second tunnel; the first real question is asked on the live address.

**Production, 2026-12-14**

- Backup `prod-2026-12-14-1104`; eight read-only pre-checks true (nothing of the connector on production yet).
- The three SQL files at 11:06 am IST, one at a time, each followed by its checks: 50 (28/28), 51 (22/22),
  52 (15/15), 49 (5/5); and as a regression 30, 37, 45, 47, 48, all true. Run by Claude with the owner's permission
  for this go-live only. Then `main` (fast-forward) was pushed.

**The first real question, 2026-12-14, 11:17 and 11:30 am**

- The real Claude app (desktop) signed in on `https://admin.myfitbrain.app/api/mcp`, opened the guide and sent its
  questions; the Vercel log shows them arriving as `Claude-User`, allowed by the firewall. So the sign-in and the
  road to the connector work on live.
- Every data question answered "not set up". Vercel log, 11:30:54 am: `[analysis connector] get_overview failed:
  The database refused the read-only login: the password in ANALYSIS_DB_URL is not the one set for mcp_reader.`
- Checked on staging that this is not a delay of the pooler: a new password is refused 1 second after the
  `ALTER ROLE` line and accepted after 3; after a minute's wait the first login works. So the line in the database
  and the value in Vercel did not belong together.
- The helper now checks its own work (branch `step-analysis-password-check`): it copies the line, waits, signs in
  once as `mcp_reader`, and gives the Vercel value only after "✓ The login works"; the value is copied, not shown.
  Tried on staging both ways (line not run → refused and asked again; line run → works).

**Still to do**

- **By the owner** (`docs/deploy/analysis-connector-go-live.md`, steps 3, 4 and 6): the password of `mcp_reader`,
  `ANALYSIS_DB_URL` on Vercel, Redeploy, then the first real question from Claude. Nobody is connected until then.
- After it: confirm the words of Claude's buttons on the Analysis page (the desktop app calls the place
  **Plugins**), and that the questions land in Questions asked.
- Open for the owner: a line naming Anthropic on the public Privacy page (2026-12-14: not now, decide at go-live);
  which Claude plan the seniors use; ChatGPT.
