-- STAGING ONLY. Five fake clients with a STARTED package, for testing package sessions (CRM sessions, step 1 of
-- 2026-11-28). All five belong to the CRM login crm@example.com (when it exists and is active).
--   Anu Test   +91 99999 00801 · paid ₹10,000 · nothing booked       → Session 1 can be booked, Sessions 2–8 locked
--   Bela Test  +91 99999 00802 · paid ₹20,000 · nothing booked       → Sessions 1–2 unlocked
--   Charu Test +91 99999 00803 · paid ₹30,000 · nothing booked       → Sessions 1–3 unlocked
--   Diya Test  +91 99999 00804 · paid ₹31,500 · Session 1 done on the last Saturday
--                                                                    → Session 2: 4 days after Saturday, so from Thursday
--   Esha Test  +91 99999 00805 · paid ₹10,000 · Session 1 done on the last Tuesday
--                                                                    → Session 2 locked: ₹5,000 needed
-- Each: a paid IA (manual payment with a fake proof link), assessment completed, presentation booked and marked done,
-- then one manual package payment. ADDS ROWS ONLY, keeps them (not rolled back); running it again changes nothing.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-crm-sessions-setup.sql

\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE email = 'superadmin@example.com') THEN
    RAISE EXCEPTION 'Not the staging database. Stopping.';
  END IF;
END $$;

-- p_done_isodow: Session 1 is already done on the last day with this ISO weekday (2 = Tuesday, 6 = Saturday), today
-- included; empty = nothing booked.
CREATE FUNCTION pg_temp.session_client(p_n int, p_name text, p_rupees int, p_done_isodow int DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_admin uuid := (SELECT id FROM public.profiles WHERE email = 'superadmin@example.com');
  v_counsellor uuid := (SELECT id FROM public.profiles WHERE email = 'counsellor@example.com');
  v_crm uuid := (SELECT id FROM public.profiles WHERE email = 'crm@example.com' AND role = 'crm' AND is_active);
  v_client uuid := ('5eed0000-0000-4000-8000-00000008c00' || p_n)::uuid;
  v_pay uuid := ('5eed0000-0000-4000-8000-00000008a00' || p_n)::uuid;
  -- 008nn: no behaviour test uses these numbers (the tests make their own fake clients on 0004n … 0011n and 005nn).
  v_phone text := '+91999990080' || p_n;
  v_ref text := 'offline_' || v_pay;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_purchase uuid;
  v_package uuid;
  v_day date;
BEGIN
  IF EXISTS (SELECT 1 FROM public.clients WHERE id = v_client) THEN
    RETURN p_name || ': already there';
  END IF;
  INSERT INTO public.clients (id, phone, full_name, gender, age, marital_status, city, state)
  VALUES (v_client, v_phone, p_name, 'Female', 32, 'Married', 'Hisar', 'Haryana');
  INSERT INTO public.payments (id, phone, test_code, provider, amount_paise, status, provider_order_id, provider_payment_id, paid_at, method,
                               reference, recorded_by, proof_file_id, proof_url, client_id, claimed_at)
  VALUES (v_pay, v_phone, 'IA', 'offline', 350000, 'paid', v_ref, v_ref, now(), 'upi', 'UPI-SESS-SETUP-' || p_n, v_admin,
          'fake-proof-sess-' || p_n, 'https://drive.example/fake-proof-sess-' || p_n, v_client, now());
  PERFORM public.create_paid_attempt(v_client, 'IA', (SELECT id FROM public.questionnaire_versions WHERE questionnaire_code = 'IA' AND status = 'live'), v_ref, now(), 'en');
  UPDATE public.payments SET attempt_id = (SELECT id FROM public.attempts WHERE payment_ref = v_ref) WHERE id = v_pay;
  UPDATE public.attempts SET status = 'in_progress', consent_at = now(), started_at = now() WHERE payment_ref = v_ref;
  UPDATE public.attempts SET status = 'completed', completed_at = now() WHERE payment_ref = v_ref;
  SELECT purchase_id INTO v_purchase FROM public.purchase_payments WHERE payment_id = v_pay;
  PERFORM public.presentation_book(v_purchase, f.counsellor_id, f.on_date, f.start_time, v_admin)
  FROM (SELECT * FROM public.free_presentation_slots(current_date + 1, current_date + 29)
        ORDER BY (counsellor_id = v_counsellor) DESC, on_date, start_time LIMIT 1) f;
  PERFORM public.presentation_mark_done((SELECT id FROM public.presentation_bookings WHERE purchase_id = v_purchase AND status = 'booked'), v_admin);

  -- This client's CRM is crm@example.com (else the round robin decides).
  IF v_crm IS NOT NULL THEN
    INSERT INTO public.client_crms (phone, crm_id) VALUES (v_phone, v_crm) ON CONFLICT (phone) DO NOTHING;
  END IF;
  PERFORM public.package_payment_add(('5eed0000-0000-4000-8000-00000008f00' || p_n)::uuid, v_purchase, v_admin, p_rupees * 100, 'upi',
                                     'UTR-SESS-SETUP-' || p_n, NULL, now(), 'fake-proof-sess-pkg-' || p_n,
                                     'https://drive.example/fake-proof-sess-pkg-' || p_n, now() + interval '1 hour');
  SELECT id INTO v_package FROM public.purchases WHERE parent_purchase_id = v_purchase AND kind = 'package';

  IF p_done_isodow IS NOT NULL THEN
    v_day := v_today - ((extract(isodow FROM v_today)::int - p_done_isodow + 7) % 7);
    -- 7:00 am is outside the default slots, so it takes no slot anyone could book.
    INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_at, booked_by, booked_by_name)
    VALUES (v_package, 1, v_counsellor, v_day, time '07:00' + make_interval(mins => p_n), time '07:30' + make_interval(mins => p_n),
            now() - interval '1 minute', v_admin, (SELECT full_name FROM public.profiles WHERE id = v_admin));
    UPDATE public.package_sessions SET status = 'done', done_at = now(), done_by = v_counsellor,
           done_by_name = (SELECT full_name FROM public.profiles WHERE id = v_counsellor)
    WHERE package_purchase_id = v_package AND session_no = 1;
  END IF;
  RETURN p_name || ': created, package ' || v_package;
END;
$$;

SELECT pg_temp.session_client(1, 'Anu Test', 10000);
SELECT pg_temp.session_client(2, 'Bela Test', 20000);
SELECT pg_temp.session_client(3, 'Charu Test', 30000);
SELECT pg_temp.session_client(4, 'Diya Test', 31500, 6);
SELECT pg_temp.session_client(5, 'Esha Test', 10000, 2);

COMMIT;

SELECT c.full_name, c.phone, (SELECT p.email FROM public.profiles p WHERE p.id = k.crm_id) AS crm,
       public.package_paid_paise(k.id) / 100 AS paid_rupees,
       (SELECT string_agg('Session ' || s.session_no || ' ' || s.status || ' ' || to_char(s.on_date, 'Dy DD Mon'), ', ' ORDER BY s.session_no)
        FROM public.package_sessions s WHERE s.package_purchase_id = k.id) AS sessions,
       coalesce(b.reason, 'Session ' || b.session_no || ' can be booked') AS next
FROM public.clients c
JOIN public.purchases k ON k.client_id = c.id AND k.kind = 'package'
CROSS JOIN LATERAL public.package_session_blocked(k.id) b
WHERE c.phone IN ('+919999900801', '+919999900802', '+919999900803', '+919999900804', '+919999900805') ORDER BY c.phone;
