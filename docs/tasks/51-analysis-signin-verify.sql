-- Checks for 20261212100000_analysis_signin.sql. SELECT only. Every row must say true.

with def as (
  select pg_get_constraintdef((select oid from pg_constraint where conname = 'profiles_role_check')) as role_rule
),
fn(name, args) as (values
  ('analysis_may_use', 'uuid'),
  ('analysis_access_set', 'uuid, boolean, uuid'),
  ('analysis_code_add', 'uuid, text, text, text, text, text, text'),
  ('analysis_code_redeem', 'text, text, text, text, text, text, text'),
  ('analysis_pass_renew', 'text, text, text, text, text'),
  ('analysis_pass_check', 'text'),
  ('analysis_pass_end', 'uuid, uuid')
),
server_fn as (
  select to_regprocedure('public.' || name || '(' || args || ')') as oid from fn
),
user_fn as (
  select to_regprocedure(x) as oid
  from unnest(array['public.analyst_login()', 'public.analysis_my_access()', 'public.analysis_connections()']) x
),
tbl(name) as (values ('analysis_access'), ('analysis_passes'), ('analysis_codes')),
rule as (
  select c.relname::text as tbl, p.polname::text as name, p.polcmd::text as cmd, p.polpermissive as permissive,
         coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ## ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') as body
  from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
)
select 'profiles.role allows analyst (and still every earlier role)' as check,
       (select role_rule like '%analyst%' and role_rule like '%super_admin%' and role_rule like '%coordinator%'
               and role_rule like '%counsellor%' and role_rule like '%crm%' and role_rule like '%''pc''%' from def) as ok
union all
select 'no profile lost its role', not exists (select 1 from public.profiles where role is null)
union all
select 'eight RESTRICTIVE rules close client data for an analyst login',
       (select count(*) from rule
        where not permissive and name like '%\_not\_analyst' and cmd = '*'
          and tbl in ('clients', 'attempts', 'attempt_answers', 'attempt_details', 'attempt_results',
                      'attempt_alerts', 'attempt_conclusions', 'questionnaire_versions')) = 8
union all
select 'each of them asks analyst_login() once per read, never once per row',
       (select count(*) = 8 and bool_and(
                 body like '%( SELECT analyst_login() AS analyst_login)%'
                 and regexp_replace(body, '\( SELECT analyst_login\(\) AS analyst_login\)', '', 'g') !~ 'analyst_login')
        from rule where name like '%\_not\_analyst')
union all
select 'the PC, CRM and counsellor rules are still there',
       (select count(*) from rule where name like '%\_not\_pc') = 8
       and (select count(*) from rule where name like '%\_not\_crm') = 8
       and (select count(*) from rule where name like '%\_counsellor\_own') = 7
union all
select 'no rule that gives access names the analyst',
       not exists (select 1 from rule where permissive and body like '%analyst_login%')
union all
select 'the three tables exist, with access rules switched on',
       (select count(*) = 3 and bool_and(c.relrowsecurity)
        from tbl join pg_class c on c.relname = tbl.name and c.relnamespace = 'public'::regnamespace)
union all
select 'codes and passes have no access rule at all; analysis access has one, read only',
       (select count(*) from rule where tbl in ('analysis_passes', 'analysis_codes')) = 0
       and (select count(*) = 1 and bool_and(cmd = 'r' and permissive) from rule where tbl = 'analysis_access')
union all
select 'the analysis access rule asks its helpers once per read',
       (select body like '%( SELECT is_super_admin() AS is_super_admin)%'
               and body like '%( SELECT get_current_staff_profile_id() AS get_current_staff_profile_id)%'
        from rule where tbl = 'analysis_access')
union all
select 'the app logins have no right on codes and passes; a signed-in login may only read analysis access',
       not has_table_privilege('anon', 'public.analysis_passes', 'select')
       and not has_table_privilege('authenticated', 'public.analysis_passes', 'select')
       and not has_table_privilege('authenticated', 'public.analysis_passes', 'insert')
       and not has_table_privilege('authenticated', 'public.analysis_passes', 'update')
       and not has_table_privilege('anon', 'public.analysis_codes', 'select')
       and not has_table_privilege('authenticated', 'public.analysis_codes', 'select')
       and not has_table_privilege('authenticated', 'public.analysis_codes', 'insert')
       and not has_table_privilege('authenticated', 'public.analysis_codes', 'update')
       and not has_table_privilege('anon', 'public.analysis_access', 'select')
       and has_table_privilege('authenticated', 'public.analysis_access', 'select')
       and not has_table_privilege('authenticated', 'public.analysis_access', 'insert')
       and not has_table_privilege('authenticated', 'public.analysis_access', 'update')
       and not has_table_privilege('authenticated', 'public.analysis_access', 'delete')
