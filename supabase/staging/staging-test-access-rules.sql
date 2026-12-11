-- STAGING ONLY. Behaviour test for 20261211000000_access_rules_once_per_query.sql: with the helpers asked once per
-- read, every login sees exactly the same rows as with the helpers asked once per row.
--
-- How: as every staff login (all roles, active and inactive), every client login, a signed-in stranger and a visitor
-- who is not signed in, it reads every table and view in public and keeps the row count and a fingerprint of the rows.
-- Then, inside the same transaction, it writes every rule the OLD way (helper asked per row) and reads everything
-- again. The two must be the same. It also counts how often the helpers ran each time.
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-test-access-rules.sql

\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE email = 'superadmin@example.com') THEN
    RAISE EXCEPTION 'Not the staging database. Stopping.';
  END IF;
END $$;

SET LOCAL track_functions = 'all';

CREATE TEMP TABLE seen (rules text, who text, tbl text, n bigint, fingerprint text) ON COMMIT DROP;
CREATE TEMP TABLE runs (rules text, calls bigint) ON COMMIT DROP;

-- How often the nine helpers have run so far in this transaction.
CREATE FUNCTION pg_temp.helper_runs() RETURNS bigint LANGUAGE sql AS $f$
  SELECT coalesce(sum(calls), 0)::bigint FROM pg_stat_xact_user_functions
  WHERE (schemaname = 'public' AND funcname IN ('is_super_admin', 'get_current_staff_profile_id', 'is_active_staff',
          'can_view_payments', 'can_view_reports', 'counsellor_login', 'crm_login', 'pc_login'))
     OR (schemaname = 'auth' AND funcname = 'uid');
$f$;

-- Rules in public that still ask a helper once per row.
CREATE FUNCTION pg_temp.per_row_rules() RETURNS bigint LANGUAGE sql AS $f$
  SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND regexp_replace(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ## ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''),
                       '\( SELECT ((public|auth)\.)?(\w+)\(\) AS \3\)', '', 'g')
        ~ '\m(is_super_admin|get_current_staff_profile_id|is_active_staff|can_view_payments|can_view_reports|counsellor_login|crm_login|pc_login|uid)\(\)';
$f$;

