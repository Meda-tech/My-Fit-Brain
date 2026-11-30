-- STAGING ONLY. Behaviour test for the CRM calls (CRM sessions, step 2; migrations 20261128100000_crm_calls.sql and
-- 20261128100001_reminder_due_now.sql):
-- Welcome, Reminder, Session booking and Instalment calls, Mark as call done, and who sees them.
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-test-crm-calls.sql

\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE email = 'superadmin@example.com') THEN
    RAISE EXCEPTION 'Not the staging database. Stopping.';
  END IF;
END $$;

CREATE TEMP TABLE t ON COMMIT DROP AS
SELECT (SELECT id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin,
       (SELECT id FROM public.profiles WHERE email = 'coordinator@example.com') AS coordinator,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin_auth,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'coordinator@example.com') AS coordinator_auth,
       '5eed0000-0000-4000-8000-0000000a0c01'::uuid AS crm_a,
       '5eed0000-0000-4000-8000-0000000a0c02'::uuid AS crm_b,
       '5eed0000-0000-4000-8000-0000000a0b01'::uuid AS cb,   -- a new counsellor: every default slot free
       (now() AT TIME ZONE 'Asia/Kolkata')::date AS today,
       public.week_monday((now() AT TIME ZONE 'Asia/Kolkata')::date) AS monday;

