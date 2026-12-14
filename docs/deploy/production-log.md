# Production database log

Which files from `supabase/migrations/` are on the **production** database (`tmifixelvfdtutsakwor`).
Claude never connects to production to change anything. The owner pastes each new file into the
production **SQL Editor** and then it is added here. One exception: the go-live of 2026-11-21, which Claude ran on
production with the owner's permission for that go-live only (rows 24–42 below); the rule applies again after it.

How to add a line: after pasting file X into production and seeing it succeed, add a row with the date.

## Already on production

**Checked again on 2026-11-20** with a new schema-only export of production (read only, no data): production
has exactly the 23 files below and nothing else. None of the Task 12 / Task 13 files (`20261118…`,
`20261120…`) was ever pasted into production; that work was set aside on 2026-11-20 (local branch
`archive/fms-2026-11-20`) and is not in `supabase/migrations/`.

Confirmed on 2026-11-04 from a schema-only export (`supabase/baseline/production-schema-2026-11-04.sql`):
the export contains every change of the files below (offline payments, `pay_code` removed, no Google Drive
token table).

| # | File | On production since |
|---|---|---|
| 1 | `20261013000000_phase1_init.sql` | before 2026-11-04 |
| 2 | `20261013000001_renflair_sms_hook.sql` | before 2026-11-04 |
| 3 | `20261015000000_mfb_foundation.sql` | before 2026-11-04 |
| 4 | `20261016000000_question_bank.sql` | before 2026-11-04 |
| 5 | `20261016100000_qb_rule_decisions.sql` | before 2026-11-04 |
| 6 | `20261017000000_qb_test_runs.sql` | before 2026-11-04 |
| 7 | `20261018000000_attempts.sql` | before 2026-11-04 |
| 8 | `20261019000000_attempt_privacy.sql` | before 2026-11-04 |
| 9 | `20261020000000_payments.sql` | before 2026-11-04 |
| 10 | `20261021000000_paid_attempt_atomic.sql` | before 2026-11-04 |
| 11 | `20261022000000_payments_access.sql` | before 2026-11-04 |
| 12 | `20261023000000_sms_hook_v2.sql` | before 2026-11-04 |
| 13 | `20261026000000_reset_question_bank.sql` | before 2026-11-04 (one-time reset, never again) |
| 14 | `20261026000001_questionnaires.sql` | before 2026-11-04 |
| 15 | `20261027000000_client_details.sql` | before 2026-11-04 |
| 16 | `20261031000000_pay_first.sql` | before 2026-11-04 |
| 17 | `20261031000001_drop_pay_code.sql` | before 2026-11-04 |
| 18 | `20261031000002_questionnaire_active.sql` | before 2026-11-04 |
| 19 | `20261031000003_link_registered_purchases.sql` | before 2026-11-04 |
| 20 | `20261031000004_age_stops.sql` | before 2026-11-04 |
| 21 | `20261103000000_offline_payments.sql` | before 2026-11-04 |
| 22 | `20261103000001_drop_google_drive_connection.sql` | before 2026-11-04 |
| 23 | `20261105000000_attempt_conclusions.sql` | 2026-11-05 (owner confirmed) |
| 24 | `20261120100000_purchases.sql` | 2026-11-21, 5:52:46 pm IST (go-live, run by Claude with the owner's permission) |
| 25 | `20261120110000_payment_attempts.sql` | 2026-11-21, 5:52:49 pm IST (go-live, run by Claude with the owner's permission) |
| 26 | `20261120120000_calls.sql` | 2026-11-21, 5:52:54 pm IST (go-live, run by Claude with the owner's permission) |
| 27 | `20261120130000_calls_go_live.sql` | 2026-11-21, 5:52:57 pm — **go-live = 5:52:58 pm** IST (go-live, run by Claude with the owner's permission) |
| 28 | `20261121000000_calls_cleanup.sql` | 2026-11-21, 5:52:59 pm IST (go-live, run by Claude with the owner's permission) |
| 29 | `20261121000001_counsellor_availability.sql` | 2026-11-21, 5:53:02 pm IST (go-live, run by Claude with the owner's permission) |
| 30 | `20261121100000_presentation_booking.sql` | 2026-11-21, 5:53:06 pm IST (go-live, run by Claude with the owner's permission) |
| 31 | `20261121200000_presentation_done.sql` | 2026-11-21, 5:54:19 pm IST (go-live, run by Claude with the owner's permission) |
| 32 | `20261121300000_packages.sql` | 2026-11-21, 5:54:22 pm IST (go-live, run by Claude with the owner's permission) |
| 33 | `20261121400000_presentation_label_12h.sql` | 2026-11-21, 5:54:28 pm IST (go-live, run by Claude with the owner's permission) |
| 34 | `20261121400001_presentation_label_range.sql` | 2026-11-21, 5:54:29 pm IST (go-live, run by Claude with the owner's permission) |
| 35 | `20261121500000_booking_three_working_days.sql` | 2026-11-21, 5:54:32 pm IST (go-live, run by Claude with the owner's permission) |
| 36 | `20261121600000_counsellor_clients.sql` | 2026-11-21, 5:54:35 pm IST (go-live, run by Claude with the owner's permission) |
| 37 | `20261121700000_before_system.sql` | 2026-11-21, 5:54:39 pm IST (go-live, run by Claude with the owner's permission) |
| 38 | `20261121700001_before_system_planned.sql` | 2026-11-21, 5:55:32 pm IST (go-live, run by Claude with the owner's permission) |
| 39 | `20261121800000_admin_presentation_done.sql` | 2026-11-21, 5:55:34 pm IST (go-live, run by Claude with the owner's permission) |
| 40 | `20261121900000_old_purchases_bookable.sql` | 2026-11-21, 5:55:36 pm IST (go-live, run by Claude with the owner's permission) |
| 41 | `20261122000000_payment_calls_go_live.sql` | 2026-11-21, 5:55:39 pm IST (go-live, run by Claude with the owner's permission) |
| 42 | **One-time go-live step** `supabase/go-live/assign-old-clients.sql` (not a migration; never run it again) | 2026-11-21, 5:55:43 pm IST — result: coordinator Reetu, counsellor Preeti, 1 phone added, 0 purchases changed, 18 clients assigned to the counsellor |
| 43 | `20261123000000_repeat_payments.sql` (repeat tries and payments: one open purchase per phone and assessment, blocked tries as history, safety net "Refund needed"; one-time fix of extra unpaid rows) | 2026-11-23, 3:37 pm IST (run by Claude with the owner's permission for this go-live only). Check 34: 8 true, 0 false. The one-time fix closed 3 extra unpaid rows as "Not needed" (Tarnjit Singh's 22 Nov try, "already paid on 17 Nov"; one try of 14 Nov and one of 22 Nov by two other clients who had paid the same day) |
| 44 | `20261123300000_purchase_finished.sql` (a purchase is also finished when its Assessment, Booking or Package call is closed as Not interested) | 2026-11-23, 3:38 pm IST (same go-live). Check 35: 4 true, 0 false |
| 45 | `20261123400000_call_choices.sql` ("Mark as call done" on every call: Talked to client · Not picked / Call later · Not interested after at least 2 calls; no Done) | 2026-11-23, 4:58:49 pm IST (run by Claude with the owner's permission for this go-live only). Check 36: 4 true, 0 false. Branch `step-assessment-payment-button` (with `step-call-choices`) merged and pushed right after (`6b1ce4d`) |
| 46 | `20261124000000_package_part_payments_crm.sql` (package part payments, handover to CRM, CRM role and page; wider allowed values: role `crm`, call outcome `package_started`, events `package_part_paid` / `package_started`, the part-amount rule; removes nothing) | 2026-11-25, 12:10:35 pm IST (run by Claude with the owner's permission for this go-live only). Result: `crm_assign_waiting` = 0 (no package was waiting). No checks run on production (owner: no tests on production; everything was tested on staging) |
| 47 | `20261125000000_package_pending_payment_call.sql` (Pending payment call after a package part payment; the start amount in at most 2 payments; wider allowed values: call kind `pending_payment`, outcome `part_paid`; removes nothing) | 2026-11-25, 12:10:47 pm IST (same go-live). No checks run on production (owner's decision). Branches `step-package-part-payments-crm` and `step-package-pending-payment-call` merged into `main` and pushed right after. CRM staff added the same day: Anushka (`anushkamfb.crm@gmail.com`), active, by Claude at the owner's request |
| 48 | `20261128000000_package_sessions.sql` (CRM sessions step 1: package sessions and booking; wider rule `client_counsellors_source`; removes nothing) | 2026-11-30, 12:25:22 pm IST (run by Claude with the owner's permission for this go-live only) |
| 49 | `20261128000001_package_sessions_keep_fix.sql` (a direct change of a session's slot is always refused) | 2026-11-30, 12:25:24 pm IST (same go-live). Check 39: 16 true, 0 false |
| 50 | `20261128100000_crm_calls.sql` (CRM calls: Welcome, Reminder, Session booking, Instalment; wider allowed values on `calls` / `call_logs`; removes nothing). No package had started on production, so it made no calls | 2026-11-30, 12:25:27 pm IST (same go-live) |
| 51 | `20261128100001_reminder_due_now.sql` (a late-booked Reminder call is due by the session's start) | 2026-11-30, 12:25:28 pm IST (same go-live). Check 40: 15 true, 0 false |
| 52 | `20261129000000_session_notes.sql` (My sessions, Session done, session notes) | 2026-11-30, 12:25:30 pm IST (same go-live). Check 41: 8 true, 0 false |
| 53 | `20261129100000_crm_dashboard.sql` (`crm_package_progress()`) | 2026-11-30, 12:25:32 pm IST (same go-live). Check 42: 3 true, 0 false |
| 54 | `20261130000000_session_feedback.sql` (Session feedback and the Final feedback call; wider allowed values: `calls.kind` + `final_feedback`, `calls.outcome` + `feedback_received`, `call_logs.event` + `feedback_received`; removes nothing) | 2026-11-30, 12:25:35 pm IST (same go-live). Check 43: 11 true, 0 false. Also run read-only after: 37 (20/20), 38 (12/12), 23 (19/19 with its widened Not needed line). Branch `step-session-feedback` (with `step-crm-sessions`) fast-forwarded into `main` and pushed right after (`426fe2c`) |
| 55 | `20261203000000_remove_session_feedback.sql` (**deletes data, owner's request 2026-12-03**: removes Session feedback; drops `session_feedback` and the feedback functions, deletes Final feedback calls and their history, puts six functions and three allowed-values lists back as before). Production held 0 feedback rows, 0 Final feedback calls, 0 started packages (`docs/tasks/44-remove-session-feedback-before.sql`), so it removed no rows | 2026-12-03, 4:40:16 pm IST (run by Claude with the owner's permission for this go-live only, after the admin app from `main` `ff62aa8` was live on Vercel). Check 44: 11 true, 0 false. Also run read-only after: 39 (16/16), 40 (15/15), 41 (8/8), 42 (3/3), 37 (20/20), 38 (12/12) |
| 56 | `20261203100000_pc_follow_ups.sql` (Process coordinator (PC) and Team follow-ups; wider allowed values, standing permission: `profiles.role` + `pc`; new read-only functions `pc_login()` and `pc_tasks()`; eight RESTRICTIVE rules `<table>_not_pc`; no new table or column; removes nothing) | 2026-12-04, 12:53:00 pm IST (run by Claude with the owner's permission for this go-live only, after the backup `prod-2026-12-04-1252`). Check 45: 9 true, 0 false. Also run read-only after: 37 (20/20), 40 (15/15). Branch `step-pc-journey` (with `step-pc-follow-ups`) fast-forwarded into `main` and pushed right after; then add the PC login in Admin → Team |
| 57 | `20261204000000_presentation_reschedule.sql` (Reschedule presentation: new table `presentation_booking_moves`, new function `presentation_reschedule()`, new body of `presentation_bookings_keep_trigger()`; no allowed-values list touched; removes nothing) | 2026-12-04, 4:02:09 pm IST (run by Claude with the owner's permission for this go-live only, after the backup `prod-2026-12-04-1601`), BEFORE the new admin app. Check 46: 8 true, 0 false. Also run read-only after: 30 (all true), 25 (11/11 after its fix: the row "every active booking shows as Booked" now skips presentations marked done by an admin, which have no slot; the one such row on production was the only cause, nothing to do with this file). Branch `step-report-age-gender` (with `step-presentation-reschedule`) fast-forwarded into `main` and pushed right after (also the report PDF age and gender, no SQL) |
| 58 | `20261205000000_read_only_mode.sql` (Read-only mode: new tables `read_only_mode`, `read_only_mode_log`, new function `read_only_set()`; removes nothing; nothing existing changed) | 2026-12-05, 11:43:17 am IST (run by Claude with the owner's permission for this go-live only, after the backup `prod-2026-12-05-1142`), BEFORE the new admin app. Check 47: 6 true, 0 false; the switch is off. Branch `step-read-only-mode` fast-forwarded into `main` and pushed right after |
| 59 | `20261205100000_package_plans.sql` (Custom payment plan per client package: new table `package_plans`, new functions `package_plan_save()`, `package_plan_clear()`, `package_plan_apply()`, `package_plan_milestones()`, `crm_plan_purchase_ids()` and the 3-argument `package_session_required()` / `package_next_milestone()`; `package_balance`, `package_settle`, `package_session_blocked`, `crm_calls_sync`, `crm_tasks`, `crm_packages` read the client's own plan before Settings; removes nothing; no allowed-values list touched) | 2026-12-05, 2:32:26 pm IST (run by Claude with the owner's permission for this go-live only, after the backup `prod-2026-12-05-1431` and a read-only check that production's six functions were the versions the file was built from), BEFORE the new admin app. Check 48: 10 true, 0 false (27, 37, 38, 39, 40, 42, 47 all true too); no custom plan exists yet. Branch `step-package-plans` fast-forwarded into `main` and pushed right after |
| 60 | `20261211000000_access_rules_once_per_query.sql` (admin speed, step 2: 33 existing access rules ask their helper once per read, `(SELECT public.is_super_admin())`, instead of once per row; **changes existing access rules, with the owner's yes of 2026-12-11**; who sees or changes what is the same; no data touched; no rule, table or function added or dropped) | 2026-12-11, 12:10:47 pm IST (run by Claude with the owner's permission for this go-live only, after the backup `prod-2026-12-11-1209`; before it, check 49 read-only showed the same 33 rules as staging with the same commands and roles). The file reported 33 rules rewritten. Check 49: 5 true, 0 false. Also run read-only after: 21 (16/16), 30 (7/7), 37 (20/20), 39 (16/16), 40 (15/15), 41 (8/8), 45 (9/9), 47 (6/6), 48 (10/10). Branch `step-access-rules-speed` (with `step-admin-speed`: admin speed step 1, no SQL) fast-forwarded into `main` and pushed right after |

## One-time data fixes (not migrations)

| File | Status |
|---|---|
| `docs/tasks/17-launch-cleanup.sql` | owner request 2026-10-31; never rerun |
| `docs/tasks/19-fix-payment-order_TuZmscuEiO1eG3.sql` | run on production 2026-11-04 — marked one missed Razorpay payment paid |

## To paste later, in order

1. `20261212000000_analysis_views.sql` — step 1 of the read-only analysis connector (MCP): a new schema `analysis`
   with 17 report views and 6 read-only functions, and the database login `mcp_reader`, which may read those views
   and nothing else. **Removes nothing; no existing table, function or access rule is changed; no row is written.**
   On staging since 2026-12-12 (checks 28 of 28 true, behaviour test 36 of 36 true). After pasting, run
   `docs/tasks/50-analysis-views-verify.sql` (every row must say true).
   - Production does not need it until the connector itself goes live (step 5 of
     `docs/tasks/50-analysis-mcp-research.md`); pasting it earlier is harmless.
   - The login cannot log in until its password is set by hand, at that go-live. **Do not type a password into the
     SQL Editor** (the editor saves it and the database log keeps such lines):
     `node admin/scripts/analysis-login-password.mjs` makes the password on the owner's computer and prints an
     `ALTER ROLE mcp_reader …` line that holds only its fingerprint (step 3 of
     `docs/deploy/analysis-connector-go-live.md`).
2. `20261212100000_analysis_signin.sql` — step 3 of the analysis connector: the sign-in. The new staff role
   **Analyst**; who may use the connector (`analysis_access`, the Team switch); sign-in codes and passes
   (`analysis_codes`, `analysis_passes`; fingerprints only, never a code or pass itself); their functions; eight
   "not for an analyst" access rules next to the existing ones. **Removes nothing; no existing table, function or
   access rule is changed.** It replaces the allowed-values list of `profiles.role` with a WIDER one (+ `analyst`;
   standing permission; no row changed). On staging since 2026-12-12 (checks 22 of 22 true, behaviour test 94 of 94
   true). After pasting, run `docs/tasks/51-analysis-signin-verify.sql` (every row must say true), and
   `docs/tasks/49-access-rules-verify.sql` (5 rows true).
   - Paste it BEFORE the admin app with step 3 goes live (the Team page and the menu read the new table and
     functions). Like file 1, production needs it only when the connector goes live (step 5).
   - `docs/tasks/37-package-part-payments-crm-verify.sql` now knows the role `analyst` (its list of known roles).
3. `20261212200000_analysis_usage.sql` — step 4 of the analysis connector: the usage log (`analysis_usage`: who
   asked what through the connector and when; never the answer; only super admins read it; a line is never changed
   or removed), its two functions (`analysis_usage_add`, `analysis_usage_people`), and one more report view for the
   connector's login, `analysis.client_counsellors` (which counsellor has which client today; a client is a name +
   last 4 digits). **Removes nothing; no existing table, function, view or access rule is changed; no
   allowed-values list is touched.** On staging (checks 15 of 15 true and behaviour test all true, last run 2026-12-14).
   After pasting, run `docs/tasks/52-analysis-usage-verify.sql` (every row must say true),
   `docs/tasks/49-access-rules-verify.sql` (5 rows true), and again `docs/tasks/50-analysis-views-verify.sql` and
   `docs/tasks/51-analysis-signin-verify.sql` (their "exactly these views" rows now expect this file's view too).
   - Paste it AFTER files 1 and 2 and BEFORE the admin app with step 4 goes live (the Analysis page and the
     connector read the new table, functions and view). Like files 1 and 2, production needs it only when the
     connector goes live (step 5).
   - Until this file is on a database, checks 50 and 51 still pass there: their rows accept the 17 views with or
     without the 18th.

**The three files above go live together, with the analysis connector.** The steps in order (backup, the files and
their checks, the password of `mcp_reader`, the Vercel setting, the live check, switching it off):
`docs/deploy/analysis-connector-go-live.md`. Step 5 of the connector adds no SQL file.

(`20261211000000_access_rules_once_per_query.sql` went live on 2026-12-11, 12:10 pm IST: row 60 above.)

(`20261205100000_package_plans.sql` went live on 2026-12-05, 2:32 pm IST: row 59 above.)

(`20261205000000_read_only_mode.sql` went live on 2026-12-05, 11:43 am IST: row 58 above.)

(`20261204000000_presentation_reschedule.sql` went live on 2026-12-04, 4:02 pm IST: row 57 above.)

(`20261203100000_pc_follow_ups.sql` went live on 2026-12-04, 12:53 pm IST: row 56 above.)

(`20261203000000_remove_session_feedback.sql` went live on 2026-12-03, 4:40 pm IST: row 55 above.)

(The seven CRM sessions and Session feedback files below went live on 2026-11-30, 12:25 pm IST: rows 48–54 above. Kept
here for their notes.)

| # | File | On staging since | Checks |
|---|---|---|---|
| 1 | `20261128000000_package_sessions.sql` (step 1: package sessions and booking. New tables `package_sessions` and `package_session_moves`; book / reschedule functions with every rule; a session slot is booked for everyone (new body for `availability_booked()`, counsellor availability itself unchanged); the counsellor gets access to the client (new column `client_counsellors.session_id`; WIDER rule, standing permission: `client_counsellors_source`); Move clients (counsellor) also moves upcoming sessions (new column `counsellor_client_moves.session_ids`, new bodies for three functions); removes nothing) | 2026-11-28 | (after row 2) |
| 2 | `20261128000001_package_sessions_keep_fix.sql` (step 1 fix: a direct change of a session's slot is always refused; new body for one trigger function only; removes nothing). **Paste right after row 1.** | 2026-11-28 | `docs/tasks/39-package-sessions-verify.sql` (16 rows) |
| 3 | `20261128100000_crm_calls.sql` (step 2: CRM calls on the Package purchase: Welcome, Reminder, Session booking, Instalment; they follow the sessions by triggers. WIDER allowed values, standing permission: `calls.kind` + `welcome`, `reminder_<n>`, `session_booking_<n>`, `instalment_<n>`; `calls.outcome` + `session_booked`, `session_done`; `call_logs.choice` + `confirmed`; `call_logs.event` + `session_booked`, `session_done`, `session_rescheduled`. New column `calls.session_no`; one new read rule `calls_select_crm` (no rule dropped); new bodies for `call_mark()`, `calls_before_system_trigger()`, `calls_sync()`; removes nothing). **When it runs, every package that has already started gets its Welcome call, due 2 working hours later, for its CRM.** | 2026-11-28 | (after row 4) |
| 4 | `20261128100001_reminder_due_now.sql` (step 2 fix: a Reminder call for a session booked after its normal reminder time is due by the session's start, not at the moment of booking; new body for one function only; removes nothing). **Paste right after row 3.** | 2026-11-28 | `docs/tasks/40-crm-calls-verify.sql` (15 rows); then 23 again |
| 5 | `20261129000000_session_notes.sql` (step 3: My sessions, Session done and session notes. New table `session_notes` (one row per session; read only by the client's counsellors and super admins, with a RESTRICTIVE "report roles only" rule on top; never CRM, coordinators or the client; never changed or removed), `package_session_mark_done()` (notes required), `my_sessions()`; no existing table, rule or function changed; no allowed-values list touched; removes nothing) | 2026-11-29 | `docs/tasks/41-session-notes-verify.sql` (8 rows) |
| 6 | `20261129100000_crm_dashboard.sql` (step 4: the CRM dashboard's sessions done, next session and open call. One new function `crm_package_progress()`; no table, rule or existing function changed; removes nothing) | 2026-11-29 | `docs/tasks/42-crm-dashboard-verify.sql` (3 rows) |
| 7 | `20261130000000_session_feedback.sql` (Session feedback, branch `step-session-feedback`: new table `session_feedback` (one per session; read by super admins, the client's CRM and the counsellor who took that session; never coordinators or clients; never changed or removed); Talked to client on a Session booking / Instalment call needs the feedback; no booking before the previous session's feedback; the Final feedback call after the last session. WIDER allowed values, standing permission: `calls.kind` + `final_feedback`, `calls.outcome` + `feedback_received`, `call_logs.event` + `feedback_received`. New bodies for `call_mark()`, `crm_calls_sync()`, `package_session_book()`, `package_session_options()`, `crm_tasks()`, `crm_package_progress()`; removes nothing) | 2026-11-30 | `docs/tasks/43-session-feedback-verify.sql` (11 rows) |

All four steps and Session feedback are built and tested on staging (2026-11-30). End-to-end test on staging:
`supabase/staging/staging-e2e-crm-sessions.sql` (rolled back; 25 rows true). Deploy the admin app (and the client app,
for the one Privacy page line) from the branch `step-session-feedback` when these seven files are pasted.

(Rows 46–47 went live on 2026-11-25, 12:10 pm IST.)

(Row 45 went live on 2026-11-23, 4:58 pm IST.)

Earlier: (Rows 43–44 went live on 2026-11-23; the two staging-only files `20261123100000_close_purchase.sql` and
`20261123200000_package_after_close.sql` were removed before production and never ran there.)

(The 18 files and the go-live step of 2026-11-21 are listed above as rows 24–42.)

### Go-live of 2026-11-21: what each file did, and its checks

Run on production by Claude (owner's permission, this go-live only), after a fresh backup
(`D:\Tech\Meda\backups\prod-2026-11-21-1751\`, full.dump 641,279 bytes, data for 55 tables). Each file was its own
transaction; each group was checked with `supabase/prod-readonly.ps1 -Check` (read-only).

| # | File | On staging since | Checks |
|---|---|---|---|
| 1 | `20261120100000_purchases.sql` (step 1: purchases, purchase journey, coordinator per client, working hours; new tables and functions, two triggers; changes no existing table and removes nothing) | 2026-11-20 | `docs/tasks/21-purchases-verify.sql` |
| 2 | `20261120110000_payment_attempts.sql` (step 1 adjustment: unpaid tries are payment attempts, one open per phone and assessment; one paid payment per purchase; `payment_attempts` view; Move clients; no Make inactive while a coordinator has clients; adds a column to `purchases`, one table, one trigger on `profiles`; removes nothing) | 2026-11-20 | `docs/tasks/21b-payment-attempts-verify.sql`, then `docs/tasks/21-purchases-verify.sql` again |
| 3 | `20261120120000_calls.sql` (step 2: Payment and Assessment calls, call history, Mark as call done; adds `purchases.closed_reason`, two tables, functions; new bodies for the two purchase triggers and the `payment_attempts` view; removes nothing. Makes calls for existing purchases: every paid purchase whose assessment is not completed gets an Assessment call, due 2 working hours after its payment, so older ones start as Overdue; file 4 then applies the go-live rule) | 2026-11-20 | (see row 4) |
| 4 | `20261120130000_calls_go_live.sql` (step 2 answers: go-live = when this file runs. Paid in the 7 days before go-live → Assessment call due 2 working hours after go-live; paid earlier → no automatic call (closed with a note). A new failed / 30-minute-unpaid try reopens the same Payment call, also after Done or Not interested. Adds `call_settings` and `calls.closed_note`; new bodies for three functions; removes nothing). **Paste right after file 3, in the same session, at the moment of go-live.** | 2026-11-20 | `docs/tasks/23-calls-go-live-verify.sql` (replaces 22; run after file 5) |
| 5 | `20261121000000_calls_cleanup.sql` (step 2 cleanup: WIDER allowed-values lists, standing permission: `calls.outcome` + `before_go_live`, `call_logs.event` + `reopened`; the go-live-closed calls get outcome `before_go_live` (owner asked); a reopen writes a "reopened" line; removes no rows) | 2026-11-21 | `docs/tasks/23-calls-go-live-verify.sql` |
| 6 | `20261121000001_counsellor_availability.sql` (step 3: availability default stored once, Mark off / custom slots with history, `counsellor_slots()`; new tables and functions; removes nothing) | 2026-11-21 | `docs/tasks/24-availability-verify.sql` |
| 7 | `20261121100000_presentation_booking.sql` (step 4: Booking call, `presentation_bookings` (database refuses double booking), book / cancel functions; WIDER allowed values, standing permission: `calls.kind` + `booking`, `calls.outcome` + `booked`, `call_logs.event` + `presentation_booked`, `booking_cancelled`; new bodies for `calls_sync_purchase()`, `calls_sync()`, `availability_booked()`; removes no rows. Makes Booking calls for assessments completed at most 7 days before go-live or later) | 2026-11-21 | `docs/tasks/25-booking-verify.sql` |
| 8 | `20261121200000_presentation_done.sql` (step 5: Report presentation done → Package call; adds `done_at / done_by / done_by_name` to `presentation_bookings`; WIDER allowed values, standing permission: `calls.kind` + `package`; new bodies for the bookings keep-trigger and `presentation_cancel()`; one new trigger on `calls`; removes no rows) | 2026-11-21 | `docs/tasks/26-presentation-done-verify.sql` |
| 9 | `20261121300000_packages.sql` (step 6: package settings (seeded: 8 sessions, 1 session every week, ₹35,000), `package_payments` (its own table; the `payments` table is not touched), Package purchases (`purchases.parent_purchase_id`, one paid package per assessment purchase), offer / Razorpay / manual / settle functions; WIDER allowed values, standing permission: `purchases.kind` + `package`, `calls.outcome` + `package_paid`, `call_logs.choice` + `agreed` (needs a follow-up), `call_logs.event` + four `package_*`; new bodies for `call_mark()` and `calls_sync()`; removes no rows). **Before go-live:** set the package name and price in Admin → Settings, and make sure the Razorpay webhook (same URL as today) is on. | 2026-11-21 | `docs/tasks/27-packages-verify.sql`; then 21, 21b, 23, 24, 25, 26 again |
| 10 | `20261121400000_presentation_label_12h.sql` (12-hour times: new body for `presentation_label()` only; removes nothing) | 2026-11-21 | `docs/tasks/28-presentation-label-verify.sql` (after row 11) |
| 11 | `20261121400001_presentation_label_range.sql` (the booking line in the call history shows the whole slot, "9:00–9:30 pm"; new body for `presentation_label()` only; removes nothing) | 2026-11-21 | `docs/tasks/28-presentation-label-verify.sql` |
| 12 | `20261121500000_booking_three_working_days.sql` (Book presentation shows and allows only the next 3 working days: new `booking_last_day()`, new bodies for `free_presentation_slots()` and `presentation_book()`; existing bookings untouched; removes nothing) | 2026-11-21 | `docs/tasks/29-booking-window-verify.sql`; then 25 again |
| 13 | `20261121600000_counsellor_clients.sql` (counsellors see only their own clients: new `client_counsellors` (filled from the bookings so far) and `counsellor_client_moves`; new RESTRICTIVE rules on clients, attempts and the report tables, for counsellors only, no existing rule dropped; Move clients and the clash list; new body for `presentation_bookings_keep_trigger()`; no Make inactive while a counsellor has clients; removes nothing). **Note:** from this file on, a counsellor sees no client until one is assigned: row 19 assigns the old clients at go-live. | 2026-11-21 | `docs/tasks/30-counsellor-clients-verify.sql`; then 25, 26 again |
| 14 | `20261121700000_before_system.sql` (purchases paid, or last tried, more than 7 days before go-live: `before_system()`, no call of any kind (trigger on `calls`), their open calls closed with a note, not bookable (new body for `presentation_book()`); removes nothing) | 2026-11-21 | (after row 15) |
| 15 | `20261121700001_before_system_planned.sql` (before-the-system purchases: steps not done lose their planned time; removes no rows) | 2026-11-21 | `docs/tasks/31-before-system-verify.sql`; then 23 again |
| 16 | `20261121800000_admin_presentation_done.sql` (old purchases: "Mark report presentation done" by a super admin without a slot (`presentation_mark_done_admin()`), then the normal package flow; adds the function `go_live_assign_old_clients()`. WIDER rules, standing permission: `presentation_bookings.start_time / end_time` may be empty (only for an admin-marked presentation; new column `marked_by_admin`), `client_counsellors` may be assigned at go-live (new column `at_go_live`, CHECK replaced by a wider one), the no-calls trigger lets the Package call through; removes nothing) | 2026-11-21 | `docs/tasks/32-admin-presentation-verify.sql` (its three GO-LIVE STEP rows turn true after row 19); then 25, 31 again |
| 17 | `20261121900000_old_purchases_bookable.sql` (old purchases can be booked into a slot by hand: new body for `presentation_book()` only; removes nothing) | 2026-11-21 | `docs/tasks/31-before-system-verify.sql` |
| 18 | `20261122000000_payment_calls_go_live.sql` (Payment calls for unpaid tries in the 7 days before go-live start at go-live, due 2 working hours later, like the other calls: new trigger `calls_start_at_go_live`, open Payment calls not yet worked get that start and due time; removes nothing) | 2026-11-21 | `docs/tasks/33-payment-calls-go-live-verify.sql`; then 23 again |
| 19 | **One-time go-live step, not a migration:** `supabase/go-live/assign-old-clients.sql` (all existing clients get the only active coordinator; all existing clients with a paid assessment are assigned to the only active counsellor). It STOPS and changes nothing unless there is exactly one active coordinator and one active counsellor: then fix that in Admin → Team and paste it again. | 2026-11-21 | `docs/tasks/32-admin-presentation-verify.sql`: every row true |

**Checks on production.** After the files: 21 (16/16), 21b (9/9), 23 (19/19), 24 (8/8), 26 (7/7), 27 (14/14),
28 (1/1), 29 (3/3), 30 (7/7), 25 (11/11, after file 14), 31 (3/3, after file 17), 33 (3/3), 23 again (19/19).
After the go-live step, all 13 check files again: **110 true, 0 false**.

**Two stops on the way, both from check order, not from production** (the owner said continue each time):
check 25 was first run after file 7 but now uses `before_system()` from file 14 (error, nothing changed); check 31
was then run after file 14 but one row tests file 17. The runbook now runs 25 after file 14 and 31 after file 17.

**Production right after go-live (read-only counts):** 24 assessment purchases and tries (14 before the system, 10 in
the flow), 19 clients, 25 payments; open calls: 9 Booking and 1 Payment, all due Mon 23 Nov 10:52 am IST, none late;
18 clients assigned to the counsellor.

## Backups and rehearsals

| Date | What | Result |
|---|---|---|
| 2026-12-05, 11:42 am IST | Full production backup before row 58 (`supabase/prod-readonly.ps1 -Backup`) into `D:\Tech\Meda\backups\prod-2026-12-05-1142` | full.dump (pg_dump -Fc) 1,174,567 bytes; schema.sql 697,985; data.sql 1,765,594 |
| 2026-12-11, 12:09 pm IST | Full production backup before row 60 (`supabase/prod-readonly.ps1 -Backup`) into `D:\Tech\Meda\backups\prod-2026-12-11-1209` | full.dump (pg_dump -Fc) 1,254,385 bytes; schema.sql 720,723; data.sql 1,986,791 |
| 2026-12-05, 2:31 pm IST | Full production backup before row 59 (`supabase/prod-readonly.ps1 -Backup`) into `D:\Tech\Meda\backups\prod-2026-12-05-1431` | full.dump (pg_dump -Fc) 1,184,004 bytes; schema.sql 703,985; data.sql 1,769,241 |
| 2026-12-04, 4:01 pm IST | Full production backup before row 57 (`supabase/prod-readonly.ps1 -Backup`) into `D:\Tech\Meda\backups\prod-2026-12-04-1601` | full.dump (pg_dump -Fc) 1,157,800 bytes; schema.sql 687,441; data.sql 1,753,350 |
| 2026-12-04, 12:52 pm IST | Full production backup before row 56 (`supabase/prod-readonly.ps1 -Backup`) into `D:\Tech\Meda\backups\prod-2026-12-04-1252` | full.dump (pg_dump -Fc) 1,146,140 bytes; schema.sql 680,316; data.sql 1,743,157 |
| 2026-12-03, 4:39 pm IST | Full production backup before row 55 (`supabase/prod-readonly.ps1 -Backup`) into `D:\Tech\Meda\backups\prod-2026-12-03-1639` | full.dump (pg_dump -Fc) 1,157,714 bytes; schema.sql 696,889; data.sql 1,709,199 |
| 2026-11-30, 12:23 pm IST | Full production backup before rows 48–54 (`supabase/prod-readonly.ps1 -Backup`) into `D:\Tech\Meda\backups\prod-2026-11-30-1223` | full.dump (pg_dump -Fc) 1,023,636 bytes; schema.sql 616,810; data.sql 1,498,927 |
| 2026-11-30 | **Dress rehearsal** of rows 48–54 on a temporary local copy restored from that backup (never production, never staging; deleted afterwards) | Restore without error; all seven files ran without error; checks 39–43, 21, 21b, 24, 25, 26, 27, 30, 37, 38 all true; 23 had one false line that production already had (the three "Not needed" Payment calls of the 2026-11-23 fix carry a note), so that check line was widened |
| 2026-11-25, 12:09 pm IST | Full production backup before rows 46–47 (`supabase/prod-readonly.ps1 -Backup`) into `D:\Tech\Meda\backups\prod-2026-11-25-1209` | full.dump (pg_dump -Fc) 907,749 bytes; schema.sql 571,192; data.sql 1,158,976 |
| 2026-11-23, 4:58 pm IST | Full production backup before row 45 (`supabase/prod-readonly.ps1 -Backup`) into `D:\Tech\Meda\backups\prod-2026-11-23-1658` | full.dump (pg_dump -Fc) 894,967 bytes; schema.sql 570,168; data.sql 1,106,849 (restored from the dump without error) |
| 2026-11-23, 3:37 pm IST | Full production backup before rows 43–44 (`supabase/prod-readonly.ps1 -Backup`) into `D:\Tech\Meda\backups\prod-2026-11-23-1537` | full.dump (pg_dump -Fc) 877,673 bytes; schema.sql 555,938; data.sql 1,104,705 (restored from the dump without error) |
| 2026-11-21, 5:22 pm IST | **Full backup of production** (read-only, `pg_dump` 17.11 = production's Postgres 17.11), asked for by the owner. Outside the project, never in git: `D:\Tech\Meda\backups\prod-2026-11-21\` → `full.dump` (custom format, all schemas incl. auth and storage), `schema.sql`, `data.sql` (both written from `full.dump`, so the same moment). Storage: no buckets, no files. | Restored into a temporary local database (Docker, no ports open): no errors; 58 tables, row counts equal on 57. The one difference, `net._http_response` (1 vs 0), is an extension's temporary log that `pg_dump` never includes. |
| 2026-11-21 | **Dress rehearsal** in that temporary local database (never production, never staging): rows 1–17 of "To paste later, in order", every check file, then the go-live step (row 18). The temporary database was deleted afterwards. | All 17 files ran with no error or warning. Checks: all true (107), the last one after the go-live step. Go-live step: exactly one active coordinator and one active counsellor found; 18 clients assigned to the counsellor, 1 phone added to the coordinator, 0 purchases changed (they already had the coordinator). At go-live: 24 rows in Purchases (18 purchases, 6 unpaid tries), 14 before the system, 10 in the flow; open calls: 8 Booking, 1 Assessment (all due 2 working hours after go-live), 1 Payment call that is **late at once** (an unpaid try from 7 days before go-live keeps its own due time). |
| 2026-11-21, 5:37 pm IST | **Second dress rehearsal** on a fresh temporary local copy of the same backup: rows 1–18 (now including `20261122000000_payment_calls_go_live.sql`), every check file, the go-live step (row 19). Temporary database deleted afterwards. | All 18 files OK, no error or warning. Checks: 110 true, 0 false after the go-live step (one false before it, as designed). Go-live step: 18 clients to the counsellor, 1 phone, 0 purchases. Open calls at go-live: 8 Booking, 1 Assessment, 1 Payment, all due 2 working hours after go-live, **none late** (the Payment call that was late in the first rehearsal now starts at go-live). |

The owner runs production with `docs/deploy/go-live-runbook.md`; backups and check files on production with the read-only `supabase/prod-readonly.ps1`.