-- Reads every table and view in public as every login and keeps what each one sees.
CREATE FUNCTION pg_temp.snapshot(p_rules text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  me     text := current_user;
  before bigint := pg_temp.helper_runs();
  l      record;
  t      record;
  v_n    bigint;
  v_f    text;
BEGIN
  FOR l IN
    SELECT 'staff · ' || role || ' · ' || email || CASE WHEN is_active THEN '' ELSE ' (inactive)' END AS who,
           auth_user_id AS uid, 'authenticated' AS db_role
    FROM public.profiles WHERE auth_user_id IS NOT NULL
    UNION ALL
    SELECT 'client · ' || id, auth_user_id, 'authenticated' FROM public.clients WHERE auth_user_id IS NOT NULL
    UNION ALL
    SELECT 'signed in, no record', '00000000-0000-4000-8000-00000000dead'::uuid, 'authenticated'
    UNION ALL
    SELECT 'not signed in', NULL::uuid, 'anon'
    ORDER BY 1
  LOOP
    FOR t IN
      SELECT c.relname::text AS tbl FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v') ORDER BY 1
    LOOP
      PERFORM set_config('request.jwt.claims',
        CASE WHEN l.uid IS NULL THEN '' ELSE json_build_object('sub', l.uid, 'role', l.db_role)::text END, true);
      PERFORM set_config('role', l.db_role, true);
      BEGIN
        EXECUTE format('SELECT count(*), coalesce(md5(string_agg(md5(x::text), '''' ORDER BY md5(x::text))), ''none'') FROM public.%I x', t.tbl)
          INTO v_n, v_f;
      EXCEPTION WHEN insufficient_privilege THEN
        v_n := -1; v_f := 'not allowed';
      END;
      PERFORM set_config('role', me, true);
      INSERT INTO seen VALUES (p_rules, l.who, t.tbl, v_n, v_f);
    END LOOP;
  END LOOP;
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO runs VALUES (p_rules, pg_temp.helper_runs() - before);
END $f$;

select 'the rules on staging ask every helper once per read (the migration is applied)', pg_temp.per_row_rules() = 0;

-- 1. What everyone sees with the rules as they are now.
select pg_temp.snapshot('once per read');

-- 2. Write every rule the old way: each helper asked per row. (Rolled back at the end.)
SET LOCAL search_path = '';
DO $$
DECLARE
  helpers CONSTANT text[] := ARRAY[
    'public.is_super_admin', 'public.get_current_staff_profile_id', 'public.is_active_staff',
    'public.can_view_payments', 'public.can_view_reports', 'public.counsellor_login', 'public.crm_login',
    'public.pc_login', 'auth.uid'];
  h text; r record; u text; w text;
BEGIN
  FOR r IN
    SELECT c.relname::text AS tbl, p.polname::text AS rule,
           pg_catalog.pg_get_expr(p.polqual, p.polrelid) AS using_now,
           pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) AS check_now
    FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
  LOOP
    u := r.using_now; w := r.check_now;
    FOREACH h IN ARRAY helpers LOOP
      u := replace(u, '( SELECT ' || h || '() AS ' || split_part(h, '.', 2) || ')', h || '()');
      w := replace(w, '( SELECT ' || h || '() AS ' || split_part(h, '.', 2) || ')', h || '()');
    END LOOP;
    IF u IS NOT DISTINCT FROM r.using_now AND w IS NOT DISTINCT FROM r.check_now THEN CONTINUE; END IF;
    EXECUTE format('ALTER POLICY %I ON public.%I', r.rule, r.tbl)
      || CASE WHEN u IS NOT NULL THEN ' USING (' || u || ')' ELSE '' END
      || CASE WHEN w IS NOT NULL THEN ' WITH CHECK (' || w || ')' ELSE '' END;
  END LOOP;
END $$;
RESET search_path;

select 'for the comparison every rule now asks per row again (inside this test only)', pg_temp.per_row_rules() >= 33;

-- 3. What everyone sees with the rules written the old way.
select pg_temp.snapshot('once per row');

-- 4. The comparison.
select 'logins compared: ' || count(distinct who) || ' · tables and views read by each: ' || count(distinct tbl) from seen;

select 'every login sees exactly the same rows in every table, both ways',
       (select count(*) from seen a join seen b on b.who = a.who and b.tbl = a.tbl and b.rules = 'once per row'
        where a.rules = 'once per read' and a.n = b.n and a.fingerprint = b.fingerprint)
       = (select count(*) from seen where rules = 'once per read')
       and (select count(*) from seen where rules = 'once per read') = (select count(*) from seen where rules = 'once per row')
       and (select count(*) from seen where rules = 'once per read') > 0;

-- The comparison means something only if the logins really see different things.
select 'the test is real: a super admin sees purchases and clients',
       (select bool_and(n > 0) from seen where rules = 'once per read' and who = 'staff · super_admin · superadmin@example.com' and tbl in ('purchases', 'clients', 'payments', 'calls', 'profiles'));
select 'the test is real: a coordinator sees fewer purchases than a super admin, and some',
       (select n from seen where rules = 'once per read' and who = 'staff · coordinator · coordinator@example.com' and tbl = 'purchases')
         between 1 and (select n - 1 from seen where rules = 'once per read' and who = 'staff · super_admin · superadmin@example.com' and tbl = 'purchases');
select 'the test is real: a CRM and a PC login read no client, attempt or answer',
       (select bool_and(n = 0) from seen where rules = 'once per read' and who in ('staff · crm · crm@example.com', 'staff · pc · pc@example.com') and tbl in ('clients', 'attempts', 'attempt_answers', 'attempt_results'));
select 'the test is real: a counsellor reads no payment; a coordinator reads no answer',
       (select n = 0 from seen where rules = 'once per read' and who = 'staff · counsellor · counsellor@example.com' and tbl = 'payments')
       and (select n = 0 from seen where rules = 'once per read' and who = 'staff · coordinator · coordinator@example.com' and tbl = 'attempt_answers');
select 'the test is real: a client reads only their own record; a stranger and a visitor read no client, purchase or payment',
       (select bool_and(n = 1) from seen where rules = 'once per read' and who like 'client · %' and tbl = 'clients')
       and (select bool_and(n <= 0) from seen where rules = 'once per read' and who in ('signed in, no record', 'not signed in') and tbl in ('clients', 'purchases', 'payments', 'attempts', 'profiles', 'calls'));

select 'the helpers run far less for the same reads: ' || (select calls from runs where rules = 'once per read') || ' times now, '
       || (select calls from runs where rules = 'once per row') || ' times the old way',
       (select calls from runs where rules = 'once per read') * 3 < (select calls from runs where rules = 'once per row');

ROLLBACK;
