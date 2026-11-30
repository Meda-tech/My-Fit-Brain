-- STAGING ONLY. Behaviour test for package sessions and booking (CRM sessions, step 1; migration
-- 20261128000000_package_sessions.sql and its fix 20261128000001_package_sessions_keep_fix.sql).
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-test-package-sessions.sql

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
       (SELECT id FROM public.profiles WHERE email = 'counsellor@example.com') AS counsellor,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin_auth,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'coordinator@example.com') AS coordinator_auth,
       '5eed0000-0000-4000-8000-0000000f0c01'::uuid AS crm_a,
       '5eed0000-0000-4000-8000-0000000f0c02'::uuid AS crm_b,
       '5eed0000-0000-4000-8000-0000000f0b01'::uuid AS cb,   -- a new counsellor: every default slot free
       '5eed0000-0000-4000-8000-0000000f0b02'::uuid AS cc,   -- another one, for Move clients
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
  v_client uuid := ('5eed0000-0000-4000-8000-0000000f00c' || p_n)::uuid;
  v_pay uuid := ('5eed0000-0000-4000-8000-0000000f000' || p_n)::uuid;
  v_ref text := 'offline_f' || p_n;
  v_purchase uuid;
BEGIN
  INSERT INTO public.clients (id, phone, full_name, gender, age, marital_status)
  VALUES (v_client, '+91999990007' || p_n, 'Session Test ' || p_n, 'Female', 30, 'Single');
  INSERT INTO public.payments (id, phone, test_code, provider, amount_paise, status, provider_order_id, provider_payment_id, paid_at, method, reference, recorded_by, proof_file_id, proof_url, client_id, claimed_at)
  SELECT v_pay, '+91999990007' || p_n, 'IA', 'offline', 350000, 'paid', v_ref, v_ref, now(), 'upi', 'UPI-SESS-' || p_n, admin,
         'fake-proof-f' || p_n, 'https://drive.example/fake-proof-f' || p_n, v_client, now() FROM t;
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
  PERFORM public.package_payment_add(('5eed0000-0000-4000-8000-0000000f0f' || p_id)::uuid, p_purchase, p_by, p_rupees * 100, 'upi',
                                     'UTR-S-' || p_id, null, now(), 'fake-proof-' || p_id, 'https://drive.example/fake-proof-' || p_id,
                                     now() + interval '1 hour');
  RETURN (SELECT id FROM public.purchases WHERE parent_purchase_id = p_purchase AND kind = 'package');
END;
$$;

-- The first free slot "Book session" / "Reschedule" offers for one counsellor.
CREATE FUNCTION pg_temp.first_slot(p_package uuid, p_session uuid, p_by uuid, p_counsellor uuid)
RETURNS TABLE (counsellor_id uuid, on_date date, start_time time) LANGUAGE sql AS $$
  SELECT (e->>'counsellor_id')::uuid, (e->>'on_date')::date, (e->>'start_time')::time
  FROM jsonb_array_elements(public.package_session_options(p_package, p_session, p_by)->'slots') e
  WHERE (e->>'counsellor_id')::uuid = p_counsellor
  ORDER BY 2, 3 LIMIT 1;
$$;

-- Staging's own CRM logins step aside for this test (rolled back): CRM A gets every package below.
ALTER TABLE public.profiles DISABLE TRIGGER profiles_keep_crm_clients;
UPDATE public.profiles SET is_active = false WHERE role = 'crm';
ALTER TABLE public.profiles ENABLE TRIGGER profiles_keep_crm_clients;
INSERT INTO auth.users (id, aud, role, email) VALUES
  ('5eed0000-0000-4000-8000-0000000f0d01', 'authenticated', 'authenticated', 'crm-sess-a@example.com'),
  ('5eed0000-0000-4000-8000-0000000f0d02', 'authenticated', 'authenticated', 'crm-sess-b@example.com');
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT crm_a, '5eed0000-0000-4000-8000-0000000f0d01', 'crm-sess-a@example.com', 'Test CRM A', 'crm', true FROM t;

SELECT 'settings: start ₹10,000; milestones 10,000 / 15,000 / 25,000 / 31,500 for sessions 1–4',
  (SELECT start_paise = 1000000
          AND milestones = '[{"session":1,"paid_paise":1000000},{"session":2,"paid_paise":1500000},{"session":3,"paid_paise":2500000},{"session":4,"paid_paise":3150000}]'::jsonb
   FROM public.packages WHERE is_active);

