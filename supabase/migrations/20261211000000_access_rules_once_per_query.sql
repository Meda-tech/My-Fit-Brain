-- Access rules ask "who is this?" once per read, not once per row (owner, 2026-12-11: "yes fix the access rules
-- thing to make it faster"). Run after 20261205100000_package_plans.sql.
--
-- REMOVES NOTHING. No data is read, changed or removed. No rule, table or function is added or dropped.
-- WHO CAN SEE OR CHANGE WHAT STAYS EXACTLY THE SAME.
--
-- IT CHANGES EXISTING ACCESS RULES (33 of them; the owner said yes to this on 2026-12-11), in one way only:
-- inside a rule, a helper such as        public.is_super_admin()
-- is written as                          (SELECT public.is_super_admin())
--
-- In plain words:
--   1. Every table has rules that decide which rows a signed-in person may read. Many rules ask a helper "is this a
--      super admin?", "which staff member is this?", "is this active staff?". The answer is the same for every row of
--      one read, but written the first way the database asks again for every row; rows that depend on a purchase
--      (journey steps, calls, call history) ask again through the purchase's rule. Written the second way, the
--      database asks once per read and reuses the answer. Same answer, far less work.
--   2. The helpers this is done for (each takes nothing in, gives one answer, and is STABLE = the same answer during
--      one read): is_super_admin, get_current_staff_profile_id, is_active_staff, can_view_payments, can_view_reports,
--      counsellor_login, crm_login, pc_login, and auth.uid. The newer rules (CRM, PC, counsellor access) were already
--      written the second way; this brings the older ones in line.
--   3. The rules it rewrites, as they stand on staging (table: rule):
--        age_stops: age_stops_select · attempt_alerts: attempt_alerts_select · attempt_answers: attempt_answers_select
--        attempt_conclusions: attempt_conclusions_select · attempt_details: attempt_details_select
--        attempt_results: attempt_results_select · attempts: attempts_select
--        availability_changes: availability_changes_select · availability_settings: availability_settings_select
--        call_settings: call_settings_select · client_coordinators: client_coordinators_select
--        client_counsellors: client_counsellors_select · client_crms: client_crms_select
--        clients: clients_insert_policy, clients_select_policy, clients_update_policy
--        coordinator_client_moves: coordinator_client_moves_select · coordinator_round_robin: coordinator_round_robin_select
--        counsellor_client_moves: counsellor_client_moves_select · crm_client_moves: crm_client_moves_select
--        crm_round_robin: crm_round_robin_select · packages: packages_select · payment_events: payment_events_select
--        payment_moves: payment_moves_select · payments: payments_select
--        profiles: profiles_delete_policy, profiles_insert_policy, profiles_select_policy, profiles_update_policy
--        purchases: purchases_select · questionnaire_versions: questionnaire_versions_select
--        read_only_mode: read_only_mode_select · read_only_mode_log: read_only_mode_log_select
--   4. How it stays safe: the file does not retype any rule. It takes each rule as the database holds it, changes
--      only the helper calls, and then reads the rule back: unless the saved rule is the old rule with nothing but
--      those calls rewritten, it stops and NOTHING is changed (one transaction). Each rule keeps its name, its table,
--      its command (read / add / change / remove) and its roles. Running the file twice changes nothing the second time.
--   5. It takes each table for a moment while its rule is rewritten (the whole file runs in well under a second). If a
--      table is busy for more than 5 seconds it stops, nothing is changed, and it can simply be run again.
--
-- From now on every new rule is written the second way: (SELECT public.helper()).
--
-- Checks: docs/tasks/49-access-rules-verify.sql
-- Behaviour test (staging, rolled back): supabase/staging/staging-test-access-rules.sql

BEGIN;

SET LOCAL lock_timeout = '5s';
-- With no search path the database writes every name in a rule with its schema (public.is_super_admin()), so the
-- rules read and written below can never point to anything else.
SET LOCAL search_path = '';

DO $$
DECLARE
  -- schema, name
  helpers CONSTANT text[] := ARRAY[
    'public.is_super_admin', 'public.get_current_staff_profile_id', 'public.is_active_staff',
    'public.can_view_payments', 'public.can_view_reports', 'public.counsellor_login', 'public.crm_login',
    'public.pc_login', 'auth.uid'];
  h          text;
  once_form  text;   -- how the database itself writes "asked once": ( SELECT public.x() AS x)
  r          record;
  parts      text[];
  plain      text[];
  once       text[];
  saved      text[];
  i          int;
  changed    int := 0;
BEGIN
  -- Each helper must take nothing in, give one answer (not a list) and be STABLE or IMMUTABLE. Only then is
  -- "once per read" the same as "once per row".
  FOREACH h IN ARRAY helpers LOOP
    IF (SELECT count(*) FROM pg_catalog.pg_proc f JOIN pg_catalog.pg_namespace n ON n.oid = f.pronamespace
        WHERE n.nspname::text || '.' || f.proname::text = h) <> 1
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc f JOIN pg_catalog.pg_namespace n ON n.oid = f.pronamespace
                      WHERE n.nspname::text || '.' || f.proname::text = h
                        AND f.pronargs = 0 AND NOT f.proretset AND f.provolatile IN ('s', 'i')) THEN
      RAISE EXCEPTION 'Helper %() is not what this file expects (one function, no arguments, one answer, STABLE). Nothing was changed.', h;
    END IF;
  END LOOP;

  FOR r IN
    SELECT p.oid, c.relname::text AS tbl, p.polname::text AS rule,
           pg_catalog.pg_get_expr(p.polqual, p.polrelid)      AS using_now,
           pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) AS check_now
    FROM pg_catalog.pg_policy p
    JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
    ORDER BY c.relname, p.polname
  LOOP
    parts := ARRAY[r.using_now, r.check_now];   -- [1] = which rows (USING), [2] = which new values (WITH CHECK)
    plain := parts;
    once  := parts;
    FOR i IN 1..2 LOOP
      IF parts[i] IS NULL THEN CONTINUE; END IF;
      -- a. the rule with every helper asked per row (so a helper already asked once is not wrapped twice)
      FOREACH h IN ARRAY helpers LOOP
        once_form := '( SELECT ' || h || '() AS ' || split_part(h, '.', 2) || ')';
        plain[i] := replace(plain[i], once_form, h || '()');
      END LOOP;
      -- b. the rule with every helper asked once
      once[i] := plain[i];
      FOREACH h IN ARRAY helpers LOOP
        once_form := '( SELECT ' || h || '() AS ' || split_part(h, '.', 2) || ')';
        once[i] := regexp_replace(once[i], '\m' || replace(h, '.', '\.') || '\(\)', once_form, 'g');
      END LOOP;
    END LOOP;

    IF once[1] IS NOT DISTINCT FROM parts[1] AND once[2] IS NOT DISTINCT FROM parts[2] THEN
      CONTINUE;   -- nothing to rewrite in this rule
    END IF;

    EXECUTE format('ALTER POLICY %I ON public.%I', r.rule, r.tbl)
      || CASE WHEN once[1] IS NOT NULL THEN ' USING (' || once[1] || ')' ELSE '' END
      || CASE WHEN once[2] IS NOT NULL THEN ' WITH CHECK (' || once[2] || ')' ELSE '' END;

    -- Read the saved rule back: it must be the old rule with only the helper calls rewritten.
    SELECT ARRAY[pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)]
      INTO saved
    FROM pg_catalog.pg_policy p WHERE p.oid = r.oid;
    IF saved[1] IS DISTINCT FROM once[1] OR saved[2] IS DISTINCT FROM once[2] THEN
      RAISE EXCEPTION 'Rule % on % did not come back as expected. Nothing was changed.', r.rule, r.tbl;
    END IF;
    FOR i IN 1..2 LOOP
      IF saved[i] IS NULL THEN CONTINUE; END IF;
      FOREACH h IN ARRAY helpers LOOP
        saved[i] := replace(saved[i], '( SELECT ' || h || '() AS ' || split_part(h, '.', 2) || ')', h || '()');
      END LOOP;
    END LOOP;
    IF saved[1] IS DISTINCT FROM plain[1] OR saved[2] IS DISTINCT FROM plain[2] THEN
      RAISE EXCEPTION 'Rule % on % changed in more than its helper calls. Nothing was changed.', r.rule, r.tbl;
    END IF;

    changed := changed + 1;
  END LOOP;

  RAISE NOTICE 'access rules rewritten to ask once per read: %', changed;
END $$;

COMMIT;
