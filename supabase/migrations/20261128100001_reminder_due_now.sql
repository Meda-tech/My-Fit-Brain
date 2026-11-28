-- CRM sessions, step 2: the Reminder call of a session booked after its normal reminder time.
-- Run right after 20261128100000_crm_calls.sql.
--
-- REMOVES NOTHING. Only the body of crm_reminder_set() changes (same name and argument). No row is changed.
--
-- In plain words: when a session is booked (or moved) after the time its Reminder call would normally be due (for
-- example booked at 3:00 pm for 5:00 pm the same day), the call shows at once and is NOT late: it is due by the start
-- of the session. The first version made it due at the moment of booking, so it read "Late" a minute later.
--
-- Checks: docs/tasks/40-crm-calls-verify.sql · behaviour test supabase/staging/staging-test-crm-calls.sql

BEGIN;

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
    -- The normal time has passed: it shows now, and is due by the start of the session (never a time in the past).
    v_start := now();
    v_due := greatest((s.on_date + s.start_time) AT TIME ZONE 'Asia/Kolkata', now());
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

REVOKE ALL ON FUNCTION public.crm_reminder_set(uuid) FROM PUBLIC, anon, authenticated;

COMMIT;
