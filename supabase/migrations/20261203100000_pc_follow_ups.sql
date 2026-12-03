-- Process coordinator (PC) and the Team follow-ups dashboard (owner, 2026-12-03).
-- Run after 20261203000000_remove_session_feedback.sql.
--
-- REMOVES NOTHING. No DELETE, no DROP of a table, column or row, no TRUNCATE. No new table, no new column. No
-- existing access rule is dropped or changed: new rules are added next to them.
--
-- Allowed-values list (CHECK rule) replaced by a WIDER one (owner's standing permission, 2026-11-20; no row is changed
-- or removed by it): profiles.role + 'pc'.
--
-- In plain words:
--   1. A new staff role 'pc' (process coordinator). A super admin adds the login in Admin → Team, like every other
--      staff member.
--   2. The PC follows up with the TEAM, never with clients. So a PC login reads no client record, assessment, answer,
--      result, client detail, conclusion, safety alert or questionnaire version (new RESTRICTIVE rules, the same as
--      for a CRM login). Purchases, payments, sessions and session notes were already closed for any role that is not
--      named in their rules.
--   3. pc_tasks(): the one thing a PC reads. Every open task of the team with its owner and due time:
--        * coordinators: the open Payment, Assessment, Booking, Package and Pending payment calls;
--        * CRM: the open Welcome, Reminder, Session booking and Instalment calls that show now;
--        * counsellors: booked report presentations and package sessions not marked done yet (due at the slot's end).
--      Of the client it gives only the name (or "Number ending 1234" when the number is not registered): no phone,
--      no assessment name, no amount, no note. For a call it also says how many call attempts were made and the last
--      one (when, which choice). It checks the signed-in user itself: active PC or super admin, nobody else.
--      Read only: the PC changes nothing.
--
-- Checks: docs/tasks/45-pc-follow-ups-verify.sql · behaviour test supabase/staging/staging-test-pc-follow-ups.sql

BEGIN;

-- 1. The role --------------------------------------------------------------------------------------------------------

ALTER TABLE public.profiles DROP CONSTRAINT profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('super_admin', 'coordinator', 'counsellor', 'crm', 'pc'));

-- 2. A PC login reads no client data ---------------------------------------------------------------------------------

-- The signed-in user's profile id when they are a PC (active or not), else null.
CREATE OR REPLACE FUNCTION public.pc_login()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM public.profiles WHERE auth_user_id = (SELECT auth.uid()) AND role = 'pc' LIMIT 1;
$$;

-- RESTRICTIVE: on top of the existing rules, they only narrow them.
CREATE POLICY clients_not_pc ON public.clients AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.pc_login()) IS NULL) WITH CHECK ((SELECT public.pc_login()) IS NULL);
CREATE POLICY attempts_not_pc ON public.attempts AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.pc_login()) IS NULL) WITH CHECK ((SELECT public.pc_login()) IS NULL);
CREATE POLICY attempt_answers_not_pc ON public.attempt_answers AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.pc_login()) IS NULL) WITH CHECK ((SELECT public.pc_login()) IS NULL);
CREATE POLICY attempt_details_not_pc ON public.attempt_details AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.pc_login()) IS NULL) WITH CHECK ((SELECT public.pc_login()) IS NULL);
CREATE POLICY attempt_results_not_pc ON public.attempt_results AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.pc_login()) IS NULL) WITH CHECK ((SELECT public.pc_login()) IS NULL);
CREATE POLICY attempt_alerts_not_pc ON public.attempt_alerts AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.pc_login()) IS NULL) WITH CHECK ((SELECT public.pc_login()) IS NULL);
CREATE POLICY attempt_conclusions_not_pc ON public.attempt_conclusions AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.pc_login()) IS NULL) WITH CHECK ((SELECT public.pc_login()) IS NULL);
CREATE POLICY questionnaire_versions_not_pc ON public.questionnaire_versions AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.pc_login()) IS NULL) WITH CHECK ((SELECT public.pc_login()) IS NULL);

-- 3. What the PC reads: every open task of the team -------------------------------------------------------------------