-- Four started packages: ₹10,000 · ₹31,500 (full) · ₹20,000 · ₹30,000. All with CRM A.
CREATE TEMP TABLE p ON COMMIT DROP AS
SELECT pg_temp.make_purchase(1) AS p1, pg_temp.make_purchase(2) AS p2, pg_temp.make_purchase(3) AS p3, pg_temp.make_purchase(4) AS p4;
CREATE TEMP TABLE k ON COMMIT DROP AS
SELECT pg_temp.pay('01', p1, (SELECT admin FROM t), 10000) AS k1, pg_temp.pay('02', p2, (SELECT admin FROM t), 31500) AS k2,
       pg_temp.pay('03', p3, (SELECT admin FROM t), 20000) AS k3, pg_temp.pay('04', p4, (SELECT admin FROM t), 30000) AS k4
FROM p;
SELECT 'four packages started, all with CRM A',
  (SELECT count(*) = 4 AND bool_and(crm_id = (SELECT crm_a FROM t)) FROM public.purchases WHERE id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k));

-- The other staff, added after the packages started (so they own none of them).
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT crm_b, '5eed0000-0000-4000-8000-0000000f0d02', 'crm-sess-b@example.com', 'Test CRM B', 'crm', true FROM t;
INSERT INTO public.profiles (id, email, full_name, role, is_active)
SELECT cb, 'counsellor-sess-b@example.com', 'Zz Test Counsellor B', 'counsellor', true FROM t
UNION ALL SELECT cc, 'counsellor-sess-c@example.com', 'Zz Test Counsellor C', 'counsellor', true FROM t;

-- 1. The payment rule ------------------------------------------------------------------------------------------
SELECT 'paid in total needed: ₹10,000 / 1 · ₹15,000 / 2 · ₹25,000 / 3 · ₹31,500 / 4 · full for 5–8',
  (SELECT array_agg(public.package_session_required(n, 3150000) ORDER BY n) FROM generate_series(1, 8) n)
  = ARRAY[1000000, 1500000, 2500000, 3150000, 3150000, 3150000, 3150000, 3150000];

-- 2. Who may book -----------------------------------------------------------------------------------------------
SELECT 'Book session, nothing booked yet: Session 1 of 8, not blocked, every date from today to the Sunday of next week, all allowed',
  (SELECT (o->>'session_no')::int = 1 AND (o->>'sessions')::int = 8 AND o->>'blocked' IS NULL
          AND (o->>'from')::date = (SELECT today FROM t) AND (o->>'to')::date = (SELECT monday + 13 FROM t)
          AND jsonb_array_length(o->'days') = (SELECT monday + 13 - today + 1 FROM t)
          AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(o->'days') d WHERE d->>'reason' IS NOT NULL)
          AND jsonb_array_length(o->'slots') > 0
   FROM (SELECT public.package_session_options((SELECT k1 FROM k), NULL, (SELECT crm_a FROM t)) AS o) x);
SELECT 'another CRM, a coordinator and a counsellor cannot book or see the options',
  pg_temp.fails_with(format('SELECT public.package_session_options(%L, NULL, %L)', (SELECT k1 FROM k), (SELECT crm_b FROM t)), 'Only this client''s CRM can book their sessions.')
  AND pg_temp.fails_with(format('SELECT public.package_session_options(%L, NULL, %L)', (SELECT k1 FROM k), (SELECT coordinator FROM t)), 'Only CRM and super admins can book sessions.')
  AND pg_temp.fails_with(format('SELECT public.package_session_book(%L, %L, %L, ''10:00'', %L)', (SELECT k1 FROM k), (SELECT cb FROM t), (SELECT monday + 8 FROM t), (SELECT counsellor FROM t)),
                         'Only CRM and super admins can book sessions.')
  AND pg_temp.fails_with(format('SELECT public.package_session_book(%L, %L, %L, ''10:00'', %L)', (SELECT k1 FROM k), (SELECT cb FROM t), (SELECT monday + 8 FROM t), (SELECT crm_b FROM t)),
                         'Only this client''s CRM can book their sessions.');

