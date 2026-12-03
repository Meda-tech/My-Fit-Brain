-- Before 20261203000000_remove_session_feedback.sql: what it will remove. SELECT only.

select 'session_feedback rows' as what, (select count(*) from public.session_feedback)::text as n
union all
select 'Final feedback calls', (select count(*) from public.calls where kind = 'final_feedback')::text
union all
select 'their call history lines',
       (select count(*) from public.call_logs l join public.calls c on c.id = l.call_id where c.kind = 'final_feedback')::text
union all
select 'started packages', (select count(*) from public.purchases where kind = 'package')::text
union all
select 'package sessions', (select count(*) from public.package_sessions)::text;