-- team: coordinator · crm · counsellor.  kind: the call's plain kind (payment, assessment, booking, package,
-- pending_payment, welcome, reminder, session_booking, instalment), or presentation / session for a counsellor.
-- owner_id empty = nobody is assigned yet.  due_at: a call's due time; a slot's end.
CREATE OR REPLACE FUNCTION public.pc_tasks()
RETURNS TABLE (task_id text, team text, kind text, session_no integer, owner_id uuid, owner_name text,
               client_label text, due_at timestamptz, opened_at timestamptz,
               slot_date date, slot_start time, slot_end time,
               calls_made integer, last_call_at timestamptz, last_call_choice text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (
    SELECT p.id FROM public.profiles p
    WHERE p.auth_user_id = (SELECT auth.uid()) AND p.is_active AND p.role IN ('super_admin', 'pc')
    LIMIT 1
  ), tasks AS (
    -- Coordinators' calls (on assessment purchases).
    SELECT 'call:' || c.id AS task_id, 'coordinator' AS team, c.kind, NULL::integer AS session_no, k.coordinator_id AS owner_id,
           k.client_id, k.phone, c.due_at, c.created_at AS opened_at,
           NULL::date AS slot_date, NULL::time AS slot_start, NULL::time AS slot_end, c.id AS call_id
    FROM public.calls c
    JOIN public.purchases k ON k.id = c.purchase_id AND k.kind = 'assessment'
    WHERE c.status = 'open' AND c.kind IN ('payment', 'assessment', 'booking', 'package', 'pending_payment')
    UNION ALL
    -- CRM calls (on Package purchases) that show now.
    SELECT 'call:' || c.id, 'crm', regexp_replace(c.kind, '_[0-9]+$', ''), c.session_no::integer, k.crm_id,
           k.client_id, k.phone, c.due_at, c.created_at, NULL, NULL, NULL, c.id
    FROM public.calls c
    JOIN public.purchases k ON k.id = c.purchase_id AND k.kind = 'package'
    WHERE c.status = 'open' AND c.created_at <= now()
      AND (c.kind = 'welcome' OR c.kind ~ '^(reminder|session_booking|instalment)_')
    UNION ALL
    -- Counsellors: booked report presentations not marked done.
    SELECT 'presentation:' || b.id, 'counsellor', 'presentation', NULL, b.counsellor_id,
           k.client_id, k.phone, (b.on_date + b.end_time) AT TIME ZONE 'Asia/Kolkata', b.booked_at,
           b.on_date, b.start_time, b.end_time, NULL
    FROM public.presentation_bookings b
    JOIN public.purchases k ON k.id = b.purchase_id
    WHERE b.status = 'booked' AND b.done_at IS NULL AND b.start_time IS NOT NULL AND b.end_time IS NOT NULL
    UNION ALL
    -- Counsellors: booked package sessions not marked done.
    SELECT 'session:' || s.id, 'counsellor', 'session', s.session_no::integer, s.counsellor_id,
           k.client_id, k.phone, (s.on_date + s.end_time) AT TIME ZONE 'Asia/Kolkata', s.booked_at,
           s.on_date, s.start_time, s.end_time, NULL
    FROM public.package_sessions s
    JOIN public.purchases k ON k.id = s.package_purchase_id
    WHERE s.status = 'booked'
  )
  SELECT t.task_id, t.team, t.kind, t.session_no, t.owner_id,
         (SELECT p.full_name FROM public.profiles p WHERE p.id = t.owner_id),
         coalesce((SELECT cl.full_name FROM public.clients cl WHERE cl.id = t.client_id),
                  (SELECT cl.full_name FROM public.clients cl WHERE right(cl.phone, 10) = right(t.phone, 10) ORDER BY cl.created_at LIMIT 1),
                  'Number ending ' || right(t.phone, 4)),
         t.due_at, t.opened_at, t.slot_date, t.slot_start, t.slot_end,
         (SELECT count(*)::integer FROM public.call_logs l WHERE l.call_id = t.call_id AND l.entry = 'call'),
         last.at, last.choice
  FROM tasks t
  CROSS JOIN me
  LEFT JOIN LATERAL (
    SELECT l.at, l.choice FROM public.call_logs l
    WHERE l.call_id = t.call_id AND l.entry = 'call' ORDER BY l.at DESC LIMIT 1
  ) last ON true
  ORDER BY t.due_at, t.task_id;
$$;

-- 4. Who may call the functions ------------------------------------------------------------------------------------

-- Both check the signed-in user themselves, or run inside an access rule.
REVOKE ALL ON FUNCTION public.pc_login() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pc_tasks() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pc_login() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pc_tasks() TO authenticated, service_role;

COMMIT;
