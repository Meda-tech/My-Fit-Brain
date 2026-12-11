-- Checks for 20261211000000_access_rules_once_per_query.sql. SELECT only. Every row must say true.

with helper as (
  select n.nspname::text as sch, f.proname::text as fn, f.pronargs, f.proretset, f.provolatile::text as vol
  from pg_proc f join pg_namespace n on n.oid = f.pronamespace
  where (n.nspname = 'public' and f.proname in ('is_super_admin', 'get_current_staff_profile_id', 'is_active_staff',
          'can_view_payments', 'can_view_reports', 'counsellor_login', 'crm_login', 'pc_login'))
     or (n.nspname = 'auth' and f.proname = 'uid')
),
rule as (
  select c.oid as tbl_oid, c.relname::text as tbl, c.relrowsecurity as rls_on, p.polname::text as name,
         case p.polcmd when 'r' then 'read' when 'a' then 'add' when 'w' then 'change' when 'd' then 'remove' else 'all' end as cmd,
         p.polpermissive as permissive,
         (select string_agg(case when r = 0 then 'public' else (select rolname::text from pg_roles where oid = r) end, ',' order by r)
          from unnest(p.polroles) r) as roles,
         coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ## ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') as body
  from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
),
-- per_row: a helper call that is left once every "( SELECT helper() AS helper)" is taken out of the rule
marked as (
  select rule.*,
         regexp_replace(body, '\( SELECT ((public|auth)\.)?(\w+)\(\) AS \3\)', '', 'g')
           ~ '\m(is_super_admin|get_current_staff_profile_id|is_active_staff|can_view_payments|can_view_reports|counsellor_login|crm_login|pc_login|uid)\(\)' as per_row,
         body ~ '\( SELECT ((public|auth)\.)?(is_super_admin|get_current_staff_profile_id|is_active_staff|can_view_payments|can_view_reports|counsellor_login|crm_login|pc_login|uid)\(\) AS ' as asks_once
  from rule
),
-- the 33 rules of this file: table, rule, command, permissive, roles (as they were before and must still be)
expected (tbl, name, cmd, permissive, roles) as (values
  ('age_stops', 'age_stops_select', 'read', true, 'authenticated'),
  ('attempt_alerts', 'attempt_alerts_select', 'read', true, 'public'),
  ('attempt_answers', 'attempt_answers_select', 'read', true, 'public'),
  ('attempt_conclusions', 'attempt_conclusions_select', 'read', true, 'public'),
  ('attempt_details', 'attempt_details_select', 'read', true, 'public'),
  ('attempt_results', 'attempt_results_select', 'read', true, 'public'),
  ('attempts', 'attempts_select', 'read', true, 'public'),
  ('availability_changes', 'availability_changes_select', 'read', true, 'authenticated'),
  ('availability_settings', 'availability_settings_select', 'read', true, 'authenticated'),
  ('call_settings', 'call_settings_select', 'read', true, 'authenticated'),
  ('client_coordinators', 'client_coordinators_select', 'read', true, 'authenticated'),
  ('client_counsellors', 'client_counsellors_select', 'read', true, 'authenticated'),
  ('client_crms', 'client_crms_select', 'read', true, 'authenticated'),
  ('clients', 'clients_insert_policy', 'add', true, 'authenticated'),
  ('clients', 'clients_select_policy', 'read', true, 'authenticated'),
  ('clients', 'clients_update_policy', 'change', true, 'authenticated'),
  ('coordinator_client_moves', 'coordinator_client_moves_select', 'read', true, 'authenticated'),
  ('coordinator_round_robin', 'coordinator_round_robin_select', 'read', true, 'authenticated'),
  ('counsellor_client_moves', 'counsellor_client_moves_select', 'read', true, 'authenticated'),
  ('crm_client_moves', 'crm_client_moves_select', 'read', true, 'authenticated'),
  ('crm_round_robin', 'crm_round_robin_select', 'read', true, 'authenticated'),
  ('packages', 'packages_select', 'read', true, 'authenticated'),
  ('payment_events', 'payment_events_select', 'read', true, 'authenticated'),
  ('payment_moves', 'payment_moves_select', 'read', true, 'authenticated'),
  ('payments', 'payments_select', 'read', true, 'authenticated'),
  ('profiles', 'profiles_delete_policy', 'remove', true, 'authenticated'),
  ('profiles', 'profiles_insert_policy', 'add', true, 'authenticated'),
  ('profiles', 'profiles_select_policy', 'read', true, 'authenticated'),
  ('profiles', 'profiles_update_policy', 'change', true, 'authenticated'),
  ('purchases', 'purchases_select', 'read', true, 'authenticated'),
  ('questionnaire_versions', 'questionnaire_versions_select', 'read', true, 'public'),
  ('read_only_mode', 'read_only_mode_select', 'read', true, 'authenticated'),
  ('read_only_mode_log', 'read_only_mode_log_select', 'read', true, 'authenticated')
)
select 'no access rule asks a helper once per row any more' as check,
       (select count(*) = 0 from marked where per_row) as ok
union all
select 'all 33 rules of this file are there and ask their helper once per read',
       (select count(*) = 33 from expected e join marked m on m.tbl = e.tbl and m.name = e.name
        where m.asks_once and not m.per_row)
union all
select 'the 33 rules keep their command (read / add / change / remove), their kind and their roles',
       (select count(*) = 33 from expected e join marked m on m.tbl = e.tbl and m.name = e.name
        where m.cmd = e.cmd and m.permissive = e.permissive and m.roles = e.roles)
union all
select 'access rules are still switched on for every table that has a rule',
       (select bool_and(rls_on) from rule)
union all
select 'the nine helpers are unchanged in kind: no arguments, one answer, the same answer during one read (STABLE)',
       (select count(*) = 9 and bool_and(pronargs = 0 and not proretset and vol in ('s', 'i')) from helper);

-- For reading: any rule that still asks once per row (no rows expected).
select c.relname as table_name, p.polname as rule
from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and regexp_replace(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ## ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''),
                     '\( SELECT ((public|auth)\.)?(\w+)\(\) AS \3\)', '', 'g')
      ~ '\m(is_super_admin|get_current_staff_profile_id|is_active_staff|can_view_payments|can_view_reports|counsellor_login|crm_login|pc_login|uid)\(\)'
order by 1, 2;
