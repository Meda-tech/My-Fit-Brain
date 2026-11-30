-- STAGING ONLY. End-to-end test of the CRM sessions phase (steps 1–4, and Session feedback): from "package started" to
-- "all 8 sessions completed · feedback received", one journey per starting amount (₹10,000 · ₹20,000 · ₹30,000 · ₹31,500, and one who pays more early),
-- with the exact sequence of CRM calls; then the booking rules through the real booking functions (the gap, the
-- same-week reschedule, the Reminder call's times, a Sunday with custom slots), the CRM dashboard, and what a CRM can
-- never see.
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-e2e-crm-sessions.sql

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
       '5eed0000-0000-4000-8000-00000da0c001'::uuid AS crm_a,
       '5eed0000-0000-4000-8000-00000da0c002'::uuid AS crm_b,
       '5eed0000-0000-4000-8000-00000da0b001'::uuid AS cb,   -- a new counsellor: every default slot free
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
  v_client uuid := ('5eed0000-0000-4000-8000-00000da000c' || p_n)::uuid;
  v_pay uuid := ('5eed0000-0000-4000-8000-00000da0000' || p_n)::uuid;
  v_ref text := 'offline_da' || p_n;
  v_purchase uuid;
BEGIN
  INSERT INTO public.clients (id, phone, full_name, gender, age, marital_status)
  VALUES (v_client, '+91999990013' || p_n, 'Journey Test ' || p_n, 'Female', 30, 'Single');
  INSERT INTO public.payments (id, phone, test_code, provider, amount_paise, status, provider_order_id, provider_payment_id, paid_at, method, reference, recorded_by, proof_file_id, proof_url, client_id, claimed_at)
  SELECT v_pay, '+91999990013' || p_n, 'IA', 'offline', 350000, 'paid', v_ref, v_ref, now(), 'upi', 'UPI-E2E-' || p_n, admin,
         'fake-proof-da' || p_n, 'https://drive.example/fake-proof-da' || p_n, v_client, now() FROM t;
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

-- A manual package payment by p_by; returns the Package purchase.
CREATE FUNCTION pg_temp.pay(p_purchase uuid, p_by uuid, p_paise int) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.package_payment_add(gen_random_uuid(), p_purchase, p_by, p_paise, 'upi', 'UTR-E2E-' || left(gen_random_uuid()::text, 8), null, now(),
                                     'fake-proof-e2e', 'https://drive.example/fake-proof-e2e', now() + interval '1 hour');
  RETURN (SELECT id FROM public.purchases WHERE parent_purchase_id = p_purchase AND kind = 'package');
END;
$$;

-- The whole journey of one started package, as the team lives it. Before each session it reads the ONE open CRM call
-- (Welcome, Session booking or Instalment); on an Instalment call the CRM adds the payment (the amount needed, or the
-- amount in p_pays for that session); the session is booked (weekly, on past Saturdays, so each can be marked done);
-- its Reminder call is read; the session is marked done with notes. Returns the sequence of calls it met. It stops
-- with an error when anything is not as the rules say.
CREATE FUNCTION pg_temp.journey(p_purchase uuid, p_slot int, p_pays jsonb DEFAULT '{}') RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_package uuid := (SELECT id FROM public.purchases WHERE parent_purchase_id = p_purchase AND kind = 'package');
  v_total integer := (SELECT amount_paise FROM public.purchases WHERE id = v_package);
  v_sat date := (SELECT today - ((extract(isodow FROM today)::int + 1) % 7) FROM t);   -- the last Saturday
  v_start time := time '05:00' + make_interval(mins => 30 * p_slot);
  v_seq text[] := '{}';
  c public.calls;
  v_needed integer;
  v_reason text;
  v_session uuid;
BEGIN
  FOR n IN 1..8 LOOP
    IF (SELECT count(*) FROM public.calls WHERE purchase_id = v_package AND status = 'open') <> 1 THEN
      RAISE EXCEPTION 'Before Session %: expected exactly one open call', n;
    END IF;
    SELECT * INTO c FROM public.calls WHERE purchase_id = v_package AND status = 'open';
    IF c.session_no <> n OR c.due_at <> public.add_working_hours(c.created_at, 2) THEN
      RAISE EXCEPTION 'Before Session %: the call % is not about this session, or not due 2 working hours after it was made', n, c.kind;
    END IF;
    IF c.kind LIKE 'instalment\_%' THEN
      v_needed := public.package_session_required(n, v_total) - public.package_paid_paise(v_package);
      v_reason := (SELECT reason FROM public.package_session_blocked(v_package));
      IF v_needed <= 0 OR v_reason IS DISTINCT FROM public.rupees_text(v_needed) || ' needed to unlock Session ' || n || '.'
         OR NOT EXISTS (SELECT 1 FROM public.call_logs l WHERE l.call_id = c.id AND l.note = public.rupees_text(v_needed) || ' needed for Session ' || n) THEN
        RAISE EXCEPTION 'Session %: the Instalment call does not match the amount needed (%)', n, v_reason;
      END IF;
      v_seq := v_seq || (c.kind || ':' || (v_needed / 100));
      -- The CRM adds the package payment in the same call.
      PERFORM pg_temp.pay(p_purchase, (SELECT crm_a FROM t), coalesce((p_pays->>n::text)::int * 100, v_needed));
    ELSE
      v_seq := v_seq || c.kind;
    END IF;
    IF (SELECT reason FROM public.package_session_blocked(v_package)) IS NOT NULL THEN
      RAISE EXCEPTION 'Session % should be bookable now', n;
    END IF;
    IF n > 1 THEN
      -- Booking waits for the feedback of the session before; the CRM takes it in this call (Talked to client).
      IF (SELECT public.package_session_options(v_package, NULL, (SELECT crm_a FROM t))->>'blocked') IS DISTINCT FROM 'Save the Session ' || (n - 1) || ' feedback first.' THEN
        RAISE EXCEPTION 'Session %: Book session should first ask for the Session % feedback', n, n - 1;
      END IF;
      PERFORM public.call_mark_with_feedback(c.id, (SELECT crm_a FROM t), 'talked', NULL, NULL, public.add_working_hours(now(), 2), 4,
                                             'Feedback of session ' || (n - 1) || ', as the client said it.');
      IF (SELECT public.package_session_options(v_package, NULL, (SELECT crm_a FROM t))->>'blocked') IS NOT NULL THEN
        RAISE EXCEPTION 'Session % should be bookable after the feedback', n;
      END IF;
    END IF;

    INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_by, booked_by_name)
    SELECT v_package, n, cb, v_sat - 7 * (8 - n), v_start, v_start + interval '30 minutes', crm_a, 'Test CRM A' FROM t
    RETURNING id INTO v_session;
    IF (SELECT status || '/' || outcome FROM public.calls WHERE id = c.id) IS DISTINCT FROM 'closed/session_booked' THEN
      RAISE EXCEPTION 'Session % booked: the call % did not close as session booked', n, c.kind;
    END IF;
    IF (SELECT count(*) FROM public.calls WHERE purchase_id = v_package AND status = 'open') <> 1 THEN
      RAISE EXCEPTION 'Session % booked: expected exactly one open call (its Reminder call)', n;
    END IF;
    v_seq := v_seq || (SELECT kind FROM public.calls WHERE purchase_id = v_package AND status = 'open');

    PERFORM public.package_session_mark_done(v_session, 'Notes of session ' || n, (SELECT admin FROM t));
    IF (SELECT status || '/' || outcome FROM public.calls WHERE purchase_id = v_package AND kind = 'reminder_' || n) IS DISTINCT FROM 'closed/session_done' THEN
      RAISE EXCEPTION 'Session % done: its Reminder call did not close', n;
    END IF;
  END LOOP;

  -- After the last session: the Final feedback call, closed by Talked to client with the Session 8 feedback.
  IF (SELECT count(*) FROM public.calls WHERE purchase_id = v_package AND status = 'open') <> 1 THEN
    RAISE EXCEPTION 'After Session 8: expected exactly one open call (the Final feedback call)';
  END IF;
  SELECT * INTO c FROM public.calls WHERE purchase_id = v_package AND status = 'open';
  IF c.kind <> 'final_feedback' OR c.session_no <> 8 OR c.due_at <> public.add_working_hours(c.created_at, 2) THEN
    RAISE EXCEPTION 'After Session 8: the open call is %, not the Final feedback call due 2 working hours later', c.kind;
  END IF;
  v_seq := v_seq || c.kind;
  PERFORM public.call_mark_with_feedback(c.id, (SELECT crm_a FROM t), 'talked', NULL, NULL, NULL, 5, 'Feedback of session 8, as the client said it.');
  IF (SELECT status || '/' || outcome FROM public.calls WHERE id = c.id) IS DISTINCT FROM 'closed/feedback_received' THEN
    RAISE EXCEPTION 'The Final feedback call did not close with the feedback';
  END IF;
  RETURN array_to_string(v_seq, ' > ');
