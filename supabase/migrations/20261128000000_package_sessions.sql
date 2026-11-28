-- CRM sessions, step 1 (owner, 2026-11-28): package sessions and booking.
-- Run after 20261125000000_package_pending_payment_call.sql.
--
-- REMOVES NOTHING. No DELETE, no DROP of a table, column or row, no TRUNCATE. No existing access rule is dropped or
-- changed. Counsellor availability (the default, Mark off, custom slots, counsellor_slots()) is NOT changed.
--
-- One allowed-values rule (CHECK) is replaced by a WIDER one (owner's standing permission, 2026-11-20; no row is
-- changed or removed by it): client_counsellors_source — a client may now also be assigned to a counsellor by a
-- session (new column client_counsellors.session_id).
--
-- New bodies for existing functions (same names, same arguments, same results):
--   * availability_booked(): a slot is Booked when a report presentation OR a package session uses it. This is the
--     one place the slot engine asks "is it booked?", so a session slot is booked for everyone: the availability
--     screen, Book presentation, Mark off / Undo.
--   * counsellor_move_clashes(), move_counsellor_clients(), profiles_keep_counsellor_clients_trigger(): a counsellor's
--     upcoming sessions move with their clients, exactly like their upcoming presentations.
--
-- In plain words:
--   1. package_sessions: one row per session of a started package (session 1–8, counsellor, date and slot, status
--      Booked / Done, who booked it and when). Never deleted. package_session_moves keeps every reschedule (from, to,
--      who, when); never changed.
--   2. Rules, all checked here in the database (package_session_book(), package_session_move()):
--      * payment: paid in total must reach the milestone of that session (Settings); sessions after the last
--        milestone need the full package amount;
--      * one at a time: the next session only after the previous one is marked done;
--      * dates: this calendar week (Mon–Sun) and next calendar week only; one session per calendar week;
--      * gap: at least 4 full days after the previous session (date ≥ previous date + 5 days);
--      * a FREE slot of an active counsellor (the same slots as report presentations; a Sunday only where an admin
--        added custom slots); the database refuses a double booking;
--      * reschedule: to another free slot in the SAME calendar week, same gap rule.
--   3. The counsellor gets access to that client when a session is booked with them (the same rule as presentations).
--   4. Who: the client's CRM for their own clients, super admins for everyone. Coordinators and counsellors read no
--      session here (the counsellor's own screen comes in a later step).
--
-- Checks: docs/tasks/39-package-sessions-verify.sql · behaviour test supabase/staging/staging-test-package-sessions.sql

BEGIN;

-- 1. Sessions ------------------------------------------------------------------------------------------------

CREATE TABLE public.package_sessions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_purchase_id  uuid NOT NULL REFERENCES public.purchases(id),
  session_no           smallint NOT NULL CHECK (session_no BETWEEN 1 AND 100),
  counsellor_id        uuid NOT NULL REFERENCES public.profiles(id),
  on_date              date NOT NULL,
  start_time           time NOT NULL,
  end_time             time NOT NULL,
  status               text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'done')),
  booked_at            timestamptz NOT NULL DEFAULT now(),
  booked_by            uuid REFERENCES public.profiles(id),
  booked_by_name       text,
  done_at              timestamptz,
  done_by              uuid REFERENCES public.profiles(id),
  done_by_name         text,
  CONSTRAINT package_sessions_range CHECK (start_time < end_time),
  CONSTRAINT package_sessions_done CHECK ((status = 'done') = (done_at IS NOT NULL) AND (done_at IS NULL OR done_by_name IS NOT NULL))
);
COMMENT ON TABLE public.package_sessions IS 'The sessions of a started package: session number, counsellor, date and slot (India time), Booked / Done, who booked it and when. One session is booked at a time. Never deleted; a reschedule is kept in package_session_moves.';
-- One row per session number; and the database refuses two sessions in one counsellor slot.
CREATE UNIQUE INDEX package_sessions_no_uniq ON public.package_sessions (package_purchase_id, session_no);
CREATE UNIQUE INDEX package_sessions_slot_uniq ON public.package_sessions (counsellor_id, on_date, start_time);

