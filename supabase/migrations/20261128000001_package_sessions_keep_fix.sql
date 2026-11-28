-- CRM sessions, step 1: one fix to the rule that keeps a session's slot fixed.
-- Run right after 20261128000000_package_sessions.sql.
--
-- REMOVES NOTHING. Only the body of package_sessions_keep_trigger() changes (same name, no arguments).
--
-- In plain words: a session's date, time or counsellor may change only inside Reschedule (package_session_move()) or
-- Move clients (move_counsellor_clients()). The first version did not refuse a direct change when neither of them had
-- run earlier in the same database session (an unset marker read as "unknown" instead of "no"). Now it is always
-- refused. No app screen ever changed a session directly, so no row is affected.
--
-- Checks: docs/tasks/39-package-sessions-verify.sql · behaviour test supabase/staging/staging-test-package-sessions.sql

BEGIN;

CREATE OR REPLACE FUNCTION public.package_sessions_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_reschedule boolean := coalesce(current_setting('mfb.session_move', true), '') = 'on';
  v_counsellor_move boolean := coalesce(current_setting('mfb.counsellor_move', true), '') = 'on';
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

REVOKE ALL ON FUNCTION public.package_sessions_keep_trigger() FROM PUBLIC, anon, authenticated;

COMMIT;