END;
$$;

CREATE FUNCTION pg_temp.call_of(p_package uuid, p_kind text) RETURNS public.calls LANGUAGE sql AS $$
  SELECT c FROM public.calls c WHERE c.purchase_id = p_package AND c.kind = p_kind;
$$;
CREATE FUNCTION pg_temp.ist(p_date date, p_time time) RETURNS timestamptz LANGUAGE sql AS $$
  SELECT (p_date + p_time) AT TIME ZONE 'Asia/Kolkata';
$$;

-- Staff for this test (rolled back): CRM A gets every package below; CRM B none.
ALTER TABLE public.profiles DISABLE TRIGGER profiles_keep_crm_clients;
UPDATE public.profiles SET is_active = false WHERE role = 'crm';
ALTER TABLE public.profiles ENABLE TRIGGER profiles_keep_crm_clients;
INSERT INTO auth.users (id, aud, role, email) VALUES
  ('5eed0000-0000-4000-8000-00000da0d001', 'authenticated', 'authenticated', 'crm-e2e-a@example.com'),
  ('5eed0000-0000-4000-8000-00000da0d002', 'authenticated', 'authenticated', 'crm-e2e-b@example.com');
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT crm_a, '5eed0000-0000-4000-8000-00000da0d001'::uuid, 'crm-e2e-a@example.com', 'Test CRM A', 'crm', true FROM t;

