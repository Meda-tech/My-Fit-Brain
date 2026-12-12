-- STAGING ONLY. Behaviour test for the report views of the analysis connector and its read-only login mcp_reader
-- (migration 20261212000000_analysis_views.sql).
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-test-analysis-views.sql

\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE email = 'superadmin@example.com') THEN
    RAISE EXCEPTION 'Not the staging database. Stopping.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.purchases WHERE right(phone, 10) IN ('9999900971', '9999900972', '9999900973'))
     OR EXISTS (SELECT 1 FROM public.clients WHERE right(phone, 10) IN ('9999900971', '9999900972', '9999900973')) THEN
    RAISE EXCEPTION 'The test numbers are already on staging. Stopping.';
  END IF;
END $$;

CREATE TEMP TABLE t ON COMMIT DROP AS
SELECT (SELECT id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin_auth,
       (SELECT full_name FROM public.profiles WHERE email = 'superadmin@example.com') AS admin_name;

CREATE FUNCTION pg_temp.fails(p_sql text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  RETURN true;
END;
$$;

-- How many values in the text columns of the views the caller may read hold something private: 7 or more digits in a
-- row (ids left out), an email / UPI sign, or one of the private words of this test.
CREATE FUNCTION pg_temp.leaks() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  r record;
  n integer;
  total integer := 0;
BEGIN
  FOR r IN SELECT table_name, column_name FROM information_schema.columns
           WHERE table_schema = 'analysis' AND data_type = 'text' LOOP
    EXECUTE format($q$SELECT count(*) FROM analysis.%I
                      WHERE regexp_replace(%I, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '', 'g') ~ '[0-9]{7,}'
                         OR %I LIKE '%%@%%' OR %I LIKE '%%PRIVATE%%'$q$,
                   r.table_name, r.column_name, r.column_name, r.column_name) INTO n;
    total := total + n;
  END LOOP;
  RETURN total;
END;
$$;

-- 1. Fake rows of this test ---------------------------------------------------------------------------------------------
-- One registered client (with an email and a relationship status the views must never show), three failed tries:
--   0971  not registered, tried 3 days ago, nobody called        -> open, overdue
--   0972  the registered client, tried now, called at once        -> called on time, follow-up set
--   0973  not registered, tried 3 days ago, called only now       -> called late
INSERT INTO public.clients (id, phone, full_name, gender, age, marital_status, city, state, email)
VALUES ('5eed0000-0000-4000-8000-0000000a00c1', '+919999900972', 'Analysis Test One', 'Female', 31, 'Single', 'Hisar', 'Haryana',
        'private-analysis@example.com');
INSERT INTO public.payments (id, phone, test_code, provider, amount_paise, status, provider_order_id, failure_reason, created_at, updated_at)
VALUES ('5eed0000-0000-4000-8000-0000000a0001', '+919999900971', 'IA', 'razorpay', 350000, 'failed', 'order_STAGINGFAKE_AN1',
        'Fake failure for 9876543210 at PRIVATE@upi', now() - interval '3 days', now() - interval '3 days'),
       ('5eed0000-0000-4000-8000-0000000a0002', '+919999900972', 'IA', 'razorpay', 350000, 'failed', 'order_STAGINGFAKE_AN2',
        NULL, now(), now()),
       ('5eed0000-0000-4000-8000-0000000a0003', '+919999900973', 'IA', 'razorpay', 350000, 'failed', 'order_STAGINGFAKE_AN3',
        NULL, now() - interval '3 days', now() - interval '3 days');

CREATE TEMP TABLE c ON COMMIT DROP AS
SELECT n, x.id, x.purchase_id, x.created_at, x.due_at AS due_first
FROM (VALUES (1, '5eed0000-0000-4000-8000-0000000a0001'::uuid), (2, '5eed0000-0000-4000-8000-0000000a0002'),
             (3, '5eed0000-0000-4000-8000-0000000a0003')) v(n, payment_id)
JOIN public.purchase_payments pp ON pp.payment_id = v.payment_id
JOIN public.calls x ON x.purchase_id = pp.purchase_id AND x.kind = 'payment';
SELECT 'the three failed tries have an open Payment call', (SELECT count(*) = 3 FROM c);
SELECT 'the two old tries were due in the past, the new one is due later',
  (SELECT due_first < now() FROM c WHERE n = 1) AND (SELECT due_first < now() FROM c WHERE n = 3) AND (SELECT due_first > now() FROM c WHERE n = 2);

-- Call 2: called at once, with a note nobody must read and a follow-up. Call 3: called only now.
CREATE TEMP TABLE f ON COMMIT DROP AS SELECT public.add_working_hours(now(), 4) AS follow_up;
SELECT 'call 2 marked: not picked, follow-up set',
  public.call_mark((SELECT id FROM c WHERE n = 2), (SELECT admin FROM t), 'not_picked', NULL, 'PRIVATE NOTE 9876543210', (SELECT follow_up FROM f))::text = '';
SELECT 'call 3 marked: talked to client, follow-up set',
  public.call_mark((SELECT id FROM c WHERE n = 3), (SELECT admin FROM t), 'talked', NULL, 'PRIVATE NOTE 9123456780', (SELECT follow_up FROM f))::text = '';

-- What the server sees, for the comparisons below.
CREATE TEMP TABLE e ON COMMIT DROP AS
SELECT (SELECT count(*) FROM public.clients) AS clients,
       (SELECT count(*) FROM public.calls) AS calls,
       (SELECT count(*) FROM public.call_logs WHERE entry = 'call') AS attempts,
       (SELECT count(*) FROM public.payments) AS payments,
       (SELECT count(*) FROM public.purchases WHERE kind = 'assessment'
          AND (status <> 'not_paid' OR closed_at IS NULL OR closed_reason = 'not_interested')) AS purchases;

GRANT mcp_reader TO postgres WITH SET TRUE, INHERIT FALSE;
GRANT SELECT ON t, c, e, f TO mcp_reader, authenticated;

-- 2. As the connector's login ---------------------------------------------------------------------------------------------
SET LOCAL ROLE mcp_reader;
SELECT 'now reading as', current_user = 'mcp_reader';

SELECT 'the login reads all 17 report views',
  (SELECT count(*) FROM analysis.staff) > 0 AND (SELECT count(*) FROM analysis.questionnaires) > 0
  AND (SELECT count(*) FROM analysis.people) > 0 AND (SELECT count(*) FROM analysis.clients) = (SELECT clients FROM e)
  AND (SELECT count(*) FROM analysis.purchases) = (SELECT purchases FROM e) AND (SELECT count(*) FROM analysis.stages) > 0
  AND (SELECT count(*) FROM analysis.assessment_payments) = (SELECT payments FROM e)
  AND (SELECT count(*) FROM analysis.package_payments) >= 0
  AND (SELECT count(*) FROM analysis.calls) = (SELECT calls FROM e)
  AND (SELECT count(*) FROM analysis.call_attempts) = (SELECT attempts FROM e)
  AND (SELECT count(*) FROM analysis.call_events) > 0 AND (SELECT count(*) FROM analysis.presentations) >= 0
  AND (SELECT count(*) FROM analysis.packages) >= 0 AND (SELECT count(*) FROM analysis.sessions) >= 0
  AND (SELECT count(*) FROM analysis.open_tasks) >= 3 AND (SELECT count(*) FROM analysis.under_18_stops) >= 0
  AND (SELECT count(*) FROM analysis.settings) = 1;
SELECT 'and the counsellors'' free, booked and off slots per day',
  (SELECT count(*) >= 0 FROM analysis.counsellor_days(current_date, current_date + 6));

SELECT 'the login reads NO table of the app: clients, profiles, purchases, payments, calls, call history',
  pg_temp.fails('SELECT 1 FROM public.clients LIMIT 1') AND pg_temp.fails('SELECT 1 FROM public.profiles LIMIT 1')
  AND pg_temp.fails('SELECT 1 FROM public.purchases LIMIT 1') AND pg_temp.fails('SELECT 1 FROM public.payments LIMIT 1')
  AND pg_temp.fails('SELECT 1 FROM public.calls LIMIT 1') AND pg_temp.fails('SELECT 1 FROM public.call_logs LIMIT 1')
  AND pg_temp.fails('SELECT 1 FROM public.package_payments LIMIT 1') AND pg_temp.fails('SELECT 1 FROM public.age_stops LIMIT 1');
SELECT 'the login reads NO assessment, answer, result, client detail, alert, conclusion, session note or questionnaire version',
  pg_temp.fails('SELECT 1 FROM public.attempts LIMIT 1') AND pg_temp.fails('SELECT 1 FROM public.attempt_answers LIMIT 1')
  AND pg_temp.fails('SELECT 1 FROM public.attempt_results LIMIT 1') AND pg_temp.fails('SELECT 1 FROM public.attempt_details LIMIT 1')
  AND pg_temp.fails('SELECT 1 FROM public.attempt_alerts LIMIT 1') AND pg_temp.fails('SELECT 1 FROM public.attempt_conclusions LIMIT 1')
  AND pg_temp.fails('SELECT 1 FROM public.session_notes LIMIT 1') AND pg_temp.fails('SELECT 1 FROM public.questionnaire_versions LIMIT 1');
SELECT 'the login reads no sign-in data and not the inside view that holds the numbers',
  pg_temp.fails('SELECT 1 FROM auth.users LIMIT 1') AND pg_temp.fails('SELECT 1 FROM analysis._people LIMIT 1');
SELECT 'the login cannot call the app''s functions (Mark as call done, the staff lists, the purchase rules)',
  pg_temp.fails($$SELECT public.call_mark('5eed0000-0000-4000-8000-0000000a0001', '5eed0000-0000-4000-8000-0000000a0001', 'talked', NULL, NULL, now())$$)
  AND pg_temp.fails('SELECT * FROM public.pc_tasks()') AND pg_temp.fails('SELECT * FROM public.crm_packages()')
  AND pg_temp.fails('SELECT public.add_working_hours(now(), 2)')
  AND pg_temp.fails('SELECT public.package_paid_paise(''5eed0000-0000-4000-8000-0000000a0001'')');
SELECT 'the login cannot write through a view: no insert, update or delete',
  pg_temp.fails($$UPDATE analysis.staff SET name = 'Changed'$$)
  AND pg_temp.fails($$DELETE FROM analysis.under_18_stops$$)
  AND pg_temp.fails($$INSERT INTO analysis.questionnaires (code, name, is_active) VALUES ('ZZ', 'Nope', true)$$)
  AND pg_temp.fails($$UPDATE analysis.clients SET name = 'Changed'$$)
  AND pg_temp.fails($$DELETE FROM analysis.calls$$);
SELECT 'the login cannot write to a table of the app or make a table',
  pg_temp.fails($$UPDATE public.profiles SET full_name = 'Changed'$$)
  AND pg_temp.fails($$INSERT INTO public.clients (phone, full_name, gender, age, marital_status) VALUES ('+919999900979', 'Nope', 'Female', 30, 'Single')$$)
  AND pg_temp.fails($$DELETE FROM public.call_logs$$)
  AND pg_temp.fails($$CREATE TABLE analysis.nope (a integer)$$)
  AND pg_temp.fails($$CREATE TABLE public.nope (a integer)$$);

SELECT 'a number that is not registered: no name, only the last 4 digits; the registered client: the name',
  (SELECT client_name IS NULL AND mobile_ending = '0971' FROM analysis.calls WHERE call_id = (SELECT id FROM c WHERE n = 1))
  AND (SELECT client_name = 'Analysis Test One' AND mobile_ending = '0972' FROM analysis.calls WHERE call_id = (SELECT id FROM c WHERE n = 2));
SELECT 'everyone who came: the three numbers, only the registered one has a name',
  (SELECT count(*) = 3 AND count(*) FILTER (WHERE registered) = 1 AND count(name) = 1
   FROM analysis.people WHERE mobile_ending IN ('0971', '0972', '0973') AND first_seen_at >= now() - interval '4 days'
     AND person_id IN (SELECT person_id FROM analysis.calls WHERE call_id IN (SELECT id FROM c)));
SELECT 'the client row: age as a band, city and state, coordinator; no email, age or relationship status column',
  (SELECT age_band = '25-34' AND gender = 'Female' AND city = 'Hisar' AND state = 'Haryana' AND mobile_ending = '0972'
          AND coordinator_name IS NOT NULL
   FROM analysis.clients WHERE client_id = '5eed0000-0000-4000-8000-0000000a00c1')
  AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'analysis' AND column_name IN ('email', 'age', 'marital_status', 'phone', 'note', 'reference', 'proof_url'));
SELECT 'the three tries are unpaid rows at the Payment stage, last try failed, with a coordinator',
  (SELECT count(*) = 3 AND bool_and(status = 'not_paid' AND stage_now = 'payment' AND tries = 1 AND last_try_failed
                                    AND NOT is_open AND NOT before_system AND coordinator_name IS NOT NULL
                                    AND assessment_code = 'IA' AND amount_paise = 350000 AND paid_at IS NULL)
   FROM analysis.purchases WHERE purchase_id IN (SELECT purchase_id FROM c));
SELECT 'the three payments say failed, nothing received; the gateway''s text is masked',
  (SELECT count(*) = 3 AND bool_and(payment_state = 'failed' AND NOT received AND NOT manual AND assessment_state IS NULL)
   FROM analysis.assessment_payments WHERE purchase_id IN (SELECT purchase_id FROM c))
  AND (SELECT failure_reason = 'Fake failure for … at …' FROM analysis.assessment_payments WHERE payment_id = '5eed0000-0000-4000-8000-0000000a0001');

SELECT 'call 1 (nobody called): open, overdue, late now, no attempt, its own due time',
  (SELECT team = 'coordinator' AND kind = 'payment' AND status = 'open' AND response = 'open_overdue' AND late_now
          AND attempts = 0 AND first_attempt_at IS NULL AND first_due_at = (SELECT due_first FROM c WHERE n = 1)
          AND due_at = first_due_at AND owner_name IS NOT NULL
   FROM analysis.calls WHERE call_id = (SELECT id FROM c WHERE n = 1));
SELECT 'call 2 (called at once): called on time; due now = the follow-up, first due time = as it was',
  (SELECT response = 'called_on_time' AND NOT late_now AND attempts = 1 AND last_choice = 'not_picked'
          AND due_at = (SELECT follow_up FROM f) AND first_due_at = (SELECT due_first FROM c WHERE n = 2)
   FROM analysis.calls WHERE call_id = (SELECT id FROM c WHERE n = 2));
SELECT 'call 3 (called 3 days later): called late; first due time = as it was',
  (SELECT response = 'called_late' AND attempts = 1 AND last_choice = 'talked'
          AND first_due_at = (SELECT due_first FROM c WHERE n = 3)
   FROM analysis.calls WHERE call_id = (SELECT id FROM c WHERE n = 3));
SELECT 'the call attempts: who made it, the result, on time or not, the follow-up; no note',
  (SELECT attempt_no = 1 AND made_by_name = (SELECT admin_name FROM t) AND made_by_id = (SELECT admin FROM t)
          AND result = 'not_picked' AND on_time AND due_before = (SELECT due_first FROM c WHERE n = 2)
          AND follow_up_at = (SELECT follow_up FROM f) AND client_name = 'Analysis Test One'
   FROM analysis.call_attempts WHERE call_id = (SELECT id FROM c WHERE n = 2))
  AND (SELECT attempt_no = 1 AND result = 'talked' AND NOT on_time AND due_before = (SELECT due_first FROM c WHERE n = 3)
       FROM analysis.call_attempts WHERE call_id = (SELECT id FROM c WHERE n = 3));
SELECT 'the three calls are open tasks: call 1 late with no call made, call 2 not late with 1 call made',
  (SELECT late_now AND calls_made = 0 AND last_call_at IS NULL AND team = 'coordinator' AND kind = 'payment' AND client_name IS NULL
   FROM analysis.open_tasks WHERE task_id = 'call:' || (SELECT id FROM c WHERE n = 1))
  AND (SELECT NOT late_now AND calls_made = 1 AND last_call_choice = 'not_picked' AND due_at = (SELECT follow_up FROM f)
       FROM analysis.open_tasks WHERE task_id = 'call:' || (SELECT id FROM c WHERE n = 2));
SELECT 'what happened to a call by itself is listed too (created)',
  (SELECT count(*) = 3 FROM analysis.call_events WHERE call_id IN (SELECT id FROM c) AND event = 'created');

SELECT 'NOTHING private in any text the login can read: no 7 digits in a row, no email or UPI id, no typed note',
  pg_temp.leaks() = 0;
SELECT 'the settings row: go-live, the package and the working day',
  (SELECT go_live_at IS NOT NULL AND package_price_paise > 0 AND package_sessions > 0 AND slot_minutes > 0 FROM analysis.settings);
RESET ROLE;

-- 3. The same numbers as the screens -------------------------------------------------------------------------------------
CREATE TEMP TABLE a_tasks ON COMMIT DROP AS
SELECT task_id, team, kind, session_no, owner_id, owner_name, due_at, opened_at, slot_date, slot_start, slot_end,
       calls_made, last_call_at, last_call_choice,
       coalesce(client_name, 'Number ending ' || mobile_ending) AS client_label
FROM analysis.open_tasks;
CREATE TEMP TABLE a_packages ON COMMIT DROP AS SELECT * FROM analysis.packages;
GRANT SELECT ON a_tasks, a_packages TO authenticated;

SELECT 'as super admin', set_config('request.jwt.claims', json_build_object('sub', (SELECT admin_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'open tasks = Team follow-ups, row for row (who, what, client, due, calls made)',
  (SELECT count(*) > 0 FROM public.pc_tasks())
  AND NOT EXISTS (SELECT task_id, team, kind, session_no, owner_id, owner_name, client_label, due_at, opened_at, slot_date, slot_start, slot_end,
                         calls_made, last_call_at, last_call_choice FROM public.pc_tasks()
                  EXCEPT
                  SELECT task_id, team, kind, session_no, owner_id, owner_name, client_label, due_at, opened_at, slot_date, slot_start, slot_end,
                         calls_made, last_call_at, last_call_choice FROM a_tasks)
  AND NOT EXISTS (SELECT task_id, team, kind, session_no, owner_id, owner_name, client_label, due_at, opened_at, slot_date, slot_start, slot_end,
                         calls_made, last_call_at, last_call_choice FROM a_tasks
                  EXCEPT
                  SELECT task_id, team, kind, session_no, owner_id, owner_name, client_label, due_at, opened_at, slot_date, slot_start, slot_end,
                         calls_made, last_call_at, last_call_choice FROM public.pc_tasks());
SELECT 'packages = the CRM page, row for row (client, CRM, started, total, paid, remaining, next instalment)',
  (SELECT count(*) > 0 FROM public.crm_packages())
  AND NOT EXISTS (SELECT id, parent_purchase_id, client_name, crm_id, crm_name, package_name, started_at, total_paise, paid_paise, remaining_paise,
                         next_session, next_paid_paise FROM public.crm_packages()
                  EXCEPT
                  SELECT package_id, purchase_id, client_name, crm_id, crm_name, package_name, started_at, total_paise, paid_paise, remaining_paise,
                         instalment_session, instalment_paise FROM a_packages)
  AND NOT EXISTS (SELECT package_id, purchase_id, client_name, crm_id, crm_name, package_name, started_at, total_paise, paid_paise, remaining_paise,
                         instalment_session, instalment_paise FROM a_packages
                  EXCEPT
                  SELECT id, parent_purchase_id, client_name, crm_id, crm_name, package_name, started_at, total_paise, paid_paise, remaining_paise,
                         next_session, next_paid_paise FROM public.crm_packages());
SELECT 'packages = the CRM page, row for row (sessions done, the booked session, the open call)',
  NOT EXISTS (SELECT package_id, sessions_done, sessions, next_session_no, next_on_date, next_start_time, next_end_time,
                     call_kind, call_session_no, call_shows_at, call_due_at FROM public.crm_package_progress()
              EXCEPT
              SELECT package_id, sessions_done, sessions_total, booked_session_no, booked_session_date, booked_session_start, booked_session_end,
                     open_call_kind, open_call_session_no, open_call_shows_at, open_call_due_at FROM a_packages)
  AND NOT EXISTS (SELECT package_id, sessions_done, sessions_total, booked_session_no, booked_session_date, booked_session_start, booked_session_end,
                         open_call_kind, open_call_session_no, open_call_shows_at, open_call_due_at FROM a_packages
                  EXCEPT
                  SELECT package_id, sessions_done, sessions, next_session_no, next_on_date, next_start_time, next_end_time,
                         call_kind, call_session_no, call_shows_at, call_due_at FROM public.crm_package_progress());
SELECT 'a signed-in staff member (even a super admin) reads nothing in analysis',
  pg_temp.fails('SELECT 1 FROM analysis.staff LIMIT 1') AND pg_temp.fails('SELECT 1 FROM analysis.clients LIMIT 1')
  AND pg_temp.fails('SELECT 1 FROM analysis._people LIMIT 1') AND pg_temp.fails('SELECT analysis.working_due(now())');
RESET ROLE;
SELECT 'back to the server role', set_config('request.jwt.claims', '', true) IS NOT NULL;

SET LOCAL ROLE anon;
SELECT 'a visitor who is not signed in reads nothing in analysis',
  pg_temp.fails('SELECT 1 FROM analysis.staff LIMIT 1') AND pg_temp.fails('SELECT 1 FROM analysis.purchases LIMIT 1');
RESET ROLE;

-- 4. The rules behind the views -------------------------------------------------------------------------------------------
SELECT 'a due time: 2 working hours, as everywhere (Fri 5:30 pm -> Sat 10:30 am)',
  analysis.working_due('2026-11-20 17:30+05:30') = '2026-11-21 10:30+05:30'
  AND analysis.working_due('2026-11-20 17:30+05:30') = public.add_working_hours('2026-11-20 17:30+05:30', 2);
SELECT 'the session a package can book next needs what the booking rule says (when nothing is booked and not done)',
  NOT EXISTS (SELECT 1 FROM analysis.packages p CROSS JOIN LATERAL public.package_session_blocked(p.package_id) b
              WHERE p.booked_session_no IS NULL AND p.next_session_no IS NOT NULL
                AND (p.next_session_no <> b.session_no OR p.needed_paise IS DISTINCT FROM b.needed_paise));
SELECT 'not interested: the stage where it was said, for an unpaid row and for a paid one',
  NOT EXISTS (SELECT 1 FROM analysis.purchases a JOIN public.purchases p ON p.id = a.purchase_id
              WHERE (p.status = 'not_paid' AND (a.not_interested_at IS NOT NULL) <> (p.closed_reason IS NOT DISTINCT FROM 'not_interested'))
                 OR (a.not_interested_at IS NOT NULL AND a.not_interested_on IS NULL));

ROLLBACK;
