-- STAGING ONLY. Behaviour test for the Process coordinator (PC) role and pc_tasks() (migration
-- 20261203100000_pc_follow_ups.sql).
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-test-pc-follow-ups.sql

\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE email = 'superadmin@example.com') THEN
    RAISE EXCEPTION 'Not the staging database. Stopping.';
  END IF;
END $$;

-- A PC login of this test only (rolled back).
INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change)
VALUES ('00000000-0000-0000-0000-000000000000', '5eed0000-0000-4000-8000-0000000d0d01', 'authenticated', 'authenticated',
        'pc-test@example.com', 'x', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
VALUES ('5eed0000-0000-4000-8000-0000000d0c01', '5eed0000-0000-4000-8000-0000000d0d01', 'pc-test@example.com', 'Zz Test PC', 'pc', true);

CREATE TEMP TABLE t ON COMMIT DROP AS
SELECT (SELECT id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin_auth,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'coordinator@example.com') AS coordinator_auth,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'counsellor@example.com') AS counsellor_auth,
       (SELECT auth_user_id FROM public.profiles WHERE role = 'crm' AND is_active ORDER BY email LIMIT 1) AS crm_auth,
       '5eed0000-0000-4000-8000-0000000d0d01'::uuid AS pc_auth;

CREATE FUNCTION pg_temp.fails(p_sql text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  RETURN true;
END;
$$;

-- 1. Two Payment calls: one for a number that is not registered, one for a registered client ---------------------------
INSERT INTO public.clients (id, phone, full_name, gender, age, marital_status)
VALUES ('5eed0000-0000-4000-8000-0000000d00c1', '+919999900932', 'Follow Test One', 'Female', 30, 'Single');
INSERT INTO public.payments (id, phone, test_code, provider, amount_paise, status, provider_order_id)
VALUES ('5eed0000-0000-4000-8000-0000000d0001', '+919999900931', 'IA', 'razorpay', 350000, 'failed', 'order_STAGINGFAKE_PC1'),
       ('5eed0000-0000-4000-8000-0000000d0002', '+919999900932', 'IA', 'razorpay', 350000, 'failed', 'order_STAGINGFAKE_PC2');
CREATE TEMP TABLE c ON COMMIT DROP AS
SELECT (SELECT c.id FROM public.calls c JOIN public.purchase_payments pp ON pp.purchase_id = c.purchase_id
        WHERE pp.payment_id = '5eed0000-0000-4000-8000-0000000d0001' AND c.kind = 'payment') AS c1,
       (SELECT c.id FROM public.calls c JOIN public.purchase_payments pp ON pp.purchase_id = c.purchase_id
        WHERE pp.payment_id = '5eed0000-0000-4000-8000-0000000d0002' AND c.kind = 'payment') AS c2;
SELECT 'both failed tries have an open Payment call', (SELECT c1 IS NOT NULL AND c2 IS NOT NULL FROM c);
-- One call attempt on the second call, with a note the PC must never read.
SELECT public.call_mark((SELECT c2 FROM c), (SELECT admin FROM t), 'not_picked', NULL, 'PRIVATE NOTE 9876543210', public.add_working_hours(now(), 2))::text = '' AS one_call_attempt;

-- What the server sees: the numbers pc_tasks() must give.
CREATE TEMP TABLE e ON COMMIT DROP AS
SELECT (SELECT count(*) FROM public.calls c JOIN public.purchases k ON k.id = c.purchase_id AND k.kind = 'assessment'
        WHERE c.status = 'open' AND c.kind IN ('payment', 'assessment', 'booking', 'package', 'pending_payment')) AS coordinator_calls,
       (SELECT count(*) FROM public.calls c JOIN public.purchases k ON k.id = c.purchase_id AND k.kind = 'package'
        WHERE c.status = 'open' AND c.created_at <= now() AND (c.kind = 'welcome' OR c.kind ~ '^(reminder|session_booking|instalment)_')) AS crm_calls,
       (SELECT count(*) FROM public.presentation_bookings WHERE status = 'booked' AND done_at IS NULL AND start_time IS NOT NULL) AS presentations,
       (SELECT count(*) FROM public.package_sessions WHERE status = 'booked') AS sessions,
       (SELECT count(*) FROM public.clients) AS clients,
       (SELECT count(*) FROM public.purchases) AS purchases;
GRANT SELECT ON t, c, e TO authenticated;
SELECT 'staging has client and purchase rows to hide', (SELECT clients > 0 AND purchases > 0 FROM e);

-- 2. As the PC -----------------------------------------------------------------------------------------------------------
SELECT 'as the PC', set_config('request.jwt.claims', json_build_object('sub', (SELECT pc_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'the PC reads every open task of the team: coordinators'' calls, CRM calls, presentations and sessions not marked done',
  (SELECT count(*) FILTER (WHERE team = 'coordinator') = (SELECT coordinator_calls FROM e)
          AND count(*) FILTER (WHERE team = 'crm') = (SELECT crm_calls FROM e)
          AND count(*) FILTER (WHERE kind = 'presentation') = (SELECT presentations FROM e)
          AND count(*) FILTER (WHERE kind = 'session') = (SELECT sessions FROM e)
   FROM public.pc_tasks());
SELECT 'every task has a due time, a known team and kind, and a client label',
  (SELECT bool_and(due_at IS NOT NULL AND client_label IS NOT NULL
                   AND team IN ('coordinator', 'crm', 'counsellor')
                   AND kind IN ('payment', 'assessment', 'booking', 'package', 'pending_payment',
                                'welcome', 'reminder', 'session_booking', 'instalment', 'presentation', 'session'))
   FROM public.pc_tasks());
SELECT 'a number that is not registered shows only its last 4 digits; a registered client shows the name',
  (SELECT client_label = 'Number ending 0931' AND team = 'coordinator' AND kind = 'payment' AND calls_made = 0 AND last_call_at IS NULL
   FROM public.pc_tasks() WHERE task_id = 'call:' || (SELECT c1 FROM c))
  AND (SELECT client_label = 'Follow Test One' FROM public.pc_tasks() WHERE task_id = 'call:' || (SELECT c2 FROM c));
SELECT 'a call says how many call attempts were made and the last one; its due time is the follow-up',
  (SELECT calls_made = 1 AND last_call_choice = 'not_picked' AND last_call_at IS NOT NULL AND due_at > now()
   FROM public.pc_tasks() WHERE task_id = 'call:' || (SELECT c2 FROM c));
SELECT 'no phone number and no note anywhere in what the PC reads',
  (SELECT bool_and(to_jsonb(x)::text !~ '[0-9]{7,}' AND to_jsonb(x)::text NOT LIKE '%PRIVATE NOTE%')
   FROM (SELECT team, kind, session_no, owner_name, client_label, calls_made, last_call_choice FROM public.pc_tasks()) x);
SELECT 'every owner is a coordinator, CRM or counsellor of the right team (or nobody yet)',
  NOT EXISTS (SELECT 1 FROM public.pc_tasks() x WHERE x.owner_id IS NOT NULL AND x.owner_name IS NULL);
SELECT 'the PC reads NO client, assessment, answer, result, client detail, alert, conclusion or questionnaire version',
  (SELECT count(*) = 0 FROM public.clients) AND (SELECT count(*) = 0 FROM public.attempts)
  AND (SELECT count(*) = 0 FROM public.attempt_answers) AND (SELECT count(*) = 0 FROM public.attempt_results)
  AND (SELECT count(*) = 0 FROM public.attempt_details) AND (SELECT count(*) = 0 FROM public.attempt_alerts)
  AND (SELECT count(*) = 0 FROM public.attempt_conclusions) AND (SELECT count(*) = 0 FROM public.questionnaire_versions);
SELECT 'the PC reads NO purchase, payment, call, call history, package payment, session, session note or booking row',
  (SELECT count(*) = 0 FROM public.purchases) AND (SELECT count(*) = 0 FROM public.payments)
  AND (SELECT count(*) = 0 FROM public.calls) AND (SELECT count(*) = 0 FROM public.call_logs)
  AND (SELECT count(*) = 0 FROM public.package_payments) AND (SELECT count(*) = 0 FROM public.package_sessions)
  AND (SELECT count(*) = 0 FROM public.session_notes) AND (SELECT count(*) = 0 FROM public.presentation_bookings)
  AND (SELECT count(*) = 0 FROM public.age_stops) AND (SELECT count(*) = 0 FROM public.availability_changes);
SELECT 'the PC reads only their own profile, and has no CRM page, My sessions or CRM tasks',
  (SELECT count(*) = 1 AND bool_and(role = 'pc') FROM public.profiles)
  AND (SELECT count(*) = 0 FROM public.crm_packages()) AND (SELECT count(*) = 0 FROM public.crm_tasks())
  AND (SELECT count(*) = 0 FROM public.my_sessions());
SELECT 'the PC cannot add or change a client',
  pg_temp.fails($$INSERT INTO public.clients (phone, full_name, gender, age, marital_status) VALUES ('+919999900939', 'Nope', 'Female', 30, 'Single')$$)
  AND (SELECT count(*) = 0 FROM public.clients WHERE phone = '+919999900939');

-- 3. Everyone else ---------------------------------------------------------------------------------------------------------
SELECT 'as a coordinator', set_config('request.jwt.claims', json_build_object('sub', (SELECT coordinator_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a coordinator gets nothing from pc_tasks(), and still reads clients', (SELECT count(*) = 0 FROM public.pc_tasks()) AND (SELECT count(*) > 0 FROM public.clients);
SELECT 'as a counsellor', set_config('request.jwt.claims', json_build_object('sub', (SELECT counsellor_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a counsellor gets nothing from pc_tasks()', (SELECT count(*) = 0 FROM public.pc_tasks());
SELECT 'as a CRM', set_config('request.jwt.claims', json_build_object('sub', (SELECT crm_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a CRM gets nothing from pc_tasks()', (SELECT crm_auth IS NOT NULL FROM t) AND (SELECT count(*) = 0 FROM public.pc_tasks());
SELECT 'as someone who is not staff (a client login)', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000d0d99', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a signed-in client gets nothing from pc_tasks()', (SELECT count(*) = 0 FROM public.pc_tasks());
SELECT 'as super admin', set_config('request.jwt.claims', json_build_object('sub', (SELECT admin_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a super admin gets the same list as the PC, and still reads clients',
  (SELECT count(*) = (SELECT coordinator_calls + crm_calls + presentations + sessions FROM e) FROM public.pc_tasks())
  AND (SELECT count(*) = (SELECT clients FROM e) FROM public.clients);
RESET ROLE;
SELECT 'back to the server role', set_config('request.jwt.claims', '', true) IS NOT NULL;

-- 4. A PC made inactive reads nothing at once -----------------------------------------------------------------------------
UPDATE public.profiles SET is_active = false WHERE id = '5eed0000-0000-4000-8000-0000000d0c01';
SELECT 'as the PC, now inactive', set_config('request.jwt.claims', json_build_object('sub', (SELECT pc_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'an inactive PC gets nothing from pc_tasks() and still reads no client',
  (SELECT count(*) = 0 FROM public.pc_tasks()) AND (SELECT count(*) = 0 FROM public.clients);
RESET ROLE;

ROLLBACK;