SELECT 'settings as agreed: start ₹10,000; ₹10,000 / 1 · ₹15,000 / 2 · ₹25,000 / 3 · ₹31,500 / 4; the package has 8 sessions',
  (SELECT start_paise = 1000000 AND sessions = 8
          AND milestones = '[{"session":1,"paid_paise":1000000},{"session":2,"paid_paise":1500000},{"session":3,"paid_paise":2500000},{"session":4,"paid_paise":3150000}]'::jsonb
   FROM public.packages WHERE is_active);

-- Nine clients at the package stage. 1–5: the journeys. 6–9: the booking rules.
CREATE TEMP TABLE p ON COMMIT DROP AS SELECT n, pg_temp.make_purchase(n) AS purchase FROM generate_series(1, 9) n;
-- The sales coordinator's side: the package starts with these amounts (collected by a super admin here).
CREATE TEMP TABLE k ON COMMIT DROP AS
SELECT p.n, p.purchase, pg_temp.pay(p.purchase, (SELECT admin FROM t), a.rupees * 100) AS package
FROM p JOIN (VALUES (1, 10000), (2, 20000), (3, 30000), (4, 31500), (5, 10000), (6, 31500), (7, 10000), (8, 10000), (9, 10000)) a(n, rupees) ON a.n = p.n;
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT crm_b, '5eed0000-0000-4000-8000-00000da0d002'::uuid, 'crm-e2e-b@example.com', 'Test CRM B', 'crm', true FROM t;
INSERT INTO public.profiles (id, email, full_name, role, is_active)
SELECT cb, 'counsellor-e2e-b@example.com', 'Zz Test Counsellor B', 'counsellor', true FROM t;