union all
select 'the connector''s database login (mcp_reader) has nothing here',
       (select bool_and(not has_table_privilege('mcp_reader', 'public.' || name, 'select')
                        and not has_table_privilege('mcp_reader', 'public.' || name, 'insert')
                        and not has_table_privilege('mcp_reader', 'public.' || name, 'update')) from tbl)
       and (select bool_and(not has_function_privilege('mcp_reader', oid, 'execute')) from server_fn)
       and (select bool_and(not has_function_privilege('mcp_reader', oid, 'execute')) from user_fn)
union all
select 'the seven server functions exist and only the server may call them',
       (select count(*) = 7 and bool_and(oid is not null) from server_fn)
       and (select bool_and(has_function_privilege('service_role', oid, 'execute')
                            and not has_function_privilege('authenticated', oid, 'execute')
                            and not has_function_privilege('anon', oid, 'execute')) from server_fn)
union all
select 'the three functions for a signed-in staff member cannot be called without a login',
       (select count(*) = 3 and bool_and(oid is not null and has_function_privilege('authenticated', oid, 'execute')
                                         and not has_function_privilege('anon', oid, 'execute')) from user_fn)
union all
select 'analysis_my_access() and analysis_connections() only read (STABLE) and check the signed-in user',
       (select bool_and(provolatile = 's' and prosecdef and prosrc like '%auth.uid()%')
        from pg_proc where oid in (to_regprocedure('public.analysis_my_access()'), to_regprocedure('public.analysis_connections()')))
union all
select 'every one of these functions runs with a fixed search path',
       (select bool_and(p.proconfig is not null and array_to_string(p.proconfig, ',') like '%search_path=public%')
        from pg_proc p where p.oid in (select oid from server_fn union all select oid from user_fn))
union all
select 'analysis_connections() gives no fingerprint',
       (select array_to_string(proargnames, ',') not like '%hash%'
        from pg_proc where oid = to_regprocedure('public.analysis_connections()'))
union all
select 'a fingerprint column takes nothing but 64 hex characters (never the code or the pass itself)',
       (select count(*) = 5 from pg_constraint
        where contype = 'c' and conrelid in ('public.analysis_passes'::regclass, 'public.analysis_codes'::regclass)
          and pg_get_constraintdef(oid) like '%^[0-9a-f]{64}$%')
       and not exists (select 1 from public.analysis_passes
                       where access_hash !~ '^[0-9a-f]{64}$' or refresh_hash !~ '^[0-9a-f]{64}$')
       and not exists (select 1 from public.analysis_codes where code_hash !~ '^[0-9a-f]{64}$')
union all
select 'the three tables are never emptied: a keep-trigger on removing a row, and one on changing it',
       (select count(*) = 6 from pg_trigger t
        where not t.tgisinternal and t.tgrelid in ('public.analysis_access'::regclass, 'public.analysis_passes'::regclass,
                                                   'public.analysis_codes'::regclass)
          and t.tgname in ('analysis_access_keep_rows', 'analysis_access_keep', 'analysis_passes_keep_rows',
                           'analysis_passes_keep', 'analysis_codes_keep_rows', 'analysis_codes_keep'))
union all
select 'one open analysis access row per person at most',
       not exists (select 1 from public.analysis_access where ended_at is null group by profile_id having count(*) > 1)
       and exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'analysis_access_one_open'
                   and indexdef like '%UNIQUE%' and indexdef like '%ended_at IS NULL%')
union all
select 'nobody who is a super admin or an analyst has a switch row (they have access by role)',
       not exists (select 1 from public.analysis_access a join public.profiles p on p.id = a.profile_id
                   where a.ended_at is null and p.role in ('super_admin', 'analyst'))
union all
select 'an ended pass says why, a running one does not',
       not exists (select 1 from public.analysis_passes where (ended_at is null) <> (ended_reason is null))
union all
select 'the report views of step 1 are untouched: 17 views (18 once 20261212200000 has run), and none reads the sign-in tables',
       (select count(*) filter (where viewname <> 'client_counsellors') = 17 from pg_views where schemaname = 'analysis' and viewname not like '\_%')
       and not exists (select 1 from pg_views where schemaname = 'analysis'
                       and (definition like '%analysis_passes%' or definition like '%analysis_codes%' or definition like '%analysis_access%'));
