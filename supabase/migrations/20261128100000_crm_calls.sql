-- CRM sessions, step 2 (owner, 2026-11-28): CRM calls — Welcome, Reminder, Session booking, Instalment.
-- Run after 20261128000001_package_sessions_keep_fix.sql.
--
-- REMOVES NOTHING. No DELETE, no DROP of a table, column or row, no TRUNCATE. No existing access rule is dropped or
-- changed: one rule is added next to them.
--
-- Allowed-values lists (CHECK rules) replaced by WIDER ones (owner's standing permission, 2026-11-20; no row is changed
-- or removed by them):
--   calls.kind + 'welcome', 'reminder_<n>', 'session_booking_<n>', 'instalment_<n>' (n = the session the call is about;
--   one call per package, kind and session) · calls.outcome + 'session_booked', 'session_done' ·
--   call_logs.choice + 'confirmed' (Talked to client on a Reminder call: it closes the call, no follow-up) ·
--   call_logs.event + 'session_booked', 'session_done', 'session_rescheduled'.
--
-- New bodies for existing functions (same names and arguments):
--   * call_mark(): the same rules as before for coordinators' calls; plus the CRM calls (no Not interested; Talked to
--     client closes a Reminder call; only the client's CRM or a super admin).
--   * calls_before_system_trigger() and calls_sync(): Payment, Assessment and Booking calls are never made on a Package
--     purchase (they belong to assessment purchases; before this file no call sat on a Package purchase).
--
-- In plain words (all calls sit on the Package purchase, for the client's CRM):
--   1. Welcome call: made when the package starts; due 2 working hours later; closes when Session 1 is booked.
--   2. Reminder call: one per booked session.
--        session before 11:00 am, or on a Sunday → shows at 4:00 pm and is due by 6:00 pm on the previous working day;
--        session at 11:00 am or later            → shows at 9:00 am and is due by 11:00 am on the session day.
--      When that due time has already passed at the moment of booking: it shows at once, due at once (never with a due
--      time in the past). Talked to client closes it; it also closes by itself when the session is marked done.
--      A reschedule moves it to match the new time (and reopens it when it was already closed).
--   3. Session booking call: made when a session is marked done and the next session is already paid for; due
--      2 working hours later; closes when the next session is booked.
--   4. Instalment call: the same moment, when the next session is NOT paid for yet; closes when the next session is
--      booked (the CRM adds the package payment and books in the same call).
--   5. Which of 3 / 4 is made follows the payment milestones at that moment, so a client who paid more earlier gets no
--      Instalment call for a session that is already paid. After the last session: no call.
--   6. Mark as call done on CRM calls: Talked to client · Not picked / Call later (follow-up within 2 working days).
--      No Not interested.
--   7. Who sees them: the client's CRM (new rule calls_select_crm) and super admins. Coordinators and counsellors see
--      none (they cannot see Package purchases).
--   8. Packages that have already started get their call now: Welcome (nothing booked yet), Reminder (a session is
--      booked), or Session booking / Instalment (the last session is done), due from the moment this file runs.
--
-- Checks: docs/tasks/40-crm-calls-verify.sql · behaviour test supabase/staging/staging-test-crm-calls.sql

BEGIN;

-- 1. Wider allowed values ------------------------------------------------------------------------------------

ALTER TABLE public.calls DROP CONSTRAINT calls_kind_check;
ALTER TABLE public.calls ADD CONSTRAINT calls_kind_check
  CHECK (kind IN ('payment', 'assessment', 'booking', 'package', 'pending_payment', 'welcome')
         OR kind ~ '^(reminder|session_booking|instalment)_[1-9][0-9]?$');

ALTER TABLE public.calls DROP CONSTRAINT calls_outcome_check;
ALTER TABLE public.calls ADD CONSTRAINT calls_outcome_check
  CHECK (outcome IN ('done', 'not_interested', 'paid', 'assessment_completed', 'ended', 'before_go_live', 'booked', 'package_paid',
                     'not_needed', 'package_started', 'part_paid', 'session_booked', 'session_done'));

ALTER TABLE public.call_logs DROP CONSTRAINT call_logs_choice_check;
ALTER TABLE public.call_logs ADD CONSTRAINT call_logs_choice_check
  CHECK (choice IN ('done', 'call_later', 'not_picked', 'not_interested', 'agreed', 'talked', 'confirmed'));

ALTER TABLE public.call_logs DROP CONSTRAINT call_logs_event_check;
ALTER TABLE public.call_logs ADD CONSTRAINT call_logs_event_check
  CHECK (event IN ('created', 'new_try', 'try_failed', 'paid', 'assessment_completed', 'ended', 'reopened',
                   'presentation_booked', 'booking_cancelled',
                   'package_paid', 'package_payment_failed', 'package_payment_not_completed', 'package_refund_needed',
                   'not_needed', 'package_part_paid', 'package_started',
                   'session_booked', 'session_done', 'session_rescheduled'));

ALTER TABLE public.calls ADD COLUMN session_no smallint CHECK (session_no IS NULL OR session_no BETWEEN 1 AND 99);
COMMENT ON COLUMN public.calls.session_no IS 'CRM calls only: the session the call is about (Welcome: 1; Reminder: that session; Session booking / Instalment: the session to book).';
COMMENT ON TABLE public.calls IS 'A call our team must make. Coordinator calls (payment, assessment, booking, package, pending_payment): one of each kind per assessment purchase. CRM calls on a Package purchase: welcome, and one reminder_<n> / session_booking_<n> / instalment_<n> per session n (session_no). created_at = when the call shows; due_at = when it is due.';

-- 2. Who sees the CRM calls: the client's CRM (super admins already see every call) ------------------------------

CREATE POLICY calls_select_crm ON public.calls FOR SELECT TO authenticated
  USING (purchase_id IN (SELECT public.crm_package_ids()));

-- 3. Payment, Assessment and Booking calls belong to assessment purchases only -----------------------------------

-- Same as 20261121800000, plus: never on a Package purchase.
CREATE OR REPLACE FUNCTION public.calls_before_system_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.kind IN ('payment', 'assessment', 'booking')
     AND (SELECT pu.kind <> 'assessment' OR public.before_system(pu) FROM public.purchases pu WHERE pu.id = NEW.purchase_id) THEN
    RETURN NULL;   -- not made; every caller already handles "no call made"
  END IF;
  RETURN NEW;
END;
$$;

-- Same as 20261121300000, except the last list: open calls of assessment purchases only (CRM calls have their own
-- rules below and need no sync).
CREATE OR REPLACE FUNCTION public.calls_sync()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
  n integer := 0;
  v_go timestamptz := (SELECT go_live_at FROM public.call_settings);
BEGIN
  FOR r IN
    SELECT pu.id FROM public.purchases pu
    WHERE pu.status = 'not_paid' AND pu.closed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.calls c WHERE c.purchase_id = pu.id AND c.kind = 'payment')
    UNION
    SELECT c.purchase_id FROM public.calls c JOIN public.purchases pu ON pu.id = c.purchase_id
    WHERE c.kind = 'payment' AND c.status = 'closed' AND c.outcome IN ('done', 'not_interested') AND pu.status = 'not_paid'
      AND EXISTS (SELECT 1 FROM public.purchase_payments pp JOIN public.payments p ON p.id = pp.payment_id
                  WHERE pp.purchase_id = pu.id AND p.created_at > c.closed_at AND p.status IN ('created', 'failed'))
    UNION
    SELECT pu.id FROM public.purchases pu
    JOIN public.purchase_stages s ON s.purchase_id = pu.id AND s.stage = 'assessment'
    WHERE pu.status = 'paid' AND s.done_at IS NULL AND (v_go IS NULL OR pu.paid_at >= v_go - interval '7 days')
      AND NOT EXISTS (SELECT 1 FROM public.calls c WHERE c.purchase_id = pu.id AND c.kind = 'assessment')
    UNION
    SELECT pu.id FROM public.purchases pu
    JOIN public.purchase_stages s ON s.purchase_id = pu.id AND s.stage = 'assessment'
    WHERE pu.status = 'paid' AND s.done_at IS NOT NULL AND (v_go IS NULL OR s.done_at >= v_go - interval '7 days')
      AND NOT EXISTS (SELECT 1 FROM public.calls c WHERE c.purchase_id = pu.id AND c.kind = 'booking')
      AND NOT EXISTS (SELECT 1 FROM public.presentation_bookings b WHERE b.purchase_id = pu.id AND b.status = 'booked')
    UNION
    SELECT c.purchase_id FROM public.calls c JOIN public.purchases pu ON pu.id = c.purchase_id
    WHERE c.status = 'open' AND pu.kind = 'assessment'
  LOOP
    PERFORM public.calls_sync_purchase(r.id);
    n := n + 1;
  END LOOP;
  RETURN n + public.package_calls_sync();