SELECT 'package started (paid ₹10,000 or more): the client has a CRM, and the Welcome call is open, due 2 working hours later',
  (SELECT count(*) = 9 AND bool_and(crm_id = (SELECT crm_a FROM t)) FROM public.purchases WHERE id IN (SELECT package FROM k))
  AND (SELECT count(*) = 9 AND bool_and(status = 'open' AND due_at = public.add_working_hours(created_at, 2)) FROM public.calls WHERE kind = 'welcome' AND purchase_id IN (SELECT package FROM k));

-- 1. The four journeys, and one who pays more early ------------------------------------------------------------
SELECT 'A · paid ₹10,000: Welcome → Session 1 → Instalment ₹5,000 → Session 2 → Instalment ₹10,000 → Session 3 → Instalment ₹6,500 → Session 4 → Session booking calls for 5–8',
  pg_temp.journey((SELECT purchase FROM k WHERE n = 1), 1)
  = 'welcome > reminder_1 > instalment_2:5000 > reminder_2 > instalment_3:10000 > reminder_3 > instalment_4:6500 > reminder_4 > '
 || 'session_booking_5 > reminder_5 > session_booking_6 > reminder_6 > session_booking_7 > reminder_7 > session_booking_8 > reminder_8 > final_feedback';
SELECT 'B · paid ₹20,000: Session booking call for Session 2, then Instalment ₹5,000 (Session 3) and ₹6,500 (Session 4)',
  pg_temp.journey((SELECT purchase FROM k WHERE n = 2), 2)
  = 'welcome > reminder_1 > session_booking_2 > reminder_2 > instalment_3:5000 > reminder_3 > instalment_4:6500 > reminder_4 > '
 || 'session_booking_5 > reminder_5 > session_booking_6 > reminder_6 > session_booking_7 > reminder_7 > session_booking_8 > reminder_8 > final_feedback';
SELECT 'C · paid ₹30,000: Session booking calls for Sessions 2 and 3, one Instalment call (₹1,500, Session 4)',
  pg_temp.journey((SELECT purchase FROM k WHERE n = 3), 3)
  = 'welcome > reminder_1 > session_booking_2 > reminder_2 > session_booking_3 > reminder_3 > instalment_4:1500 > reminder_4 > '
 || 'session_booking_5 > reminder_5 > session_booking_6 > reminder_6 > session_booking_7 > reminder_7 > session_booking_8 > reminder_8 > final_feedback';
SELECT 'D · paid ₹31,500 (full): Session booking calls only, no Instalment call',
  pg_temp.journey((SELECT purchase FROM k WHERE n = 4), 4)
  = 'welcome > reminder_1 > session_booking_2 > reminder_2 > session_booking_3 > reminder_3 > session_booking_4 > reminder_4 > '
 || 'session_booking_5 > reminder_5 > session_booking_6 > reminder_6 > session_booking_7 > reminder_7 > session_booking_8 > reminder_8 > final_feedback';
SELECT 'paid ₹10,000, then ₹15,000 in the first Instalment call (₹25,000 in total): Session 3 gets a Session booking call, not an Instalment call',
  pg_temp.journey((SELECT purchase FROM k WHERE n = 5), 5, '{"2": 15000}')
  = 'welcome > reminder_1 > instalment_2:5000 > reminder_2 > session_booking_3 > reminder_3 > instalment_4:6500 > reminder_4 > '
 || 'session_booking_5 > reminder_5 > session_booking_6 > reminder_6 > session_booking_7 > reminder_7 > session_booking_8 > reminder_8 > final_feedback';

