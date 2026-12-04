-- STAGING ONLY (fake data). Demo for Team follow-ups: turns five late calls into upcoming ones, the way a coordinator or
-- CRM does it every day: Mark as call done → "Not picked / Call later" with a follow-up time (call_mark()). Each adds one
-- call history line and moves the call's due time; nothing is deleted. Times are India time, picked from "now" so the
-- file works on any working day:
--   * due later TODAY: now + 2 h and now + 3 h (on a working day before 3 pm), else the next working day;
--   * LATER: the next working day at 11:00 am and at 3:00 pm, and the working day after that at 10:00 am
--     (Pending payment call: 3 working days allowed).
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-follow-ups-demo.sql
BEGIN;

DO $$
DECLARE
  -- Next working day (Mon–Sat) after the given India date.
  d_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  d_next date;
  d_after date;
  r record;
  v_at timestamptz;
BEGIN
  d_next := d_today + 1;
  IF extract(isodow FROM d_next) = 7 THEN d_next := d_next + 1; END IF;
  d_after := d_next + 1;
  IF extract(isodow FROM d_after) = 7 THEN d_after := d_after + 1; END IF;

  FOR r IN
    SELECT * FROM (VALUES
      ('package',         '0062', 'today_2h'),   -- Test Coordinator · Package call · Sana Test
      ('pending_payment', '0066', 'today_3h'),   -- Test Coordinator · Pending payment call · Zoya Test
      ('package',         '0061', 'next_15'),    -- Test Coordinator Two · Package call · Riya Test
      ('welcome',         '0006', 'next_11'),    -- Test CRM Two · Welcome call · Pooja Test
      ('welcome',         '0065', 'after_10')    -- Test CRM Two · Welcome call · Veda Test
    ) AS t(kind, phone_end, slot)
  LOOP
    v_at := CASE r.slot
      WHEN 'today_2h' THEN date_trunc('minute', now()) + interval '2 hours'
      WHEN 'today_3h' THEN date_trunc('minute', now()) + interval '3 hours'
      WHEN 'next_11'  THEN (d_next + time '11:00') AT TIME ZONE 'Asia/Kolkata'
      WHEN 'next_15'  THEN (d_next + time '15:00') AT TIME ZONE 'Asia/Kolkata'
      WHEN 'after_10' THEN (d_after + time '10:00') AT TIME ZONE 'Asia/Kolkata'
    END;
    -- "Today" only when it still falls inside today's working hours; else the next working day, same idea.
    IF r.slot LIKE 'today%' AND (extract(isodow FROM d_today) = 7
        OR (v_at AT TIME ZONE 'Asia/Kolkata')::date <> d_today
        OR (v_at AT TIME ZONE 'Asia/Kolkata')::time > time '18:00') THEN
      v_at := (d_next + CASE r.slot WHEN 'today_2h' THEN time '09:30' ELSE time '10:30' END) AT TIME ZONE 'Asia/Kolkata';
    END IF;

    PERFORM public.call_mark(
      c.id,
      CASE WHEN r.kind = 'welcome' THEN p.crm_id ELSE p.coordinator_id END,
      'not_picked', NULL, 'Demo for Team follow-ups (staging).', v_at)
    FROM public.calls c
    JOIN public.purchases p ON p.id = c.purchase_id
    WHERE c.status = 'open' AND c.kind = r.kind AND p.phone LIKE '%' || r.phone_end
    LIMIT 1;
  END LOOP;
END $$;

-- What it did: the five calls with their new due time (India time).
SELECT c.kind, right(p.phone, 4) AS phone_end, to_char(c.due_at AT TIME ZONE 'Asia/Kolkata', 'Dy DD Mon, HH12:MI am') AS due_india
FROM public.calls c JOIN public.purchases p ON p.id = c.purchase_id
WHERE c.status = 'open' AND EXISTS (SELECT 1 FROM public.call_logs l WHERE l.call_id = c.id AND l.note = 'Demo for Team follow-ups (staging).')
ORDER BY c.due_at;

COMMIT;
