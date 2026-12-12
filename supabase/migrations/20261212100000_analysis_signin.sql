-- Sign-in for the read-only analysis connector (MCP), step 3 (owner, 2026-12-12).
-- Run after 20261212000000_analysis_views.sql.
--
-- REMOVES NOTHING. Three new tables, new functions and eight new access rules.
-- One allowed-values list is replaced by a WIDER one (standing permission): profiles.role + 'analyst'. No row is
-- changed. No existing access rule is dropped or changed: the eight new rules are added next to them and only narrow.
--
-- In plain words:
--   1. A new staff role, Analyst. An analyst only asks Claude about the numbers through the connector. In the staff
--      portal an analyst sees one page; in the database an analyst login reads no client, assessment, answer, result,
--      client detail, alert, conclusion or questionnaire version (the same eight rules the Process Coordinator has).
--   2. Who may use the connector: active super admins, active analysts, and any other active staff member for whom a
--      super admin switched "Analysis access" on in Admin -> Team (analysis_access: who, by whom, when; ending it is
--      kept too; never removed).
--   3. Signing in from Claude: the person signs in to the staff portal and presses Allow. That makes a sign-in code
--      (analysis_codes: 5 minutes, used once), which Claude exchanges for a pass (analysis_passes). A pass is good for
--      1 hour and Claude renews it by itself; a pass not renewed for 30 days ends. Every renewal changes the renewal
--      key; an old renewal key used again ends the pass.
--   4. Only FINGERPRINTS (SHA-256) of codes and passes are stored, never the values themselves: nobody who reads these
--      tables can use them.
--   5. On every question the pass is checked again: the person must still be active and still allowed. Make inactive
--      or Analysis access off = no more answers at once. A person, or a super admin, can end a pass (Disconnect).
--   6. Nobody reads or writes the codes and passes directly (no access rules at all, rights taken from the app
--      logins): only the functions below, called by the server. The connector's own database login (mcp_reader) gets
--      nothing here.
--
-- Checks: docs/tasks/51-analysis-signin-verify.sql
-- Behaviour test (rolled back): supabase/staging/staging-test-analysis-signin.sql

BEGIN;

-- 1. The role --------------------------------------------------------------------------------------------------------

ALTER TABLE public.profiles DROP CONSTRAINT profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('super_admin', 'coordinator', 'counsellor', 'crm', 'pc', 'analyst'));

-- 2. An analyst login reads no client data ----------------------------------------------------------------------------

-- The signed-in user's profile id when they are an analyst (active or not), else null.
CREATE OR REPLACE FUNCTION public.analyst_login()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM public.profiles WHERE auth_user_id = (SELECT auth.uid()) AND role = 'analyst' LIMIT 1;
$$;

-- RESTRICTIVE: on top of the existing rules, they only narrow them.
CREATE POLICY clients_not_analyst ON public.clients AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.analyst_login()) IS NULL) WITH CHECK ((SELECT public.analyst_login()) IS NULL);
CREATE POLICY attempts_not_analyst ON public.attempts AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.analyst_login()) IS NULL) WITH CHECK ((SELECT public.analyst_login()) IS NULL);
CREATE POLICY attempt_answers_not_analyst ON public.attempt_answers AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.analyst_login()) IS NULL) WITH CHECK ((SELECT public.analyst_login()) IS NULL);
CREATE POLICY attempt_details_not_analyst ON public.attempt_details AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.analyst_login()) IS NULL) WITH CHECK ((SELECT public.analyst_login()) IS NULL);
CREATE POLICY attempt_results_not_analyst ON public.attempt_results AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.analyst_login()) IS NULL) WITH CHECK ((SELECT public.analyst_login()) IS NULL);
CREATE POLICY attempt_alerts_not_analyst ON public.attempt_alerts AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.analyst_login()) IS NULL) WITH CHECK ((SELECT public.analyst_login()) IS NULL);
CREATE POLICY attempt_conclusions_not_analyst ON public.attempt_conclusions AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.analyst_login()) IS NULL) WITH CHECK ((SELECT public.analyst_login()) IS NULL);
CREATE POLICY questionnaire_versions_not_analyst ON public.questionnaire_versions AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.analyst_login()) IS NULL) WITH CHECK ((SELECT public.analyst_login()) IS NULL);

