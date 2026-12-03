-- Checks for 20261203000000_remove_session_feedback.sql. SELECT only. Every row must say true.

select 'session_feedback table is gone' as check, to_regclass('public.session_feedback') is null as ok
union all
select 'feedback functions are gone',
       not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public'
                     and p.proname in ('session_feedback_save', 'session_feedback_insert', 'session_feedback_keep_trigger',
                                       'call_mark_with_feedback', 'crm_package_feedback', 'crm_feedback_pending',
                                       'active_counsellor_id'))
union all
select 'no Final feedback calls left', not exists (select 1 from public.calls where kind = 'final_feedback')
union all
select 'no feedback_received outcome or event left',
       not exists (select 1 from public.calls where outcome = 'feedback_received')
       and not exists (select 1 from public.call_logs where event = 'feedback_received')
union all
select 'calls.kind no longer allows final_feedback',
       pg_get_constraintdef((select oid from pg_constraint where conname = 'calls_kind_check')) not like '%final_feedback%'
union all
select 'calls.outcome no longer allows feedback_received',
       pg_get_constraintdef((select oid from pg_constraint where conname = 'calls_outcome_check')) not like '%feedback_received%'
union all
select 'call_logs.event no longer allows feedback_received',
       pg_get_constraintdef((select oid from pg_constraint where conname = 'call_logs_event_check')) not like '%feedback_received%'
union all
select 'call history protection is on again',
       exists (select 1 from pg_trigger where tgname = 'call_logs_keep' and tgenabled = 'O')
union all
select 'no function mentions feedback any more',
       not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public' and p.prosrc ilike '%feedback%')
union all
select 'call_mark, booking and dashboard functions still there',
       to_regprocedure('public.call_mark(uuid, uuid, text, text, text, timestamp with time zone)') is not null
       and to_regprocedure('public.crm_calls_sync(uuid)') is not null
       and to_regprocedure('public.package_session_book(uuid, uuid, date, time without time zone, uuid)') is not null
       and to_regprocedure('public.package_session_options(uuid, uuid, uuid)') is not null
       and to_regprocedure('public.crm_tasks()') is not null
       and to_regprocedure('public.crm_package_progress()') is not null
union all
select 'session notes untouched', to_regclass('public.session_notes') is not null;