CREATE FUNCTION pg_temp.fails_with(p_sql text, p_message text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE p_message THEN RAISE WARNING 'got: % (wanted: %)', SQLERRM, p_message; END IF;
  RETURN SQLERRM LIKE p_message;
END;
$$;

-- A client with a paid, completed assessment purchase whose report presentation is marked done.
CREATE FUNCTION pg_temp.make_purchase(p_n int) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_client uuid := ('5eed0000-0000-4000-8000-0000000a00c' || p_n)::uuid;
  v_pay uuid := ('5eed0000-0000-4000-8000-0000000a000' || p_n)::uuid;
  v_ref text := 'offline_a' || p_n;
  v_purchase uuid;
BEGIN
  INSERT INTO public.clients (id, phone, full_name, gender, age, marital_status)
  VALUES (v_client, '+91999990009' || p_n, 'Call Test ' || p_n, 'Female', 30, 'Single');
  INSERT INTO public.payments (id, phone, test_code, provider, amount_paise, status, provider_order_id, provider_payment_id, paid_at, method, reference, recorded_by, proof_file_id, proof_url, client_id, claimed_at)
  SELECT v_pay, '+91999990009' || p_n, 'IA', 'offline', 350000, 'paid', v_ref, v_ref, now(), 'upi', 'UPI-CALL-' || p_n, admin,
         'fake-proof-a' || p_n, 'https://drive.example/fake-proof-a' || p_n, v_client, now() FROM t;
  PERFORM public.create_paid_attempt(v_client, 'IA', (SELECT id FROM public.questionnaire_versions WHERE questionnaire_code = 'IA' AND status = 'live'), v_ref, now(), 'en');
  UPDATE public.payments SET attempt_id = (SELECT id FROM public.attempts WHERE payment_ref = v_ref) WHERE id = v_pay;
  UPDATE public.attempts SET status = 'in_progress', consent_at = now(), started_at = now() WHERE payment_ref = v_ref;
  UPDATE public.attempts SET status = 'completed', completed_at = now() WHERE payment_ref = v_ref;
  SELECT purchase_id INTO v_purchase FROM public.purchase_payments WHERE payment_id = v_pay;
  PERFORM public.presentation_book(v_purchase, f.counsellor_id, f.on_date, f.start_time, (SELECT admin FROM t))
  FROM (SELECT * FROM public.free_presentation_slots(current_date, current_date + 29) ORDER BY on_date, start_time LIMIT 1) f;
  PERFORM public.presentation_mark_done((SELECT id FROM public.presentation_bookings WHERE purchase_id = v_purchase AND status = 'booked'), (SELECT admin FROM t));
  RETURN v_purchase;
END;
$$;

-- A manual package payment; returns the Package purchase once the package has started.
CREATE FUNCTION pg_temp.pay(p_id text, p_purchase uuid, p_by uuid, p_rupees int) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.package_payment_add(('5eed0000-0000-4000-8000-0000000a0f' || p_id)::uuid, p_purchase, p_by, p_rupees * 100, 'upi',
                                     'UTR-C-' || p_id, null, now(), 'fake-proof-' || p_id, 'https://drive.example/fake-proof-' || p_id,
                                     now() + interval '1 hour');
  RETURN (SELECT id FROM public.purchases WHERE parent_purchase_id = p_purchase AND kind = 'package');
END;
$$;

-- A session that already happened: booked on p_date early in the morning (outside the default slots; each one its own
-- half hour from 5:00 am) and, when asked, marked done.
CREATE FUNCTION pg_temp.past_session(p_package uuid, p_no int, p_date date, p_done boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
  v_start time := time '05:00' + make_interval(mins => 30 * (SELECT count(*)::int FROM public.package_sessions x WHERE x.counsellor_id = (SELECT cb FROM t) AND x.on_date = p_date));
BEGIN
  INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_by, booked_by_name)
  SELECT p_package, p_no, cb, p_date, v_start, v_start + interval '30 minutes', admin, 'Test Super Admin' FROM t RETURNING id INTO v_id;
  IF p_done THEN
    UPDATE public.package_sessions SET status = 'done', done_at = now(), done_by = (SELECT admin FROM t), done_by_name = 'Test Super Admin' WHERE id = v_id;
    -- (Session feedback, 2026-11-30: the next session waits for the feedback of the one before.)
    PERFORM public.session_feedback_save(v_id, 4, 'Feedback for this test session, long enough.', (SELECT admin FROM t));
  END IF;
  RETURN v_id;
END;
$$;

CREATE FUNCTION pg_temp.call_of(p_package uuid, p_kind text) RETURNS public.calls LANGUAGE sql AS $$
  SELECT c FROM public.calls c WHERE c.purchase_id = p_package AND c.kind = p_kind;
$$;

-- Staging's own CRM logins step aside for this test (rolled back): CRM A gets every package below.
ALTER TABLE public.profiles DISABLE TRIGGER profiles_keep_crm_clients;
UPDATE public.profiles SET is_active = false WHERE role = 'crm';
ALTER TABLE public.profiles ENABLE TRIGGER profiles_keep_crm_clients;
INSERT INTO auth.users (id, aud, role, email) VALUES
  ('5eed0000-0000-4000-8000-0000000a0d01', 'authenticated', 'authenticated', 'crm-call-a@example.com'),
  ('5eed0000-0000-4000-8000-0000000a0d02', 'authenticated', 'authenticated', 'crm-call-b@example.com');
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT crm_a, '5eed0000-0000-4000-8000-0000000a0d01', 'crm-call-a@example.com', 'Test CRM A', 'crm', true FROM t;

-- 1. The Reminder call's times (fixed dates) ---------------------------------------------------------------------
SELECT 'Tuesday 10:00 am session → Monday 4:00 pm, due 6:00 pm',
  (SELECT (starts_at, due_at) = ('2026-11-30 16:00+05:30'::timestamptz, '2026-11-30 18:00+05:30'::timestamptz) FROM public.reminder_times('2026-12-01', '10:00'));
SELECT 'Tuesday 2:00 pm session → Tuesday 9:00 am, due 11:00 am',
  (SELECT (starts_at, due_at) = ('2026-12-01 09:00+05:30'::timestamptz, '2026-12-01 11:00+05:30'::timestamptz) FROM public.reminder_times('2026-12-01', '14:00'));
SELECT 'Sunday (custom slot) session → Saturday 4:00 pm, due 6:00 pm; Monday 9:00 am session → Saturday too',
  (SELECT (starts_at, due_at) = ('2026-12-05 16:00+05:30'::timestamptz, '2026-12-05 18:00+05:30'::timestamptz) FROM public.reminder_times('2026-12-06', '14:00'))
  AND (SELECT (starts_at, due_at) = ('2026-11-28 16:00+05:30'::timestamptz, '2026-11-28 18:00+05:30'::timestamptz) FROM public.reminder_times('2026-11-30', '09:00'));

-- Four started packages, all with CRM A: ₹10,000 · ₹31,500 (full) · ₹20,000 · ₹30,000.
CREATE TEMP TABLE p ON COMMIT DROP AS
SELECT pg_temp.make_purchase(1) AS p1, pg_temp.make_purchase(2) AS p2, pg_temp.make_purchase(3) AS p3, pg_temp.make_purchase(4) AS p4;
CREATE TEMP TABLE k ON COMMIT DROP AS
SELECT pg_temp.pay('01', p1, (SELECT admin FROM t), 10000) AS k1, pg_temp.pay('02', p2, (SELECT admin FROM t), 31500) AS k2,
       pg_temp.pay('03', p3, (SELECT admin FROM t), 20000) AS k3, pg_temp.pay('04', p4, (SELECT admin FROM t), 30000) AS k4
FROM p;
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT crm_b, '5eed0000-0000-4000-8000-0000000a0d02', 'crm-call-b@example.com', 'Test CRM B', 'crm', true FROM t;
INSERT INTO public.profiles (id, email, full_name, role, is_active)
SELECT cb, 'counsellor-call-b@example.com', 'Zz Test Counsellor B', 'counsellor', true FROM t;

-- 2. Welcome call -------------------------------------------------------------------------------------------------
SELECT 'the package starts: its Welcome call is open, about Session 1, due 2 working hours after it was made',
  (SELECT c.status = 'open' AND c.session_no = 1 AND c.due_at = public.add_working_hours(c.created_at, 2)
          AND EXISTS (SELECT 1 FROM public.call_logs l WHERE l.call_id = c.id AND l.event = 'created')
   FROM pg_temp.call_of((SELECT k1 FROM k), 'welcome') c)
  AND (SELECT count(*) = 4 FROM public.calls WHERE kind = 'welcome' AND status = 'open' AND purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k));
