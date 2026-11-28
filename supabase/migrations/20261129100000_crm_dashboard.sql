-- CRM sessions, step 4 (owner, 2026-11-28): the CRM dashboard also shows sessions done, the next session and the open
-- call. Run after 20261129000000_session_notes.sql.
--
-- REMOVES NOTHING. One new function; no table, rule or existing function is changed.
--
-- In plain words: crm_package_progress() gives, for every started package the signed-in CRM (own clients) or super
-- admin (all) may see: how many sessions are done and how many the package has, the next session that is booked (its
-- number, date and slot), and the open CRM call (its name, the session it is about, when it shows and when it is due).
-- The CRM page joins it to crm_packages(). Nothing about the assessment, and no session notes.
--
-- Checks: docs/tasks/42-crm-dashboard-verify.sql · end-to-end test supabase/staging/staging-e2e-crm-sessions.sql

BEGIN;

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

REVOKE ALL ON FUNCTION public.crm_package_progress() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_package_progress() TO authenticated, service_role;

COMMIT;