SELECT 'at the end of every journey: 8 sessions done, 8 session notes, 8 feedbacks, 17 calls all closed, paid in full, "All 8 sessions are completed."',
  (SELECT bool_and(
            (SELECT count(*) = 8 AND bool_and(status = 'done') FROM public.package_sessions s WHERE s.package_purchase_id = k.package)
            AND (SELECT count(*) = 8 FROM public.session_notes sn WHERE sn.package_purchase_id = k.package)
            AND (SELECT count(*) = 8 FROM public.session_feedback sf WHERE sf.package_purchase_id = k.package)
            AND (SELECT count(*) = 17 AND bool_and(status = 'closed') FROM public.calls c WHERE c.purchase_id = k.package)
            AND public.package_paid_paise(k.package) = 3150000
            AND (SELECT reason = 'All 8 sessions are completed.' FROM public.package_session_blocked(k.package)))
   FROM k WHERE n <= 5);
SELECT 'no "Not interested" was ever possible, and no coordinator call was made on a package',
  NOT EXISTS (SELECT 1 FROM public.calls c WHERE c.purchase_id IN (SELECT package FROM k) AND (c.outcome = 'not_interested' OR c.kind IN ('payment', 'assessment', 'booking', 'package', 'pending_payment')));

-- 2. The gap rule and the same-week reschedule, through the real booking functions -------------------------------
CREATE TEMP TABLE g ON COMMIT DROP AS SELECT package FROM k WHERE n = 6;
INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_by, booked_by_name)
SELECT (SELECT package FROM g), 1, cb, monday + 5, '04:00', '04:30', crm_a, 'Test CRM A' FROM t;
SELECT public.package_session_mark_done((SELECT id FROM public.package_sessions WHERE package_purchase_id = (SELECT package FROM g)), 'Session on Saturday.', (SELECT admin FROM t))::text = '' AS saturday_session_done;
SELECT public.session_feedback_save((SELECT id FROM public.package_sessions WHERE package_purchase_id = (SELECT package FROM g)), 4, 'Feedback on the Saturday session, long enough.', (SELECT crm_a FROM t))::text = '' AS saturday_feedback_saved;
SELECT 'Session on Saturday: next Monday is refused ("Needs 4 days after Saturday''s session."), also Tuesday and Wednesday',
  (SELECT bool_and(pg_temp.fails_with(format('SELECT public.package_session_book(%L, %L, %L, ''10:00'', %L)', (SELECT package FROM g), cb, monday + d, crm_a),
                                      'Needs 4 days after Saturday''s session.'))
   FROM t, unnest(ARRAY[7, 8, 9]) d);
CREATE TEMP TABLE g2 ON COMMIT DROP AS
SELECT public.package_session_book((SELECT package FROM g), cb, monday + 10, '10:00', crm_a) AS id FROM t;
SELECT 'next Thursday is allowed: Session 2 booked by the CRM; its Reminder call shows Wednesday 4:00 pm, due 6:00 pm',
  (SELECT on_date = (SELECT monday + 10 FROM t) AND status = 'booked' FROM public.package_sessions WHERE id = (SELECT id FROM g2))
  AND (SELECT c.created_at = pg_temp.ist((SELECT monday + 9 FROM t), '16:00') AND c.due_at = pg_temp.ist((SELECT monday + 9 FROM t), '18:00')
       FROM pg_temp.call_of((SELECT package FROM g), 'reminder_2') c);
SELECT 'reschedule: refused to the week after, and to a day inside the gap of the same week',
  pg_temp.fails_with(format('SELECT public.package_session_move(%L, %L, %L, ''10:00'', %L)', (SELECT id FROM g2), (SELECT cb FROM t), (SELECT monday + 14 FROM t), (SELECT crm_a FROM t)),
                     'A session can be moved only inside its own week (%')
  AND pg_temp.fails_with(format('SELECT public.package_session_move(%L, %L, %L, ''10:00'', %L)', (SELECT id FROM g2), (SELECT cb FROM t), (SELECT monday + 8 FROM t), (SELECT crm_a FROM t)),
                         'Needs 4 days after Saturday''s session.');
