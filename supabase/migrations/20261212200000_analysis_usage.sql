-- The usage log of the read-only analysis connector (MCP) and one more report view, step 4 (owner, 2026-12-12).
-- Run after 20261212100000_analysis_signin.sql.
--
-- REMOVES NOTHING. One new table, one new report view, three new functions and one new access rule.
-- No allowed-values list is touched. No existing access rule, view or function is dropped or changed.
--
-- In plain words:
--   1. A usage log (analysis_usage): every question asked through the connector is written down — who asked (taken
--      from the pass, never from what the app says), when, which tool, the inputs given (the period, a staff name,
--      a client's name or last 4 digits as typed), whether it was answered, and how big the answer was. Never the
--      answer itself. A row is never changed or removed.
--   2. Only super admins read the log (Admin -> Analysis). Nobody writes to it directly: only the server, through
--      analysis_usage_add(). The connector's own database login (mcp_reader) gets nothing here.
--   3. One more report view for the connector, analysis.client_counsellors: which counsellor has which client today
--      (a client is a name and the last 4 digits, as everywhere). It lets the connector count and list a
--      counsellor's clients. The login mcp_reader may read it.
--
-- Checks: docs/tasks/52-analysis-usage-verify.sql
-- Behaviour test (rolled back): supabase/staging/staging-test-analysis-usage.sql

BEGIN;

-- 1. One more report view ---------------------------------------------------------------------------------------------

-- Which counsellor has which client today: the access a counsellor has (a presentation or a session booked with
-- them, Move clients, or the go-live step). Ended access is left out. One row per client and counsellor.
CREATE VIEW analysis.client_counsellors AS
SELECT x.client_id,
       pe.person_id,
       c.full_name AS client_name,
       right(c.phone, 4) AS mobile_ending,
       x.counsellor_id,
       p.full_name AS counsellor_name,
       min(x.assigned_at) AS since
FROM public.client_counsellors x
JOIN public.clients c ON c.id = x.client_id
JOIN public.profiles p ON p.id = x.counsellor_id
LEFT JOIN analysis._people pe ON pe.p10 = right(c.phone, 10)
WHERE x.ended_at IS NULL
GROUP BY x.client_id, pe.person_id, c.full_name, right(c.phone, 4), x.counsellor_id, p.full_name;

REVOKE ALL ON TABLE analysis.client_counsellors FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON analysis.client_counsellors TO mcp_reader;

-- 2. The usage log ----------------------------------------------------------------------------------------------------

CREATE TABLE public.analysis_usage (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  at            timestamptz NOT NULL DEFAULT now(),
  pass_id       uuid NOT NULL REFERENCES public.analysis_passes(id),
  profile_id    uuid NOT NULL REFERENCES public.profiles(id),
  person_name   text NOT NULL,
  person_role   text NOT NULL,
  tool          text NOT NULL CHECK (tool ~ '^[a-z][a-z0-9_]{0,63}$'),
  inputs        jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(inputs) = 'object'),
  outcome       text NOT NULL CHECK (outcome IN ('answered', 'asked_again', 'failed')),
  rows_shown    integer NOT NULL DEFAULT 0 CHECK (rows_shown >= 0),
  answer_chars  integer NOT NULL DEFAULT 0 CHECK (answer_chars >= 0),
  took_ms       integer NOT NULL DEFAULT 0 CHECK (took_ms >= 0)
);
CREATE INDEX analysis_usage_at ON public.analysis_usage (at DESC);
CREATE INDEX analysis_usage_profile ON public.analysis_usage (profile_id, at DESC);
COMMENT ON TABLE public.analysis_usage IS 'Usage log of the analysis connector: who asked which tool, when, with which inputs, and whether it was answered. Never the answer. Written only by analysis_usage_add(); never changed or removed.';
COMMENT ON COLUMN public.analysis_usage.outcome IS 'answered · asked_again (the question itself needed fixing: a wrong date, an unknown name) · failed (could not be read).';

CREATE OR REPLACE FUNCTION public.analysis_usage_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'The analysis usage log is never changed or removed.';
END;
$$;

CREATE TRIGGER analysis_usage_keep BEFORE UPDATE OR DELETE ON public.analysis_usage
  FOR EACH ROW EXECUTE FUNCTION public.analysis_usage_keep_trigger();

-- Super admins read the log. No write rule: only the function below adds rows.
ALTER TABLE public.analysis_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY analysis_usage_select ON public.analysis_usage FOR SELECT TO authenticated
  USING ((SELECT public.is_super_admin()));
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.analysis_usage FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.analysis_usage FROM anon;

-- 3. Functions --------------------------------------------------------------------------------------------------------

-- The server writes one line after a question. WHO asked is read from the pass here, never taken from the caller.
-- Inputs that are not a small object are left out (the line itself is still written).
CREATE OR REPLACE FUNCTION public.analysis_usage_add(p_pass uuid, p_tool text, p_inputs jsonb, p_outcome text,
                                                     p_rows integer, p_chars integer, p_ms integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_profile uuid;
  v_name    text;
  v_role    text;
BEGIN
  SELECT x.profile_id, p.full_name, p.role INTO v_profile, v_name, v_role
  FROM public.analysis_passes x JOIN public.profiles p ON p.id = x.profile_id
  WHERE x.id = p_pass;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No such analysis pass.';
  END IF;
  INSERT INTO public.analysis_usage (pass_id, profile_id, person_name, person_role, tool, inputs, outcome,
                                     rows_shown, answer_chars, took_ms)
  VALUES (p_pass, v_profile, v_name, v_role, p_tool,
          CASE WHEN p_inputs IS NULL OR jsonb_typeof(p_inputs) <> 'object' OR length(p_inputs::text) > 2000
               THEN '{}'::jsonb ELSE p_inputs END,
          p_outcome,
          greatest(coalesce(p_rows, 0), 0), greatest(coalesce(p_chars, 0), 0), greatest(coalesce(p_ms, 0), 0));
END;
$$;

-- Admin -> Analysis, for an active super admin: who asked how much in the last 7 and 30 days, and when last.
-- Anyone else gets no rows.
CREATE OR REPLACE FUNCTION public.analysis_usage_people()
RETURNS TABLE (person_id uuid, person_name text, person_role text, questions_7d integer, questions_30d integer,
               last_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.profile_id, p.full_name, p.role,
         (count(*) FILTER (WHERE u.at >= now() - interval '7 days'))::integer,
         count(*)::integer,
         max(u.at)
  FROM public.analysis_usage u
  JOIN public.profiles p ON p.id = u.profile_id
  WHERE u.at >= now() - interval '30 days'
    AND EXISTS (SELECT 1 FROM public.profiles me
                WHERE me.auth_user_id = (SELECT auth.uid()) AND me.role = 'super_admin' AND me.is_active)
  GROUP BY u.profile_id, p.full_name, p.role
  ORDER BY max(u.at) DESC;
$$;

-- 4. Who may call what ------------------------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.analysis_usage_keep_trigger() FROM PUBLIC, anon, authenticated;

-- Called by the server only.
REVOKE ALL ON FUNCTION public.analysis_usage_add(uuid, text, jsonb, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.analysis_usage_add(uuid, text, jsonb, text, integer, integer, integer) TO service_role;

-- Checks the signed-in user itself.
REVOKE ALL ON FUNCTION public.analysis_usage_people() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.analysis_usage_people() TO authenticated, service_role;

COMMIT;
