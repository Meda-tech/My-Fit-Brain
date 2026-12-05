-- STAGING ONLY. Behaviour test for custom payment plans (migration 20261205100000_package_plans.sql): who may make
-- one, the rules of the instalments, the start amount and the handover to CRM, the sessions a plan locks, the CRM calls
-- that follow it, changing a plan and going back to the standard plan, and who can read a plan.
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-test-package-plans.sql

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
       (SELECT id FROM public.profiles WHERE email = 'counsellor@example.com') AS counsellor,
       '5eed0000-0000-4000-8000-00000b1ac001'::uuid AS crm_a,
       '5eed0000-0000-4000-8000-00000b1ac002'::uuid AS crm_b,
       '5eed0000-0000-4000-8000-00000b1ab001'::uuid AS cb,   -- a new counsellor: every default slot free
       (now() AT TIME ZONE 'Asia/Kolkata')::date AS today;

CREATE FUNCTION pg_temp.fails_with(p_sql text, p_message text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE WARNING 'no error (wanted: %)', p_message;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM <> p_message THEN RAISE WARNING 'got: % (wanted: %)', SQLERRM, p_message; END IF;
  RETURN SQLERRM = p_message;
END;
$$;

-- A client with a paid, completed assessment purchase; the report presentation is marked done unless p_done is false.
CREATE FUNCTION pg_temp.make_purchase(p_n int, p_done boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_client uuid := ('5eed0000-0000-4000-8000-00000b1a00c' || p_n)::uuid;
  v_pay uuid := ('5eed0000-0000-4000-8000-00000b1a000' || p_n)::uuid;
  v_ref text := 'offline_b1a' || p_n;
  v_purchase uuid;
BEGIN
  INSERT INTO public.clients (id, phone, full_name, gender, age, marital_status)
  VALUES (v_client, '+91999990017' || p_n, 'Plan Test ' || p_n, 'Female', 30, 'Single');
  INSERT INTO public.payments (id, phone, test_code, provider, amount_paise, status, provider_order_id, provider_payment_id, paid_at, method, reference, recorded_by, proof_file_id, proof_url, client_id, claimed_at)
  SELECT v_pay, '+91999990017' || p_n, 'IA', 'offline', 350000, 'paid', v_ref, v_ref, now(), 'upi', 'UPI-PLAN-' || p_n, admin,
         'fake-proof-b1a' || p_n, 'https://drive.example/fake-proof-b1a' || p_n, v_client, now() FROM t;
  PERFORM public.create_paid_attempt(v_client, 'IA', (SELECT id FROM public.questionnaire_versions WHERE questionnaire_code = 'IA' AND status = 'live'), v_ref, now(), 'en');
  UPDATE public.payments SET attempt_id = (SELECT id FROM public.attempts WHERE payment_ref = v_ref) WHERE id = v_pay;
  UPDATE public.attempts SET status = 'in_progress', consent_at = now(), started_at = now() WHERE payment_ref = v_ref;
  UPDATE public.attempts SET status = 'completed', completed_at = now() WHERE payment_ref = v_ref;
  SELECT purchase_id INTO v_purchase FROM public.purchase_payments WHERE payment_id = v_pay;
  IF p_done THEN
    PERFORM public.presentation_book(v_purchase, f.counsellor_id, f.on_date, f.start_time, (SELECT admin FROM t))
    FROM (SELECT * FROM public.free_presentation_slots(current_date, current_date + 29) ORDER BY on_date, start_time LIMIT 1) f;
    PERFORM public.presentation_mark_done((SELECT id FROM public.presentation_bookings WHERE purchase_id = v_purchase AND status = 'booked'), (SELECT admin FROM t));
  END IF;
  RETURN v_purchase;
END;
$$;

-- A manual package payment by p_by (a follow-up in 1 hour, used only below the start amount); returns the Package
-- purchase, when there is one.
CREATE FUNCTION pg_temp.pay(p_purchase uuid, p_by uuid, p_paise int) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.package_payment_add(gen_random_uuid(), p_purchase, p_by, p_paise, 'upi', 'UTR-PLAN-' || left(gen_random_uuid()::text, 8), null, now(),
                                     'fake-proof-plan', 'https://drive.example/fake-proof-plan', now() + interval '1 hour');
  RETURN (SELECT id FROM public.purchases WHERE parent_purchase_id = p_purchase AND kind = 'package');
END;
$$;
CREATE FUNCTION pg_temp.pay_sql(p_purchase uuid, p_by uuid, p_rupees int) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.package_payment_add(gen_random_uuid(), %L, %L, %s, ''upi'', ''UTR-X'', null, now(), ''f'', ''https://drive.example/f'', now() + interval ''1 hour'')',
                p_purchase, p_by, p_rupees * 100);
$$;
-- [[session, rupees], …] → the instalments as the app sends them.
CREATE FUNCTION pg_temp.plan(VARIADIC p int[]) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(jsonb_build_object('session', p[i], 'amount_paise', p[i + 1] * 100) ORDER BY i)
  FROM generate_series(1, array_length(p, 1), 2) i;
$$;
CREATE FUNCTION pg_temp.save_sql(p_purchase uuid, p_by uuid, p_instalments jsonb, p_reason text DEFAULT 'Agreed with the client') RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.package_plan_save(%L, %L::jsonb, %L, %L)', p_purchase, p_instalments, p_reason, p_by);
$$;

-- The whole journey of one started package: before each session it reads the ONE open CRM call; on an Instalment call
-- the CRM adds the amount needed by the plan; the session is booked (weekly, on past Saturdays) and marked done.
-- Returns the sequence of calls it met.
CREATE FUNCTION pg_temp.journey(p_purchase uuid, p_slot int) RETURNS text LANGUAGE plpgsql AS $$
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
    IF c.kind LIKE 'instalment\_%' THEN
      v_needed := public.package_session_required(n, v_total, v_package) - public.package_paid_paise(v_package);
      v_reason := (SELECT reason FROM public.package_session_blocked(v_package));
      IF v_needed <= 0 OR v_reason IS DISTINCT FROM public.rupees_text(v_needed) || ' needed to unlock Session ' || n || '.'
         OR NOT EXISTS (SELECT 1 FROM public.call_logs l WHERE l.call_id = c.id AND l.note = public.rupees_text(v_needed) || ' needed for Session ' || n) THEN
        RAISE EXCEPTION 'Session %: the Instalment call does not match the amount needed (%)', n, v_reason;
      END IF;
      v_seq := v_seq || (c.kind || ':' || (v_needed / 100));
      PERFORM pg_temp.pay(p_purchase, (SELECT crm_a FROM t), v_needed);
    ELSE
      v_seq := v_seq || c.kind;
    END IF;
    IF (SELECT reason FROM public.package_session_blocked(v_package)) IS NOT NULL THEN
      RAISE EXCEPTION 'Session % should be bookable now (%)', n, (SELECT reason FROM public.package_session_blocked(v_package));
    END IF;
    INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_by, booked_by_name)
    SELECT v_package, n, cb, v_sat - 7 * (8 - n), v_start, v_start + interval '30 minutes', crm_a, 'Test CRM A' FROM t
    RETURNING id INTO v_session;
    v_seq := v_seq || (SELECT kind FROM public.calls WHERE purchase_id = v_package AND status = 'open');
    PERFORM public.package_session_mark_done(v_session, 'Notes of session ' || n, (SELECT admin FROM t));
  END LOOP;
  RETURN array_to_string(v_seq, ' > ');
END;
$$;

-- Staff for this test (rolled back): CRM A gets every package below; CRM B none.
ALTER TABLE public.profiles DISABLE TRIGGER profiles_keep_crm_clients;
UPDATE public.profiles SET is_active = false WHERE role = 'crm';
ALTER TABLE public.profiles ENABLE TRIGGER profiles_keep_crm_clients;
INSERT INTO auth.users (id, aud, role, email) VALUES
  ('5eed0000-0000-4000-8000-00000b1ad001', 'authenticated', 'authenticated', 'crm-plan-a@example.com'),
  ('5eed0000-0000-4000-8000-00000b1ad002', 'authenticated', 'authenticated', 'crm-plan-b@example.com');
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT crm_a, '5eed0000-0000-4000-8000-00000b1ad001'::uuid, 'crm-plan-a@example.com', 'Test CRM A', 'crm', true FROM t;
INSERT INTO public.profiles (id, email, full_name, role, is_active)
SELECT cb, 'counsellor-plan-b@example.com', 'Zz Test Counsellor B', 'counsellor', true FROM t;

-- Eight clients at the package stage (1–8) and one whose presentation is not done yet (9).
CREATE TEMP TABLE p ON COMMIT DROP AS SELECT n, pg_temp.make_purchase(n, n <> 9) AS purchase FROM generate_series(1, 9) n;
CREATE FUNCTION pg_temp.pu(p_n int) RETURNS uuid LANGUAGE sql AS $$ SELECT purchase FROM p WHERE n = p_n; $$;
CREATE FUNCTION pg_temp.pkg(p_n int) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM public.purchases WHERE parent_purchase_id = pg_temp.pu(p_n) AND kind = 'package';
$$;
CREATE FUNCTION pg_temp.co(p_n int) RETURNS uuid LANGUAGE sql AS $$ SELECT coordinator_id FROM public.purchases WHERE id = pg_temp.pu(p_n); $$;

-- 1. No custom plan: everything answers as before ---------------------------------------------------------------
SELECT 'settings as agreed: start ₹10,000; ₹10,000 / 1 · ₹15,000 / 2 · ₹25,000 / 3 · ₹31,500 / 4',
  (SELECT start_paise = 1000000 AND first_min_paise = 100000
          AND milestones = '[{"session":1,"paid_paise":1000000},{"session":2,"paid_paise":1500000},{"session":3,"paid_paise":2500000},{"session":4,"paid_paise":3150000}]'::jsonb
   FROM public.packages WHERE is_active);
SELECT 'no plan: the milestones of a purchase are the ones from Settings, and each session needs what the standard rule says',
  public.package_plan_milestones(pg_temp.pu(1)) = (SELECT milestones FROM public.packages WHERE is_active)
  AND (SELECT bool_and(public.package_session_required(n, 3150000, pg_temp.pu(1)) = public.package_session_required(n, 3150000)) FROM generate_series(1, 9) n)
  AND (SELECT bool_and((SELECT (a.session, a.paid_paise) IS NOT DISTINCT FROM (b.session, b.paid_paise)
                        FROM public.package_next_milestone(x, 3150000, pg_temp.pu(1)) a FULL JOIN public.package_next_milestone(x, 3150000) b ON true))
       FROM unnest(ARRAY[0, 100000, 1000000, 1200000, 2500000, 3000000]) x)
  AND (SELECT start_paise = 1000000 AND first_min_paise = 100000 FROM public.package_balance(pg_temp.pu(1)));

-- 2. Who, when and the rules of the instalments ------------------------------------------------------------------
SELECT 'only super admins: a coordinator, a counsellor and a CRM are refused',
  pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), pg_temp.co(1), pg_temp.plan(1, 15750, 5, 15750)), 'Only super admins can make a payment plan.')
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT counsellor FROM t), pg_temp.plan(1, 15750, 5, 15750)), 'Only super admins can make a payment plan.')
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT crm_a FROM t), pg_temp.plan(1, 15750, 5, 15750)), 'Only super admins can make a payment plan.');
SELECT 'a reason is required (3 to 300 characters)',
  pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), pg_temp.plan(1, 15750, 5, 15750), ' a '), 'Write the reason (3 to 300 characters).')
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), pg_temp.plan(1, 15750, 5, 15750), repeat('x', 301)), 'Write the reason (3 to 300 characters).');
SELECT 'not before the report presentation is done; not for a purchase that does not exist',
  pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(9), (SELECT admin FROM t), pg_temp.plan(1, 15750, 5, 15750)), 'A payment plan can be made after the report presentation is done.')
  AND pg_temp.fails_with(pg_temp.save_sql(gen_random_uuid(), (SELECT admin FROM t), pg_temp.plan(1, 15750, 5, 15750)), 'This purchase was not found.');