SELECT 'the coordinators'' Package call of that client is closed (Package started); no coordinator call sits on the package',
  (SELECT status = 'closed' AND outcome = 'package_started' FROM public.calls WHERE purchase_id = (SELECT p1 FROM p) AND kind = 'package')
  AND NOT EXISTS (SELECT 1 FROM public.calls WHERE purchase_id = (SELECT k1 FROM k) AND kind IN ('payment', 'assessment', 'booking', 'package', 'pending_payment'));

-- 3. Session 1 booked for a time that has passed: Welcome closes, the Reminder call shows at once ------------------
CREATE TEMP TABLE s ON COMMIT DROP AS SELECT pg_temp.past_session((SELECT k1 FROM k), 1, (SELECT monday - 2 FROM t), false) AS s1;
SELECT 'Session 1 booked: the Welcome call closes by itself with the booking in its history',
  (SELECT c.status = 'closed' AND c.outcome = 'session_booked'
          AND EXISTS (SELECT 1 FROM public.call_logs l WHERE l.call_id = c.id AND l.event = 'session_booked' AND l.note LIKE 'Session 1 booked: Zz Test Counsellor B, %')
   FROM pg_temp.call_of((SELECT k1 FROM k), 'welcome') c);
SELECT 'its Reminder call: the normal time has passed, so it shows now and is never due in the past',
  (SELECT c.status = 'open' AND c.session_no = 1 AND c.created_at = now() AND c.due_at = now()
   FROM pg_temp.call_of((SELECT k1 FROM k), 'reminder_1') c);

-- 4. Mark as call done on a CRM call --------------------------------------------------------------------------------
CREATE TEMP TABLE c ON COMMIT DROP AS SELECT (pg_temp.call_of((SELECT k1 FROM k), 'reminder_1')).id AS r1;
SELECT 'refused: Not interested; another CRM; a coordinator; Not picked without a follow-up',
  pg_temp.fails_with(format('SELECT public.call_mark(%L, %L, ''not_interested'', ''other'', NULL, NULL)', (SELECT r1 FROM c), (SELECT crm_a FROM t)), 'A CRM call cannot be marked Not interested.')
  AND pg_temp.fails_with(format('SELECT public.call_mark(%L, %L, ''talked'', NULL, NULL, NULL)', (SELECT r1 FROM c), (SELECT crm_b FROM t)), 'Only this client''s CRM can mark this call.')
  AND pg_temp.fails_with(format('SELECT public.call_mark(%L, %L, ''talked'', NULL, NULL, NULL)', (SELECT r1 FROM c), (SELECT coordinator FROM t)), 'Only this client''s CRM can mark this call.')
  AND pg_temp.fails_with(format('SELECT public.call_mark(%L, %L, ''not_picked'', NULL, NULL, NULL)', (SELECT r1 FROM c), (SELECT crm_a FROM t)), 'Pick a follow-up date and time within 2 working days.');