-- 3. Tables ------------------------------------------------------------------------------------------------------------

-- Analysis access switched on for a staff member who is not a super admin or an analyst. One open row per person.
CREATE TABLE public.analysis_access (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id       uuid NOT NULL REFERENCES public.profiles(id),
  allowed_at       timestamptz NOT NULL DEFAULT now(),
  allowed_by       uuid REFERENCES public.profiles(id),
  allowed_by_name  text,
  ended_at         timestamptz,
  ended_by         uuid REFERENCES public.profiles(id),
  ended_by_name    text
);
CREATE UNIQUE INDEX analysis_access_one_open ON public.analysis_access (profile_id) WHERE ended_at IS NULL;
COMMENT ON TABLE public.analysis_access IS 'Analysis access (the read-only connector) switched on for a staff member by a super admin. Open row = on. Ended, never removed. Changed only by analysis_access_set().';

-- A pass: one connection of one person''s Claude. Only fingerprints (SHA-256, 64 hex characters) are stored.
CREATE TABLE public.analysis_passes (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id              uuid NOT NULL REFERENCES public.profiles(id),
  app_name                text NOT NULL CHECK (length(app_name) BETWEEN 1 AND 100),
  client_id               text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 500),
  resource                text NOT NULL CHECK (length(resource) BETWEEN 1 AND 500),
  access_hash             text NOT NULL UNIQUE CHECK (access_hash ~ '^[0-9a-f]{64}$'),
  access_expires_at       timestamptz NOT NULL,
  old_access_hash         text CHECK (old_access_hash ~ '^[0-9a-f]{64}$'),
  old_access_expires_at   timestamptz,
  refresh_hash            text NOT NULL UNIQUE CHECK (refresh_hash ~ '^[0-9a-f]{64}$'),
  refresh_expires_at      timestamptz NOT NULL,
  old_refresh_hash        text CHECK (old_refresh_hash ~ '^[0-9a-f]{64}$'),
  old_refresh_until       timestamptz,
  renewals                integer NOT NULL DEFAULT 0,
  created_at              timestamptz NOT NULL DEFAULT now(),
  last_renewed_at         timestamptz,
  last_used_at            timestamptz,
  ended_at                timestamptz,
  ended_reason            text CHECK (ended_reason IN ('disconnected', 'access_off', 'no_access', 'renewal_reused', 'code_reused')),
  ended_by                uuid REFERENCES public.profiles(id),
  ended_by_name           text,
  CHECK ((ended_at IS NULL) = (ended_reason IS NULL))
);
CREATE INDEX analysis_passes_profile ON public.analysis_passes (profile_id);
CREATE INDEX analysis_passes_old_access ON public.analysis_passes (old_access_hash) WHERE old_access_hash IS NOT NULL;
CREATE INDEX analysis_passes_old_refresh ON public.analysis_passes (old_refresh_hash) WHERE old_refresh_hash IS NOT NULL;
COMMENT ON TABLE public.analysis_passes IS 'One connection of a staff member''s Claude to the analysis connector. Fingerprints only, never the pass itself. Read and changed only by the analysis_pass_* functions. Ended, never removed.';

-- A sign-in code: made when the person presses Allow, exchanged once by Claude for a pass.
CREATE TABLE public.analysis_codes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash     text NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  profile_id    uuid NOT NULL REFERENCES public.profiles(id),
  app_name      text NOT NULL CHECK (length(app_name) BETWEEN 1 AND 100),
  client_id     text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 500),
  redirect_uri  text NOT NULL CHECK (length(redirect_uri) BETWEEN 1 AND 500),
  challenge     text NOT NULL CHECK (challenge ~ '^[A-Za-z0-9_-]{43}$'),
  resource      text NOT NULL CHECK (length(resource) BETWEEN 1 AND 500),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  pass_id       uuid REFERENCES public.analysis_passes(id)
);
CREATE INDEX analysis_codes_profile ON public.analysis_codes (profile_id);
COMMENT ON TABLE public.analysis_codes IS 'Sign-in codes of the analysis connector: 5 minutes, used once. Fingerprints only. Read and changed only by analysis_code_add() and analysis_code_redeem(). Never removed.';

