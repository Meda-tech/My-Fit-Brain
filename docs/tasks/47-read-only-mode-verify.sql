-- Checks for 20261205000000_read_only_mode.sql. SELECT only. Every row must say true.

select 'read_only_mode exists with RLS on and exactly one row' as check,
       to_regclass('public.read_only_mode') is not null
       and (select relrowsecurity from pg_class where oid = to_regclass('public.read_only_mode'))
       and (select count(*) = 1 from public.read_only_mode) as ok
union all
select 'read_only_mode_log exists with RLS on',
       to_regclass('public.read_only_mode_log') is not null
       and (select relrowsecurity from pg_class where oid = to_regclass('public.read_only_mode_log'))
union all
select 'one read rule each, no write rules (staff read the switch, super admins the history)',
       (select count(*) = 1 and bool_and(cmd = 'SELECT') from pg_policies where schemaname = 'public' and tablename = 'read_only_mode')
       and (select count(*) = 1 and bool_and(cmd = 'SELECT') from pg_policies where schemaname = 'public' and tablename = 'read_only_mode_log')
union all
select 'the switch is never removed and its history never changed (triggers)',
       exists (select 1 from pg_trigger where tgname = 'read_only_mode_keep' and tgrelid = to_regclass('public.read_only_mode'))
       and exists (select 1 from pg_trigger where tgname = 'read_only_mode_log_keep' and tgrelid = to_regclass('public.read_only_mode_log'))
union all
select 'read_only_set() exists, only the server may call it, and it checks for a super admin',
       to_regprocedure('public.read_only_set(boolean, uuid)') is not null
       and has_function_privilege('service_role', 'public.read_only_set(boolean, uuid)', 'execute')
       and not has_function_privilege('anon', 'public.read_only_set(boolean, uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.read_only_set(boolean, uuid)', 'execute')
       and (select prosrc like '%role = ''super_admin''%' from pg_proc where oid = to_regprocedure('public.read_only_set(boolean, uuid)'))
union all
select 'every switch is in the history (the row and the last log line agree)',
       (select is_on from public.read_only_mode) = coalesce((select is_on from public.read_only_mode_log order by changed_at desc limit 1), false);

-- For reading: is it on now, since when, who.
select is_on, changed_at, changed_by_name from public.read_only_mode;