SELECT 'the first instalment is before Session 1; sessions go up, 1 to 8; whole rupees; at least one instalment',
  pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), pg_temp.plan(2, 15750, 5, 15750)), 'The first instalment is paid before Session 1.')
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), pg_temp.plan(1, 10000, 5, 10000, 5, 11500)), 'Instalment sessions must go up, from 1 to 8.')
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), pg_temp.plan(1, 10000, 5, 10000, 3, 11500)), 'Instalment sessions must go up, from 1 to 8.')
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), pg_temp.plan(1, 15750, 9, 15750)), 'Instalment sessions must go up, from 1 to 8.')
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), '[{"session":1,"amount_paise":1575050},{"session":5,"amount_paise":1574950}]'), 'Enter each amount in whole rupees.')
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), '[{"session":1,"amount_paise":0},{"session":5,"amount_paise":3150000}]'), 'Enter each amount in whole rupees.')
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), '[{"session":"1","amount_paise":"x"}]'), 'Each instalment needs a session number and an amount in whole rupees.')
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), '[]'), 'Add at least one instalment.');
SELECT 'the instalments must add up to exactly the package amount: less and more are refused (the price never changes)',
  pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), pg_temp.plan(1, 15750, 5, 15000)), 'The instalments add up to ₹30,750. They must add up to the package amount (₹31,500).')
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), pg_temp.plan(1, 15750, 5, 16000)), 'The instalments add up to ₹31,750. They must add up to the package amount (₹31,500).')
  AND NOT EXISTS (SELECT 1 FROM public.package_plans WHERE purchase_id = pg_temp.pu(1));