CREATE TABLE public.package_session_moves (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id          uuid NOT NULL REFERENCES public.package_sessions(id),
  from_counsellor_id  uuid NOT NULL REFERENCES public.profiles(id),
  from_date           date NOT NULL,
  from_start          time NOT NULL,
  from_end            time NOT NULL,
  to_counsellor_id    uuid NOT NULL REFERENCES public.profiles(id),
  to_date             date NOT NULL,
  to_start            time NOT NULL,
  to_end              time NOT NULL,
  moved_by            uuid REFERENCES public.profiles(id),
  moved_by_name       text,
  moved_at            timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.package_session_moves IS 'Every reschedule of a package session: from (counsellor, date, slot), to, who and when. Never changed or removed.';
CREATE INDEX package_session_moves_session_idx ON public.package_session_moves (session_id, moved_at);

-- A session is never removed. Once done it never changes. Who booked it never changes. Its slot changes only inside
-- package_session_move() (Reschedule); its counsellor also inside move_counsellor_clients() (Move clients).
CREATE OR REPLACE FUNCTION public.package_sessions_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_reschedule boolean := current_setting('mfb.session_move', true) = 'on';
  v_counsellor_move boolean := current_setting('mfb.counsellor_move', true) = 'on';
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Sessions are never removed.';
  END IF;
  IF OLD.status = 'done' THEN
    RAISE EXCEPTION 'A session that is done cannot be changed.';
  END IF;
  IF (NEW.package_purchase_id, NEW.session_no, NEW.booked_at, NEW.booked_by, NEW.booked_by_name)
     IS DISTINCT FROM (OLD.package_purchase_id, OLD.session_no, OLD.booked_at, OLD.booked_by, OLD.booked_by_name) THEN
    RAISE EXCEPTION 'A session keeps its package, its number and who booked it.';
  END IF;
  IF (NEW.on_date, NEW.start_time, NEW.end_time) IS DISTINCT FROM (OLD.on_date, OLD.start_time, OLD.end_time) AND NOT v_reschedule THEN
    RAISE EXCEPTION 'A session is moved only with Reschedule.';
  END IF;
  IF NEW.counsellor_id IS DISTINCT FROM OLD.counsellor_id AND NOT (v_reschedule OR v_counsellor_move) THEN
    RAISE EXCEPTION 'A session is moved only with Reschedule.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER package_sessions_keep BEFORE UPDATE OR DELETE ON public.package_sessions
  FOR EACH ROW EXECUTE FUNCTION public.package_sessions_keep_trigger();

CREATE OR REPLACE FUNCTION public.package_session_moves_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'Reschedule history is never changed or removed.';
END;
$$;
CREATE TRIGGER package_session_moves_keep BEFORE UPDATE OR DELETE ON public.package_session_moves
  FOR EACH ROW EXECUTE FUNCTION public.package_session_moves_keep_trigger();

-- 2. The counsellor gets access to the client (same rule as presentations) -------------------------------------

ALTER TABLE public.client_counsellors ADD COLUMN session_id uuid REFERENCES public.package_sessions(id);
COMMENT ON COLUMN public.client_counsellors.session_id IS 'Assigned by this package session (booked or rescheduled with this counsellor).';
ALTER TABLE public.client_counsellors DROP CONSTRAINT client_counsellors_source;
ALTER TABLE public.client_counsellors ADD CONSTRAINT client_counsellors_source
  CHECK (num_nonnulls(booking_id, move_id, session_id) + at_go_live::int = 1);

CREATE OR REPLACE FUNCTION public.package_sessions_assign_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_client uuid;
BEGIN
  SELECT coalesce(k.client_id, a.client_id) INTO v_client
  FROM public.purchases k LEFT JOIN public.purchases a ON a.id = k.parent_purchase_id
  WHERE k.id = NEW.package_purchase_id;
  IF v_client IS NOT NULL THEN
    INSERT INTO public.client_counsellors (client_id, counsellor_id, session_id)
    VALUES (v_client, NEW.counsellor_id, NEW.id)
    ON CONFLICT (client_id, counsellor_id) WHERE ended_at IS NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER package_sessions_assign AFTER INSERT OR UPDATE OF counsellor_id ON public.package_sessions
  FOR EACH ROW EXECUTE FUNCTION public.package_sessions_assign_trigger();

-- 3. Who sees what: super admins all, a CRM the sessions of their own clients' packages -------------------------

ALTER TABLE public.package_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY package_sessions_select ON public.package_sessions FOR SELECT TO authenticated
  USING ((SELECT public.is_super_admin()) OR package_purchase_id IN (SELECT public.crm_package_ids()));
ALTER TABLE public.package_session_moves ENABLE ROW LEVEL SECURITY;
CREATE POLICY package_session_moves_select ON public.package_session_moves FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.id = package_session_moves.session_id));

