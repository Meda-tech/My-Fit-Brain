-- STAGING ONLY. Behaviour test for My sessions, Session done and session notes (CRM sessions, step 3; migration
-- 20261129000000_session_notes.sql).
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-test-session-notes.sql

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
       '5eed0000-0000-4000-8000-0000000b0c01'::uuid AS crm_a,
       '5eed0000-0000-4000-8000-0000000b0b01'::uuid AS cb,   -- counsellor B: takes Sessions 1 and 2
       '5eed0000-0000-4000-8000-0000000b0b02'::uuid AS cc,   -- counsellor C: no booking with the client at first, then Session 3
       '5eed0000-0000-4000-8000-0000000b00c1'::uuid AS client1,
       (now() AT TIME ZONE 'Asia/Kolkata')::date AS today;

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
  v_client uuid := ('5eed0000-0000-4000-8000-0000000b00c' || p_n)::uuid;
  v_pay uuid := ('5eed0000-0000-4000-8000-0000000b000' || p_n)::uuid;
  v_ref text := 'offline_b' || p_n;
  v_purchase uuid;
BEGIN
  INSERT INTO public.clients (id, phone, full_name, gender, age, marital_status)
  VALUES (v_client, '+91999990012' || p_n, 'Notes Test ' || p_n, 'Female', 30, 'Single');
  INSERT INTO public.payments (id, phone, test_code, provider, amount_paise, status, provider_order_id, provider_payment_id, paid_at, method, reference, recorded_by, proof_file_id, proof_url, client_id, claimed_at)
  SELECT v_pay, '+91999990012' || p_n, 'IA', 'offline', 350000, 'paid', v_ref, v_ref, now(), 'upi', 'UPI-NOTE-' || p_n, admin,
         'fake-proof-b' || p_n, 'https://drive.example/fake-proof-b' || p_n, v_client, now() FROM t;
  PERFORM public.create_paid_attempt(v_client, 'IA', (SELECT id FROM public.questionnaire_versions WHERE questionnaire_code = 'IA' AND status = 'live'), v_ref, now(), 'en');
  UPDATE public.payments SET attempt_id = (SELECT id FROM public.attempts WHERE payment_ref = v_ref) WHERE id = v_pay;
  UPDATE public.attempts SET status = 'in_progress', consent_at = now(), started_at = now() WHERE payment_ref = v_ref;
  UPDATE public.attempts SET status = 'completed', completed_at = now() WHERE payment_ref = v_ref;
  SELECT purchase_id INTO v_purchase FROM public.purchase_payments WHERE payment_id = v_pay;
  -- The report presentation is with staging's own counsellor (not B or C).
  PERFORM public.presentation_book(v_purchase, f.counsellor_id, f.on_date, f.start_time, (SELECT admin FROM t))
  FROM (SELECT * FROM public.free_presentation_slots(current_date, current_date + 29) ORDER BY on_date, start_time LIMIT 1) f;
  PERFORM public.presentation_mark_done((SELECT id FROM public.presentation_bookings WHERE purchase_id = v_purchase AND status = 'booked'), (SELECT admin FROM t));
  RETURN v_purchase;
END;
$$;

-- A session booked early in the morning of p_date (outside the default slots; each one its own half hour from 5:00 am).
CREATE FUNCTION pg_temp.early_session(p_package uuid, p_no int, p_date date) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
  v_start time := time '05:00' + make_interval(mins => 30 * (SELECT count(*)::int FROM public.package_sessions x WHERE x.counsellor_id = (SELECT cb FROM t) AND x.on_date = p_date));
BEGIN
  INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_by, booked_by_name)
  SELECT p_package, p_no, cb, p_date, v_start, v_start + interval '30 minutes', admin, 'Test Super Admin' FROM t RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE FUNCTION pg_temp.done_sql(p_session uuid, p_by uuid, p_notes text) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.package_session_mark_done(%L, %L, %L)', p_session, p_notes, p_by);
$$;

-- Staff for this test (rolled back): one CRM, two counsellors with logins.
ALTER TABLE public.profiles DISABLE TRIGGER profiles_keep_crm_clients;
UPDATE public.profiles SET is_active = false WHERE role = 'crm';
ALTER TABLE public.profiles ENABLE TRIGGER profiles_keep_crm_clients;
INSERT INTO auth.users (id, aud, role, email) VALUES
  ('5eed0000-0000-4000-8000-0000000b0d01', 'authenticated', 'authenticated', 'crm-note-a@example.com'),
  ('5eed0000-0000-4000-8000-0000000b0d11', 'authenticated', 'authenticated', 'counsellor-note-b@example.com'),
  ('5eed0000-0000-4000-8000-0000000b0d12', 'authenticated', 'authenticated', 'counsellor-note-c@example.com'),
  ('5eed0000-0000-4000-8000-0000000b0d99', 'authenticated', 'authenticated', 'someone-else@example.com');
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT crm_a, '5eed0000-0000-4000-8000-0000000b0d01', 'crm-note-a@example.com', 'Test CRM A', 'crm', true FROM t;