-- 3. Half before Session 1, half before Session 5 (made before any payment) --------------------------------------
-- (An action and its checks are separate statements: a statement does not see what a function it called has written.)
SELECT 'plan saved: ₹15,750 before Session 1 and ₹15,750 before Session 5',
  public.package_plan_save(pg_temp.pu(1), pg_temp.plan(1, 15750, 5, 15750), '  Client asked for two halves  ', (SELECT admin FROM t)) IS NOT NULL;
SELECT 'the plan is stored with the instalments as typed, the paid-in-total milestones, the start amount, the reason and who made it',
  (SELECT count(*) = 1 AND bool_and(
            instalments = '[{"session":1,"amount_paise":1575000},{"session":5,"amount_paise":1575000}]'::jsonb
            AND milestones = '[{"session":1,"paid_paise":1575000},{"session":5,"paid_paise":3150000}]'::jsonb
            AND start_paise = 1575000 AND total_paise = 3150000 AND reason = 'Client asked for two halves'
            AND created_by = (SELECT admin FROM t) AND created_by_name IS NOT NULL AND ended_at IS NULL)
   FROM public.package_plans WHERE purchase_id = pg_temp.pu(1));
SELECT 'the start amount is now ₹15,750 (first payment still at least ₹1,000); price, advance and sessions are unchanged; the client app offer is still the full ₹31,500',
  (SELECT start_paise = 1575000 AND first_min_paise = 100000 AND total_paise = 3150000 AND price_paise = 3500000 AND advance_paise = 350000
          AND sessions = 8 AND NOT started FROM public.package_balance(pg_temp.pu(1)))
  AND (SELECT amount_paise = 3150000 FROM public.package_offer(pg_temp.pu(1)));