-- 3. Session 1 (package paid ₹10,000), booked by the client's CRM ---------------------------------------------------
CREATE TEMP TABLE s1 ON COMMIT DROP AS
SELECT f.*, public.package_session_book((SELECT k1 FROM k), f.counsellor_id, f.on_date, f.start_time, (SELECT crm_a FROM t)) AS id
FROM pg_temp.first_slot((SELECT k1 FROM k), NULL, (SELECT crm_a FROM t), (SELECT cb FROM t)) f;
SELECT 'Session 1 is booked: number 1, Booked, by Test CRM A',
  (SELECT session_no = 1 AND status = 'booked' AND booked_by_name = 'Test CRM A' AND end_time = start_time + interval '30 minutes'
   FROM public.package_sessions WHERE id = (SELECT id FROM s1));
SELECT 'the slot is Booked for everyone: the slot engine, Book presentation and Mark off',
  (SELECT state = 'booked' FROM public.counsellor_slots((SELECT cb FROM t), (SELECT on_date FROM s1), (SELECT on_date FROM s1)) WHERE start_time = (SELECT start_time FROM s1))
  AND NOT EXISTS (SELECT 1 FROM public.free_presentation_slots((SELECT today FROM t), (SELECT today + 29 FROM t)) f
                  WHERE f.counsellor_id = (SELECT cb FROM t) AND f.on_date = (SELECT on_date FROM s1) AND f.start_time = (SELECT start_time FROM s1))
  AND pg_temp.fails_with(format('SELECT public.availability_add(%L, ''off'', %L, NULL, NULL, ''test'', %L)', (SELECT cb FROM t), (SELECT on_date FROM s1), (SELECT admin FROM t)),
                         'Some of these slots are booked. Move those bookings first.');
SELECT 'no double booking: another package cannot take the same slot',
  pg_temp.fails_with(format('SELECT public.package_session_book(%L, %L, %L, %L, %L)', (SELECT k3 FROM k), (SELECT cb FROM t), (SELECT on_date FROM s1), (SELECT start_time FROM s1), (SELECT admin FROM t)),
                     'This slot is no longer free. Pick another.');
SELECT 'the counsellor now has access to this client (assigned by the session)',
  (SELECT count(*) = 1 FROM public.client_counsellors
   WHERE counsellor_id = (SELECT cb FROM t) AND client_id = '5eed0000-0000-4000-8000-0000000f00c1' AND session_id = (SELECT id FROM s1) AND ended_at IS NULL);

-- 4. One at a time, then the payment ---------------------------------------------------------------------------------
SELECT 'Session 2 cannot be booked while Session 1 is not done',
  (SELECT o->>'blocked' = 'Session 1 must be marked done first.' FROM (SELECT public.package_session_options((SELECT k1 FROM k), NULL, (SELECT crm_a FROM t)) AS o) x)
  AND pg_temp.fails_with(format('SELECT public.package_session_book(%L, %L, %L, ''10:00'', %L)', (SELECT k1 FROM k), (SELECT cb FROM t), (SELECT monday + 12 FROM t), (SELECT crm_a FROM t)),
                         'Session 1 must be marked done first.');
UPDATE public.package_sessions SET status = 'done', done_at = now(), done_by = (SELECT admin FROM t), done_by_name = 'Test Super Admin' WHERE id = (SELECT id FROM s1);
-- (Session feedback, 2026-11-30: the next session waits for the feedback of the one before.)
SELECT count(public.session_feedback_save(x.id, 4, 'Feedback for this test session, long enough.', (SELECT admin FROM t))) >= 0 AS feedback_saved
FROM public.package_sessions x WHERE x.status = 'done' AND x.package_purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k)
  AND NOT EXISTS (SELECT 1 FROM public.session_feedback f WHERE f.session_id = x.id);
SELECT 'Session 1 done, ₹10,000 paid: Session 2 is locked, ₹5,000 needed',
  (SELECT o->>'blocked' = '₹5,000 needed to unlock Session 2.' AND (o->>'needed_paise')::int = 500000 AND (o->>'session_no')::int = 2
   FROM (SELECT public.package_session_options((SELECT k1 FROM k), NULL, (SELECT crm_a FROM t)) AS o) x)
  AND pg_temp.fails_with(format('SELECT public.package_session_book(%L, %L, %L, ''10:00'', %L)', (SELECT k1 FROM k), (SELECT cb FROM t), (SELECT monday + 12 FROM t), (SELECT crm_a FROM t)),
                         '₹5,000 needed to unlock Session 2.');
