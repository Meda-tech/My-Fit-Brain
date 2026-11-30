-- STAGING ONLY. Behaviour test for Session feedback (migration 20261130000000_session_feedback.sql): the feedback form
-- in the CRM's next call, no booking before feedback, the Final feedback call, and who can read feedback.
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-test-session-feedback.sql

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
       '5eed0000-0000-4000-8000-00000fb0c001'::uuid AS crm_a,
       '5eed0000-0000-4000-8000-00000fb0c002'::uuid AS crm_b,
       '5eed0000-0000-4000-8000-00000fb0b001'::uuid AS cb,   -- counsellor B
       '5eed0000-0000-4000-8000-00000fb0b002'::uuid AS cc,   -- counsellor C
       (now() AT TIME ZONE 'Asia/Kolkata')::date AS today,
       'The client felt heard and wants to continue.'::text AS words;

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
  v_client uuid := ('5eed0000-0000-4000-8000-00000fb000c' || p_n)::uuid;
  v_pay uuid := ('5eed0000-0000-4000-8000-00000fb0000' || p_n)::uuid;
  v_ref text := 'offline_fb' || p_n;
  v_purchase uuid;
BEGIN
  INSERT INTO public.clients (id, phone, full_name, gender, age, marital_status)
  VALUES (v_client, '+91999990014' || p_n, 'Feedback Test ' || p_n, 'Female', 30, 'Single');
  INSERT INTO public.payments (id, phone, test_code, provider, amount_paise, status, provider_order_id, provider_payment_id, paid_at, method, reference, recorded_by, proof_file_id, proof_url, client_id, claimed_at)
  SELECT v_pay, '+91999990014' || p_n, 'IA', 'offline', 350000, 'paid', v_ref, v_ref, now(), 'upi', 'UPI-FB-' || p_n, admin,
         'fake-proof-fb' || p_n, 'https://drive.example/fake-proof-fb' || p_n, v_client, now() FROM t;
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

CREATE FUNCTION pg_temp.pay(p_purchase uuid, p_by uuid, p_rupees int) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.package_payment_add(gen_random_uuid(), p_purchase, p_by, p_rupees * 100, 'upi', 'UTR-FB-' || left(gen_random_uuid()::text, 8), null, now(),
                                     'fake-proof-fb', 'https://drive.example/fake-proof-fb', now() + interval '1 hour');
  RETURN (SELECT id FROM public.purchases WHERE parent_purchase_id = p_purchase AND kind = 'package');
END;
$$;

-- A session that already happened with p_counsellor (early morning, outside the default slots), marked done with notes.
CREATE FUNCTION pg_temp.done_session(p_package uuid, p_no int, p_date date, p_counsellor uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
  v_start time := time '03:00' + make_interval(mins => 30 * (SELECT count(*)::int FROM public.package_sessions x WHERE x.counsellor_id = p_counsellor AND x.on_date = p_date));
BEGIN
  INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_by, booked_by_name)
  SELECT p_package, p_no, p_counsellor, p_date, v_start, v_start + interval '30 minutes', admin, 'Test Super Admin' FROM t RETURNING id INTO v_id;
  PERFORM public.package_session_mark_done(v_id, 'Notes of session ' || p_no, (SELECT admin FROM t));
  RETURN v_id;
END;
$$;

CREATE FUNCTION pg_temp.call_of(p_package uuid, p_kind text) RETURNS public.calls LANGUAGE sql AS $$
  SELECT c FROM public.calls c WHERE c.purchase_id = p_package AND c.kind = p_kind;
$$;
-- "Talked to client" with the feedback form, as SQL text (for the refusals).
CREATE FUNCTION pg_temp.talk_sql(p_call uuid, p_by uuid, p_follow_up text, p_rating text, p_feedback text) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.call_mark_with_feedback(%L, %L, ''talked'', NULL, NULL, %s, %s, %L)', p_call, p_by, p_follow_up, p_rating, p_feedback);
$$;