SELECT 'another client (no plan) still has the standard ₹10,000',
  (SELECT start_paise = 1000000 FROM public.package_balance(pg_temp.pu(2)));
SELECT '₹2,000 by the coordinator: no package yet', pg_temp.pay(pg_temp.pu(1), pg_temp.co(1), 200000) IS NULL;
SELECT 'below the start amount, so the Pending payment call opens with "of ₹15,750"',
  (SELECT status = 'open' FROM public.calls WHERE purchase_id = pg_temp.pu(1) AND kind = 'pending_payment')
  AND EXISTS (SELECT 1 FROM public.call_logs l JOIN public.calls c ON c.id = l.call_id
              WHERE c.purchase_id = pg_temp.pu(1) AND c.kind = 'pending_payment' AND l.note = 'Paid ₹2,000 of ₹15,750 · ₹13,750 pending');
SELECT 'the second payment must bring the total to the plan''s start amount',
  pg_temp.fails_with(pg_temp.pay_sql(pg_temp.pu(1), pg_temp.co(1), 8000), 'The second payment must be at least ₹13,750 (₹15,750 in total to start sessions).');
SELECT '₹13,750 more: a Package purchase is made', pg_temp.pay(pg_temp.pu(1), pg_temp.co(1), 1375000) IS NOT NULL;
SELECT 'the package started at ₹15,750 (with CRM A, Welcome call open, Pending payment call closed as Package started)',
  (SELECT status = 'paid' AND amount_paise = 3150000 AND crm_id = (SELECT crm_a FROM t) FROM public.purchases WHERE id = pg_temp.pkg(1))
  AND (SELECT status = 'open' FROM public.calls WHERE purchase_id = pg_temp.pkg(1) AND kind = 'welcome')
  AND (SELECT status = 'closed' AND outcome = 'package_started' FROM public.calls WHERE purchase_id = pg_temp.pu(1) AND kind = 'pending_payment');