SELECT public.call_mark((SELECT r1 FROM c), (SELECT crm_a FROM t), 'not_picked', NULL, 'No answer', public.add_working_hours(now(), 2))::text = '' AS marked;
SELECT 'Not picked / Call later: the call stays open, due at the follow-up, with the note in its history',
  (SELECT status = 'open' AND due_at = public.add_working_hours(now(), 2) FROM public.calls WHERE id = (SELECT r1 FROM c))
  AND (SELECT count(*) = 1 AND bool_and(choice = 'not_picked' AND note = 'No answer' AND by_name = 'Test CRM A' AND follow_up_at IS NOT NULL)
       FROM public.call_logs WHERE call_id = (SELECT r1 FROM c) AND entry = 'call');
SELECT public.call_mark((SELECT r1 FROM c), (SELECT crm_a FROM t), 'talked', NULL, 'Client confirmed', NULL)::text = '' AS marked;
SELECT 'Talked to client on a Reminder call: the call closes (Done), no follow-up',
  (SELECT status = 'closed' AND outcome = 'done' AND closed_at IS NOT NULL FROM public.calls WHERE id = (SELECT r1 FROM c))
  AND (SELECT count(*) = 1 AND bool_and(follow_up_at IS NULL AND note = 'Client confirmed') FROM public.call_logs WHERE call_id = (SELECT r1 FROM c) AND choice = 'confirmed');

-- 5. Session done, next session not paid: Instalment call -------------------------------------------------------------
UPDATE public.package_sessions SET status = 'done', done_at = now(), done_by = (SELECT admin FROM t), done_by_name = 'Test Super Admin' WHERE id = (SELECT s1 FROM s);
-- (Session feedback, 2026-11-30: the next session waits for the feedback of the one before.)
SELECT count(public.session_feedback_save(x.id, 4, 'Feedback for this test session, long enough.', (SELECT admin FROM t))) >= 0 AS feedback_saved
FROM public.package_sessions x WHERE x.status = 'done' AND x.package_purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k)
  AND NOT EXISTS (SELECT 1 FROM public.session_feedback f WHERE f.session_id = x.id);
SELECT 'Session 1 done with ₹10,000 paid: an Instalment call for Session 2, due 2 working hours later, "₹5,000 needed"; no Session booking call',
  (SELECT c.status = 'open' AND c.session_no = 2 AND c.due_at = public.add_working_hours(now(), 2)
          AND EXISTS (SELECT 1 FROM public.call_logs l WHERE l.call_id = c.id AND l.event = 'created' AND l.note = '₹5,000 needed for Session 2')
   FROM pg_temp.call_of((SELECT k1 FROM k), 'instalment_2') c)
  AND NOT EXISTS (SELECT 1 FROM public.calls WHERE purchase_id = (SELECT k1 FROM k) AND kind = 'session_booking_2');
SELECT 'Talked to client on an Instalment call needs a follow-up and keeps it open',
  pg_temp.fails_with(format('SELECT public.call_mark(%L, %L, ''talked'', NULL, NULL, NULL)', (pg_temp.call_of((SELECT k1 FROM k), 'instalment_2')).id, (SELECT crm_a FROM t)),
                     'Pick a follow-up date and time within 2 working days.');
SELECT 'the CRM adds ₹5,000 in the same call', pg_temp.pay('05', (SELECT p1 FROM p), (SELECT crm_a FROM t), 5000) = (SELECT k1 FROM k);
CREATE TEMP TABLE s2 ON COMMIT DROP AS
SELECT public.package_session_book((SELECT k1 FROM k), (SELECT cb FROM t), (SELECT monday + 12 FROM t), '09:00', (SELECT crm_a FROM t)) AS id;
SELECT 'Session 2 booked (next Saturday, 9:00 am): the Instalment call closes; its Reminder call shows Friday 4:00 pm, due 6:00 pm',
  (SELECT c.status = 'closed' AND c.outcome = 'session_booked' FROM pg_temp.call_of((SELECT k1 FROM k), 'instalment_2') c)
  AND (SELECT c.status = 'open' AND c.session_no = 2
              AND c.created_at = ((SELECT monday + 11 FROM t) + time '16:00') AT TIME ZONE 'Asia/Kolkata'
              AND c.due_at = ((SELECT monday + 11 FROM t) + time '18:00') AT TIME ZONE 'Asia/Kolkata'
       FROM pg_temp.call_of((SELECT k1 FROM k), 'reminder_2') c);