-- Staff for this test (rolled back).
ALTER TABLE public.profiles DISABLE TRIGGER profiles_keep_crm_clients;
UPDATE public.profiles SET is_active = false WHERE role = 'crm';
ALTER TABLE public.profiles ENABLE TRIGGER profiles_keep_crm_clients;
INSERT INTO auth.users (id, aud, role, email) VALUES
  ('5eed0000-0000-4000-8000-00000fb0d001', 'authenticated', 'authenticated', 'crm-fb-a@example.com'),
  ('5eed0000-0000-4000-8000-00000fb0d002', 'authenticated', 'authenticated', 'crm-fb-b@example.com'),
  ('5eed0000-0000-4000-8000-00000fb0d011', 'authenticated', 'authenticated', 'counsellor-fb-b@example.com'),
  ('5eed0000-0000-4000-8000-00000fb0d012', 'authenticated', 'authenticated', 'counsellor-fb-c@example.com'),
  ('5eed0000-0000-4000-8000-00000fb0d099', 'authenticated', 'authenticated', 'client-fb@example.com');
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT crm_a, '5eed0000-0000-4000-8000-00000fb0d001'::uuid, 'crm-fb-a@example.com', 'Test CRM A', 'crm', true FROM t;

-- Three started packages with CRM A: ₹10,000 · ₹31,500 · ₹31,500.
CREATE TEMP TABLE p ON COMMIT DROP AS SELECT pg_temp.make_purchase(1) AS p1, pg_temp.make_purchase(2) AS p2, pg_temp.make_purchase(3) AS p3;
CREATE TEMP TABLE k ON COMMIT DROP AS
SELECT pg_temp.pay(p1, (SELECT admin FROM t), 10000) AS k1, pg_temp.pay(p2, (SELECT admin FROM t), 31500) AS k2, pg_temp.pay(p3, (SELECT admin FROM t), 31500) AS k3 FROM p;
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT crm_b, '5eed0000-0000-4000-8000-00000fb0d002'::uuid, 'crm-fb-b@example.com', 'Test CRM B', 'crm', true FROM t
UNION ALL SELECT cb, '5eed0000-0000-4000-8000-00000fb0d011'::uuid, 'counsellor-fb-b@example.com', 'Zz Test Counsellor B', 'counsellor', true FROM t
UNION ALL SELECT cc, '5eed0000-0000-4000-8000-00000fb0d012'::uuid, 'counsellor-fb-c@example.com', 'Zz Test Counsellor C', 'counsellor', true FROM t;

-- 1. After Session 1 (paid ₹10,000): the Instalment call takes the feedback -------------------------------------------
CREATE TEMP TABLE s ON COMMIT DROP AS SELECT pg_temp.done_session((SELECT k1 FROM k), 1, (SELECT today - 9 FROM t), (SELECT cb FROM t)) AS s1;
CREATE TEMP TABLE c ON COMMIT DROP AS SELECT (pg_temp.call_of((SELECT k1 FROM k), 'instalment_2')).id AS i2;
SELECT 'Session 1 done: the Instalment call for Session 2 is open; Welcome and Reminder calls never asked for feedback',
  (SELECT status = 'open' FROM public.calls WHERE id = (SELECT i2 FROM c))
  AND (SELECT count(*) = 2 AND bool_and(status = 'closed') FROM public.calls WHERE purchase_id = (SELECT k1 FROM k) AND kind IN ('welcome', 'reminder_1'))
  AND NOT EXISTS (SELECT 1 FROM public.session_feedback WHERE package_purchase_id = (SELECT k1 FROM k));
SELECT 'Talked to client without feedback is refused',
  pg_temp.fails_with(format('SELECT public.call_mark(%L, %L, ''talked'', NULL, NULL, now() + interval ''1 hour'')', (SELECT i2 FROM c), (SELECT crm_a FROM t)), 'Save the Session 1 feedback first.')
  AND pg_temp.fails_with(pg_temp.talk_sql((SELECT i2 FROM c), (SELECT crm_a FROM t), 'now() + interval ''1 hour''', 'NULL', NULL), 'Save the Session 1 feedback first.');