-- 4. Never removed; changed only in the ways the functions change them -------------------------------------------------

CREATE OR REPLACE FUNCTION public.analysis_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'Analysis sign-in records are never removed.';
END;
$$;

-- Analysis access: a row is only ever ended, once.
CREATE OR REPLACE FUNCTION public.analysis_access_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL
     OR (NEW.id, NEW.profile_id, NEW.allowed_at, NEW.allowed_by, NEW.allowed_by_name)
        IS DISTINCT FROM (OLD.id, OLD.profile_id, OLD.allowed_at, OLD.allowed_by, OLD.allowed_by_name) THEN
    RAISE EXCEPTION 'An analysis access record is never changed: it can only be ended, once.';
  END IF;
  RETURN NEW;
END;
$$;

-- A pass: an ended one never changes; a running one never changes who or what it is for.
CREATE OR REPLACE FUNCTION public.analysis_passes_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'An ended analysis pass is never changed.';
  END IF;
  IF (NEW.id, NEW.profile_id, NEW.app_name, NEW.client_id, NEW.resource, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.profile_id, OLD.app_name, OLD.client_id, OLD.resource, OLD.created_at) THEN
    RAISE EXCEPTION 'An analysis pass never changes who or what it is for.';
  END IF;
  RETURN NEW;
END;
$$;

-- A sign-in code: the only change is being used, once.
CREATE OR REPLACE FUNCTION public.analysis_codes_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.used_at IS NOT NULL OR NEW.used_at IS NULL
     OR (NEW.id, NEW.code_hash, NEW.profile_id, NEW.app_name, NEW.client_id, NEW.redirect_uri, NEW.challenge,
         NEW.resource, NEW.created_at, NEW.expires_at)
        IS DISTINCT FROM (OLD.id, OLD.code_hash, OLD.profile_id, OLD.app_name, OLD.client_id, OLD.redirect_uri,
                          OLD.challenge, OLD.resource, OLD.created_at, OLD.expires_at) THEN
    RAISE EXCEPTION 'A sign-in code is used once and never changed.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER analysis_access_keep_rows BEFORE DELETE ON public.analysis_access
  FOR EACH ROW EXECUTE FUNCTION public.analysis_keep_trigger();
CREATE TRIGGER analysis_access_keep BEFORE UPDATE ON public.analysis_access
  FOR EACH ROW EXECUTE FUNCTION public.analysis_access_keep_trigger();
CREATE TRIGGER analysis_passes_keep_rows BEFORE DELETE ON public.analysis_passes
  FOR EACH ROW EXECUTE FUNCTION public.analysis_keep_trigger();
CREATE TRIGGER analysis_passes_keep BEFORE UPDATE ON public.analysis_passes
  FOR EACH ROW EXECUTE FUNCTION public.analysis_passes_keep_trigger();
CREATE TRIGGER analysis_codes_keep_rows BEFORE DELETE ON public.analysis_codes
  FOR EACH ROW EXECUTE FUNCTION public.analysis_keep_trigger();
CREATE TRIGGER analysis_codes_keep BEFORE UPDATE ON public.analysis_codes
  FOR EACH ROW EXECUTE FUNCTION public.analysis_codes_keep_trigger();

-- 5. Access rules --------------------------------------------------------------------------------------------------------

-- Analysis access: super admins read every row (the Team page), a staff member their own. No write rule.
ALTER TABLE public.analysis_access ENABLE ROW LEVEL SECURITY;
CREATE POLICY analysis_access_select ON public.analysis_access FOR SELECT TO authenticated
  USING ((SELECT public.is_super_admin()) OR profile_id = (SELECT public.get_current_staff_profile_id()));