-- 6. Reschedule: the Reminder call moves too ---------------------------------------------------------------------------
SELECT public.package_session_move((SELECT id FROM s2), (SELECT cb FROM t), (SELECT monday + 12 FROM t), '14:00', (SELECT crm_a FROM t))::text = '' AS moved;
SELECT 'rescheduled to Saturday 2:00 pm: the Reminder call moves to Saturday 9:00 am, due 11:00 am, with a history line',
  (SELECT c.status = 'open'
          AND c.created_at = ((SELECT monday + 12 FROM t) + time '09:00') AT TIME ZONE 'Asia/Kolkata'
          AND c.due_at = ((SELECT monday + 12 FROM t) + time '11:00') AT TIME ZONE 'Asia/Kolkata'
          AND EXISTS (SELECT 1 FROM public.call_logs l WHERE l.call_id = c.id AND l.event = 'session_rescheduled' AND l.by_name = 'Test CRM A')
   FROM pg_temp.call_of((SELECT k1 FROM k), 'reminder_2') c);
SELECT public.call_mark((pg_temp.call_of((SELECT k1 FROM k), 'reminder_2')).id, (SELECT crm_a FROM t), 'talked', NULL, NULL, NULL)::text = '' AS marked;
SELECT public.package_session_move((SELECT id FROM s2), (SELECT cb FROM t), (SELECT monday + 12 FROM t), '15:00', (SELECT crm_a FROM t))::text = '' AS moved;
SELECT 'a reschedule after the Reminder call was closed opens it again for the new time',
  (SELECT c.status = 'open' AND c.outcome IS NULL AND c.due_at = ((SELECT monday + 12 FROM t) + time '11:00') AT TIME ZONE 'Asia/Kolkata'
   FROM pg_temp.call_of((SELECT k1 FROM k), 'reminder_2') c);
UPDATE public.package_sessions SET status = 'done', done_at = now(), done_by = (SELECT admin FROM t), done_by_name = 'Test Super Admin' WHERE id = (SELECT id FROM s2);
-- (Session feedback, 2026-11-30: the next session waits for the feedback of the one before.)
SELECT count(public.session_feedback_save(x.id, 4, 'Feedback for this test session, long enough.', (SELECT admin FROM t))) >= 0 AS feedback_saved
FROM public.package_sessions x WHERE x.status = 'done' AND x.package_purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k)
  AND NOT EXISTS (SELECT 1 FROM public.session_feedback f WHERE f.session_id = x.id);
SELECT 'Session 2 marked done: its Reminder call closes by itself; ₹15,000 paid, so an Instalment call for Session 3 ("₹10,000 needed")',
  (SELECT c.status = 'closed' AND c.outcome = 'session_done' FROM pg_temp.call_of((SELECT k1 FROM k), 'reminder_2') c)
  AND (SELECT c.status = 'open' AND EXISTS (SELECT 1 FROM public.call_logs l WHERE l.call_id = c.id AND l.note = '₹10,000 needed for Session 3')
       FROM pg_temp.call_of((SELECT k1 FROM k), 'instalment_3') c);

-- 7. Paid more earlier: the calls follow the unlock rule -------------------------------------------------------------
SELECT pg_temp.past_session((SELECT k3 FROM k), 1, (SELECT monday - 2 FROM t)) IS NOT NULL AS session_1_done;
SELECT '₹20,000 paid: after Session 1 a Session booking call (Session 2 is already paid), no Instalment call',
  (SELECT c.status = 'open' AND c.session_no = 2 AND c.due_at = public.add_working_hours(now(), 2)
          AND EXISTS (SELECT 1 FROM public.call_logs l WHERE l.call_id = c.id AND l.note = 'Session 2 is already paid')
   FROM pg_temp.call_of((SELECT k3 FROM k), 'session_booking_2') c)
  AND NOT EXISTS (SELECT 1 FROM public.calls WHERE purchase_id = (SELECT k3 FROM k) AND kind = 'instalment_2');