SELECT 'refused: no rating; a rating of 0 or 6; under 20 characters; only spaces',
  pg_temp.fails_with(pg_temp.talk_sql((SELECT i2 FROM c), (SELECT crm_a FROM t), 'now() + interval ''1 hour''', 'NULL', (SELECT words FROM t)), 'Choose a rating from 1 to 5.')
  AND pg_temp.fails_with(pg_temp.talk_sql((SELECT i2 FROM c), (SELECT crm_a FROM t), 'now() + interval ''1 hour''', '0', (SELECT words FROM t)), 'Choose a rating from 1 to 5.')
  AND pg_temp.fails_with(pg_temp.talk_sql((SELECT i2 FROM c), (SELECT crm_a FROM t), 'now() + interval ''1 hour''', '6', (SELECT words FROM t)), 'Choose a rating from 1 to 5.')
  AND pg_temp.fails_with(pg_temp.talk_sql((SELECT i2 FROM c), (SELECT crm_a FROM t), 'now() + interval ''1 hour''', '4', 'Too short, 19 chars'), 'Write at least 20 characters of feedback.')
  AND pg_temp.fails_with(pg_temp.talk_sql((SELECT i2 FROM c), (SELECT crm_a FROM t), 'now() + interval ''1 hour''', '4', repeat(' ', 40)), 'Write at least 20 characters of feedback.');
SELECT 'feedback and the call are saved together or not at all: good feedback with no follow-up saves nothing',
  pg_temp.fails_with(pg_temp.talk_sql((SELECT i2 FROM c), (SELECT crm_a FROM t), 'NULL', '4', (SELECT words FROM t)), 'Pick a follow-up date and time within 2 working days.')
  AND NOT EXISTS (SELECT 1 FROM public.session_feedback WHERE session_id = (SELECT s1 FROM s));
SELECT 'refused: another CRM, a coordinator and the counsellor cannot save feedback',
  pg_temp.fails_with(format('SELECT public.session_feedback_save(%L, 4, %L, %L)', (SELECT s1 FROM s), (SELECT words FROM t), (SELECT crm_b FROM t)), 'Only this client''s CRM can save their session feedback.')
  AND pg_temp.fails_with(format('SELECT public.session_feedback_save(%L, 4, %L, %L)', (SELECT s1 FROM s), (SELECT words FROM t), (SELECT coordinator FROM t)), 'Only CRM and super admins can save session feedback.')
  AND pg_temp.fails_with(format('SELECT public.session_feedback_save(%L, 4, %L, %L)', (SELECT s1 FROM s), (SELECT words FROM t), (SELECT cb FROM t)), 'Only CRM and super admins can save session feedback.');
SELECT public.call_mark((SELECT i2 FROM c), (SELECT crm_a FROM t), 'not_picked', NULL, 'No answer', public.add_working_hours(now(), 2))::text = '' AS not_picked;
SELECT 'Not picked / Call later needs no feedback: the call stays open with its follow-up',
  (SELECT status = 'open' AND due_at = public.add_working_hours(now(), 2) FROM public.calls WHERE id = (SELECT i2 FROM c))
  AND NOT EXISTS (SELECT 1 FROM public.session_feedback WHERE session_id = (SELECT s1 FROM s));

-- 2. Payment does not wait for feedback; booking does ------------------------------------------------------------------
SELECT pg_temp.pay((SELECT p1 FROM p), (SELECT crm_a FROM t), 5000) = (SELECT k1 FROM k) AS paid_before_feedback;
SELECT 'a package payment can be added before the feedback (₹5,000 by the CRM): ₹15,000 paid, Session 2 is paid for',
  public.package_paid_paise((SELECT k1 FROM k)) = 1500000
  AND (SELECT reason IS NULL FROM public.package_session_blocked((SELECT k1 FROM k)));
SELECT 'booking Session 2 before the Session 1 feedback is refused; Book session is told which feedback form to show',
  pg_temp.fails_with(format('SELECT public.package_session_book(%L, %L, %L, ''10:00'', %L)', (SELECT k1 FROM k), (SELECT cc FROM t), (SELECT today + 3 FROM t), (SELECT crm_a FROM t)),
                     'Save the Session 1 feedback first.')
  AND (SELECT o->>'blocked' = 'Save the Session 1 feedback first.' AND (o->>'feedback_session_no')::int = 1 AND (o->>'feedback_session_id')::uuid = (SELECT s1 FROM s)
              AND jsonb_array_length(o->'slots') = 0
       FROM (SELECT public.package_session_options((SELECT k1 FROM k), NULL, (SELECT crm_a FROM t)) AS o) x);