SELECT 'the CRM adds ₹5,000', pg_temp.pay('05', (SELECT p1 FROM p), (SELECT crm_a FROM t), 5000) = (SELECT k1 FROM k);
SELECT '₹15,000 paid: Session 2 is unlocked; a date 4 days after Session 1 is refused with the reason',
  (SELECT o->>'blocked' IS NULL AND (o->>'session_no')::int = 2 FROM (SELECT public.package_session_options((SELECT k1 FROM k), NULL, (SELECT crm_a FROM t)) AS o) x)
  AND public.package_session_day_reason((SELECT k1 FROM k), (SELECT on_date + 4 FROM s1))
      = 'Needs 4 days after ' || to_char((SELECT on_date FROM s1), 'FMDay') || '''s session.';
SELECT 'a done session never changes; a session is never removed',
  pg_temp.fails_with(format('UPDATE public.package_sessions SET on_date = on_date + 1 WHERE id = %L', (SELECT id FROM s1)), 'A session that is done cannot be changed.')
  AND pg_temp.fails_with(format('DELETE FROM public.package_sessions WHERE id = %L', (SELECT id FROM s1)), 'Sessions are never removed.');

-- 5. The gap and the week: Session 1 on this week's Saturday (package paid in full) -------------------------------
INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_by, booked_by_name)
SELECT (SELECT k2 FROM k), 1, cb, monday + 5, '07:00', '07:30', admin, 'Test Super Admin' FROM t;
UPDATE public.package_sessions SET status = 'done', done_at = now(), done_by = (SELECT admin FROM t), done_by_name = 'Test Super Admin'
WHERE package_purchase_id = (SELECT k2 FROM k) AND session_no = 1;
-- (Session feedback, 2026-11-30: the next session waits for the feedback of the one before.)
SELECT count(public.session_feedback_save(x.id, 4, 'Feedback for this test session, long enough.', (SELECT admin FROM t))) >= 0 AS feedback_saved
FROM public.package_sessions x WHERE x.status = 'done' AND x.package_purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k)
  AND NOT EXISTS (SELECT 1 FROM public.session_feedback f WHERE f.session_id = x.id);
SELECT 'Saturday session: Sunday, Monday, Tuesday, Wednesday refused; next Thursday, Friday, Saturday allowed; the week after refused',
  (SELECT bool_and(public.package_session_day_reason((SELECT k2 FROM k), monday + n) = 'Needs 4 days after Saturday''s session.') FROM t, unnest(ARRAY[6, 7, 8, 9]) n)
  AND (SELECT bool_and(public.package_session_day_reason((SELECT k2 FROM k), monday + n) IS NULL) FROM t, unnest(ARRAY[10, 11, 12]) n)
  AND (SELECT public.package_session_day_reason((SELECT k2 FROM k), monday + 14) = 'Pick a date in this week or next week.' FROM t);
SELECT 'booking next Monday after a Saturday session is refused by the database',
  pg_temp.fails_with(format('SELECT public.package_session_book(%L, %L, %L, ''10:00'', %L)', (SELECT k2 FROM k), (SELECT cb FROM t), (SELECT monday + 7 FROM t), (SELECT admin FROM t)),
                     'Needs 4 days after Saturday''s session.');
SELECT 'Book session offers only next Thursday to Sunday',
  (SELECT bool_and((e->>'on_date')::date BETWEEN (SELECT monday + 10 FROM t) AND (SELECT monday + 13 FROM t)) AND count(*) > 0
   FROM jsonb_array_elements(public.package_session_options((SELECT k2 FROM k), NULL, (SELECT admin FROM t))->'slots') e);
CREATE TEMP TABLE s2 ON COMMIT DROP AS
SELECT f.*, public.package_session_book((SELECT k2 FROM k), f.counsellor_id, f.on_date, f.start_time, (SELECT admin FROM t)) AS id
FROM pg_temp.first_slot((SELECT k2 FROM k), NULL, (SELECT admin FROM t), (SELECT cb FROM t)) f;
SELECT 'Session 2 booked on next Thursday (the first allowed day)', (SELECT on_date = (SELECT monday + 10 FROM t) FROM s2);

-- 6. Reschedule: same calendar week only, same gap rule, history kept ------------------------------------------------
CREATE TEMP TABLE s2b ON COMMIT DROP AS
SELECT * FROM pg_temp.first_slot((SELECT k2 FROM k), (SELECT id FROM s2), (SELECT crm_a FROM t), (SELECT cb FROM t));
SELECT 'Reschedule offers only free slots of the same week, from Thursday on',
  (SELECT bool_and((e->>'on_date')::date BETWEEN (SELECT monday + 10 FROM t) AND (SELECT monday + 13 FROM t)) AND count(*) > 0
   FROM jsonb_array_elements(public.package_session_options((SELECT k2 FROM k), (SELECT id FROM s2), (SELECT crm_a FROM t))->'slots') e)
  AND (SELECT (on_date, start_time) IS DISTINCT FROM ((SELECT on_date FROM s2), (SELECT start_time FROM s2)) FROM s2b);
SELECT 'a direct change of a session''s slot or counsellor is refused (only Reschedule moves it)',
  pg_temp.fails_with(format('UPDATE public.package_sessions SET start_time = ''06:00'', end_time = ''06:30'' WHERE id = %L', (SELECT id FROM s2)),
                     'A session is moved only with Reschedule.')
  AND pg_temp.fails_with(format('UPDATE public.package_sessions SET counsellor_id = %L WHERE id = %L', (SELECT cc FROM t), (SELECT id FROM s2)),
                         'A session is moved only with Reschedule.');
SELECT 'refused: the same slot, another week, a day inside the gap, another CRM',
  pg_temp.fails_with(format('SELECT public.package_session_move(%L, %L, %L, %L, %L)', (SELECT id FROM s2), (SELECT cb FROM t), (SELECT on_date FROM s2), (SELECT start_time FROM s2), (SELECT crm_a FROM t)),
                     'Pick a different slot.')
  AND pg_temp.fails_with(format('SELECT public.package_session_move(%L, %L, %L, ''10:00'', %L)', (SELECT id FROM s2), (SELECT cb FROM t), (SELECT monday + 14 FROM t), (SELECT crm_a FROM t)),
                         'A session can be moved only inside its own week (%')
  AND pg_temp.fails_with(format('SELECT public.package_session_move(%L, %L, %L, ''10:00'', %L)', (SELECT id FROM s2), (SELECT cb FROM t), (SELECT monday + 8 FROM t), (SELECT crm_a FROM t)),
                         'Needs 4 days after Saturday''s session.')
  AND pg_temp.fails_with(format('SELECT public.package_session_move(%L, %L, %L, %L, %L)', (SELECT id FROM s2), (SELECT cb FROM t), (SELECT on_date FROM s2b), (SELECT start_time FROM s2b), (SELECT crm_b FROM t)),
                         'Only this client''s CRM can book their sessions.');
SELECT public.package_session_move((SELECT id FROM s2), (SELECT cb FROM t), (SELECT on_date FROM s2b), (SELECT start_time FROM s2b), (SELECT crm_a FROM t)) IS NOT NULL AS moved;
SELECT 'rescheduled by the CRM: the session has the new slot, the old slot is free again, the new one is booked',
  (SELECT (on_date, start_time) = ((SELECT on_date FROM s2b), (SELECT start_time FROM s2b)) AND status = 'booked' FROM public.package_sessions WHERE id = (SELECT id FROM s2))
  AND (SELECT state = 'free' FROM public.counsellor_slots((SELECT cb FROM t), (SELECT on_date FROM s2), (SELECT on_date FROM s2)) WHERE start_time = (SELECT start_time FROM s2))
  AND (SELECT state = 'booked' FROM public.counsellor_slots((SELECT cb FROM t), (SELECT on_date FROM s2b), (SELECT on_date FROM s2b)) WHERE start_time = (SELECT start_time FROM s2b));
SELECT 'the history keeps from, to, who and when, and cannot be changed',
  (SELECT count(*) = 1 AND bool_and((from_date, from_start) = ((SELECT on_date FROM s2), (SELECT start_time FROM s2))
                                    AND (to_date, to_start) = ((SELECT on_date FROM s2b), (SELECT start_time FROM s2b))
                                    AND moved_by_name = 'Test CRM A' AND moved_at IS NOT NULL)
   FROM public.package_session_moves WHERE session_id = (SELECT id FROM s2))
  AND pg_temp.fails_with(format('DELETE FROM public.package_session_moves WHERE session_id = %L', (SELECT id FROM s2)), 'Reschedule history is never changed or removed.');
SELECT 'Session 3 waits for Session 2',
  pg_temp.fails_with(format('SELECT public.package_session_book(%L, %L, %L, ''10:00'', %L)', (SELECT k2 FROM k), (SELECT cb FROM t), (SELECT monday + 12 FROM t), (SELECT admin FROM t)),
                     'Session 2 must be marked done first.');

-- 7. Tuesday session: any day next week; one session per week -------------------------------------------------------
INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_by, booked_by_name)
SELECT (SELECT k3 FROM k), 1, cb, monday + 1, '07:00', '07:30', admin, 'Test Super Admin' FROM t;
UPDATE public.package_sessions SET status = 'done', done_at = now(), done_by = (SELECT admin FROM t), done_by_name = 'Test Super Admin'
WHERE package_purchase_id = (SELECT k3 FROM k) AND session_no = 1;
-- (Session feedback, 2026-11-30: the next session waits for the feedback of the one before.)
SELECT count(public.session_feedback_save(x.id, 4, 'Feedback for this test session, long enough.', (SELECT admin FROM t))) >= 0 AS feedback_saved
FROM public.package_sessions x WHERE x.status = 'done' AND x.package_purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k)
  AND NOT EXISTS (SELECT 1 FROM public.session_feedback f WHERE f.session_id = x.id);
SELECT 'Tuesday session (₹20,000 paid, Session 2 unlocked): every day of next week allowed; this week''s Sunday refused (one per week)',
  (SELECT o->>'blocked' IS NULL AND (o->>'session_no')::int = 2 FROM (SELECT public.package_session_options((SELECT k3 FROM k), NULL, (SELECT crm_a FROM t)) AS o) x)
  AND (SELECT bool_and(public.package_session_day_reason((SELECT k3 FROM k), monday + n) IS NULL) FROM t, generate_series(7, 13) n)
  AND (SELECT public.package_session_day_reason((SELECT k3 FROM k), monday + 6) = 'One session per week: Session 1 is in this week.' FROM t);

-- 8. Sunday: only where an admin added custom slots ------------------------------------------------------------------
SELECT 'no Sunday slot without custom slots',
  NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.package_session_options((SELECT k4 FROM k), NULL, (SELECT crm_a FROM t))->'slots') e
              WHERE (e->>'counsellor_id')::uuid = (SELECT cb FROM t) AND (e->>'on_date')::date = (SELECT monday + 13 FROM t));
SELECT public.availability_add((SELECT cb FROM t), 'custom', (SELECT monday + 13 FROM t), '10:00', '11:00', NULL, (SELECT admin FROM t)) IS NOT NULL AS custom_slots_added;
SELECT public.package_session_book((SELECT k4 FROM k), (SELECT cb FROM t), (SELECT monday + 13 FROM t), '10:00', (SELECT crm_a FROM t)) IS NOT NULL AS booked_on_sunday;
SELECT 'with custom slots on next Sunday the session is booked there',
  (SELECT count(*) = 1 FROM public.package_sessions WHERE package_purchase_id = (SELECT k4 FROM k) AND session_no = 1 AND on_date = (SELECT monday + 13 FROM t))
  AND (SELECT state = 'booked' FROM public.counsellor_slots((SELECT cb FROM t), (SELECT monday + 13 FROM t), (SELECT monday + 13 FROM t)) WHERE start_time = '10:00');

-- 9. Who sees sessions ---------------------------------------------------------------------------------------------
GRANT SELECT ON t, p, k, s1, s2, s2b TO authenticated;
SELECT 'as CRM A', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000f0d01', 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'CRM A reads the sessions of their own packages, with the counsellor''s name and the reschedule',
  (SELECT count(*) = 5 FROM public.package_sessions WHERE package_purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k))
  AND (SELECT count(*) = 2 AND bool_and(counsellor_name = 'Zz Test Counsellor B')
              AND bool_or(session_no = 2 AND jsonb_array_length(moves) = 1 AND moves->0->>'moved_by_name' = 'Test CRM A')
       FROM public.crm_package_sessions((SELECT k2 FROM k)));
SELECT 'as CRM B', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000f0d02', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'CRM B (not their client) reads none',
  (SELECT count(*) = 0 FROM public.package_sessions WHERE package_purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k))
  AND (SELECT count(*) = 0 FROM public.crm_package_sessions((SELECT k2 FROM k)))
  AND (SELECT count(*) = 0 FROM public.package_session_moves);
SELECT 'as the coordinator', set_config('request.jwt.claims', json_build_object('sub', (SELECT coordinator_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a coordinator reads none',
  (SELECT count(*) = 0 FROM public.package_sessions) AND (SELECT count(*) = 0 FROM public.crm_package_sessions((SELECT k2 FROM k)));
SELECT 'as super admin', set_config('request.jwt.claims', json_build_object('sub', (SELECT admin_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a super admin reads all',
  (SELECT count(*) = 5 FROM public.package_sessions WHERE package_purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3, k4]) FROM k))
  AND (SELECT count(*) = 2 FROM public.crm_package_sessions((SELECT k2 FROM k)));
RESET ROLE;
SELECT 'back to the server role', set_config('request.jwt.claims', '', true) IS NOT NULL;

-- 10. Move clients (counsellor): upcoming sessions move too -----------------------------------------------------------
SELECT 'a counsellor with upcoming sessions cannot be made inactive',
  pg_temp.fails_with(format('UPDATE public.profiles SET is_active = false WHERE id = %L', (SELECT cb FROM t)), 'Move their clients first.');
SELECT 'the new counsellor has no Sunday slot: the Sunday session clashes and nothing moves',
  (SELECT count(*) = 1 AND bool_and(on_date = (SELECT monday + 13 FROM t)) FROM public.counsellor_move_clashes((SELECT cb FROM t), (SELECT cc FROM t)))
  AND pg_temp.fails_with(format('SELECT public.move_counsellor_clients(%L, %L, %L)', (SELECT cb FROM t), (SELECT cc FROM t), (SELECT admin FROM t)),
                         'The new counsellor is not free at some of these times. Pick another counsellor.');
SELECT public.availability_add((SELECT cc FROM t), 'custom', (SELECT monday + 13 FROM t), '10:00', '11:00', NULL, (SELECT admin FROM t)) IS NOT NULL AS custom_slots_added;
SELECT 'Move clients says 2 sessions moved',
  (SELECT (m->>'sessions')::int = 2 FROM (SELECT public.move_counsellor_clients((SELECT cb FROM t), (SELECT cc FROM t), (SELECT admin FROM t)) AS m) x);
SELECT 'the 2 upcoming sessions are with the new counsellor at the same times; done sessions stay; the new counsellor has access to those clients',
  (SELECT count(*) = 2 AND bool_and(counsellor_id = (SELECT cc FROM t)) FROM public.package_sessions WHERE status = 'booked' AND package_purchase_id IN (SELECT unnest(ARRAY[k2, k4]) FROM k))
  AND (SELECT (on_date, start_time) = ((SELECT on_date FROM s2b), (SELECT start_time FROM s2b)) FROM public.package_sessions WHERE id = (SELECT id FROM s2))
  AND (SELECT count(*) = 3 AND bool_and(counsellor_id = (SELECT cb FROM t)) FROM public.package_sessions WHERE status = 'done' AND package_purchase_id IN (SELECT unnest(ARRAY[k1, k2, k3]) FROM k))
  AND (SELECT cardinality(session_ids) = 2 FROM public.counsellor_client_moves WHERE from_counsellor_id = (SELECT cb FROM t))
  AND (SELECT count(*) = 4 FROM public.client_counsellors WHERE counsellor_id = (SELECT cc FROM t) AND ended_at IS NULL
       AND client_id IN ('5eed0000-0000-4000-8000-0000000f00c1', '5eed0000-0000-4000-8000-0000000f00c2', '5eed0000-0000-4000-8000-0000000f00c3', '5eed0000-0000-4000-8000-0000000f00c4'))
  AND NOT EXISTS (SELECT 1 FROM public.client_counsellors WHERE counsellor_id = (SELECT cb FROM t) AND ended_at IS NULL);
UPDATE public.profiles SET is_active = false WHERE id = (SELECT cb FROM t);
SELECT 'the old counsellor, now without clients or upcoming sessions, was made inactive', (SELECT NOT is_active FROM public.profiles WHERE id = (SELECT cb FROM t));

-- 11. Nothing else was touched --------------------------------------------------------------------------------------
SELECT 'the report presentations of these clients are as they were (4, done)',
  (SELECT count(*) = 4 AND bool_and(status = 'booked' AND done_at IS NOT NULL) FROM public.presentation_bookings WHERE purchase_id IN (SELECT unnest(ARRAY[p1, p2, p3, p4]) FROM p));

ROLLBACK;