SELECT pg_temp.past_session((SELECT k3 FROM k), 2, (SELECT monday + 3 FROM t)) IS NOT NULL AS session_2_done;
SELECT '₹20,000 paid: Session 2 booked closes the Session booking call; after Session 2 an Instalment call for Session 3 ("₹5,000 needed")',
  (SELECT c.status = 'closed' AND c.outcome = 'session_booked' FROM pg_temp.call_of((SELECT k3 FROM k), 'session_booking_2') c)
  AND (SELECT c.status = 'open' AND EXISTS (SELECT 1 FROM public.call_logs l WHERE l.call_id = c.id AND l.note = '₹5,000 needed for Session 3')
       FROM pg_temp.call_of((SELECT k3 FROM k), 'instalment_3') c);

-- 8. Paid in full: Session booking calls only, and nothing after the last session -------------------------------------
SELECT count(pg_temp.past_session((SELECT k2 FROM k), n, (SELECT monday - 2 FROM t) - 7 * (8 - n))) = 8 AS eight_sessions_done FROM generate_series(1, 8) n;
SELECT 'paid in full, all 8 sessions done: Welcome, 8 Reminder calls, 7 Session booking calls (2–8), no Instalment call, the Final feedback call (closed by the Session 8 feedback), nothing open',
  (SELECT count(*) = 17 AND count(*) FILTER (WHERE kind = 'final_feedback' AND outcome = 'feedback_received') = 1 AND count(*) FILTER (WHERE kind = 'welcome') = 1 AND count(*) FILTER (WHERE kind LIKE 'reminder\_%') = 8
          AND count(*) FILTER (WHERE kind LIKE 'session\_booking\_%') = 7 AND count(*) FILTER (WHERE kind LIKE 'instalment\_%') = 0
          AND bool_and(status = 'closed')
   FROM public.calls WHERE purchase_id = (SELECT k2 FROM k));
SELECT 'each call is about its own session; the Reminder calls closed when the session was marked done',
  (SELECT bool_and(session_no = regexp_replace(kind, '^.*_', '')::int) FROM public.calls WHERE purchase_id = (SELECT k2 FROM k) AND kind NOT IN ('welcome', 'final_feedback'))
  AND (SELECT bool_and(outcome = 'session_done') FROM public.calls WHERE purchase_id = (SELECT k2 FROM k) AND kind LIKE 'reminder\_%')
  AND (SELECT bool_and(outcome = 'session_booked') FROM public.calls WHERE purchase_id = (SELECT k2 FROM k) AND kind NOT LIKE 'reminder\_%' AND kind <> 'final_feedback');

-- 9. Who sees the CRM calls ---------------------------------------------------------------------------------------------
GRANT SELECT ON t, p, k, c TO authenticated;
SELECT 'as CRM A', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000a0d01', 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'CRM A: My tasks lists their open calls that show now: Instalment (k1, ₹10,000 needed), Instalment (k3), Welcome (k4); not the done package',
  (SELECT count(*) = 3 AND bool_and(crm_name = 'Test CRM A' AND client_name LIKE 'Call Test %')
          AND bool_or(package_id = (SELECT k1 FROM k) AND kind = 'instalment' AND session_no = 3 AND needed_paise = 1000000 AND NOT can_book AND paid_paise = 1500000)
          AND bool_or(package_id = (SELECT k3 FROM k) AND kind = 'instalment' AND session_no = 3 AND needed_paise = 500000)
          AND bool_or(package_id = (SELECT k4 FROM k) AND kind = 'welcome' AND can_book AND needed_paise = 0)
   FROM public.crm_tasks() WHERE package_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k));
SELECT 'CRM A reads the calls and the call history of their own packages',
  (SELECT count(*) > 0 FROM public.calls WHERE purchase_id = (SELECT k1 FROM k))
  AND (SELECT count(*) > 0 FROM public.call_logs WHERE call_id = (SELECT r1 FROM c));