-- 4. A session slot is booked for everyone ---------------------------------------------------------------------

-- Same as 20261121100000, plus the package sessions (booked or done).
CREATE OR REPLACE FUNCTION public.availability_booked(p_counsellor uuid, p_date date, p_start time, p_end time)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.presentation_bookings b
    WHERE b.counsellor_id = p_counsellor AND b.on_date = p_date AND b.status = 'booked'
      AND b.start_time < p_end AND b.end_time > p_start
  ) OR EXISTS (
    SELECT 1 FROM public.package_sessions s
    WHERE s.counsellor_id = p_counsellor AND s.on_date = p_date
      AND s.start_time < p_end AND s.end_time > p_start
  );
$$;

-- 5. The rules ---------------------------------------------------------------------------------------------------

-- The Monday of a date's calendar week (Mon–Sun).
CREATE OR REPLACE FUNCTION public.week_monday(p_date date)
RETURNS date LANGUAGE sql IMMUTABLE AS $$
  SELECT p_date - (extract(isodow FROM p_date)::int - 1);
$$;

-- Paid in total for a started package (payments that count).
CREATE OR REPLACE FUNCTION public.package_paid_paise(p_package uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(pp.amount_paise), 0)::integer FROM public.package_payments pp
  WHERE pp.package_purchase_id = p_package AND pp.status = 'paid' AND pp.refund_status IS NULL AND pp.counted_at IS NOT NULL;
$$;

-- How many sessions the package has: as it was sold (the copy on its first payment), else the active package.
CREATE OR REPLACE FUNCTION public.package_sessions_total(p_package uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT pp.sessions FROM public.package_payments pp
     WHERE pp.package_purchase_id = p_package AND pp.status = 'paid' AND pp.refund_status IS NULL AND pp.counted_at IS NOT NULL
     ORDER BY pp.counted_at, pp.created_at, pp.id LIMIT 1),
    (SELECT k.sessions FROM public.packages k WHERE k.is_active),
    8);
$$;

-- Paid in total needed before a session (milestones from Settings, never more than the package amount):
-- the milestone of that session, or of the nearest earlier one; a session after the last milestone needs the full
-- package amount. Default: ₹10,000 / 1 · ₹15,000 / 2 · ₹25,000 / 3 · ₹31,500 / 4 · full for 5–8.
CREATE OR REPLACE FUNCTION public.package_session_required(p_session integer, p_total integer)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH m AS (
    SELECT (e->>'session')::integer AS session, least((e->>'paid_paise')::integer, p_total) AS paid_paise
    FROM public.packages k CROSS JOIN LATERAL jsonb_array_elements(k.milestones) e
    WHERE k.is_active
  )
  SELECT CASE WHEN p_session > coalesce((SELECT max(m.session) FROM m), 0) THEN p_total
              ELSE coalesce((SELECT max(m.paid_paise) FROM m WHERE m.session <= p_session), 0) END;
$$;