-- Codes and passes: no rule at all, and no rights for the app logins. Only the functions below reach them.
ALTER TABLE public.analysis_passes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analysis_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.analysis_passes, public.analysis_codes FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.analysis_access FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.analysis_access FROM anon;

-- 6. Who may use the connector ------------------------------------------------------------------------------------------

-- Active, and a super admin, an analyst, or someone with Analysis access switched on.
CREATE OR REPLACE FUNCTION public.analysis_may_use(p_profile uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = p_profile AND p.is_active
      AND (p.role IN ('super_admin', 'analyst')
           OR EXISTS (SELECT 1 FROM public.analysis_access a WHERE a.profile_id = p.id AND a.ended_at IS NULL))
  );
$$;

-- The signed-in staff member: may I use the connector? (The menu and the Analysis page.)
CREATE OR REPLACE FUNCTION public.analysis_my_access()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(public.analysis_may_use(
    (SELECT p.id FROM public.profiles p WHERE p.auth_user_id = (SELECT auth.uid()) LIMIT 1)), false);
$$;

-- Admin -> Team: switch Analysis access on or off for a staff member. An active super admin only. Switching to the
-- state it already has changes nothing. Off also ends that person's passes at once.
CREATE OR REPLACE FUNCTION public.analysis_access_set(p_profile uuid, p_on boolean, p_by uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_by_name text;
  v_role    text;
BEGIN
  SELECT full_name INTO v_by_name FROM public.profiles WHERE id = p_by AND role = 'super_admin' AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only super admins can change analysis access.';
  END IF;
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'Choose on or off.';
  END IF;
  SELECT role INTO v_role FROM public.profiles WHERE id = p_profile;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.';
  END IF;
  IF v_role IN ('super_admin', 'analyst') THEN
    RAISE EXCEPTION 'Super admins and analysts always have analysis access.';
  END IF;
  IF p_on THEN
    INSERT INTO public.analysis_access (profile_id, allowed_by, allowed_by_name)
    VALUES (p_profile, p_by, v_by_name)
    ON CONFLICT (profile_id) WHERE ended_at IS NULL DO NOTHING;
  ELSE
    UPDATE public.analysis_access
       SET ended_at = now(), ended_by = p_by, ended_by_name = v_by_name
     WHERE profile_id = p_profile AND ended_at IS NULL;
    UPDATE public.analysis_passes
       SET ended_at = now(), ended_reason = 'access_off', ended_by = p_by, ended_by_name = v_by_name
     WHERE profile_id = p_profile AND ended_at IS NULL;
  END IF;
END;
$$;

-- 7. Sign-in codes and passes ---------------------------------------------------------------------------------------------
-- The server makes the code and the pass values (long random texts) and hands in only their fingerprints.

-- The person pressed Allow. false = this person may not use the connector (nothing is saved).
CREATE OR REPLACE FUNCTION public.analysis_code_add(
  p_profile uuid, p_code_hash text, p_app_name text, p_client_id text, p_redirect_uri text, p_challenge text,
  p_resource text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.analysis_may_use(p_profile) THEN
    RETURN false;
  END IF;
  INSERT INTO public.analysis_codes (code_hash, profile_id, app_name, client_id, redirect_uri, challenge, resource, expires_at)
  VALUES (p_code_hash, p_profile, p_app_name, p_client_id, p_redirect_uri, p_challenge, p_resource, now() + interval '5 minutes');
  RETURN true;
END;
$$;

-- Claude exchanges the code for a pass. Returns the seconds the pass is good for; NULL = refused.
-- p_challenge is worked out by the server from the secret Claude kept since the start (PKCE, S256): only the app
-- that started the sign-in can finish it. p_client_id / p_redirect_uri / p_resource: checked when given.
-- A code used a second time is refused AND ends the pass it made (someone else may hold a copy).
CREATE OR REPLACE FUNCTION public.analysis_code_redeem(
  p_code_hash text, p_challenge text, p_client_id text, p_redirect_uri text, p_resource text,
  p_access_hash text, p_refresh_hash text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c       public.analysis_codes;
  v_pass  uuid;
BEGIN
  SELECT * INTO c FROM public.analysis_codes k WHERE k.code_hash = p_code_hash FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF c.used_at IS NOT NULL THEN
    UPDATE public.analysis_passes s SET ended_at = now(), ended_reason = 'code_reused'
     WHERE s.id = c.pass_id AND s.ended_at IS NULL;
    RETURN NULL;
  END IF;
  IF c.expires_at <= now()
     OR p_challenge IS NULL OR c.challenge <> p_challenge
     OR (p_client_id IS NOT NULL AND p_client_id <> c.client_id)
     OR (p_redirect_uri IS NOT NULL AND p_redirect_uri <> c.redirect_uri)
     OR (p_resource IS NOT NULL AND p_resource <> c.resource)
     OR NOT public.analysis_may_use(c.profile_id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.analysis_passes (profile_id, app_name, client_id, resource, access_hash, access_expires_at,
                                      refresh_hash, refresh_expires_at)
  VALUES (c.profile_id, c.app_name, c.client_id, c.resource, p_access_hash, now() + interval '1 hour',
          p_refresh_hash, now() + interval '30 days')
  RETURNING id INTO v_pass;
  UPDATE public.analysis_codes k SET used_at = now(), pass_id = v_pass WHERE k.id = c.id;
  RETURN 3600;
END;
$$;

-- Claude renews a pass with its renewal key. Returns the seconds the new pass is good for; NULL = refused.
-- Every renewal changes both keys. The pass just replaced keeps working until its own hour is over (questions on
-- their way are not cut off). The renewal key just replaced is accepted for 2 more minutes (the answer to a renewal
-- can get lost on the way); used later than that, it ends the pass.
CREATE OR REPLACE FUNCTION public.analysis_pass_renew(
  p_refresh_hash text, p_client_id text, p_resource text, p_access_hash text, p_new_refresh_hash text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.analysis_passes;
BEGIN
  SELECT * INTO s FROM public.analysis_passes x WHERE x.refresh_hash = p_refresh_hash FOR UPDATE;
  IF NOT FOUND THEN
    SELECT * INTO s FROM public.analysis_passes x WHERE x.old_refresh_hash = p_refresh_hash FOR UPDATE;
    IF NOT FOUND OR s.ended_at IS NOT NULL THEN
      RETURN NULL;
    END IF;
    IF s.old_refresh_until IS NULL OR s.old_refresh_until <= now() THEN
      UPDATE public.analysis_passes x SET ended_at = now(), ended_reason = 'renewal_reused' WHERE x.id = s.id;
      RETURN NULL;
    END IF;
  END IF;
  IF s.ended_at IS NOT NULL OR s.refresh_expires_at <= now()
     OR (p_client_id IS NOT NULL AND p_client_id <> s.client_id)
     OR (p_resource IS NOT NULL AND p_resource <> s.resource) THEN
    RETURN NULL;
  END IF;
  IF NOT public.analysis_may_use(s.profile_id) THEN
    UPDATE public.analysis_passes x SET ended_at = now(), ended_reason = 'no_access' WHERE x.id = s.id;
    RETURN NULL;
  END IF;
  UPDATE public.analysis_passes x
     SET old_access_hash = x.access_hash, old_access_expires_at = x.access_expires_at,
         access_hash = p_access_hash, access_expires_at = now() + interval '1 hour',
         old_refresh_hash = x.refresh_hash, old_refresh_until = now() + interval '2 minutes',
         refresh_hash = p_new_refresh_hash, refresh_expires_at = now() + interval '30 days',
         renewals = x.renewals + 1, last_renewed_at = now()
   WHERE x.id = s.id;
  RETURN 3600;
END;
$$;

-- Every question: is this pass good, and whose is it? No row = refused. A pass of someone who may no longer use the
-- connector (made inactive, access switched off, role changed) ends here. Notes when it was last used (at most once
-- a minute).
CREATE OR REPLACE FUNCTION public.analysis_pass_check(p_access_hash text)
RETURNS TABLE (pass_id uuid, person_id uuid, person_name text, person_role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.analysis_passes;
BEGIN
  SELECT * INTO s FROM public.analysis_passes x
   WHERE x.ended_at IS NULL
     AND ((x.access_hash = p_access_hash AND x.access_expires_at > now())
       OR (x.old_access_hash = p_access_hash AND x.old_access_expires_at > now()))
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF NOT public.analysis_may_use(s.profile_id) THEN
    UPDATE public.analysis_passes x SET ended_at = now(), ended_reason = 'no_access'
     WHERE x.id = s.id AND x.ended_at IS NULL;
    RETURN;
  END IF;
  IF s.last_used_at IS NULL OR s.last_used_at < now() - interval '1 minute' THEN
    UPDATE public.analysis_passes x SET last_used_at = now() WHERE x.id = s.id AND x.ended_at IS NULL;
  END IF;
  RETURN QUERY SELECT s.id, p.id, p.full_name, p.role FROM public.profiles p WHERE p.id = s.profile_id;
END;
$$;

-- Disconnect: the person ends their own pass, a super admin anyone's. true = a pass was ended.
CREATE OR REPLACE FUNCTION public.analysis_pass_end(p_pass uuid, p_by uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name text;
  v_role text;
BEGIN
  SELECT full_name, role INTO v_name, v_role FROM public.profiles WHERE id = p_by AND is_active;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.analysis_passes x
     SET ended_at = now(), ended_reason = 'disconnected', ended_by = p_by, ended_by_name = v_name
   WHERE x.id = p_pass AND x.ended_at IS NULL AND (x.profile_id = p_by OR v_role = 'super_admin');
  RETURN FOUND;
END;
$$;

-- The Analysis page: the signed-in staff member's connections; a super admin sees everyone's. Never a fingerprint.
-- live = not ended, renewable, and the person may still use the connector.
CREATE OR REPLACE FUNCTION public.analysis_connections()
RETURNS TABLE (pass_id uuid, person_id uuid, person_name text, person_role text, app_name text,
               connected_at timestamptz, last_used_at timestamptz, renew_by timestamptz,
               ended_at timestamptz, ended_reason text, ended_by_name text, live boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (
    SELECT p.id, p.role FROM public.profiles p
    WHERE p.auth_user_id = (SELECT auth.uid()) AND p.is_active
    LIMIT 1
  )
  SELECT s.id, s.profile_id, p.full_name, p.role, s.app_name, s.created_at, s.last_used_at, s.refresh_expires_at,
         s.ended_at, s.ended_reason, s.ended_by_name,
         s.ended_at IS NULL AND s.refresh_expires_at > now() AND public.analysis_may_use(s.profile_id)
  FROM me
  JOIN public.analysis_passes s ON s.profile_id = me.id OR me.role = 'super_admin'
  JOIN public.profiles p ON p.id = s.profile_id
  ORDER BY s.created_at DESC
  LIMIT 300;
$$;

-- 8. Who may call what ---------------------------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.analysis_keep_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analysis_access_keep_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analysis_passes_keep_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analysis_codes_keep_trigger() FROM PUBLIC, anon, authenticated;

-- Called by the server only.
REVOKE ALL ON FUNCTION public.analysis_may_use(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analysis_access_set(uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analysis_code_add(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analysis_code_redeem(text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analysis_pass_renew(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analysis_pass_check(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analysis_pass_end(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.analysis_may_use(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.analysis_access_set(uuid, boolean, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.analysis_code_add(uuid, text, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.analysis_code_redeem(text, text, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.analysis_pass_renew(text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.analysis_pass_check(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.analysis_pass_end(uuid, uuid) TO service_role;

-- These check the signed-in user themselves, or run inside an access rule.
REVOKE ALL ON FUNCTION public.analyst_login() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.analysis_my_access() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.analysis_connections() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.analyst_login() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.analysis_my_access() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.analysis_connections() TO authenticated, service_role;

COMMIT;
