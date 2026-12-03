-- Checks for 20261203100000_pc_follow_ups.sql. SELECT only. Every row must say true.

select 'profiles.role allows pc (and still every earlier role)' as check,
       pg_get_constraintdef((select oid from pg_constraint where conname = 'profiles_role_check')) like '%pc%'
       and pg_get_constraintdef((select oid from pg_constraint where conname = 'profiles_role_check')) like '%super_admin%'
       and pg_get_constraintdef((select oid from pg_constraint where conname = 'profiles_role_check')) like '%coordinator%'
       and pg_get_constraintdef((select oid from pg_constraint where conname = 'profiles_role_check')) like '%counsellor%'
       and pg_get_constraintdef((select oid from pg_constraint where conname = 'profiles_role_check')) like '%crm%' as ok
union all
select 'no profile lost its role', not exists (select 1 from public.profiles where role is null)
union all
select 'eight RESTRICTIVE rules close client data for a PC login',
       (select count(*) from pg_policies
        where schemaname = 'public' and permissive = 'RESTRICTIVE' and policyname like '%\_not\_pc'
          and tablename in ('clients', 'attempts', 'attempt_answers', 'attempt_details', 'attempt_results',
                            'attempt_alerts', 'attempt_conclusions', 'questionnaire_versions')) = 8
union all
select 'the CRM and counsellor rules are still there',
       (select count(*) from pg_policies where schemaname = 'public' and policyname like '%\_not\_crm') = 8
       and (select count(*) from pg_policies where schemaname = 'public' and policyname like '%\_counsellor\_own') = 7
union all
select 'pc_tasks() and pc_login() exist',
       to_regprocedure('public.pc_tasks()') is not null and to_regprocedure('public.pc_login()') is not null
union all
select 'pc_tasks() cannot be called without a login',
       not has_function_privilege('anon', 'public.pc_tasks()', 'execute')
       and has_function_privilege('authenticated', 'public.pc_tasks()', 'execute')
union all
select 'pc_tasks() only reads (STABLE) and checks the signed-in user',
       (select provolatile = 's' and prosecdef and prosrc like '%auth.uid()%' and prosrc like '%''super_admin'', ''pc''%'
        from pg_proc where oid = to_regprocedure('public.pc_tasks()'))
union all
select 'pc_tasks() gives no phone, amount or note',
       (select array_to_string(proargnames, ',') not like '%phone%'
               and array_to_string(proargnames, ',') not like '%paise%'
               and array_to_string(proargnames, ',') not like '%note%'
        from pg_proc where oid = to_regprocedure('public.pc_tasks()'))
union all
select 'no purchase, payment, session or note rule names the PC',
       not exists (select 1 from pg_policies
                   where schemaname = 'public' and permissive = 'PERMISSIVE'
                     and (coalesce(qual, '') like '%pc_login%' or coalesce(with_check, '') like '%pc_login%'));
