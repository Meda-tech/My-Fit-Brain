-- Reschedule a report presentation (owner, 2026-12-04). Run after 20261203100000_pc_follow_ups.sql.
--
-- REMOVES NOTHING. No allowed-values list is touched. New table presentation_booking_moves, new function
-- presentation_reschedule(); a new body of presentation_bookings_keep_trigger() (same name, no arguments), which keeps
-- every rule it had and lets a booking's slot change inside presentation_reschedule() only.
--
-- In plain words:
--   1. A booked report presentation (booked, not marked done) can move to another FREE slot of any active counsellor,
--      in the same window as booking (the next 3 working days, booking_last_day()). Also after its time has passed
--      (the client did not join or asked for another time), as long as it is not marked done.
--   2. Who: the client's coordinator (their own clients) and super admins. Never a counsellor, CRM or PC.
--   3. A reason is required (3 to 300 characters).
--   4. The booking keeps its row (who booked it and when stay); only the counsellor, date and slot change. Every
--      reschedule is kept in presentation_booking_moves (from, to, why, who, when; never changed or removed).
--   5. The old slot is free again at once, the new one is Booked for everyone (availability, Book presentation, package
--      sessions). Journey: Report presentation planned = the new slot. The Booking call is not touched.
--   6. Moved to another counsellor: that counsellor gets access to the client (as with a booking); the first
--      counsellor keeps it (as after a cancel).
--
-- Checks: docs/tasks/46-presentation-reschedule-verify.sql
-- Behaviour test (staging, rolled back): supabase/staging/staging-test-presentation-reschedule.sql

BEGIN;

-- 1. The history of every reschedule ---------------------------------------------------------------------------

CREATE TABLE public.presentation_booking_moves (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id            uuid NOT NULL REFERENCES public.presentation_bookings(id),
  from_counsellor_id    uuid NOT NULL REFERENCES public.profiles(id),
  from_counsellor_name  text,
  from_date             date NOT NULL,
  from_start            time NOT NULL,
  from_end              time NOT NULL,
  to_counsellor_id      uuid NOT NULL REFERENCES public.profiles(id),
  to_counsellor_name    text,
  to_date               date NOT NULL,
  to_start              time NOT NULL,
  to_end                time NOT NULL,
  reason                text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 300),
  moved_by              uuid REFERENCES public.profiles(id),
  moved_by_name         text,
  moved_at              timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.presentation_booking_moves IS 'Every reschedule of a report presentation: from (counsellor, date, slot), to, why, who and when. Names as they were. Never changed or removed.';
CREATE INDEX presentation_booking_moves_booking_idx ON public.presentation_booking_moves (booking_id, moved_at);

CREATE OR REPLACE FUNCTION public.presentation_booking_moves_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'Reschedule history is never changed or removed.';
END;
$$;
CREATE TRIGGER presentation_booking_moves_keep BEFORE UPDATE OR DELETE ON public.presentation_booking_moves
  FOR EACH ROW EXECUTE FUNCTION public.presentation_booking_moves_keep_trigger();

-- Whoever sees the booking sees its reschedules (super admins all, a coordinator their clients).
ALTER TABLE public.presentation_booking_moves ENABLE ROW LEVEL SECURITY;
CREATE POLICY presentation_booking_moves_select ON public.presentation_booking_moves FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.presentation_bookings b WHERE b.id = presentation_booking_moves.booking_id));

-- 2. A booking's slot changes only inside Reschedule ----------------------------------------------------------

-- Same as 20261121600000, plus: inside presentation_reschedule() the counsellor, date and slot of a booked
-- presentation that is not marked done may change. (An unset marker counts as "off".)
CREATE OR REPLACE FUNCTION public.presentation_bookings_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_moving boolean := TG_OP = 'UPDATE' AND coalesce(current_setting('mfb.counsellor_move', true), '') = 'on'
                      AND OLD.status = 'booked' AND OLD.done_at IS NULL
                      AND (OLD.on_date + OLD.start_time) AT TIME ZONE 'Asia/Kolkata' > now();
  v_reschedule boolean := TG_OP = 'UPDATE' AND coalesce(current_setting('mfb.presentation_move', true), '') = 'on'
                          AND OLD.status = 'booked' AND NEW.status = 'booked' AND OLD.done_at IS NULL AND NEW.done_at IS NULL
                          AND NOT OLD.marked_by_admin;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Bookings are never removed.';
  END IF;
  IF OLD.status = 'cancelled'
     OR (NEW.purchase_id,
         CASE WHEN v_moving OR v_reschedule THEN OLD.counsellor_id ELSE NEW.counsellor_id END,
         CASE WHEN v_reschedule THEN OLD.on_date ELSE NEW.on_date END,
         CASE WHEN v_reschedule THEN OLD.start_time ELSE NEW.start_time END,
         CASE WHEN v_reschedule THEN OLD.end_time ELSE NEW.end_time END,
         NEW.booked_at, NEW.booked_by, NEW.booked_by_name)
        IS DISTINCT FROM
        (OLD.purchase_id, OLD.counsellor_id, OLD.on_date, OLD.start_time, OLD.end_time, OLD.booked_at, OLD.booked_by, OLD.booked_by_name)
     OR (OLD.done_at IS NOT NULL
         AND (NEW.status, NEW.done_at, NEW.done_by, NEW.done_by_name) IS DISTINCT FROM (OLD.status, OLD.done_at, OLD.done_by, OLD.done_by_name)) THEN
    RAISE EXCEPTION 'A booking can only be cancelled or marked done, once.';
  END IF;
  RETURN NEW;