SELECT 'as CRM B', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000a0d02', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'CRM B (not their clients): no tasks, no calls, no call history',
  (SELECT count(*) = 0 FROM public.crm_tasks()) AND (SELECT count(*) = 0 FROM public.calls) AND (SELECT count(*) = 0 FROM public.call_logs);
SELECT 'as the coordinator', set_config('request.jwt.claims', json_build_object('sub', (SELECT coordinator_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a coordinator sees no CRM call and no CRM task',
  (SELECT count(*) = 0 FROM public.crm_tasks())
  AND (SELECT count(*) = 0 FROM public.calls WHERE purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k));
SELECT 'as super admin', set_config('request.jwt.claims', json_build_object('sub', (SELECT admin_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a super admin sees every CRM task',
  (SELECT count(*) = 3 FROM public.crm_tasks() WHERE package_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k));
RESET ROLE;
SELECT 'back to the server role', set_config('request.jwt.claims', '', true) IS NOT NULL;

-- 10. A Reminder call that is not due yet does not show in My tasks ----------------------------------------------------
SELECT public.package_session_book((SELECT k4 FROM k), (SELECT cb FROM t), (SELECT monday + 12 FROM t), '16:00', (SELECT admin FROM t)) IS NOT NULL AS booked;
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT admin_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL AS as_super_admin;
SELECT 'a session next Saturday at 4:00 pm: its Reminder call exists (Saturday 9:00 am, due 11:00 am) but is not in My tasks yet; the Welcome call is gone',
  (SELECT c.status = 'open' AND c.created_at = ((SELECT monday + 12 FROM t) + time '09:00') AT TIME ZONE 'Asia/Kolkata' FROM pg_temp.call_of((SELECT k4 FROM k), 'reminder_1') c)
  AND NOT EXISTS (SELECT 1 FROM public.crm_tasks() WHERE package_id = (SELECT k4 FROM k));
SELECT set_config('request.jwt.claims', '', true) IS NOT NULL AS back;

-- 11. A session booked after its normal reminder time: shows now, due by the start of the session (not late) ----------
INSERT INTO public.profiles (id, email, full_name, role, is_active)
SELECT '5eed0000-0000-4000-8000-0000000a0b02', 'counsellor-call-c@example.com', 'Zz Test Counsellor C', 'counsellor', true;
CREATE TEMP TABLE soon ON COMMIT DROP AS
SELECT today AS on_date, least((now() AT TIME ZONE 'Asia/Kolkata')::time + interval '5 minutes', time '23:58') AS start_time FROM t
WHERE (now() AT TIME ZONE 'Asia/Kolkata')::time < time '23:50';
INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_by, booked_by_name)
SELECT (SELECT k3 FROM k), 3, '5eed0000-0000-4000-8000-0000000a0b02', on_date, start_time, start_time + interval '1 minute', (SELECT admin FROM t), 'Test Super Admin' FROM soon;
SELECT 'a session starting in 5 minutes: the Reminder call shows now and is due at the session''s start, so it is not late',
  NOT EXISTS (SELECT 1 FROM soon)   -- (skipped in the last 10 minutes of the day)
  OR (SELECT c.status = 'open' AND c.created_at <= now() AND c.due_at > now()
             AND c.due_at = CASE WHEN r.due_at <= now() THEN (soon.on_date + soon.start_time) AT TIME ZONE 'Asia/Kolkata' ELSE r.due_at END
      FROM soon, pg_temp.call_of((SELECT k3 FROM k), 'reminder_3') c, public.reminder_times(soon.on_date, soon.start_time) r);

-- 12. The coordinators' calls are untouched ------------------------------------------------------------------------------
SELECT public.calls_sync() >= 0 AS synced;
SELECT 'after the usual sync: no Payment, Assessment or Booking call on a Package purchase; the assessment purchases keep their own calls',
  NOT EXISTS (SELECT 1 FROM public.calls x JOIN public.purchases pu ON pu.id = x.purchase_id
              WHERE pu.kind = 'package' AND x.kind IN ('payment', 'assessment', 'booking', 'package', 'pending_payment'))
  AND (SELECT count(*) = 4 FROM public.calls WHERE kind = 'package' AND outcome = 'package_started' AND purchase_id IN (SELECT unnest(ARRAY[p1, p2, p3, p4]) FROM p));

ROLLBACK;