SELECT public.package_session_move((SELECT id FROM g2), (SELECT cb FROM t), (SELECT monday + 11 FROM t), '14:00', (SELECT crm_a FROM t))::text = '' AS moved_to_friday;
SELECT 'rescheduled inside the same week (Thursday 10:00 am → Friday 2:00 pm): the history keeps from, to, who; the Reminder call moves to Friday 9:00 am, due 11:00 am',
  (SELECT on_date = (SELECT monday + 11 FROM t) AND start_time = '14:00' FROM public.package_sessions WHERE id = (SELECT id FROM g2))
  AND (SELECT count(*) = 1 AND bool_and(from_date = (SELECT monday + 10 FROM t) AND from_start = '10:00' AND to_date = (SELECT monday + 11 FROM t) AND to_start = '14:00' AND moved_by_name = 'Test CRM A')
       FROM public.package_session_moves WHERE session_id = (SELECT id FROM g2))
  AND (SELECT c.status = 'open' AND c.created_at = pg_temp.ist((SELECT monday + 11 FROM t), '09:00') AND c.due_at = pg_temp.ist((SELECT monday + 11 FROM t), '11:00')
       FROM pg_temp.call_of((SELECT package FROM g), 'reminder_2') c)
  AND (SELECT state = 'free' FROM public.counsellor_slots((SELECT cb FROM t), (SELECT monday + 10 FROM t), (SELECT monday + 10 FROM t)) WHERE start_time = '10:00');

-- 3. The Reminder call's times, on real bookings ---------------------------------------------------------------------
SELECT public.package_session_book((SELECT package FROM k WHERE n = 7), cb, monday + 8, '10:00', crm_a) IS NOT NULL AS booked_tuesday_10am FROM t;
SELECT 'Tuesday 10:00 am session → Reminder call Monday 4:00 pm, due 6:00 pm; the Welcome call closed when Session 1 was booked',
  (SELECT c.status = 'open' AND c.created_at = pg_temp.ist((SELECT monday + 7 FROM t), '16:00') AND c.due_at = pg_temp.ist((SELECT monday + 7 FROM t), '18:00')
   FROM pg_temp.call_of((SELECT package FROM k WHERE n = 7), 'reminder_1') c)
  AND (SELECT c.status = 'closed' AND c.outcome = 'session_booked' FROM pg_temp.call_of((SELECT package FROM k WHERE n = 7), 'welcome') c);
SELECT public.package_session_book((SELECT package FROM k WHERE n = 8), cb, monday + 8, '14:00', crm_a) IS NOT NULL AS booked_tuesday_2pm FROM t;
SELECT 'Tuesday 2:00 pm session → Reminder call Tuesday 9:00 am, due 11:00 am',
  (SELECT c.created_at = pg_temp.ist((SELECT monday + 8 FROM t), '09:00') AND c.due_at = pg_temp.ist((SELECT monday + 8 FROM t), '11:00')
   FROM pg_temp.call_of((SELECT package FROM k WHERE n = 8), 'reminder_1') c);

-- 4. Sunday: only with custom slots ---------------------------------------------------------------------------------
SELECT 'a Sunday without custom slots cannot be booked',
  pg_temp.fails_with(format('SELECT public.package_session_book(%L, %L, %L, ''10:00'', %L)', (SELECT package FROM k WHERE n = 9), (SELECT cb FROM t), (SELECT monday + 13 FROM t), (SELECT crm_a FROM t)),
                     'This slot is no longer free. Pick another.');
SELECT public.availability_add((SELECT cb FROM t), 'custom', (SELECT monday + 13 FROM t), '10:00', '11:00', NULL, (SELECT admin FROM t)) IS NOT NULL AS admin_added_sunday_slots;
SELECT public.package_session_book((SELECT package FROM k WHERE n = 9), cb, monday + 13, '10:00', crm_a) IS NOT NULL AS booked_sunday FROM t;
SELECT 'Sunday custom-slot session: booked, the slot is Booked for everyone; Reminder call Saturday 4:00 pm, due 6:00 pm',
  (SELECT state = 'booked' FROM public.counsellor_slots((SELECT cb FROM t), (SELECT monday + 13 FROM t), (SELECT monday + 13 FROM t)) WHERE start_time = '10:00')
  AND (SELECT c.created_at = pg_temp.ist((SELECT monday + 12 FROM t), '16:00') AND c.due_at = pg_temp.ist((SELECT monday + 12 FROM t), '18:00')
       FROM pg_temp.call_of((SELECT package FROM k WHERE n = 9), 'reminder_1') c);