SELECT 'sessions 1 to 4 need ₹15,750 in total, sessions 5 to 8 the full ₹31,500; the next milestone is ₹31,500 before Session 5',
  (SELECT array_agg(public.package_session_required(n, 3150000, pg_temp.pkg(1)) ORDER BY n) FROM generate_series(1, 8) n)
  = ARRAY[1575000, 1575000, 1575000, 1575000, 3150000, 3150000, 3150000, 3150000]
  AND (SELECT (session, paid_paise) = (5, 3150000) FROM public.package_next_milestone(1575000, 3150000, pg_temp.pkg(1)));
SELECT 'the whole journey: no payment asked before Sessions 2, 3 and 4; an Instalment call of ₹15,750 before Session 5; nothing after it',
  pg_temp.journey(pg_temp.pu(1), 1)
  = 'welcome > reminder_1 > session_booking_2 > reminder_2 > session_booking_3 > reminder_3 > session_booking_4 > reminder_4 > '
 || 'instalment_5:15750 > reminder_5 > session_booking_6 > reminder_6 > session_booking_7 > reminder_7 > session_booking_8 > reminder_8';
SELECT 'paid in full: no new plan can be made',
  (SELECT remaining_paise = 0 FROM public.package_balance(pg_temp.pu(1)))
  AND pg_temp.fails_with(pg_temp.save_sql(pg_temp.pu(1), (SELECT admin FROM t), pg_temp.plan(1, 31500)), 'This package is already paid in full.');

-- 4. A plan made AFTER the handover to CRM: ₹11,000 paid, the rest in three parts after every two sessions --------
SELECT '₹11,000 on the standard plan: a Package purchase is made', pg_temp.pay(pg_temp.pu(2), pg_temp.co(2), 1100000) IS NOT NULL;
SELECT 'the package started (with CRM); on the standard plan Session 2 would need ₹4,000 more',
  (SELECT started FROM public.package_balance(pg_temp.pu(2)))
  AND public.package_session_required(2, 3150000, pg_temp.pkg(2)) - public.package_paid_paise(pg_temp.pkg(2)) = 400000;
SELECT 'plan saved after the handover: ₹11,000 before Session 1, then ₹6,834 / ₹6,833 / ₹6,833 before Sessions 3, 5 and 7',
  public.package_plan_save(pg_temp.pu(2), pg_temp.plan(1, 11000, 3, 6834, 5, 6833, 7, 6833), 'Rest in three parts after every two sessions', (SELECT admin FROM t)) IS NOT NULL;
SELECT 'its milestones are the amounts paid in total (₹11,000 / ₹17,834 / ₹24,667 / ₹31,500); still one Package purchase',
  (SELECT milestones = '[{"session":1,"paid_paise":1100000},{"session":3,"paid_paise":1783400},{"session":5,"paid_paise":2466700},{"session":7,"paid_paise":3150000}]'::jsonb
   FROM public.package_plans WHERE purchase_id = pg_temp.pu(2) AND ended_at IS NULL)
  AND (SELECT count(*) = 1 FROM public.purchases WHERE parent_purchase_id = pg_temp.pu(2) AND kind = 'package');
SELECT 'the whole journey follows the plan: Instalment calls only before Sessions 3, 5 and 7',
  pg_temp.journey(pg_temp.pu(2), 2)
  = 'welcome > reminder_1 > session_booking_2 > reminder_2 > instalment_3:6834 > reminder_3 > session_booking_4 > reminder_4 > '
 || 'instalment_5:6833 > reminder_5 > session_booking_6 > reminder_6 > instalment_7:6833 > reminder_7 > session_booking_8 > reminder_8';
SELECT 'at the end: paid in full, 8 sessions done, every call closed',
  public.package_paid_paise(pg_temp.pkg(2)) = 3150000
  AND (SELECT count(*) = 8 AND bool_and(status = 'done') FROM public.package_sessions WHERE package_purchase_id = pg_temp.pkg(2))
  AND (SELECT bool_and(status = 'closed') FROM public.calls WHERE purchase_id = pg_temp.pkg(2));

-- 5. A plan whose first instalment is already paid starts the package at once ------------------------------------
SELECT '₹5,000 on the standard plan: no package yet', pg_temp.pay(pg_temp.pu(3), pg_temp.co(3), 500000) IS NULL;
SELECT 'not started, Pending payment call open',
  (SELECT status = 'open' FROM public.calls WHERE purchase_id = pg_temp.pu(3) AND kind = 'pending_payment');
