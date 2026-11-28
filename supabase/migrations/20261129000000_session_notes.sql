-- CRM sessions, step 3 (owner, 2026-11-28): the counsellor's "My sessions", Session done and session notes.
-- Run after 20261128100001_reminder_due_now.sql.
--
-- REMOVES NOTHING. No DELETE, no DROP, no TRUNCATE. New table and functions only; no existing table, rule or function
-- is changed. No allowed-values list is touched.
--
-- In plain words:
--   1. session_notes: the notes a counsellor writes when a session is marked done (one notes box, required), with the
--      session number, the session's date and the counsellor's name as they were. One row per session. Never changed,
--      never removed.
--   2. Who reads session notes (in the database):
--        * every counsellor who has access to that client (assigned when a presentation or a session is booked with
--          them: client_counsellors) and super admins;
--        * NOBODY else: not CRM, not coordinators, not the client. Two rules together: a read rule for exactly those
--          counsellors and super admins, and a RESTRICTIVE rule "report roles only" (super admin or counsellor) on top.
--      The notes live in their own table so that a CRM, who reads the sessions of their clients, can never read them.
--   3. package_session_mark_done(): "Session done" with the notes, in one step. The session's counsellor from the
--      start of the session; a super admin at any time; once. The next CRM call (Session booking or Instalment) is
--      then made by the rules of step 2; after the last session there is no call.
--   4. my_sessions(): what "My sessions" lists, for the signed-in counsellor (their own sessions) or super admin (all,
--      or one counsellor's): the session, its time, the client's name and phone, how many sessions the package has.
--
-- Checks: docs/tasks/41-session-notes-verify.sql · behaviour test supabase/staging/staging-test-session-notes.sql

BEGIN;

-- 1. Session notes ---------------------------------------------------------------------------------------------

CREATE TABLE public.session_notes (
  session_id           uuid PRIMARY KEY REFERENCES public.package_sessions(id),
  package_purchase_id  uuid NOT NULL REFERENCES public.purchases(id),
  client_id            uuid REFERENCES public.clients(id),
  session_no           smallint NOT NULL,
  session_date         date NOT NULL,
  counsellor_id        uuid NOT NULL REFERENCES public.profiles(id),
  counsellor_name      text,
  notes                text NOT NULL CHECK (length(btrim(notes)) BETWEEN 1 AND 10000),
  written_at           timestamptz NOT NULL DEFAULT now(),
  written_by           uuid REFERENCES public.profiles(id),
  written_by_name      text
);
COMMENT ON TABLE public.session_notes IS 'The counsellor''s notes of a package session, written when it is marked done (required). Read only by the counsellors who have access to that client and by super admins; never by CRM, coordinators or the client. Never changed, never removed.';
CREATE INDEX session_notes_client_idx ON public.session_notes (client_id, session_date);

CREATE OR REPLACE FUNCTION public.session_notes_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'Session notes are never changed or removed.';
END;
$$;
CREATE TRIGGER session_notes_keep BEFORE UPDATE OR DELETE ON public.session_notes
  FOR EACH ROW EXECUTE FUNCTION public.session_notes_keep_trigger();

ALTER TABLE public.session_notes ENABLE ROW LEVEL SECURITY;
-- Super admins, and the counsellors who have access to this client (none when the counsellor is inactive).
CREATE POLICY session_notes_select ON public.session_notes FOR SELECT TO authenticated
  USING ((SELECT public.is_super_admin()) OR client_id IN (SELECT public.counsellor_client_ids()));
-- On top of every rule, now and later: only report roles (super admin, counsellor). Never CRM, coordinators or clients.
CREATE POLICY session_notes_report_roles_only ON public.session_notes AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.can_view_reports())) WITH CHECK ((SELECT public.can_view_reports()));