-- 3. Talked to client with the feedback form ------------------------------------------------------------------------------
SELECT public.call_mark_with_feedback((SELECT i2 FROM c), (SELECT crm_a FROM t), 'talked', NULL, 'Will pay tomorrow', public.add_working_hours(now(), 2), 4,
                                      '  ' || (SELECT words FROM t) || '  ')::text = '' AS talked_with_feedback;
SELECT 'saved: Session 1 feedback (rating 4, the text, recorded by the CRM, the session''s counsellor kept); the call stays open with its follow-up',
  (SELECT count(*) = 1 AND bool_and(session_no = 1 AND rating = 4 AND feedback = (SELECT words FROM t) AND recorded_by_name = 'Test CRM A'
                                    AND counsellor_id = (SELECT cb FROM t) AND recorded_at = now())
   FROM public.session_feedback WHERE session_id = (SELECT s1 FROM s))
  AND (SELECT status = 'open' FROM public.calls WHERE id = (SELECT i2 FROM c))
  AND (SELECT count(*) = 1 FROM public.call_logs WHERE call_id = (SELECT i2 FROM c) AND choice = 'talked' AND note = 'Will pay tomorrow');
SELECT 'one feedback per session, never changed or removed; a later Talked to client needs no form',
  pg_temp.fails_with(format('SELECT public.session_feedback_save(%L, 5, %L, %L)', (SELECT s1 FROM s), (SELECT words FROM t), (SELECT crm_a FROM t)), 'The feedback for this session is already saved.')
  AND pg_temp.fails_with(format('UPDATE public.session_feedback SET rating = 5 WHERE session_id = %L', (SELECT s1 FROM s)), 'Session feedback is never changed or removed.')
  AND pg_temp.fails_with(format('DELETE FROM public.session_feedback WHERE session_id = %L', (SELECT s1 FROM s)), 'Session feedback is never changed or removed.');
SELECT public.call_mark((SELECT i2 FROM c), (SELECT crm_a FROM t), 'talked', NULL, NULL, public.add_working_hours(now(), 3))::text = '' AS talked_again;
CREATE TEMP TABLE s2 ON COMMIT DROP AS
SELECT public.package_session_book((SELECT k1 FROM k), f.counsellor_id, f.on_date, f.start_time, (SELECT crm_a FROM t)) AS id
FROM (SELECT (e->>'counsellor_id')::uuid AS counsellor_id, (e->>'on_date')::date AS on_date, (e->>'start_time')::time AS start_time
      FROM jsonb_array_elements(public.package_session_options((SELECT k1 FROM k), NULL, (SELECT crm_a FROM t))->'slots') e
      WHERE (e->>'counsellor_id')::uuid = (SELECT cc FROM t) ORDER BY 2, 3 LIMIT 1) f;
SELECT 'after the feedback, Session 2 is booked and the Instalment call closes; feedback on a session that is not done yet is refused',
  (SELECT count(*) = 1 FROM s2 WHERE id IS NOT NULL)
  AND (SELECT status = 'closed' AND outcome = 'session_booked' FROM public.calls WHERE id = (SELECT i2 FROM c))
  AND pg_temp.fails_with(format('SELECT public.session_feedback_save(%L, 4, %L, %L)', (SELECT id FROM s2), (SELECT words FROM t), (SELECT crm_a FROM t)),
                         'Feedback can be saved after the session is marked done.');

-- 4. Feedback saved from Book session (paid in full) -------------------------------------------------------------------------
CREATE TEMP TABLE s21 ON COMMIT DROP AS SELECT pg_temp.done_session((SELECT k2 FROM k), 1, (SELECT today - 60 FROM t), (SELECT cb FROM t)) AS id;
SELECT 'Session booking call open; Book session first asks for the Session 1 feedback',
  (SELECT status = 'open' FROM pg_temp.call_of((SELECT k2 FROM k), 'session_booking_2'))
  AND (SELECT (o->>'feedback_session_no')::int = 1 FROM (SELECT public.package_session_options((SELECT k2 FROM k), NULL, (SELECT crm_a FROM t)) AS o) x);