SELECT 'plan saved: ₹5,000 before Session 1 and ₹26,500 before Session 2',
  public.package_plan_save(pg_temp.pu(3), pg_temp.plan(1, 5000, 2, 26500), 'Starts with five thousand', (SELECT admin FROM t)) IS NOT NULL;
SELECT 'the package started when the plan was saved: with CRM A, Pending payment call closed, Welcome call open, Session 1 can be booked, the payment is linked',
  (SELECT status = 'paid' AND crm_id = (SELECT crm_a FROM t) FROM public.purchases WHERE id = pg_temp.pkg(3))
  AND (SELECT status = 'closed' AND outcome = 'package_started' FROM public.calls WHERE purchase_id = pg_temp.pu(3) AND kind = 'pending_payment')
  AND (SELECT status = 'open' FROM public.calls WHERE purchase_id = pg_temp.pkg(3) AND kind = 'welcome')
  AND (SELECT reason IS NULL FROM public.package_session_blocked(pg_temp.pkg(3)))
  AND (SELECT package_purchase_id = pg_temp.pkg(3) FROM public.package_payments WHERE purchase_id = pg_temp.pu(3));

-- 6. A plan changed in the middle: it can unlock the next session or ask for more; sessions already done stay ------
SELECT '₹10,000 on the standard plan: a Package purchase is made', pg_temp.pay(pg_temp.pu(4), pg_temp.co(4), 1000000) IS NOT NULL;
INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_by, booked_by_name)
SELECT pg_temp.pkg(4), 1, cb, today - 14, time '08:00', time '08:30', crm_a, 'Test CRM A' FROM t;
SELECT 'Session 1 marked done',
  public.package_session_mark_done((SELECT id FROM public.package_sessions WHERE package_purchase_id = pg_temp.pkg(4)), 'Notes', (SELECT admin FROM t))::text IS NOT NULL;
SELECT 'standard plan: Instalment call for Session 2, "₹5,000 needed to unlock Session 2."',
  (SELECT status = 'open' FROM public.calls WHERE purchase_id = pg_temp.pkg(4) AND kind = 'instalment_2')
  AND (SELECT reason = '₹5,000 needed to unlock Session 2.' FROM public.package_session_blocked(pg_temp.pkg(4)));
SELECT 'plan saved: ₹10,000 before Session 1 and ₹21,500 before Session 4',
  public.package_plan_save(pg_temp.pu(4), pg_temp.plan(1, 10000, 4, 21500), 'Rest before the fourth session', (SELECT admin FROM t)) IS NOT NULL;
SELECT 'Session 2 can be booked now; the session done stays done; still one open call',
  (SELECT reason IS NULL AND session_no = 2 FROM public.package_session_blocked(pg_temp.pkg(4)))
  AND (SELECT status = 'done' FROM public.package_sessions WHERE package_purchase_id = pg_temp.pkg(4) AND session_no = 1)
  AND (SELECT count(*) = 1 FROM public.calls WHERE purchase_id = pg_temp.pkg(4) AND status = 'open');
SELECT 'plan saved again: ₹10,000 before Session 1, ₹10,000 before Session 2, ₹11,500 before Session 3',
  public.package_plan_save(pg_temp.pu(4), pg_temp.plan(1, 10000, 2, 10000, 3, 11500), 'Changed again', (SELECT admin FROM t)) IS NOT NULL;
SELECT 'a plan may ask for more before the next session: "₹10,000 needed to unlock Session 2."; the package stays started',
  (SELECT reason = '₹10,000 needed to unlock Session 2.' FROM public.package_session_blocked(pg_temp.pkg(4)))
  AND (SELECT started FROM public.package_balance(pg_temp.pu(4)));

-- 7. Changing a plan and going back to the standard plan ---------------------------------------------------------
SELECT 'every version is kept: two plans for this client, one in use, the older one ended as "Replaced by a new plan" by the admin',
  (SELECT count(*) = 2 AND count(*) FILTER (WHERE ended_at IS NULL) = 1
          AND bool_and(ended_at IS NULL OR (ended_reason = 'Replaced by a new plan' AND ended_by = (SELECT admin FROM t) AND ended_by_name IS NOT NULL))
   FROM public.package_plans WHERE purchase_id = pg_temp.pu(4));
