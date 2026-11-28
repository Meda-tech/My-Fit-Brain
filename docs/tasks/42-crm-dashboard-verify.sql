-- Checks for 20261129100000_crm_dashboard.sql (CRM sessions, step 4: the CRM dashboard's sessions done, next session
-- and open call). SELECT only: reads, never changes anything. Every row must say t.

select 'crm_package_progress() is for signed-in staff (it checks the user itself: a CRM their own clients, a super admin all)',
  has_function_privilege('authenticated', 'public.crm_package_progress()', 'execute')
  and not has_function_privilege('anon', 'public.crm_package_progress()', 'execute')
  and pg_get_functiondef('public.crm_package_progress()'::regprocedure) like '%k.crm_id = me.id%';

select 'it reads sessions and CRM calls only: no session notes, no assessment, no report',
  pg_get_functiondef('public.crm_package_progress()'::regprocedure) not like '%session_notes%'
  and pg_get_functiondef('public.crm_package_progress()'::regprocedure) not like '%attempt%'
  and pg_get_functiondef('public.crm_package_progress()'::regprocedure) not like '%clients%';

select 'the whole CRM sessions phase is in place: sessions, reschedule history, session notes, the four CRM calls',
  (select count(*) = 3 from pg_class where relnamespace = 'public'::regnamespace and relname in ('package_sessions', 'package_session_moves', 'session_notes') and relrowsecurity)
  and (select pg_get_constraintdef(oid) like '%welcome%' from pg_constraint where conname = 'calls_kind_check')
  and (select count(*) = 8 from pg_proc where pronamespace = 'public'::regnamespace
       and proname in ('package_session_book', 'package_session_move', 'package_session_mark_done', 'crm_calls_sync', 'crm_tasks',
                       'my_sessions', 'crm_package_sessions', 'crm_package_progress'));
