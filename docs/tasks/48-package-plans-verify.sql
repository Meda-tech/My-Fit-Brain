-- Checks for 20261205100000_package_plans.sql (custom payment plan per client package). SELECT only.
-- Every row must say true.

select 'package_plans exists with RLS on' as check,
       to_regclass('public.package_plans') is not null
       and (select relrowsecurity from pg_class where oid = to_regclass('public.package_plans')) as ok
union all
select 'two read rules and no write rule (plans are written only by the functions)',
       (select count(*) = 2 and bool_and(cmd = 'SELECT') from pg_policies where schemaname = 'public' and tablename = 'package_plans')
union all
select 'one plan in use per purchase (unique index) and plans are never changed or removed (trigger)',
       exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'package_plans_current_uniq' and indexdef like '%UNIQUE%' and indexdef like '%ended_at IS NULL%')
       and exists (select 1 from pg_trigger where tgname = 'package_plans_keep' and tgrelid = to_regclass('public.package_plans'))
union all
select 'package_plan_save() and package_plan_clear(): only the server may call them, and both check for a super admin',
       has_function_privilege('service_role', 'public.package_plan_save(uuid, jsonb, text, uuid)', 'execute')
       and has_function_privilege('service_role', 'public.package_plan_clear(uuid, text, uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.package_plan_save(uuid, jsonb, text, uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.package_plan_clear(uuid, text, uuid)', 'execute')
       and not has_function_privilege('anon', 'public.package_plan_save(uuid, jsonb, text, uuid)', 'execute')
       and not has_function_privilege('anon', 'public.package_plan_clear(uuid, text, uuid)', 'execute')
       and (select bool_and(prosrc like '%role = ''super_admin''%') from pg_proc
            where oid in (to_regprocedure('public.package_plan_save(uuid, jsonb, text, uuid)'), to_regprocedure('public.package_plan_clear(uuid, text, uuid)')))
union all
select 'the plan readers exist and are closed to signed-in users (the server and the other functions use them)',
       to_regprocedure('public.package_plan_milestones(uuid)') is not null
       and to_regprocedure('public.package_session_required(integer, integer, uuid)') is not null
       and to_regprocedure('public.package_next_milestone(integer, integer, uuid)') is not null
       and not has_function_privilege('authenticated', 'public.package_plan_milestones(uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.package_session_required(integer, integer, uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.package_next_milestone(integer, integer, uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.package_plan_apply(uuid, uuid, text)', 'execute')
union all
select 'the six functions that follow the plan read the client''s own plan',
       (select prosrc like '%package_plans%' from pg_proc where oid = to_regprocedure('public.package_balance(uuid)'))
       and (select prosrc like '%package_plans%' from pg_proc where oid = to_regprocedure('public.package_settle(uuid)'))
       and (select prosrc like '%package_session_required(session_no, v_total, p_package)%' from pg_proc where oid = to_regprocedure('public.package_session_blocked(uuid)'))
       and (select prosrc like '%package_session_required(v_next, k.amount_paise, k.id)%' from pg_proc where oid = to_regprocedure('public.crm_calls_sync(uuid)'))
       and (select prosrc like '%package_session_required(c.session_no, k.amount_paise, k.id)%' from pg_proc where oid = to_regprocedure('public.crm_tasks()'))
       and (select prosrc like '%package_plan_milestones(k.id)%' and prosrc like '%package_next_milestone(coalesce(paid.paise, 0), k.amount_paise, k.id)%'
            from pg_proc where oid = to_regprocedure('public.crm_packages()'))
union all
select 'the grants of the six functions are as before (server only; the CRM reads through crm_tasks() and crm_packages())',
       not has_function_privilege('authenticated', 'public.package_balance(uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.package_settle(uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.crm_calls_sync(uuid)', 'execute')
       and has_function_privilege('authenticated', 'public.crm_tasks()', 'execute')
       and has_function_privilege('authenticated', 'public.crm_packages()', 'execute')
       and not has_function_privilege('anon', 'public.crm_tasks()', 'execute')
       and not has_function_privilege('anon', 'public.crm_packages()', 'execute')
union all
select 'with no custom plan a purchase follows Settings: same milestones, same amount needed before every session',
       public.package_plan_milestones(gen_random_uuid()) = coalesce((select milestones from public.packages where is_active), '[]'::jsonb)
       and (select bool_and(public.package_session_required(n, 3150000, gen_random_uuid()) = public.package_session_required(n, 3150000))
            from generate_series(1, 9) n)
union all
select 'every plan is sound: the first instalment is before Session 1 and is the start amount, the instalments add up to the package amount, the milestones are their running total',
       not exists (
         select 1 from public.package_plans pl
         where (pl.instalments->0->>'session')::integer <> 1
            or (pl.instalments->0->>'amount_paise')::integer <> pl.start_paise
            or (select sum((e->>'amount_paise')::integer) from jsonb_array_elements(pl.instalments) e) <> pl.total_paise
            or (select max((e->>'paid_paise')::integer) from jsonb_array_elements(pl.milestones) e) <> pl.total_paise
            or jsonb_array_length(pl.instalments) <> jsonb_array_length(pl.milestones))
union all
select 'every plan belongs to an assessment purchase, has a reason and who made it; an ended plan says who ended it',
       not exists (
         select 1 from public.package_plans pl join public.purchases p on p.id = pl.purchase_id
         where p.kind <> 'assessment' or pl.created_by is null or pl.created_by_name is null
            or (pl.ended_at is not null and (pl.ended_by is null or pl.ended_reason is null)));

-- For reading: the plans in use.
select p.phone, pl.start_paise / 100 as start_rupees, pl.total_paise / 100 as total_rupees, pl.instalments::text, pl.reason,
       pl.created_by_name, pl.created_at
from public.package_plans pl join public.purchases p on p.id = pl.purchase_id
where pl.ended_at is null order by pl.created_at;