SELECT 'a plan is never changed or removed',
  pg_temp.fails_with(format('UPDATE public.package_plans SET reason = ''Other'' WHERE purchase_id = %L AND ended_at IS NULL', pg_temp.pu(4)), 'A payment plan is never changed: a new plan replaces it.')
  AND pg_temp.fails_with(format('UPDATE public.package_plans SET start_paise = 100 WHERE purchase_id = %L AND ended_at IS NULL', pg_temp.pu(4)), 'A payment plan is never changed: a new plan replaces it.')
  AND pg_temp.fails_with(format('UPDATE public.package_plans SET ended_at = NULL WHERE purchase_id = %L AND ended_at IS NOT NULL', pg_temp.pu(4)), 'A payment plan is never changed: a new plan replaces it.')
  AND pg_temp.fails_with(format('DELETE FROM public.package_plans WHERE purchase_id = %L', pg_temp.pu(4)), 'Payment plans are never removed.');
SELECT 'back to the standard plan: super admins only, with a reason',
  pg_temp.fails_with(format('SELECT public.package_plan_clear(%L, ''Not needed'', %L)', pg_temp.pu(4), pg_temp.co(4)), 'Only super admins can change a payment plan.')
  AND pg_temp.fails_with(format('SELECT public.package_plan_clear(%L, '''', %L)', pg_temp.pu(4), (SELECT admin FROM t)), 'Write the reason (3 to 300 characters).');
SELECT 'back to the standard plan', public.package_plan_clear(pg_temp.pu(4), 'Client will pay as usual', (SELECT admin FROM t))::text = '';
SELECT 'now the standard plan again: Session 2 needs ₹5,000, start ₹10,000, no plan in use, the ended plan keeps who and why',
  (SELECT reason = '₹5,000 needed to unlock Session 2.' FROM public.package_session_blocked(pg_temp.pkg(4)))
  AND (SELECT start_paise = 1000000 FROM public.package_balance(pg_temp.pu(4)))
  AND public.package_plan_milestones(pg_temp.pkg(4)) = (SELECT milestones FROM public.packages WHERE is_active)
  AND (SELECT count(*) = 2 AND count(*) FILTER (WHERE ended_at IS NULL) = 0 AND count(*) FILTER (WHERE ended_reason = 'Client will pay as usual') = 1
       FROM public.package_plans WHERE purchase_id = pg_temp.pu(4))
  AND pg_temp.fails_with(format('SELECT public.package_plan_clear(%L, ''Again'', %L)', pg_temp.pu(4), (SELECT admin FROM t)), 'This client is already on the standard plan.');

-- 8. One instalment per session, a small first instalment, and a single instalment -------------------------------
SELECT 'plan saved: eight instalments, one before each session (7 × ₹3,937 + ₹3,941)',
  public.package_plan_save(pg_temp.pu(5), pg_temp.plan(1, 3937, 2, 3937, 3, 3937, 4, 3937, 5, 3937, 6, 3937, 7, 3937, 8, 3941), 'One part before every session', (SELECT admin FROM t)) IS NOT NULL;
SELECT 'the start amount is ₹3,937 and each session needs one more part',
  (SELECT start_paise = 393700 FROM public.package_balance(pg_temp.pu(5)))
  AND (SELECT array_agg(public.package_session_required(n, 3150000, pg_temp.pu(5)) ORDER BY n) FROM generate_series(1, 8) n)
      = ARRAY[393700, 787400, 1181100, 1574800, 1968500, 2362200, 2755900, 3150000];
SELECT 'plan saved: ₹500 before Session 1, ₹31,000 before Session 2',
  public.package_plan_save(pg_temp.pu(6), pg_temp.plan(1, 500, 2, 31000), 'Token amount first', (SELECT admin FROM t)) IS NOT NULL;
SELECT 'a first instalment below ₹1,000: the first payment may be that small (the minimum is never more than the start amount)',
  (SELECT first_min_paise = 50000 AND start_paise = 50000 FROM public.package_balance(pg_temp.pu(6)));
SELECT '₹500 paid: the package starts', pg_temp.pay(pg_temp.pu(6), pg_temp.co(6), 50000) IS NOT NULL;
SELECT 'plan saved: a single instalment, everything before Session 1',
  public.package_plan_save(pg_temp.pu(7), pg_temp.plan(1, 31500), 'Full amount first', (SELECT admin FROM t)) IS NOT NULL;
SELECT 'the start amount is the full ₹31,500', (SELECT start_paise = 3150000 FROM public.package_balance(pg_temp.pu(7)));
SELECT '₹10,000 paid: not started', pg_temp.pay(pg_temp.pu(7), pg_temp.co(7), 1000000) IS NULL;
SELECT '₹21,500 more: the package starts only now, paid in full', pg_temp.pay(pg_temp.pu(7), pg_temp.co(7), 2150000) IS NOT NULL;

-- 9. Who can read a plan ------------------------------------------------------------------------------------------
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
SELECT crm_b, '5eed0000-0000-4000-8000-00000b1ad002'::uuid, 'crm-plan-b@example.com', 'Test CRM B', 'crm', true FROM t;
CREATE TEMP TABLE who ON COMMIT DROP AS
SELECT (SELECT auth_user_id FROM public.profiles WHERE id = pg_temp.co(2)) AS co_own,
       (SELECT auth_user_id FROM public.profiles WHERE role = 'coordinator' AND is_active AND auth_user_id IS NOT NULL AND id <> pg_temp.co(2) LIMIT 1) AS co_other,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'counsellor@example.com') AS counsellor,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'pc@example.com') AS pc,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin,
       pg_temp.pu(2) AS pu2, pg_temp.pkg(2) AS pkg2, pg_temp.pu(5) AS pu5;
GRANT SELECT ON who TO authenticated;

SELECT 'as CRM A', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-00000b1ad001', 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'CRM A reads the plans of their own started packages, and not the plan of a package that has not started',
  (SELECT count(*) = 1 FROM public.package_plans WHERE purchase_id = (SELECT pu2 FROM who))
  AND NOT EXISTS (SELECT 1 FROM public.package_plans WHERE purchase_id = (SELECT pu5 FROM who));
SELECT 'the CRM dashboard shows the plan''s milestones for that client (paid in full here: "Fully paid")',
  (SELECT milestones = '[{"session":1,"paid_paise":1100000},{"session":3,"paid_paise":1783400},{"session":5,"paid_paise":2466700},{"session":7,"paid_paise":3150000}]'::jsonb
          AND next_paid_paise IS NULL
   FROM public.crm_packages() WHERE id = (SELECT pkg2 FROM who));
SELECT 'a CRM cannot write a plan directly',
  NOT has_table_privilege('authenticated', 'public.package_plans', 'INSERT')
  OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'package_plans' AND cmd <> 'SELECT');
RESET ROLE;
SELECT 'as CRM B', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-00000b1ad002', 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'CRM B (no clients) reads no plan', NOT EXISTS (SELECT 1 FROM public.package_plans);
RESET ROLE;
SELECT 'as the client''s coordinator', set_config('request.jwt.claims', json_build_object('sub', (SELECT co_own FROM who), 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'the client''s coordinator reads the plan of their own client',
  (SELECT count(*) = 1 FROM public.package_plans WHERE purchase_id = (SELECT pu2 FROM who));
RESET ROLE;
SELECT 'as another coordinator', set_config('request.jwt.claims', json_build_object('sub', (SELECT co_other FROM who), 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'another coordinator does not', NOT EXISTS (SELECT 1 FROM public.package_plans WHERE purchase_id = (SELECT pu2 FROM who));
RESET ROLE;
SELECT 'as a counsellor', set_config('request.jwt.claims', json_build_object('sub', (SELECT counsellor FROM who), 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'a counsellor reads no plan', NOT EXISTS (SELECT 1 FROM public.package_plans);
RESET ROLE;
SELECT 'as the process coordinator', set_config('request.jwt.claims', json_build_object('sub', (SELECT pc FROM who), 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'the process coordinator reads no plan', NOT EXISTS (SELECT 1 FROM public.package_plans);
RESET ROLE;
SELECT 'as a super admin', set_config('request.jwt.claims', json_build_object('sub', (SELECT admin FROM who), 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'a super admin reads every plan, the ended ones too',
  (SELECT count(*) >= 8 AND count(*) FILTER (WHERE ended_at IS NOT NULL) >= 2 FROM public.package_plans);
RESET ROLE;
SELECT 'back to the server role', set_config('request.jwt.claims', '', true) IS NOT NULL;

ROLLBACK;