SELECT public.session_feedback_save((SELECT id FROM s21), 5, (SELECT words FROM t), (SELECT crm_a FROM t))::text = '' AS saved_from_book_session;
SELECT 'feedback saved from Book session: the slots show now; the Session booking call is still open until the session is booked',
  (SELECT o->>'blocked' IS NULL AND o->>'feedback_session_id' IS NULL AND jsonb_array_length(o->'slots') > 0
   FROM (SELECT public.package_session_options((SELECT k2 FROM k), NULL, (SELECT crm_a FROM t)) AS o) x)
  AND (SELECT status = 'open' FROM pg_temp.call_of((SELECT k2 FROM k), 'session_booking_2'));

-- 5. After Session 8: the Final feedback call ------------------------------------------------------------------------------
SELECT count(pg_temp.done_session((SELECT k2 FROM k), n, (SELECT today - 60 FROM t) + 7 * (n - 1), CASE WHEN n = 8 THEN (SELECT cc FROM t) ELSE (SELECT cb FROM t) END)) = 7 AS sessions_2_to_8_done
FROM generate_series(2, 8) n;
CREATE TEMP TABLE f ON COMMIT DROP AS SELECT (pg_temp.call_of((SELECT k2 FROM k), 'final_feedback')).id AS call;
SELECT 'Session 8 done: a Final feedback call for the CRM, about Session 8, due 2 working hours later; it is the only open call',
  (SELECT x.status = 'open' AND x.session_no = 8 AND x.due_at = public.add_working_hours(x.created_at, 2) FROM public.calls x WHERE x.id = (SELECT call FROM f))
  AND (SELECT count(*) = 1 FROM public.calls WHERE purchase_id = (SELECT k2 FROM k) AND status = 'open');
SELECT 'on the Final feedback call: no Not interested; Talked to client is refused without the Session 8 feedback; another CRM cannot mark it',
  pg_temp.fails_with(format('SELECT public.call_mark(%L, %L, ''not_interested'', ''other'', NULL, NULL)', (SELECT call FROM f), (SELECT crm_a FROM t)), 'A CRM call cannot be marked Not interested.')
  AND pg_temp.fails_with(format('SELECT public.call_mark(%L, %L, ''talked'', NULL, NULL, NULL)', (SELECT call FROM f), (SELECT crm_a FROM t)), 'Save the Session 8 feedback first.')
  AND pg_temp.fails_with(pg_temp.talk_sql((SELECT call FROM f), (SELECT crm_a FROM t), 'NULL', '5', 'Short'), 'Write at least 20 characters of feedback.')
  AND pg_temp.fails_with(pg_temp.talk_sql((SELECT call FROM f), (SELECT crm_b FROM t), 'NULL', '5', (SELECT words FROM t)), 'Only this client''s CRM can save their session feedback.');
SELECT public.call_mark((SELECT call FROM f), (SELECT crm_a FROM t), 'not_picked', NULL, NULL, public.add_working_hours(now(), 2))::text = '' AS not_picked;
SELECT 'Not picked / Call later keeps the Final feedback call open',
  (SELECT status = 'open' FROM public.calls WHERE id = (SELECT call FROM f));
SELECT public.call_mark_with_feedback((SELECT call FROM f), (SELECT crm_a FROM t), 'talked', NULL, NULL, NULL, 5, (SELECT words FROM t))::text = '' AS talked_with_feedback;
SELECT 'Talked to client with the Session 8 feedback: saved, and the Final feedback call closes ("Feedback received"); nothing is open',
  (SELECT rating = 5 AND session_no = 8 AND counsellor_id = (SELECT cc FROM t) FROM public.session_feedback WHERE package_purchase_id = (SELECT k2 FROM k) AND session_no = 8)
  AND (SELECT status = 'closed' AND outcome = 'feedback_received' FROM public.calls WHERE id = (SELECT call FROM f))
  AND NOT EXISTS (SELECT 1 FROM public.calls WHERE purchase_id = (SELECT k2 FROM k) AND status = 'open');
