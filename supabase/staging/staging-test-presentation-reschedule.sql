-- STAGING ONLY. Behaviour test for Reschedule presentation (20261204000000_presentation_reschedule.sql).
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-test-presentation-reschedule.sql

\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE email = 'superadmin@example.com') THEN
    RAISE EXCEPTION 'Not the staging database. Stopping.';
  END IF;
END $$;

-- The last day the booking window allows (2+ days ahead); two free slots of the first counsellor and one of a second.
CREATE TEMP TABLE t ON COMMIT DROP AS
SELECT (SELECT id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin,
       (SELECT id FROM public.profiles WHERE email = 'counsellor@example.com') AS counsellor,
       (SELECT id FROM public.profiles WHERE role = 'counsellor' AND is_active AND email <> 'counsellor@example.com' ORDER BY email LIMIT 1) AS counsellor2,
       public.booking_last_day() AS day;
CREATE TEMP TABLE t_s ON COMMIT DROP AS
SELECT (SELECT start_time FROM t, public.counsellor_slots(t.counsellor, t.day, t.day) s WHERE s.state = 'free' ORDER BY start_time LIMIT 1) AS s1,
       (SELECT start_time FROM t, public.counsellor_slots(t.counsellor, t.day, t.day) s WHERE s.state = 'free' ORDER BY start_time OFFSET 1 LIMIT 1) AS s2,
       (SELECT start_time FROM t, public.counsellor_slots(t.counsellor2, t.day, t.day) s WHERE s.state = 'free' ORDER BY start_time LIMIT 1) AS s3;

CREATE FUNCTION pg_temp.fails_with(p_sql text, p_message text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM = p_message;
END;
$$;
CREATE FUNCTION pg_temp.fails(p_sql text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  RETURN true;
END;
$$;

SELECT 'setup: a second active counsellor and three free slots', (SELECT counsellor2 IS NOT NULL FROM t)
  AND (SELECT s1 IS NOT NULL AND s2 IS NOT NULL AND s3 IS NOT NULL FROM t_s);

-- A paid purchase (manual payment) with a client and a completed assessment, booked by its coordinator.
INSERT INTO public.clients (id, phone, full_name, gender, age, marital_status) VALUES
  ('5eed0000-0000-4000-8000-0000000e00c1', '+919999900091', 'Reschedule Test', 'Female', 30, 'Single');
INSERT INTO public.payments (id, phone, test_code, provider, amount_paise, status, provider_order_id, provider_payment_id, paid_at, method, reference, recorded_by, proof_file_id, proof_url, client_id, claimed_at)
SELECT '5eed0000-0000-4000-8000-0000000e0001', '+919999900091', 'IA', 'offline', 350000, 'paid', 'offline_5eed0000-0000-4000-8000-0000000e0001',
       'offline_5eed0000-0000-4000-8000-0000000e0001', now(), 'upi', 'UPI-RESCHED-1', admin, 'fake-proof-r1', 'https://drive.example/fake-proof-r1',
       '5eed0000-0000-4000-8000-0000000e00c1', now()
FROM t;
CREATE TEMP TABLE t_p ON COMMIT DROP AS
SELECT purchase_id AS p1, (SELECT coordinator_id FROM public.purchases WHERE id = purchase_id) AS coord
FROM public.purchase_payments WHERE payment_id = '5eed0000-0000-4000-8000-0000000e0001';
UPDATE public.purchase_stages SET done_at = now() WHERE purchase_id = (SELECT p1 FROM t_p) AND stage = 'assessment';
CREATE TEMP TABLE t_b ON COMMIT DROP AS
SELECT public.presentation_book((SELECT p1 FROM t_p), t.counsellor, t.day, (SELECT s1 FROM t_s), (SELECT coord FROM t_p)) AS id FROM t;
GRANT SELECT ON t_b TO authenticated; -- the read checks below run as a staff login

SELECT 'booked with the first counsellor at the first free slot',
  (SELECT counsellor_id = (SELECT counsellor FROM t) AND start_time = (SELECT s1 FROM t_s) FROM public.presentation_bookings WHERE id = (SELECT id FROM t_b));

-- Who may reschedule.
SELECT 'a counsellor cannot reschedule (not even the booked one)',
  pg_temp.fails_with(format('SELECT public.presentation_reschedule(%L, %L, %L, %L, ''Client asked'', %L)',
                            (SELECT id FROM t_b), (SELECT counsellor FROM t), (SELECT day FROM t), (SELECT s2 FROM t_s), (SELECT counsellor FROM t)),
                     'Only coordinators and super admins can reschedule a presentation.');
SELECT 'a CRM or PC login cannot reschedule',
  coalesce((SELECT bool_and(pg_temp.fails_with(format('SELECT public.presentation_reschedule(%L, %L, %L, %L, ''Client asked'', %L)',
                            (SELECT id FROM t_b), (SELECT counsellor FROM t), (SELECT day FROM t), (SELECT s2 FROM t_s), p.id),
                     'Only coordinators and super admins can reschedule a presentation.'))
            FROM public.profiles p WHERE p.role IN ('crm', 'pc') AND p.is_active), true);
SELECT 'another coordinator cannot reschedule this client''s presentation',
  pg_temp.fails_with(format('SELECT public.presentation_reschedule(%L, %L, %L, %L, ''Client asked'', %L)',
                            (SELECT id FROM t_b), (SELECT counsellor FROM t), (SELECT day FROM t), (SELECT s2 FROM t_s),
                            (SELECT id FROM public.profiles WHERE role = 'coordinator' AND is_active AND id IS DISTINCT FROM (SELECT coord FROM t_p) LIMIT 1)),
                     'Only this client''s coordinator can reschedule their presentation.');
SELECT 'a reason is required',
  pg_temp.fails_with(format('SELECT public.presentation_reschedule(%L, %L, %L, %L, '' x '', %L)',
                            (SELECT id FROM t_b), (SELECT counsellor FROM t), (SELECT day FROM t), (SELECT s2 FROM t_s), (SELECT coord FROM t_p)),
                     'Write the reason (3 to 300 characters).');
SELECT 'the same slot is refused; a date after the 3 working days is refused',
  pg_temp.fails_with(format('SELECT public.presentation_reschedule(%L, %L, %L, %L, ''Client asked'', %L)',
                            (SELECT id FROM t_b), (SELECT counsellor FROM t), (SELECT day FROM t), (SELECT s1 FROM t_s), (SELECT coord FROM t_p)),
                     'Pick a different slot.')
  AND pg_temp.fails_with(format('SELECT public.presentation_reschedule(%L, %L, %L, %L, ''Client asked'', %L)',
                                (SELECT id FROM t_b), (SELECT counsellor FROM t), (SELECT day FROM t) + 7, (SELECT s1 FROM t_s), (SELECT coord FROM t_p)),
                         'Pick a slot in the next 3 working days.');
SELECT 'changing the slot straight in the table is refused',
  pg_temp.fails_with(format('UPDATE public.presentation_bookings SET start_time = %L, end_time = %L::time + interval ''30 minutes'' WHERE id = %L',
                            (SELECT s2 FROM t_s), (SELECT s2 FROM t_s), (SELECT id FROM t_b)),
                     'A booking can only be cancelled or marked done, once.');

-- 1. The coordinator moves it to the second slot of the same counsellor.
SELECT public.presentation_reschedule((SELECT id FROM t_b), t.counsellor, t.day, (SELECT s2 FROM t_s), 'Client is travelling', (SELECT coord FROM t_p))::text = '' AS rescheduled
FROM t;
SELECT 'moved: same row, new slot, who booked it unchanged; the old slot is free, the new one booked',
  (SELECT status = 'booked' AND start_time = (SELECT s2 FROM t_s) AND booked_by = (SELECT coord FROM t_p) AND done_at IS NULL
   FROM public.presentation_bookings WHERE id = (SELECT id FROM t_b))
  AND (SELECT state = 'free' FROM t, public.counsellor_slots(t.counsellor, t.day, t.day) s WHERE s.start_time = (SELECT s1 FROM t_s))
  AND (SELECT state = 'booked' FROM t, public.counsellor_slots(t.counsellor, t.day, t.day) s WHERE s.start_time = (SELECT s2 FROM t_s));
SELECT 'the history row: from, to, why, who',
  (SELECT from_start = (SELECT s1 FROM t_s) AND to_start = (SELECT s2 FROM t_s) AND from_counsellor_name = 'Test Counsellor'
          AND reason = 'Client is travelling' AND moved_by = (SELECT coord FROM t_p)
   FROM public.presentation_booking_moves WHERE booking_id = (SELECT id FROM t_b));
SELECT 'journey: Report presentation planned = the new slot; Presentation booking still done; the Booking call untouched',
  (SELECT planned_at = ((SELECT day FROM t) + (SELECT s2 FROM t_s)) AT TIME ZONE 'Asia/Kolkata'
   FROM public.purchase_stages WHERE purchase_id = (SELECT p1 FROM t_p) AND stage = 'report_presentation')
  AND (SELECT done_at IS NOT NULL FROM public.purchase_stages WHERE purchase_id = (SELECT p1 FROM t_p) AND stage = 'presentation_booking')
  AND NOT EXISTS (SELECT 1 FROM public.calls WHERE purchase_id = (SELECT p1 FROM t_p) AND kind = 'booking' AND status = 'open');

-- 2. A super admin moves it to another counsellor.
SELECT public.presentation_reschedule((SELECT id FROM t_b), t.counsellor2, t.day, (SELECT s3 FROM t_s), 'Counsellor on leave', t.admin)::text = '' AS rescheduled
FROM t;
SELECT 'moved to the second counsellor; two history rows',
  (SELECT counsellor_id = (SELECT counsellor2 FROM t) AND start_time = (SELECT s3 FROM t_s) FROM public.presentation_bookings WHERE id = (SELECT id FROM t_b))
  AND (SELECT count(*) = 2 FROM public.presentation_booking_moves WHERE booking_id = (SELECT id FROM t_b));
SELECT 'the second counsellor now sees the client; the first one still does',
  EXISTS (SELECT 1 FROM public.client_counsellors WHERE client_id = '5eed0000-0000-4000-8000-0000000e00c1'
          AND counsellor_id = (SELECT counsellor2 FROM t) AND ended_at IS NULL)
  AND EXISTS (SELECT 1 FROM public.client_counsellors WHERE client_id = '5eed0000-0000-4000-8000-0000000e00c1'
              AND counsellor_id = (SELECT counsellor FROM t) AND ended_at IS NULL);
SELECT 'the slot it already has is refused',
  pg_temp.fails_with(format('SELECT public.presentation_reschedule(%L, %L, %L, %L, ''Client asked'', %L)',
                            (SELECT id FROM t_b), (SELECT counsellor2 FROM t), (SELECT day FROM t), (SELECT s3 FROM t_s), (SELECT admin FROM t)),
                     'Pick a different slot.');
SELECT 'history is never changed or removed',
  pg_temp.fails_with(format('UPDATE public.presentation_booking_moves SET reason = ''x y z'' WHERE booking_id = %L', (SELECT id FROM t_b)),
                     'Reschedule history is never changed or removed.')
  AND pg_temp.fails_with(format('DELETE FROM public.presentation_booking_moves WHERE booking_id = %L', (SELECT id FROM t_b)),
                         'Reschedule history is never changed or removed.');

-- Reads: a counsellor reads no reschedules; the coordinator reads their client's.
SELECT 'as counsellor', set_config('request.jwt.claims',
  json_build_object('sub', (SELECT auth_user_id FROM public.profiles WHERE email = 'counsellor@example.com'), 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'counsellor: reads no reschedules', (SELECT count(*) = 0 FROM public.presentation_booking_moves);
RESET ROLE;
SELECT 'as coordinator', set_config('request.jwt.claims',
  json_build_object('sub', (SELECT auth_user_id FROM public.profiles WHERE id = (SELECT coord FROM t_p)), 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'coordinator: reads the two reschedules of their client',
  (SELECT count(*) = 2 FROM public.presentation_booking_moves WHERE booking_id = (SELECT id FROM t_b));
RESET ROLE;

-- 3. Once marked done it cannot be moved; a cancelled booking cannot be moved.
SELECT public.presentation_mark_done((SELECT id FROM t_b), (SELECT admin FROM t))::text = '' AS marked_done;
SELECT 'marked done: reschedule refused',
  pg_temp.fails_with(format('SELECT public.presentation_reschedule(%L, %L, %L, %L, ''Client asked'', %L)',
                            (SELECT id FROM t_b), (SELECT counsellor FROM t), (SELECT day FROM t), (SELECT s1 FROM t_s), (SELECT admin FROM t)),
                     'This presentation was already marked done. It cannot be rescheduled.');

ROLLBACK;
