-- Remove Session feedback (owner, 2026-12-03): the CRM no longer asks the client for feedback or a rating after a
-- session. Run after 20261130000000_session_feedback.sql.
--
-- !! THIS FILE DELETES DATA (owner's request, 2026-12-03: "remove that also from the db"). In plain words:
--   * DROPS the table session_feedback, with every rating and feedback text saved in it.
--   * DELETES every Final feedback call (calls.kind = 'final_feedback') and its call history lines (call_logs). The
--     call history protection (trigger call_logs_keep) is switched off for that one delete and switched on again in
--     the same transaction.
--   * DROPS the functions that only served feedback: session_feedback_save(), session_feedback_insert(),
--     session_feedback_keep_trigger(), call_mark_with_feedback(), crm_package_feedback(), crm_feedback_pending(),
--     active_counsellor_id().
--   * Puts the allowed-values lists back as they were before Session feedback (narrower): calls.kind without
--     'final_feedback', calls.outcome without 'feedback_received', call_logs.event without 'feedback_received'. Only
--     the rows deleted above used those values.
-- Nothing else is removed: sessions, session notes, every other call and its history, payments and packages stay.
--
-- Functions put back to their bodies from before Session feedback (same names, arguments and results):
--   call_mark()                 as in 20261128100000_crm_calls.sql
--   crm_calls_sync()            as in 20261128100000_crm_calls.sql      (no Final feedback call)
--   crm_tasks()                 as in 20261128100000_crm_calls.sql
--   package_session_options()   as in 20261128000000_package_sessions.sql
--   package_session_book()      as in 20261128000000_package_sessions.sql (no "Save the Session N feedback first.")
--   crm_package_progress()      as in 20261129100000_crm_dashboard.sql
--
-- Checks: docs/tasks/44-remove-session-feedback-verify.sql

BEGIN;

-- 1. The functions as they were before Session feedback -----------------------------------------------------------

CREATE OR REPLACE FUNCTION public.crm_calls_sync(p_package uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  k public.purchases;
  s public.package_sessions;
  last public.package_sessions;
  v_total integer;
  v_next integer;
  v_needed integer;
  v_label text;
  v_id uuid;
BEGIN
  SELECT * INTO k FROM public.purchases WHERE id = p_package AND kind = 'package' AND status = 'paid';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_total := public.package_sessions_total(k.id);

  -- Welcome call: from the start of the package until Session 1 is booked.
  IF NOT EXISTS (SELECT 1 FROM public.package_sessions WHERE package_purchase_id = k.id) THEN
    v_id := NULL;
    INSERT INTO public.calls (purchase_id, kind, session_no, created_at, due_at)
    VALUES (k.id, 'welcome', 1, now(), public.add_working_hours(now(), 2))
    ON CONFLICT (purchase_id, kind) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NOT NULL THEN
      INSERT INTO public.call_logs (call_id, entry, event, note) VALUES (v_id, 'event', 'created', 'Package started');
    END IF;
  END IF;

  FOR s IN SELECT * FROM public.package_sessions WHERE package_purchase_id = k.id ORDER BY session_no LOOP
    v_label := 'Session ' || s.session_no || ' booked: ' || coalesce((SELECT full_name FROM public.profiles WHERE id = s.counsellor_id), 'Counsellor')
               || ', ' || public.presentation_label(s.on_date, s.start_time);
    -- The call that asked for this booking closes.
    IF s.session_no = 1 THEN
      PERFORM public.crm_call_close(k.id, 'welcome', 'session_booked', v_label, s.booked_by, s.booked_by_name);
    END IF;
    PERFORM public.crm_call_close(k.id, 'session_booking_' || s.session_no, 'session_booked', v_label, s.booked_by, s.booked_by_name);
    PERFORM public.crm_call_close(k.id, 'instalment_' || s.session_no, 'session_booked', v_label, s.booked_by, s.booked_by_name);
    -- Its Reminder call.
    IF s.status = 'done' THEN
      PERFORM public.crm_call_close(k.id, 'reminder_' || s.session_no, 'session_done', 'Session ' || s.session_no || ' done', s.done_by, s.done_by_name);
    ELSIF NOT EXISTS (SELECT 1 FROM public.calls WHERE purchase_id = k.id AND kind = 'reminder_' || s.session_no) THEN
      PERFORM public.crm_reminder_set(s.id);
    END IF;
  END LOOP;

  -- After a session is done: the call for the next session, by the payment milestones at this moment.
  SELECT * INTO last FROM public.package_sessions WHERE package_purchase_id = k.id ORDER BY session_no DESC LIMIT 1;
  IF last.id IS NOT NULL AND last.status = 'done' AND last.session_no < v_total THEN
    v_next := last.session_no + 1;
    IF NOT EXISTS (SELECT 1 FROM public.calls WHERE purchase_id = k.id AND kind IN ('session_booking_' || v_next, 'instalment_' || v_next)) THEN
      v_needed := greatest(public.package_session_required(v_next, k.amount_paise) - public.package_paid_paise(k.id), 0);
      v_id := NULL;
      INSERT INTO public.calls (purchase_id, kind, session_no, created_at, due_at)
      VALUES (k.id, CASE WHEN v_needed > 0 THEN 'instalment_' ELSE 'session_booking_' END || v_next, v_next, now(), public.add_working_hours(now(), 2))
      ON CONFLICT (purchase_id, kind) DO NOTHING
      RETURNING id INTO v_id;
      IF v_id IS NOT NULL THEN
        INSERT INTO public.call_logs (call_id, entry, event, note)
        VALUES (v_id, 'event', 'created',
                CASE WHEN v_needed > 0 THEN public.rupees_text(v_needed) || ' needed for Session ' || v_next
                     ELSE 'Session ' || v_next || ' is already paid' END);
      END IF;
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.call_mark(p_call uuid, p_by uuid, p_choice text, p_reason text, p_note text, p_follow_up timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c public.calls;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_reason text := p_reason;
  v_follow_up timestamptz := p_follow_up;
  v_choice text := p_choice;
  v_crm boolean;
  v_role text;
BEGIN
  SELECT * INTO c FROM public.calls WHERE id = p_call FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This call was not found.';
  END IF;
  IF c.status <> 'open' THEN
    RAISE EXCEPTION 'This call is already closed.';
  END IF;
  IF p_choice IS NULL OR p_choice NOT IN ('talked', 'not_picked', 'not_interested') THEN
    RAISE EXCEPTION 'Choose what happened on the call.';
  END IF;
  IF length(v_note) > 2000 THEN
    RAISE EXCEPTION 'The note is too long (2,000 characters at most).';
  END IF;

  v_crm := c.kind = 'welcome' OR c.kind ~ '^(reminder|session_booking|instalment)_';
  IF v_crm THEN
    SELECT role INTO v_role FROM public.profiles WHERE id = p_by AND is_active;
    IF v_role IS DISTINCT FROM 'super_admin'
       AND NOT (v_role = 'crm' AND EXISTS (SELECT 1 FROM public.purchases k WHERE k.id = c.purchase_id AND k.crm_id = p_by)) THEN
      RAISE EXCEPTION 'Only this client''s CRM can mark this call.';
    END IF;
    IF p_choice = 'not_interested' THEN
      RAISE EXCEPTION 'A CRM call cannot be marked Not interested.';
    END IF;
    IF c.kind LIKE 'reminder\_%' AND p_choice = 'talked' THEN
      v_choice := 'confirmed';
    END IF;
  END IF;

  IF v_choice IN ('talked', 'not_picked') THEN
    IF c.kind = 'pending_payment' THEN
      IF v_follow_up IS NULL OR v_follow_up <= now() OR v_follow_up > public.pending_follow_up_last(now()) THEN
        RAISE EXCEPTION 'Pick a follow-up date and time within 3 working days.';
      END IF;
    ELSIF v_follow_up IS NULL OR v_follow_up <= now() OR v_follow_up > public.add_working_hours(now(), 18) THEN
      RAISE EXCEPTION 'Pick a follow-up date and time within 2 working days.';
    END IF;
  ELSE
    v_follow_up := NULL;
  END IF;

  IF v_choice = 'not_interested' THEN
    IF c.kind IN ('package', 'pending_payment')
       AND EXISTS (SELECT 1 FROM public.package_payments pp
                   WHERE pp.purchase_id = c.purchase_id AND pp.status = 'paid' AND pp.refund_status IS NULL AND pp.counted_at IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_by AND role = 'super_admin' AND is_active) THEN
      RAISE EXCEPTION 'A package payment is already received. Only an admin can mark Not interested.';
    END IF;
    IF (SELECT count(*) FROM public.call_logs WHERE call_id = c.id AND entry = 'call') < 2 THEN
      RAISE EXCEPTION 'At least 2 calls are needed first.';
    END IF;
    IF v_reason IS NULL OR v_reason NOT IN ('too_costly', 'not_now', 'wrong_number', 'other') THEN
      RAISE EXCEPTION 'Choose a reason.';
    END IF;
  ELSE
    v_reason := NULL;
  END IF;

  INSERT INTO public.call_logs (call_id, entry, choice, reason, note, follow_up_at, by_profile_id, by_name)
  VALUES (c.id, 'call', v_choice, v_reason, v_note, v_follow_up, p_by,
          (SELECT full_name FROM public.profiles WHERE id = p_by));

  IF v_choice IN ('talked', 'not_picked') THEN
    UPDATE public.calls SET due_at = v_follow_up WHERE id = c.id;
  ELSIF v_choice = 'confirmed' THEN
    UPDATE public.calls SET status = 'closed', outcome = 'done', closed_at = now() WHERE id = c.id;
  ELSE
    UPDATE public.calls SET status = 'closed', outcome = 'not_interested', closed_at = now() WHERE id = c.id;
    IF c.kind = 'payment' THEN
      UPDATE public.purchases SET closed_at = now(), closed_reason = 'not_interested'
      WHERE id = c.purchase_id AND status = 'not_paid' AND closed_at IS NULL;
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_tasks()
RETURNS TABLE (call_id uuid, kind text, session_no integer, due_at timestamptz, package_id uuid, parent_purchase_id uuid,
               client_name text, phone text, crm_id uuid, crm_name text, prior_calls integer,
               paid_paise integer, total_paise integer, needed_paise integer, can_book boolean,
               session_id uuid, counsellor_name text, on_date date, start_time time, end_time time, last_done_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (
    SELECT p.id, p.role FROM public.profiles p
    WHERE p.auth_user_id = (SELECT auth.uid()) AND p.is_active AND p.role IN ('super_admin', 'crm')
    LIMIT 1
  )
  SELECT c.id, regexp_replace(c.kind, '_[0-9]+$', ''), c.session_no::integer, c.due_at, k.id, k.parent_purchase_id,
         coalesce((SELECT cl.full_name FROM public.clients cl WHERE cl.id = k.client_id),
                  (SELECT cl.full_name FROM public.clients cl WHERE right(cl.phone, 10) = right(k.phone, 10) ORDER BY cl.created_at LIMIT 1)),
         k.phone, k.crm_id, (SELECT p.full_name FROM public.profiles p WHERE p.id = k.crm_id),
         (SELECT count(*)::integer FROM public.call_logs l WHERE l.call_id = c.id AND l.entry = 'call'),
         paid.paise, k.amount_paise,
         greatest(public.package_session_required(c.session_no, k.amount_paise) - paid.paise, 0),
         c.kind NOT LIKE 'reminder\_%' AND (SELECT b.reason IS NULL FROM public.package_session_blocked(k.id) b),
         s.id, (SELECT p.full_name FROM public.profiles p WHERE p.id = s.counsellor_id), s.on_date, s.start_time, s.end_time,
         (SELECT max(d.done_at) FROM public.package_sessions d WHERE d.package_purchase_id = k.id)
  FROM public.calls c
  JOIN public.purchases k ON k.id = c.purchase_id AND k.kind = 'package'
  CROSS JOIN me
  CROSS JOIN LATERAL (SELECT public.package_paid_paise(k.id) AS paise) paid
  LEFT JOIN public.package_sessions s ON c.kind LIKE 'reminder\_%' AND s.package_purchase_id = k.id AND s.session_no = c.session_no
  WHERE c.status = 'open' AND c.created_at <= now()
    AND (c.kind = 'welcome' OR c.kind ~ '^(reminder|session_booking|instalment)_')
    AND (me.role = 'super_admin' OR k.crm_id = me.id)
  ORDER BY c.due_at, c.id;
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

CREATE OR REPLACE FUNCTION public.crm_package_progress()
RETURNS TABLE (package_id uuid, sessions_done integer, sessions integer,
               next_session_no integer, next_on_date date, next_start_time time, next_end_time time,
               call_kind text, call_session_no integer, call_shows_at timestamptz, call_due_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (
    SELECT p.id, p.role FROM public.profiles p
    WHERE p.auth_user_id = (SELECT auth.uid()) AND p.is_active AND p.role IN ('super_admin', 'crm')
    LIMIT 1
  )
  SELECT k.id,
         (SELECT count(*)::integer FROM public.package_sessions s WHERE s.package_purchase_id = k.id AND s.status = 'done'),
         public.package_sessions_total(k.id),
         n.session_no::integer, n.on_date, n.start_time, n.end_time,
         regexp_replace(c.kind, '_[0-9]+$', ''), c.session_no::integer, c.created_at, c.due_at
  FROM public.purchases k
  CROSS JOIN me
  -- The session that is booked and not done yet (one at a time).
  LEFT JOIN LATERAL (
    SELECT s.session_no, s.on_date, s.start_time, s.end_time FROM public.package_sessions s
    WHERE s.package_purchase_id = k.id AND s.status = 'booked' ORDER BY s.session_no LIMIT 1
  ) n ON true
  -- The open CRM call, soonest due.
  LEFT JOIN LATERAL (
    SELECT x.kind, x.session_no, x.created_at, x.due_at FROM public.calls x
    WHERE x.purchase_id = k.id AND x.status = 'open' AND (x.kind = 'welcome' OR x.kind ~ '^(reminder|session_booking|instalment)_')
    ORDER BY x.due_at LIMIT 1
  ) c ON true
  WHERE k.kind = 'package' AND k.status = 'paid' AND (me.role = 'super_admin' OR k.crm_id = me.id);
$$;

REVOKE ALL ON FUNCTION public.crm_calls_sync(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.call_mark(uuid, uuid, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_book(uuid, uuid, date, time, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_options(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_mark(uuid, uuid, text, text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.package_session_book(uuid, uuid, date, time, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.package_session_options(uuid, uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.crm_tasks() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_package_progress() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_tasks() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.crm_package_progress() TO authenticated, service_role;

-- 2. The feedback functions and the table (DELETES every saved rating and feedback text) ----------------------------

DO $$
BEGIN
  RAISE NOTICE 'Session feedback rows removed: %', (SELECT count(*) FROM public.session_feedback);
END;
$$;

DROP FUNCTION public.call_mark_with_feedback(uuid, uuid, text, text, text, timestamptz, integer, text);
DROP FUNCTION public.session_feedback_save(uuid, integer, text, uuid);
DROP FUNCTION public.session_feedback_insert(uuid, integer, text, uuid);
DROP FUNCTION public.crm_package_feedback(uuid);
DROP FUNCTION public.crm_feedback_pending();
DROP TABLE public.session_feedback;              -- its trigger, access rule and indexes go with it
DROP FUNCTION public.session_feedback_keep_trigger();
DROP FUNCTION public.active_counsellor_id();     -- used only by the session_feedback access rule

-- 3. The Final feedback calls and their history (DELETES them) -------------------------------------------------------

DO $$
BEGIN
  RAISE NOTICE 'Final feedback calls removed: %, with % call history lines',
    (SELECT count(*) FROM public.calls WHERE kind = 'final_feedback'),
    (SELECT count(*) FROM public.call_logs l JOIN public.calls c ON c.id = l.call_id WHERE c.kind = 'final_feedback');
END;
$$;

ALTER TABLE public.call_logs DISABLE TRIGGER call_logs_keep;
DELETE FROM public.call_logs l USING public.calls c WHERE c.id = l.call_id AND c.kind = 'final_feedback';
ALTER TABLE public.call_logs ENABLE TRIGGER call_logs_keep;
DELETE FROM public.calls WHERE kind = 'final_feedback';

-- 4. The allowed-values lists as they were before Session feedback --------------------------------------------------

ALTER TABLE public.calls DROP CONSTRAINT calls_kind_check;
ALTER TABLE public.calls ADD CONSTRAINT calls_kind_check
  CHECK (kind IN ('payment', 'assessment', 'booking', 'package', 'pending_payment', 'welcome')
         OR kind ~ '^(reminder|session_booking|instalment)_[1-9][0-9]?$');

ALTER TABLE public.calls DROP CONSTRAINT calls_outcome_check;
ALTER TABLE public.calls ADD CONSTRAINT calls_outcome_check
  CHECK (outcome IN ('done', 'not_interested', 'paid', 'assessment_completed', 'ended', 'before_go_live', 'booked', 'package_paid',
                     'not_needed', 'package_started', 'part_paid', 'session_booked', 'session_done'));

ALTER TABLE public.call_logs DROP CONSTRAINT call_logs_event_check;
ALTER TABLE public.call_logs ADD CONSTRAINT call_logs_event_check
  CHECK (event IN ('created', 'new_try', 'try_failed', 'paid', 'assessment_completed', 'ended', 'reopened',
                   'presentation_booked', 'booking_cancelled',
                   'package_paid', 'package_payment_failed', 'package_payment_not_completed', 'package_refund_needed',
                   'not_needed', 'package_part_paid', 'package_started',
                   'session_booked', 'session_done', 'session_rescheduled'));

COMMIT;