END;
$$;

-- 3. Reschedule ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.presentation_reschedule(p_booking uuid, p_counsellor uuid, p_date date, p_start time,
                                                          p_reason text, p_by uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  b public.presentation_bookings;
  pu public.purchases;
  v_role text;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_end time;
  v_state text;
  v_at timestamptz;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_by AND is_active;
  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'coordinator') THEN
    RAISE EXCEPTION 'Only coordinators and super admins can reschedule a presentation.';
  END IF;
  IF length(v_reason) < 3 OR length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Write the reason (3 to 300 characters).';
  END IF;
  SELECT * INTO b FROM public.presentation_bookings WHERE id = p_booking FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This booking was not found.';
  END IF;
  SELECT * INTO pu FROM public.purchases WHERE id = b.purchase_id;
  IF v_role = 'coordinator' AND pu.coordinator_id IS DISTINCT FROM p_by THEN
    RAISE EXCEPTION 'Only this client''s coordinator can reschedule their presentation.';
  END IF;
  IF b.status <> 'booked' THEN
    RAISE EXCEPTION 'This booking was cancelled.';
  END IF;
  IF b.done_at IS NOT NULL THEN
    RAISE EXCEPTION 'This presentation was already marked done. It cannot be rescheduled.';
  END IF;
  IF pu.status <> 'paid' THEN
    RAISE EXCEPTION 'Only a paid purchase can be rescheduled.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_counsellor AND role = 'counsellor' AND is_active) THEN
    RAISE EXCEPTION 'Choose an active counsellor.';
  END IF;
  IF p_date IS NULL OR p_start IS NULL THEN
    RAISE EXCEPTION 'Pick a slot.';
  END IF;
  IF (p_counsellor, p_date, p_start) IS NOT DISTINCT FROM (b.counsellor_id, b.on_date, b.start_time) THEN
    RAISE EXCEPTION 'Pick a different slot.';
  END IF;
  -- The same window as booking: the next 3 working days.
  IF p_date > public.booking_last_day() THEN
    RAISE EXCEPTION 'Pick a slot in the next 3 working days.';
  END IF;

  -- One booking at a time per counsellor and day; the unique index is the last guard.
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:' || p_counsellor || ':' || p_date, 0));
  SELECT s.end_time, s.state INTO v_end, v_state
  FROM public.counsellor_slots(p_counsellor, p_date, p_date) s WHERE s.start_time = p_start;
  IF v_state IS DISTINCT FROM 'free' THEN
    RAISE EXCEPTION 'This slot is no longer free. Pick another.';
  END IF;
  v_at := (p_date + p_start) AT TIME ZONE 'Asia/Kolkata';
  IF v_at <= now() THEN
    RAISE EXCEPTION 'This slot has already started. Pick a later one.';
  END IF;

  INSERT INTO public.presentation_booking_moves
    (booking_id, from_counsellor_id, from_counsellor_name, from_date, from_start, from_end,
     to_counsellor_id, to_counsellor_name, to_date, to_start, to_end, reason, moved_by, moved_by_name)
  VALUES (b.id, b.counsellor_id, (SELECT full_name FROM public.profiles WHERE id = b.counsellor_id), b.on_date, b.start_time, b.end_time,
          p_counsellor, (SELECT full_name FROM public.profiles WHERE id = p_counsellor), p_date, p_start, v_end, v_reason,
          p_by, (SELECT full_name FROM public.profiles WHERE id = p_by));

  PERFORM set_config('mfb.presentation_move', 'on', true);
  BEGIN
    UPDATE public.presentation_bookings SET counsellor_id = p_counsellor, on_date = p_date, start_time = p_start, end_time = v_end
    WHERE id = b.id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This slot was just booked by someone else. Pick another.';
  END;
  PERFORM set_config('mfb.presentation_move', 'off', true);

  -- Journey: Report presentation planned = the new slot.
  UPDATE public.purchase_stages SET planned_at = v_at WHERE purchase_id = b.purchase_id AND stage = 'report_presentation';
  PERFORM public.purchase_refresh(b.purchase_id);

  -- The new counsellor gets access to the client (as with a booking); the first one keeps it.
  IF pu.client_id IS NOT NULL THEN
    INSERT INTO public.client_counsellors (client_id, counsellor_id, booking_id)
    VALUES (pu.client_id, p_counsellor, b.id)
    ON CONFLICT (client_id, counsellor_id) WHERE ended_at IS NULL DO NOTHING;
  END IF;
END;
$$;

-- 4. Who may call --------------------------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.presentation_booking_moves_keep_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.presentation_bookings_keep_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.presentation_reschedule(uuid, uuid, date, time, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.presentation_reschedule(uuid, uuid, date, time, text, uuid) TO service_role;

COMMIT;