-- Why a date is not allowed for the next session of a package (p_session empty) or for moving a booked session
-- (p_session = that session); empty = the date is allowed. Order: passed · outside the weeks · the gap · one per week.
CREATE OR REPLACE FUNCTION public.package_session_day_reason(p_package uuid, p_date date, p_session uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  s public.package_sessions;
  prev public.package_sessions;
  v_monday date;
BEGIN
  IF p_session IS NOT NULL THEN
    SELECT * INTO s FROM public.package_sessions WHERE id = p_session;
    SELECT * INTO prev FROM public.package_sessions WHERE package_purchase_id = s.package_purchase_id AND session_no = s.session_no - 1;
  ELSE
    SELECT * INTO prev FROM public.package_sessions WHERE package_purchase_id = p_package ORDER BY session_no DESC LIMIT 1;
  END IF;

  IF p_date < v_today THEN
    RETURN 'This date has passed.';
  END IF;
  IF p_session IS NOT NULL THEN
    v_monday := public.week_monday(s.on_date);
    IF public.week_monday(p_date) <> v_monday THEN
      RETURN 'A session can be moved only inside its own week (' || to_char(v_monday, 'Dy FMDD Mon') || ' to ' || to_char(v_monday + 6, 'Dy FMDD Mon') || ').';
    END IF;
  ELSIF p_date > public.week_monday(v_today) + 13 THEN
    RETURN 'Pick a date in this week or next week.';
  END IF;
  IF prev.id IS NOT NULL THEN
    IF p_date < prev.on_date + 5 THEN
      RETURN 'Needs 4 days after ' || to_char(prev.on_date, 'FMDay') || '''s session.';
    END IF;
    IF public.week_monday(p_date) = public.week_monday(prev.on_date) THEN
      RETURN 'One session per week: Session ' || prev.session_no || ' is in this week.';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

-- Who may work on a package's sessions: the client's CRM, or a super admin. Returns the role; stops otherwise.
CREATE OR REPLACE FUNCTION public.package_session_staff(p_package uuid, p_by uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role text;
  k public.purchases;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = p_by AND is_active;
  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'crm') THEN
    RAISE EXCEPTION 'Only CRM and super admins can book sessions.';
  END IF;
  SELECT * INTO k FROM public.purchases WHERE id = p_package AND kind = 'package';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This package was not found.';
  END IF;
  IF v_role = 'crm' AND k.crm_id IS DISTINCT FROM p_by THEN
    RAISE EXCEPTION 'Only this client''s CRM can book their sessions.';
  END IF;
  IF k.status <> 'paid' THEN
    RAISE EXCEPTION 'This package has not started.';
  END IF;
  RETURN v_role;
END;
$$;

-- Why the next session of a package cannot be booked right now; empty = it can. p_needed = the amount still to pay
-- when the reason is the payment.
CREATE OR REPLACE FUNCTION public.package_session_blocked(p_package uuid, OUT session_no integer, OUT sessions integer,
                                                          OUT reason text, OUT needed_paise integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_open integer;
  v_total integer := (SELECT amount_paise FROM public.purchases WHERE id = p_package);
BEGIN
  sessions := public.package_sessions_total(p_package);
  session_no := (SELECT count(*) FROM public.package_sessions WHERE package_purchase_id = p_package) + 1;
  SELECT s.session_no INTO v_open FROM public.package_sessions s
  WHERE s.package_purchase_id = p_package AND s.status <> 'done' ORDER BY s.session_no LIMIT 1;
  IF v_open IS NOT NULL THEN
    reason := 'Session ' || v_open || ' must be marked done first.';
  ELSIF session_no > sessions THEN
    reason := 'All ' || sessions || ' sessions are completed.';
  ELSE
    needed_paise := public.package_session_required(session_no, v_total) - public.package_paid_paise(p_package);
    IF needed_paise > 0 THEN
      reason := public.rupees_text(needed_paise) || ' needed to unlock Session ' || session_no || '.';
    ELSE
      needed_paise := NULL;
    END IF;
  END IF;
END;
$$;

-- What "Book session" (p_session empty) or "Reschedule" (p_session = the booked session) shows:
--   {session_no, sessions, blocked, needed_paise, from, to,
--    days:  [{date, reason}]  every date of the window; reason empty = allowed,
--    slots: [{counsellor_id, counsellor_name, on_date, start_time, end_time}]  free future slots on the allowed dates}
CREATE OR REPLACE FUNCTION public.package_session_options(p_package uuid, p_session uuid, p_by uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  s public.package_sessions;
  b record;
  v_no integer;
  v_blocked text;
  v_needed integer;
  v_from date;
  v_to date;
  v_days jsonb;
  v_slots jsonb;
BEGIN
  PERFORM public.package_session_staff(p_package, p_by);
  IF p_session IS NULL THEN
    SELECT * INTO b FROM public.package_session_blocked(p_package);
    v_no := b.session_no;
    v_blocked := b.reason;
    v_needed := b.needed_paise;
    v_from := v_today;
    v_to := public.week_monday(v_today) + 13;
  ELSE
    SELECT * INTO s FROM public.package_sessions WHERE id = p_session AND package_purchase_id = p_package;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This session was not found.';
    END IF;
    v_no := s.session_no;
    v_from := greatest(v_today, public.week_monday(s.on_date));
    v_to := public.week_monday(s.on_date) + 6;
    IF s.status = 'done' THEN
      v_blocked := 'This session is already done.';
    ELSIF v_to < v_today THEN
      v_blocked := 'The week of this session is over, so it cannot be moved.';
    END IF;
  END IF;

  IF v_blocked IS NOT NULL THEN
    v_days := '[]'::jsonb;
    v_slots := '[]'::jsonb;
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object('date', d.day, 'reason', public.package_session_day_reason(p_package, d.day, p_session)) ORDER BY d.day), '[]'::jsonb)
    INTO v_days
    FROM (SELECT g::date AS day FROM generate_series(v_from::timestamp, v_to::timestamp, interval '1 day') g) d;

    SELECT coalesce(jsonb_agg(jsonb_build_object('counsellor_id', x.id, 'counsellor_name', x.full_name, 'on_date', x.on_date,
                                                 'start_time', x.start_time, 'end_time', x.end_time)
                              ORDER BY x.on_date, x.full_name, x.start_time), '[]'::jsonb)
    INTO v_slots
    FROM (
      SELECT p.id, p.full_name, sl.on_date, sl.start_time, sl.end_time
      FROM public.profiles p
      CROSS JOIN LATERAL public.counsellor_slots(p.id, v_from, v_to) sl
      WHERE p.role = 'counsellor' AND p.is_active AND sl.state = 'free'
        AND (sl.on_date + sl.start_time) AT TIME ZONE 'Asia/Kolkata' > now()
        AND public.package_session_day_reason(p_package, sl.on_date, p_session) IS NULL
    ) x;
  END IF;

  RETURN jsonb_build_object('session_no', v_no, 'sessions', public.package_sessions_total(p_package), 'blocked', v_blocked,
                            'needed_paise', v_needed, 'from', v_from, 'to', v_to, 'days', v_days, 'slots', v_slots);
END;
$$;

-- 6. Book and reschedule -----------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.package_session_book(p_package uuid, p_counsellor uuid, p_date date, p_start time, p_by uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  b record;
  v_reason text;
  v_end time;
  v_state text;
  v_id uuid;
BEGIN
  PERFORM public.package_session_staff(p_package, p_by);
  -- One booking at a time per package.
  PERFORM 1 FROM public.purchases WHERE id = p_package FOR UPDATE;

  SELECT * INTO b FROM public.package_session_blocked(p_package);
  IF b.reason IS NOT NULL THEN
    RAISE EXCEPTION '%', b.reason;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_counsellor AND role = 'counsellor' AND is_active) THEN
    RAISE EXCEPTION 'Choose an active counsellor.';
  END IF;
  IF p_date IS NULL OR p_start IS NULL THEN
    RAISE EXCEPTION 'Pick a slot.';
  END IF;
  v_reason := public.package_session_day_reason(p_package, p_date, NULL);
  IF v_reason IS NOT NULL THEN
    RAISE EXCEPTION '%', v_reason;
  END IF;

  -- One booking at a time per counsellor and day (the same lock as report presentations); the unique index is the
  -- last guard.
  PERFORM pg_advisory_xact_lock(hashtextextended('booking:' || p_counsellor || ':' || p_date, 0));
  SELECT sl.end_time, sl.state INTO v_end, v_state
  FROM public.counsellor_slots(p_counsellor, p_date, p_date) sl WHERE sl.start_time = p_start;
  IF v_state IS DISTINCT FROM 'free' THEN
    RAISE EXCEPTION 'This slot is no longer free. Pick another.';
  END IF;
  IF (p_date + p_start) AT TIME ZONE 'Asia/Kolkata' <= now() THEN
    RAISE EXCEPTION 'This slot has already started. Pick a later one.';
  END IF;

  BEGIN
    INSERT INTO public.package_sessions (package_purchase_id, session_no, counsellor_id, on_date, start_time, end_time, booked_by, booked_by_name)
    VALUES (p_package, b.session_no, p_counsellor, p_date, p_start, v_end, p_by, (SELECT full_name FROM public.profiles WHERE id = p_by))
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This slot was just booked by someone else. Pick another.';
  END;
  RETURN v_id;
END;
$$;

-- Reschedule: a booked session moves to another free slot in the same calendar week (any active counsellor).
CREATE OR REPLACE FUNCTION public.package_session_move(p_session uuid, p_counsellor uuid, p_date date, p_start time, p_by uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.package_sessions;
  v_reason text;
  v_end time;
  v_state text;
BEGIN
  SELECT * INTO s FROM public.package_sessions WHERE id = p_session FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This session was not found.';
  END IF;
  PERFORM public.package_session_staff(s.package_purchase_id, p_by);
  IF s.status <> 'booked' THEN
    RAISE EXCEPTION 'This session is already done.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_counsellor AND role = 'counsellor' AND is_active) THEN
    RAISE EXCEPTION 'Choose an active counsellor.';
  END IF;
  IF p_date IS NULL OR p_start IS NULL THEN
    RAISE EXCEPTION 'Pick a slot.';
  END IF;
  IF (p_counsellor, p_date, p_start) IS NOT DISTINCT FROM (s.counsellor_id, s.on_date, s.start_time) THEN
    RAISE EXCEPTION 'Pick a different slot.';
  END IF;
  v_reason := public.package_session_day_reason(s.package_purchase_id, p_date, s.id);
  IF v_reason IS NOT NULL THEN
    RAISE EXCEPTION '%', v_reason;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('booking:' || p_counsellor || ':' || p_date, 0));
  SELECT sl.end_time, sl.state INTO v_end, v_state
  FROM public.counsellor_slots(p_counsellor, p_date, p_date) sl WHERE sl.start_time = p_start;
  IF v_state IS DISTINCT FROM 'free' THEN
    RAISE EXCEPTION 'This slot is no longer free. Pick another.';
  END IF;
  IF (p_date + p_start) AT TIME ZONE 'Asia/Kolkata' <= now() THEN
    RAISE EXCEPTION 'This slot has already started. Pick a later one.';
  END IF;

  INSERT INTO public.package_session_moves (session_id, from_counsellor_id, from_date, from_start, from_end,
                                            to_counsellor_id, to_date, to_start, to_end, moved_by, moved_by_name)
  VALUES (s.id, s.counsellor_id, s.on_date, s.start_time, s.end_time, p_counsellor, p_date, p_start, v_end,
          p_by, (SELECT full_name FROM public.profiles WHERE id = p_by));

  PERFORM set_config('mfb.session_move', 'on', true);
  BEGIN
    UPDATE public.package_sessions SET counsellor_id = p_counsellor, on_date = p_date, start_time = p_start, end_time = v_end
    WHERE id = s.id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This slot was just booked by someone else. Pick another.';
  END;
  PERFORM set_config('mfb.session_move', 'off', true);
END;
$$;

-- 7. What the CRM panel reads -------------------------------------------------------------------------------------

-- The sessions of one package with the counsellors' names and every reschedule, for the signed-in CRM (own clients)
-- or super admin. Nothing else about the client or the counsellor.
CREATE OR REPLACE FUNCTION public.crm_package_sessions(p_package uuid)
RETURNS TABLE (id uuid, session_no integer, counsellor_id uuid, counsellor_name text, on_date date, start_time time, end_time time,
               status text, booked_at timestamptz, booked_by_name text, done_at timestamptz, done_by_name text, moves jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (
    SELECT p.id, p.role FROM public.profiles p
    WHERE p.auth_user_id = (SELECT auth.uid()) AND p.is_active AND p.role IN ('super_admin', 'crm')
    LIMIT 1
  ), k AS (
    SELECT pu.id FROM public.purchases pu, me
    WHERE pu.id = p_package AND pu.kind = 'package' AND (me.role = 'super_admin' OR pu.crm_id = me.id)
  )
  SELECT s.id, s.session_no::integer, s.counsellor_id, (SELECT p.full_name FROM public.profiles p WHERE p.id = s.counsellor_id),
         s.on_date, s.start_time, s.end_time, s.status, s.booked_at, s.booked_by_name, s.done_at, s.done_by_name,
         (SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'moved_at', m.moved_at, 'moved_by_name', m.moved_by_name,
                    'from_counsellor_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = m.from_counsellor_id),
                    'from_date', m.from_date, 'from_start', m.from_start, 'from_end', m.from_end,
                    'to_counsellor_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = m.to_counsellor_id),
                    'to_date', m.to_date, 'to_start', m.to_start, 'to_end', m.to_end) ORDER BY m.moved_at), '[]'::jsonb)
          FROM public.package_session_moves m WHERE m.session_id = s.id)
  FROM public.package_sessions s
  WHERE s.package_purchase_id IN (SELECT k.id FROM k)
  ORDER BY s.session_no;
$$;

-- 8. Move clients (counsellor): upcoming sessions move too -----------------------------------------------------------

ALTER TABLE public.counsellor_client_moves ADD COLUMN session_ids uuid[] NOT NULL DEFAULT '{}';
COMMENT ON COLUMN public.counsellor_client_moves.session_ids IS 'The upcoming package sessions that moved to the new counsellor (same date and time).';

-- Same as 20261121600000, plus the upcoming sessions (booked, slot not started yet).
CREATE OR REPLACE FUNCTION public.counsellor_move_clashes(p_from uuid, p_to uuid)
RETURNS TABLE (booking_id uuid, on_date date, start_time time, end_time time, client_name text, client_phone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT x.id, x.on_date, x.start_time, x.end_time, x.full_name, x.phone
  FROM (
    SELECT b.id, b.on_date, b.start_time, b.end_time, c.full_name, pu.phone
    FROM public.presentation_bookings b
    JOIN public.purchases pu ON pu.id = b.purchase_id
    LEFT JOIN public.clients c ON c.id = pu.client_id
    WHERE b.counsellor_id = p_from AND b.status = 'booked' AND b.done_at IS NULL
      AND (b.on_date + b.start_time) AT TIME ZONE 'Asia/Kolkata' > now()
    UNION ALL
    SELECT s.id, s.on_date, s.start_time, s.end_time, c.full_name, k.phone
    FROM public.package_sessions s
    JOIN public.purchases k ON k.id = s.package_purchase_id
    LEFT JOIN public.clients c ON c.id = k.client_id
    WHERE s.counsellor_id = p_from AND s.status = 'booked'
      AND (s.on_date + s.start_time) AT TIME ZONE 'Asia/Kolkata' > now()
  ) x
  WHERE NOT EXISTS (SELECT 1 FROM public.counsellor_slots(p_to, x.on_date, x.on_date) sl
                    WHERE sl.start_time = x.start_time AND sl.state = 'free')
  ORDER BY x.on_date, x.start_time;
$$;

-- Returns {"clients": n, "presentations": n, "sessions": n}.
CREATE OR REPLACE FUNCTION public.move_counsellor_clients(p_from uuid, p_to uuid, p_by uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_date date;
  v_clients uuid[];
  v_bookings uuid[];
  v_sessions uuid[];
  v_move uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_by AND role = 'super_admin' AND is_active) THEN
    RAISE EXCEPTION 'Only super admins can move clients.';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from = p_to
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_from AND role = 'counsellor') THEN
    RAISE EXCEPTION 'Choose another counsellor.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_to AND role = 'counsellor' AND is_active) THEN
    RAISE EXCEPTION 'The new counsellor must be an active counsellor.';
  END IF;

  -- One move at a time; and no booking on the days involved meanwhile (same locks as the booking functions).
  PERFORM pg_advisory_xact_lock(hashtextextended('counsellor-move', 0));
  FOR v_date IN
    SELECT b.on_date FROM public.presentation_bookings b
    WHERE b.counsellor_id = p_from AND b.status = 'booked' AND b.done_at IS NULL
      AND (b.on_date + b.start_time) AT TIME ZONE 'Asia/Kolkata' > now()
    UNION
    SELECT s.on_date FROM public.package_sessions s
    WHERE s.counsellor_id = p_from AND s.status = 'booked'
      AND (s.on_date + s.start_time) AT TIME ZONE 'Asia/Kolkata' > now()
    ORDER BY 1
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('booking:' || p_to || ':' || v_date, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('booking:' || p_from || ':' || v_date, 0));
  END LOOP;

  IF EXISTS (SELECT 1 FROM public.counsellor_move_clashes(p_from, p_to)) THEN
    RAISE EXCEPTION 'The new counsellor is not free at some of these times. Pick another counsellor.';
  END IF;

  SELECT coalesce(array_agg(b.id ORDER BY b.on_date, b.start_time), '{}') INTO v_bookings
  FROM public.presentation_bookings b
  WHERE b.counsellor_id = p_from AND b.status = 'booked' AND b.done_at IS NULL
    AND (b.on_date + b.start_time) AT TIME ZONE 'Asia/Kolkata' > now();
  SELECT coalesce(array_agg(s.id ORDER BY s.on_date, s.start_time), '{}') INTO v_sessions
  FROM public.package_sessions s
  WHERE s.counsellor_id = p_from AND s.status = 'booked'
    AND (s.on_date + s.start_time) AT TIME ZONE 'Asia/Kolkata' > now();
  SELECT coalesce(array_agg(DISTINCT x), '{}') INTO v_clients FROM (
    SELECT client_id AS x FROM public.client_counsellors WHERE counsellor_id = p_from AND ended_at IS NULL
    UNION
    SELECT pu.client_id FROM public.presentation_bookings b JOIN public.purchases pu ON pu.id = b.purchase_id
    WHERE b.id = ANY (v_bookings) AND pu.client_id IS NOT NULL
    UNION
    SELECT k.client_id FROM public.package_sessions s JOIN public.purchases k ON k.id = s.package_purchase_id
    WHERE s.id = ANY (v_sessions) AND k.client_id IS NOT NULL
  ) s;

  INSERT INTO public.counsellor_client_moves (from_counsellor_id, to_counsellor_id, client_ids, booking_ids, session_ids, moved_by, moved_by_name)
  VALUES (p_from, p_to, v_clients, v_bookings, v_sessions, p_by, (SELECT full_name FROM public.profiles WHERE id = p_by))
  RETURNING id INTO v_move;

  UPDATE public.client_counsellors SET ended_at = now(), ended_by_move = v_move
  WHERE counsellor_id = p_from AND ended_at IS NULL;
  INSERT INTO public.client_counsellors (client_id, counsellor_id, move_id)
  SELECT x, p_to, v_move FROM unnest(v_clients) x
  ON CONFLICT (client_id, counsellor_id) WHERE ended_at IS NULL DO NOTHING;

  PERFORM set_config('mfb.counsellor_move', 'on', true);
  UPDATE public.presentation_bookings SET counsellor_id = p_to WHERE id = ANY (v_bookings);
  UPDATE public.package_sessions SET counsellor_id = p_to WHERE id = ANY (v_sessions);
  PERFORM set_config('mfb.counsellor_move', 'off', true);

  RETURN jsonb_build_object('clients', cardinality(v_clients), 'presentations', cardinality(v_bookings), 'sessions', cardinality(v_sessions));
END;
$$;

-- Same as 20261121600000, plus: not while they have upcoming sessions.
CREATE OR REPLACE FUNCTION public.profiles_keep_counsellor_clients_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.role = 'counsellor' AND OLD.is_active AND NOT NEW.is_active
     AND (EXISTS (SELECT 1 FROM public.client_counsellors WHERE counsellor_id = OLD.id AND ended_at IS NULL)
          OR EXISTS (SELECT 1 FROM public.presentation_bookings b
                     WHERE b.counsellor_id = OLD.id AND b.status = 'booked' AND b.done_at IS NULL
                       AND (b.on_date + b.start_time) AT TIME ZONE 'Asia/Kolkata' > now())
          OR EXISTS (SELECT 1 FROM public.package_sessions s
                     WHERE s.counsellor_id = OLD.id AND s.status = 'booked'
                       AND (s.on_date + s.start_time) AT TIME ZONE 'Asia/Kolkata' > now())) THEN
    RAISE EXCEPTION 'Move their clients first.';
  END IF;
  RETURN NEW;
END;
$$;

-- 9. Who may call the functions --------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.package_sessions_keep_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_moves_keep_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_sessions_assign_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.availability_booked(uuid, date, time, time) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.week_monday(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_paid_paise(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_sessions_total(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_required(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_day_reason(uuid, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_staff(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_blocked(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_options(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_book(uuid, uuid, date, time, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_move(uuid, uuid, date, time, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.counsellor_move_clashes(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.move_counsellor_clients(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.profiles_keep_counsellor_clients_trigger() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.availability_booked(uuid, date, time, time) TO service_role;
GRANT EXECUTE ON FUNCTION public.package_session_required(integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.package_session_options(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.package_session_book(uuid, uuid, date, time, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.package_session_move(uuid, uuid, date, time, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.counsellor_move_clashes(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.move_counsellor_clients(uuid, uuid, uuid) TO service_role;
-- crm_package_sessions() checks the signed-in user itself.
REVOKE ALL ON FUNCTION public.crm_package_sessions(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_package_sessions(uuid) TO authenticated, service_role;

COMMIT;