CREATE TEMP TABLE p ON COMMIT DROP AS SELECT pg_temp.make_purchase(1) AS p1, pg_temp.make_purchase(2) AS p2;
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT cb, '5eed0000-0000-4000-8000-0000000b0d11'::uuid, 'counsellor-note-b@example.com', 'Zz Test Counsellor B', 'counsellor', true FROM t
UNION ALL SELECT cc, '5eed0000-0000-4000-8000-0000000b0d12'::uuid, 'counsellor-note-c@example.com', 'Zz Test Counsellor C', 'counsellor', true FROM t;

-- Two packages paid in full, with CRM A.
CREATE FUNCTION pg_temp.start_package(p_id text, p_purchase uuid) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.package_payment_add(('5eed0000-0000-4000-8000-0000000b0f' || p_id)::uuid, p_purchase, (SELECT admin FROM t), 3150000, 'upi',
                                     'UTR-N-' || p_id, null, now(), 'fake-proof-' || p_id, 'https://drive.example/fake-proof-' || p_id, now() + interval '1 hour');
  RETURN (SELECT id FROM public.purchases WHERE parent_purchase_id = p_purchase AND kind = 'package');
END;
$$;
CREATE TEMP TABLE k ON COMMIT DROP AS SELECT pg_temp.start_package('01', p1) AS k1, pg_temp.start_package('02', p2) AS k2 FROM p;

-- 1. Session done: who, when, and the notes are required ---------------------------------------------------------
CREATE TEMP TABLE s ON COMMIT DROP AS SELECT pg_temp.early_session((SELECT k1 FROM k), 1, (SELECT today - 9 FROM t)) AS s1;
SELECT 'refused: a CRM, a coordinator, another counsellor; empty notes, only spaces, more than 10,000 characters',
  pg_temp.fails_with(pg_temp.done_sql((SELECT s1 FROM s), (SELECT crm_a FROM t), 'x'), 'Only the counsellor or a super admin can mark the session done.')
  AND pg_temp.fails_with(pg_temp.done_sql((SELECT s1 FROM s), (SELECT coordinator FROM t), 'x'), 'Only the counsellor or a super admin can mark the session done.')
  AND pg_temp.fails_with(pg_temp.done_sql((SELECT s1 FROM s), (SELECT cc FROM t), 'x'), 'Only the counsellor of this session can mark it done.')
  AND pg_temp.fails_with(pg_temp.done_sql((SELECT s1 FROM s), (SELECT cb FROM t), ''), 'Write the session notes.')
  AND pg_temp.fails_with(pg_temp.done_sql((SELECT s1 FROM s), (SELECT cb FROM t), '   '), 'Write the session notes.')
  AND pg_temp.fails_with(pg_temp.done_sql((SELECT s1 FROM s), (SELECT cb FROM t), repeat('a', 10001)), 'The session notes are too long (10,000 characters at most).');
SELECT 'nothing was saved by the refused tries',
  (SELECT status = 'booked' FROM public.package_sessions WHERE id = (SELECT s1 FROM s)) AND NOT EXISTS (SELECT 1 FROM public.session_notes WHERE session_id = (SELECT s1 FROM s));

SELECT public.package_session_mark_done((SELECT s1 FROM s), '  Talked about sleep. Homework: a short walk every day. Next time: the week''s diary.  ', (SELECT cb FROM t))::text = '' AS done;
SELECT 'Session 1 marked done by its counsellor: Done, when and who; the notes are kept with the session number, date and counsellor',
  (SELECT status = 'done' AND done_at = now() AND done_by_name = 'Zz Test Counsellor B' FROM public.package_sessions WHERE id = (SELECT s1 FROM s))
  AND (SELECT count(*) = 1 AND bool_and(session_no = 1 AND session_date = (SELECT today - 9 FROM t) AND counsellor_name = 'Zz Test Counsellor B'
                                        AND client_id = (SELECT client1 FROM t) AND written_by_name = 'Zz Test Counsellor B'
                                        AND notes = 'Talked about sleep. Homework: a short walk every day. Next time: the week''s diary.')
       FROM public.session_notes WHERE session_id = (SELECT s1 FROM s));