SELECT 'the counsellor has access to each client booked with them',
  (SELECT count(DISTINCT client_id) = 9 FROM public.client_counsellors WHERE counsellor_id = (SELECT cb FROM t) AND ended_at IS NULL AND session_id IS NOT NULL);

-- 5. The CRM dashboard, and what a CRM can never see -------------------------------------------------------------------
GRANT SELECT ON t, k, g TO authenticated;
SELECT 'as CRM A', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-00000da0d001', 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'dashboard: a finished package shows 8/8, nothing booked, no open call, fully paid',
  (SELECT d.sessions_done = 8 AND d.sessions = 8 AND d.next_session_no IS NULL AND d.call_kind IS NULL AND c.remaining_paise = 0 AND c.next_paid_paise IS NULL
   FROM public.crm_package_progress() d JOIN public.crm_packages() c ON c.id = d.package_id WHERE d.package_id = (SELECT package FROM k WHERE n = 1));
SELECT 'dashboard: 1/8 with Session 2 booked on Friday 2:00 pm and its Reminder call; 0/8 with Session 1 on Tuesday 10:00 am, next milestone ₹15,000 before session 2',
  (SELECT d.sessions_done = 1 AND d.next_session_no = 2 AND d.next_on_date = (SELECT monday + 11 FROM t) AND d.next_start_time = '14:00' AND d.call_kind = 'reminder' AND d.call_session_no = 2
   FROM public.crm_package_progress() d WHERE d.package_id = (SELECT package FROM g))
  AND (SELECT d.sessions_done = 0 AND d.next_session_no = 1 AND d.next_on_date = (SELECT monday + 8 FROM t) AND d.next_start_time = '10:00'
              AND d.call_kind = 'reminder' AND d.call_shows_at = (((SELECT monday + 7 FROM t) + time '16:00') AT TIME ZONE 'Asia/Kolkata')
              AND c.next_session = 2 AND c.next_paid_paise = 1500000
       FROM public.crm_package_progress() d JOIN public.crm_packages() c ON c.id = d.package_id WHERE d.package_id = (SELECT package FROM k WHERE n = 7));
SELECT 'the CRM sees their 9 packages and their sessions and calls, but NO session notes, no reports, no answers, no assessments, no client records, no My sessions',
  (SELECT count(*) = 9 FROM public.crm_package_progress() WHERE package_id IN (SELECT package FROM k))
  AND (SELECT count(*) > 40 FROM public.package_sessions) AND (SELECT count(*) > 80 FROM public.calls)
  AND (SELECT count(*) = 0 FROM public.session_notes) AND (SELECT count(*) = 41 FROM public.session_feedback)
  AND (SELECT count(*) = 0 FROM public.attempt_results) AND (SELECT count(*) = 0 FROM public.attempt_answers) AND (SELECT count(*) = 0 FROM public.attempt_details)
  AND (SELECT count(*) = 0 FROM public.attempt_conclusions) AND (SELECT count(*) = 0 FROM public.attempt_alerts) AND (SELECT count(*) = 0 FROM public.attempts)
  AND (SELECT count(*) = 0 FROM public.clients) AND (SELECT count(*) = 0 FROM public.my_sessions());
SELECT 'as CRM B', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-00000da0d002', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'another CRM sees none of it',
  (SELECT count(*) = 0 FROM public.crm_package_progress()) AND (SELECT count(*) = 0 FROM public.crm_tasks()) AND (SELECT count(*) = 0 FROM public.package_sessions)
  AND (SELECT count(*) = 0 FROM public.calls) AND (SELECT count(*) = 0 FROM public.session_notes) AND (SELECT count(*) = 0 FROM public.session_feedback);
RESET ROLE;
SELECT 'back to the server role', set_config('request.jwt.claims', '', true) IS NOT NULL;

ROLLBACK;