-- Another finished package: the last feedback saved on its own also closes the call.
SELECT count(pg_temp.done_session((SELECT k3 FROM k), n, (SELECT today - 61 FROM t) + 7 * (n - 1), (SELECT cb FROM t))) = 8 AS eight_sessions_done FROM generate_series(1, 8) n;
SELECT public.session_feedback_save((SELECT id FROM public.package_sessions WHERE package_purchase_id = (SELECT k3 FROM k) AND session_no = 8), 3, (SELECT words FROM t), (SELECT admin FROM t))::text = '' AS saved_by_admin;
SELECT 'the last session''s feedback saved outside the call closes the Final feedback call too',
  (SELECT status = 'closed' AND outcome = 'feedback_received' FROM pg_temp.call_of((SELECT k3 FROM k), 'final_feedback'));

-- 6. Who reads feedback (database rules) -------------------------------------------------------------------------------------
-- Saved so far: k1 Session 1 (counsellor B) · k2 Session 1 (B) and Session 8 (C) · k3 Session 8 (B).
GRANT SELECT ON t, p, k, s, s2, s21 TO authenticated;
SELECT 'as CRM A', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-00000fb0d001', 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'the CRM reads the feedback of their own clients (4), and in the panel: notes exist ✓ (never their text), rating or pending',
  (SELECT count(*) = 4 FROM public.session_feedback)
  AND (SELECT count(*) = 8 AND bool_and(has_notes) AND count(rating) = 2
              AND bool_or(session_no = 1 AND rating = 5 AND recorded_by_name = 'Test CRM A') AND bool_or(session_no = 8 AND rating = 5) AND bool_or(session_no = 2 AND rating IS NULL)
       FROM public.crm_package_feedback((SELECT k2 FROM k)))
  AND (SELECT count(*) = 0 FROM public.session_notes);
SELECT 'dashboard marker: k2 has feedback pending (Session 2 first), k3 too; k1 has none pending (Session 2 is only booked)',
  (SELECT session_no = 2 FROM public.crm_feedback_pending() WHERE package_id = (SELECT k2 FROM k))
  AND EXISTS (SELECT 1 FROM public.crm_feedback_pending() WHERE package_id = (SELECT k3 FROM k))
  AND NOT EXISTS (SELECT 1 FROM public.crm_feedback_pending() WHERE package_id = (SELECT k1 FROM k));
SELECT 'as CRM B', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-00000fb0d002', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'another CRM reads none',
  (SELECT count(*) = 0 FROM public.session_feedback) AND (SELECT count(*) = 0 FROM public.crm_package_feedback((SELECT k2 FROM k))) AND (SELECT count(*) = 0 FROM public.crm_feedback_pending());
SELECT 'as counsellor B', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-00000fb0d011', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'counsellor B reads only the feedback of the sessions they took (3), not Session 8 of k2, which counsellor C took',
  (SELECT count(*) = 3 AND bool_and(counsellor_id = (SELECT cb FROM t)) FROM public.session_feedback)
  AND NOT EXISTS (SELECT 1 FROM public.session_feedback WHERE package_purchase_id = (SELECT k2 FROM k) AND session_no = 8);
SELECT 'as counsellor C', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-00000fb0d012', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'counsellor C reads only their own session''s feedback (1), though they also work with these clients',
  (SELECT count(*) = 1 AND bool_and(package_purchase_id = (SELECT k2 FROM k) AND session_no = 8) FROM public.session_feedback);
SELECT 'as the coordinator', set_config('request.jwt.claims', json_build_object('sub', (SELECT coordinator_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a coordinator reads none', (SELECT count(*) = 0 FROM public.session_feedback) AND (SELECT count(*) = 0 FROM public.crm_package_feedback((SELECT k2 FROM k)));
SELECT 'as a client login', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-00000fb0d099', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a signed-in client reads none', (SELECT count(*) = 0 FROM public.session_feedback);
SELECT 'as super admin', set_config('request.jwt.claims', json_build_object('sub', (SELECT admin_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a super admin reads all', (SELECT count(*) = 4 FROM public.session_feedback WHERE package_purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3]) FROM k));
RESET ROLE;
SELECT 'back to the server role', set_config('request.jwt.claims', '', true) IS NOT NULL;

ROLLBACK;