SELECT 'the next CRM call is made (Session 2 is paid: a Session booking call); the Reminder call of Session 1 is closed',
  (SELECT status = 'open' FROM public.calls WHERE purchase_id = (SELECT k1 FROM k) AND kind = 'session_booking_2')
  AND (SELECT status = 'closed' AND outcome = 'session_done' FROM public.calls WHERE purchase_id = (SELECT k1 FROM k) AND kind = 'reminder_1');
SELECT 'once only; and the notes can never be changed or removed',
  pg_temp.fails_with(pg_temp.done_sql((SELECT s1 FROM s), (SELECT admin FROM t), 'again'), 'This session is already marked done.')
  AND pg_temp.fails_with(format('UPDATE public.session_notes SET notes = ''x'' WHERE session_id = %L', (SELECT s1 FROM s)), 'Session notes are never changed or removed.')
  AND pg_temp.fails_with(format('DELETE FROM public.session_notes WHERE session_id = %L', (SELECT s1 FROM s)), 'Session notes are never changed or removed.');

-- 2. A super admin marks done at any time; a counsellor only from the start of the session ------------------------------
CREATE TEMP TABLE s2 ON COMMIT DROP AS SELECT pg_temp.early_session((SELECT k1 FROM k), 2, (SELECT today - 2 FROM t)) AS id;
SELECT public.package_session_mark_done((SELECT id FROM s2), 'Second session notes.', (SELECT admin FROM t))::text = '' AS done;
SELECT 'Session 2 marked done by a super admin: the notes keep the session''s counsellor and who wrote them',
  (SELECT session_no = 2 AND counsellor_name = 'Zz Test Counsellor B' AND written_by_name = 'Test Super Admin' FROM public.session_notes WHERE session_id = (SELECT id FROM s2));
-- Session 3 with counsellor C, on the first slot the rules allow (in the future).
-- (Session feedback, 2026-11-30: the next session waits for the feedback of the one before.)
SELECT count(public.session_feedback_save(x.id, 4, 'Feedback for this test session, long enough.', (SELECT admin FROM t))) >= 0 AS feedback_saved
FROM public.package_sessions x WHERE x.status = 'done' AND x.package_purchase_id IN (SELECT unnest(ARRAY[k1, k2]) FROM k)
  AND NOT EXISTS (SELECT 1 FROM public.session_feedback f WHERE f.session_id = x.id);
CREATE TEMP TABLE s3 ON COMMIT DROP AS
SELECT public.package_session_book((SELECT k1 FROM k), f.counsellor_id, f.on_date, f.start_time, (SELECT crm_a FROM t)) AS id
FROM (SELECT (e->>'counsellor_id')::uuid AS counsellor_id, (e->>'on_date')::date AS on_date, (e->>'start_time')::time AS start_time
      FROM jsonb_array_elements(public.package_session_options((SELECT k1 FROM k), NULL, (SELECT crm_a FROM t))->'slots') e
      WHERE (e->>'counsellor_id')::uuid = (SELECT cc FROM t) ORDER BY 2, 3 LIMIT 1) f;
SELECT 'a session that has not started: its counsellor cannot mark it done yet; another counsellor never; a super admin can',
  (SELECT count(*) = 1 FROM s3 WHERE id IS NOT NULL)
  AND pg_temp.fails_with(pg_temp.done_sql((SELECT id FROM s3), (SELECT cc FROM t), 'early'), 'It can be marked done from the start of the session.')
  AND pg_temp.fails_with(pg_temp.done_sql((SELECT id FROM s3), (SELECT cb FROM t), 'not mine'), 'Only the counsellor of this session can mark it done.');

-- 3. Who reads session notes (database rules) ---------------------------------------------------------------------------
GRANT SELECT ON t, p, k, s, s2, s3 TO authenticated;
SELECT 'as counsellor B', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000b0d11', 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'counsellor B (took Sessions 1 and 2): reads both notes; My sessions lists their 2 sessions with the client''s name, 8 sessions in the package',
  (SELECT count(*) = 2 FROM public.session_notes WHERE client_id = (SELECT client1 FROM t))
  AND (SELECT count(*) = 2 AND bool_and(client_name = 'Notes Test 1' AND sessions = 8 AND status = 'done' AND counsellor_name = 'Zz Test Counsellor B')
       FROM public.my_sessions() WHERE package_purchase_id = (SELECT k1 FROM k))
  AND NOT EXISTS (SELECT 1 FROM public.my_sessions() WHERE counsellor_id <> (SELECT cb FROM t));