-- 2. Session done, with the notes --------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.package_session_mark_done(p_session uuid, p_notes text, p_by uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.package_sessions;
  v_role text;
  v_name text;
  v_notes text := btrim(coalesce(p_notes, ''));
BEGIN
  SELECT role, full_name INTO v_role, v_name FROM public.profiles WHERE id = p_by AND is_active;
  IF v_role IS NULL OR v_role NOT IN ('counsellor', 'super_admin') THEN
    RAISE EXCEPTION 'Only the counsellor or a super admin can mark the session done.';
  END IF;
  SELECT * INTO s FROM public.package_sessions WHERE id = p_session FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This session was not found.';
  END IF;
  IF v_role = 'counsellor' AND s.counsellor_id <> p_by THEN
    RAISE EXCEPTION 'Only the counsellor of this session can mark it done.';
  END IF;
  IF s.status = 'done' THEN
    RAISE EXCEPTION 'This session is already marked done.';
  END IF;
  IF v_role = 'counsellor' AND now() < (s.on_date + s.start_time) AT TIME ZONE 'Asia/Kolkata' THEN
    RAISE EXCEPTION 'It can be marked done from the start of the session.';
  END IF;
  IF length(v_notes) = 0 THEN
    RAISE EXCEPTION 'Write the session notes.';
  END IF;
  IF length(v_notes) > 10000 THEN
    RAISE EXCEPTION 'The session notes are too long (10,000 characters at most).';
  END IF;

  INSERT INTO public.session_notes (session_id, package_purchase_id, client_id, session_no, session_date, counsellor_id, counsellor_name,
                                    notes, written_by, written_by_name)
  SELECT s.id, s.package_purchase_id, coalesce(k.client_id, a.client_id), s.session_no, s.on_date, s.counsellor_id,
         (SELECT full_name FROM public.profiles WHERE id = s.counsellor_id), v_notes, p_by, v_name
  FROM public.purchases k LEFT JOIN public.purchases a ON a.id = k.parent_purchase_id
  WHERE k.id = s.package_purchase_id;

  -- Done: the session's Reminder call closes and the next CRM call is made (triggers of step 2).
  UPDATE public.package_sessions SET status = 'done', done_at = now(), done_by = p_by, done_by_name = v_name WHERE id = s.id;
END;
$$;

-- 3. My sessions ---------------------------------------------------------------------------------------------------

-- The sessions of the signed-in counsellor (their own; none when inactive) or, for a super admin, all sessions or one
-- counsellor's. By time. Only what the list needs.
CREATE OR REPLACE FUNCTION public.my_sessions(p_counsellor uuid DEFAULT NULL)
RETURNS TABLE (id uuid, package_purchase_id uuid, session_no integer, sessions integer, counsellor_id uuid, counsellor_name text,
               on_date date, start_time time, end_time time, status text, done_at timestamptz, done_by_name text,
               client_id uuid, client_name text, phone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (
    SELECT p.id, p.role FROM public.profiles p
    WHERE p.auth_user_id = (SELECT auth.uid()) AND p.is_active AND p.role IN ('super_admin', 'counsellor')
    LIMIT 1
  )
  SELECT s.id, s.package_purchase_id, s.session_no::integer, public.package_sessions_total(s.package_purchase_id),
         s.counsellor_id, (SELECT p.full_name FROM public.profiles p WHERE p.id = s.counsellor_id),
         s.on_date, s.start_time, s.end_time, s.status, s.done_at, s.done_by_name,
         c.id, c.full_name, k.phone
  FROM public.package_sessions s
  JOIN public.purchases k ON k.id = s.package_purchase_id
  LEFT JOIN public.purchases a ON a.id = k.parent_purchase_id
  LEFT JOIN public.clients c ON c.id = coalesce(k.client_id, a.client_id)
  CROSS JOIN me
  WHERE CASE WHEN me.role = 'counsellor' THEN s.counsellor_id = me.id
             ELSE p_counsellor IS NULL OR s.counsellor_id = p_counsellor END
  ORDER BY s.on_date, s.start_time, s.id;
$$;

-- 4. Who may call the functions --------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.session_notes_keep_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_mark_done(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.package_session_mark_done(uuid, text, uuid) TO service_role;
-- my_sessions() checks the signed-in user itself.
REVOKE ALL ON FUNCTION public.my_sessions(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_sessions(uuid) TO authenticated, service_role;

COMMIT;