END;
$$;

-- 4. The Reminder call's times -----------------------------------------------------------------------------------

-- When the Reminder call of a session shows (starts_at) and is due. Working days are Monday to Saturday, as for every
-- call. Before 11:00 am or on a Sunday: the previous working day, 4:00 pm to 6:00 pm. Else the session day, 9:00 am
-- to 11:00 am.
CREATE OR REPLACE FUNCTION public.reminder_times(p_date date, p_start time, OUT starts_at timestamptz, OUT due_at timestamptz)
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_day date;
BEGIN
  IF extract(isodow FROM p_date) = 7 OR p_start < time '11:00' THEN
    v_day := p_date - 1;
    WHILE extract(isodow FROM v_day) = 7 LOOP
      v_day := v_day - 1;
    END LOOP;
    starts_at := (v_day + time '16:00') AT TIME ZONE 'Asia/Kolkata';
    due_at := (v_day + time '18:00') AT TIME ZONE 'Asia/Kolkata';
  ELSE
    starts_at := (p_date + time '09:00') AT TIME ZONE 'Asia/Kolkata';
    due_at := (p_date + time '11:00') AT TIME ZONE 'Asia/Kolkata';
  END IF;
END;
$$;

-- 5. Making and closing CRM calls --------------------------------------------------------------------------------