SELECT 'as counsellor C', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000b0d12', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'counsellor C (Session 3 is booked with them): reads the two earlier notes of that client, in date order; My sessions lists only their own session',
  (SELECT array_agg(session_no ORDER BY session_date, session_no) = ARRAY[1, 2]::smallint[] FROM public.session_notes WHERE client_id = (SELECT client1 FROM t))
  AND (SELECT count(*) = 1 AND bool_and(session_no = 3 AND status = 'booked') FROM public.my_sessions())
  AND (SELECT count(*) = 1 FROM public.my_sessions((SELECT cb FROM t)));   -- asking for another counsellor changes nothing
SELECT 'as the CRM of this client', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000b0d01', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'the CRM reads the sessions of their package but NO session notes, and has no My sessions',
  (SELECT count(*) = 3 FROM public.package_sessions WHERE package_purchase_id = (SELECT k1 FROM k))
  AND (SELECT count(*) = 0 FROM public.session_notes) AND (SELECT count(*) = 0 FROM public.my_sessions());
SELECT 'as the coordinator', set_config('request.jwt.claims', json_build_object('sub', (SELECT coordinator_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a coordinator reads no session notes and has no My sessions',
  (SELECT count(*) = 0 FROM public.session_notes) AND (SELECT count(*) = 0 FROM public.my_sessions());
SELECT 'as someone who is not staff (a client login)', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000b0d99', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a signed-in client reads no session notes and no sessions',
  (SELECT count(*) = 0 FROM public.session_notes) AND (SELECT count(*) = 0 FROM public.my_sessions()) AND (SELECT count(*) = 0 FROM public.package_sessions);
SELECT 'as super admin', set_config('request.jwt.claims', json_build_object('sub', (SELECT admin_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a super admin reads all notes; My sessions lists every session, or one counsellor''s',
  (SELECT count(*) = 2 FROM public.session_notes WHERE client_id = (SELECT client1 FROM t))
  AND (SELECT count(*) = 3 FROM public.my_sessions() WHERE package_purchase_id = (SELECT k1 FROM k))
  AND (SELECT count(*) = 1 FROM public.my_sessions((SELECT cc FROM t)) WHERE package_purchase_id = (SELECT k1 FROM k));
RESET ROLE;
SELECT 'back to the server role', set_config('request.jwt.claims', '', true) IS NOT NULL;

-- 4. A counsellor with no booking with the client reads nothing; after Move clients the access moves --------------------
SELECT public.package_session_mark_done((SELECT id FROM s3), 'Third session notes.', (SELECT admin FROM t))::text = '' AS done_by_admin_before_its_time;
SELECT (m->>'clients')::int >= 1 AS moved FROM (SELECT public.move_counsellor_clients((SELECT cb FROM t), (SELECT cc FROM t), (SELECT admin FROM t)) AS m) x;
SELECT 'as counsellor B', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000b0d11', 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'counsellor B, whose clients were moved away, reads no session notes any more (their own past sessions stay in My sessions)',
  (SELECT count(*) = 0 FROM public.session_notes) AND (SELECT count(*) = 2 FROM public.my_sessions());
SELECT 'as counsellor C', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000b0d12', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'counsellor C reads all three notes of that client',
  (SELECT count(*) = 3 FROM public.session_notes WHERE client_id = (SELECT client1 FROM t));
RESET ROLE;
SELECT 'back to the server role', set_config('request.jwt.claims', '', true) IS NOT NULL;

-- 5. After Session 8: all completed, no more calls ----------------------------------------------------------------------
UPDATE public.profiles SET is_active = true WHERE id = (SELECT cb FROM t);
SELECT count(public.package_session_mark_done(pg_temp.early_session((SELECT k2 FROM k), n, (SELECT today - 2 FROM t) - 7 * (8 - n)), 'Notes of session ' || n, (SELECT admin FROM t))) = 8 AS eight_sessions_done
FROM generate_series(1, 8) n;
SELECT 'all 8 sessions done: 8 notes, only the Final feedback call is open, nothing more to book ("All 8 sessions are completed.")',
  (SELECT count(*) = 8 FROM public.session_notes WHERE package_purchase_id = (SELECT k2 FROM k))
  AND (SELECT count(*) = 8 AND bool_and(status = 'done') FROM public.package_sessions WHERE package_purchase_id = (SELECT k2 FROM k))
  AND (SELECT count(*) = 1 AND bool_and(kind = 'final_feedback') FROM public.calls WHERE purchase_id = (SELECT k2 FROM k) AND status = 'open')
  AND (SELECT reason = 'All 8 sessions are completed.' FROM public.package_session_blocked((SELECT k2 FROM k)));

ROLLBACK;