-- Closes the open call of this kind on a package, with a history line. Nothing when there is none.
CREATE OR REPLACE FUNCTION public.crm_call_close(p_package uuid, p_kind text, p_outcome text, p_note text, p_by uuid, p_by_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.calls SET status = 'closed', outcome = p_outcome, closed_at = now()
  WHERE purchase_id = p_package AND kind = p_kind AND status = 'open'
  RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN
    INSERT INTO public.call_logs (call_id, entry, event, note, by_profile_id, by_name)
    VALUES (v_id, 'event', p_outcome, p_note, p_by, p_by_name);
  END IF;
END;
$$;

-- The Reminder call of a booked session: made for its time, or moved to it (after a reschedule; reopened when it was
-- closed). When the due time has already passed it shows at once and is due at once.
CREATE OR REPLACE FUNCTION public.crm_reminder_set(p_session uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.package_sessions;
  t record;
  c public.calls;
  m public.package_session_moves;
  v_kind text;
  v_start timestamptz;
  v_due timestamptz;
  v_label text;
  v_id uuid;
BEGIN
  SELECT * INTO s FROM public.package_sessions WHERE id = p_session;
  IF NOT FOUND OR s.status <> 'booked' THEN
    RETURN;
  END IF;
  SELECT * INTO t FROM public.reminder_times(s.on_date, s.start_time);
  v_start := t.starts_at;
  v_due := t.due_at;
  IF v_due <= now() THEN
    v_start := now();
    v_due := public.add_working_hours(now(), 0);
  END IF;
  v_kind := 'reminder_' || s.session_no;
  v_label := 'Session ' || s.session_no || ': ' || coalesce((SELECT full_name FROM public.profiles WHERE id = s.counsellor_id), 'Counsellor')
             || ', ' || public.presentation_label(s.on_date, s.start_time);

  SELECT * INTO c FROM public.calls WHERE purchase_id = s.package_purchase_id AND kind = v_kind FOR UPDATE;
  IF c.id IS NULL THEN
    INSERT INTO public.calls (purchase_id, kind, session_no, created_at, due_at)
    VALUES (s.package_purchase_id, v_kind, s.session_no, v_start, v_due)
    ON CONFLICT (purchase_id, kind) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NOT NULL THEN
      INSERT INTO public.call_logs (call_id, entry, event, note) VALUES (v_id, 'event', 'created', v_label);
    END IF;
  ELSE
    SELECT * INTO m FROM public.package_session_moves WHERE session_id = s.id ORDER BY moved_at DESC LIMIT 1;
    UPDATE public.calls SET status = 'open', outcome = NULL, closed_at = NULL, created_at = v_start, due_at = v_due WHERE id = c.id;
    INSERT INTO public.call_logs (call_id, entry, event, note, by_profile_id, by_name)
    VALUES (c.id, 'event', 'session_rescheduled', v_label, m.moved_by, m.moved_by_name);
  END IF;
END;
$$;

-- Brings the CRM calls of one package in line with its sessions. Safe to run again: it only adds what is missing and
-- closes what is finished.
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

-- A package starts → its Welcome call.
CREATE OR REPLACE FUNCTION public.purchases_crm_calls_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.crm_calls_sync(NEW.id);
  RETURN NULL;
END;
$$;
CREATE TRIGGER purchases_crm_calls AFTER INSERT ON public.purchases
  FOR EACH ROW WHEN (NEW.kind = 'package' AND NEW.status = 'paid') EXECUTE FUNCTION public.purchases_crm_calls_trigger();

-- A session is booked, rescheduled or marked done → its calls follow.
CREATE OR REPLACE FUNCTION public.package_sessions_crm_calls_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.crm_calls_sync(NEW.package_purchase_id);
  ELSE
    IF (NEW.on_date, NEW.start_time) IS DISTINCT FROM (OLD.on_date, OLD.start_time) THEN
      PERFORM public.crm_reminder_set(NEW.id);
    END IF;
    IF NEW.status = 'done' AND OLD.status <> 'done' THEN
      PERFORM public.crm_calls_sync(NEW.package_purchase_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER package_sessions_crm_calls AFTER INSERT OR UPDATE ON public.package_sessions
  FOR EACH ROW EXECUTE FUNCTION public.package_sessions_crm_calls_trigger();

-- 6. Mark as call done ---------------------------------------------------------------------------------------------

-- Same as 20261125000000 for the coordinators' calls. CRM calls (welcome, reminder, session booking, instalment):
-- only the client's CRM or a super admin; no Not interested; Talked to client on a Reminder call closes it (stored as
-- 'confirmed', no follow-up); every other Talked / Not picked needs a follow-up within 2 working days.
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

-- 7. My tasks for CRM ----------------------------------------------------------------------------------------------

-- The open CRM calls that show now (created_at reached) for the signed-in CRM (own clients) or super admin (all),
-- soonest due first, with only what the row needs: the client's name and phone, the package, the session and its
-- slot (Reminder), the amount still needed for that session, and whether the next session can be booked now.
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

-- 8. Who may call the functions --------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.calls_before_system_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.calls_sync() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reminder_times(date, time) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_call_close(uuid, text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_reminder_set(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_calls_sync(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purchases_crm_calls_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_sessions_crm_calls_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.call_mark(uuid, uuid, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calls_sync() TO service_role;
GRANT EXECUTE ON FUNCTION public.reminder_times(date, time) TO service_role;
GRANT EXECUTE ON FUNCTION public.call_mark(uuid, uuid, text, text, text, timestamptz) TO service_role;
-- crm_tasks() checks the signed-in user itself.
REVOKE ALL ON FUNCTION public.crm_tasks() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_tasks() TO authenticated, service_role;

-- 9. Packages that have already started get their call now ---------------------------------------------------------

SELECT public.crm_calls_sync(k.id) FROM public.purchases k WHERE k.kind = 'package' AND k.status = 'paid';

COMMIT;
