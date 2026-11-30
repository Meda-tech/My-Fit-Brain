-- Checks for 20261130000000_session_feedback.sql (Session feedback: after every session, in the CRM's next call; the
-- Final feedback call). SELECT only: reads, never changes anything. Every row must say t.

select 'session_feedback exists, RLS on, one row per session, rating 1 to 5, text 20 to 2,000 characters',
  (select relrowsecurity from pg_class where oid = 'public.session_feedback'::regclass)
  and exists (select 1 from pg_constraint where conrelid = 'public.session_feedback'::regclass and contype = 'p' and pg_get_constraintdef(oid) = 'PRIMARY KEY (session_id)')
  and exists (select 1 from pg_constraint where conrelid = 'public.session_feedback'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%rating%' and pg_get_constraintdef(oid) like '%5%')
  and exists (select 1 from pg_constraint where conrelid = 'public.session_feedback'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%20%' and pg_get_constraintdef(oid) like '%2000%');

select 'session feedback is never changed or removed (trigger)',
  exists (select 1 from pg_trigger where not tgisinternal and tgname = 'session_feedback_keep' and tgrelid = 'public.session_feedback'::regclass);

select 'who reads feedback: ONE read rule — super admins, the client''s CRM, the counsellor who took that session; no write rule',
  (select count(*) = 1 and bool_and(cmd = 'SELECT' and qual like '%is_super_admin%' and qual like '%crm_package_ids%' and qual like '%counsellor_id = %active_counsellor_id%')
   from pg_policies where schemaname = 'public' and tablename = 'session_feedback');

select 'no rule on session_feedback lets a coordinator, a client or an anonymous visitor in',
  not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'session_feedback' and (qual like '%coordinator%' or 'anon' = any (roles)));

select 'the allowed values are wider, nothing was taken away: Final feedback call, Feedback received',
  (select pg_get_constraintdef(oid) like '%final_feedback%' and pg_get_constraintdef(oid) like '%welcome%' and pg_get_constraintdef(oid) like '%pending_payment%'
          and pg_get_constraintdef(oid) like '%reminder|session_booking|instalment%' from pg_constraint where conname = 'calls_kind_check')
  and (select pg_get_constraintdef(oid) like '%feedback_received%' and pg_get_constraintdef(oid) like '%session_booked%' and pg_get_constraintdef(oid) like '%not_interested%'
       from pg_constraint where conname = 'calls_outcome_check')
  and (select pg_get_constraintdef(oid) like '%feedback_received%' and pg_get_constraintdef(oid) like '%session_rescheduled%' and pg_get_constraintdef(oid) like '%package_started%'
       from pg_constraint where conname = 'call_logs_event_check');

select 'Mark as call done: Talked to client waits for the feedback; the older rules are still there',
  pg_get_functiondef('public.call_mark(uuid, uuid, text, text, text, timestamptz)'::regprocedure) like '%Save the Session % feedback first.%'
  and pg_get_functiondef('public.call_mark(uuid, uuid, text, text, text, timestamptz)'::regprocedure) like '%feedback_received%'
  and pg_get_functiondef('public.call_mark(uuid, uuid, text, text, text, timestamptz)'::regprocedure) like '%A CRM call cannot be marked Not interested.%'
  and pg_get_functiondef('public.call_mark(uuid, uuid, text, text, text, timestamptz)'::regprocedure) like '%within 3 working days.%'
  and pg_get_functiondef('public.call_mark(uuid, uuid, text, text, text, timestamptz)'::regprocedure) like '%At least 2 calls are needed first.%';

select 'Book session waits for the previous session''s feedback (the database refuses), and the dialog is told which form to show',
  pg_get_functiondef('public.package_session_book(uuid, uuid, date, time, uuid)'::regprocedure) like '%Save the Session % feedback first.%'
  and pg_get_functiondef('public.package_session_options(uuid, uuid, uuid)'::regprocedure) like '%feedback_session_id%';

select 'the feedback rules are in the database: rating, 20 characters, only after done, once',
  pg_get_functiondef('public.session_feedback_insert(uuid, integer, text, uuid)'::regprocedure) like '%Choose a rating from 1 to 5.%'
  and pg_get_functiondef('public.session_feedback_insert(uuid, integer, text, uuid)'::regprocedure) like '%Write at least 20 characters of feedback.%'
  and pg_get_functiondef('public.session_feedback_insert(uuid, integer, text, uuid)'::regprocedure) like '%Feedback can be saved after the session is marked done.%'
  and pg_get_functiondef('public.session_feedback_insert(uuid, integer, text, uuid)'::regprocedure) like '%already saved%';

select 'saving feedback and marking calls are for the server only',
  (select bool_and(has_function_privilege('service_role', p, 'execute') and not has_function_privilege('authenticated', p, 'execute') and not has_function_privilege('anon', p, 'execute'))
   from unnest(array['public.session_feedback_save(uuid, integer, text, uuid)',
                     'public.call_mark_with_feedback(uuid, uuid, text, text, text, timestamptz, integer, text)',
                     'public.call_mark(uuid, uuid, text, text, text, timestamptz)']) p)
  and not has_function_privilege('authenticated', 'public.session_feedback_insert(uuid, integer, text, uuid)', 'execute');

select 'the CRM panel and dashboard functions check the signed-in user themselves and never hand out session notes',
  has_function_privilege('authenticated', 'public.crm_package_feedback(uuid)', 'execute') and not has_function_privilege('anon', 'public.crm_package_feedback(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.crm_feedback_pending()', 'execute') and not has_function_privilege('anon', 'public.crm_feedback_pending()', 'execute')
  and pg_get_functiondef('public.crm_package_feedback(uuid)'::regprocedure) like '%pu.crm_id = me.id%'
  and pg_get_functiondef('public.crm_package_feedback(uuid)'::regprocedure) not like '%n.notes%';

select 'every feedback belongs to a session that is done; every finished package without its last feedback has its Final feedback call',
  not exists (select 1 from public.session_feedback f join public.package_sessions s on s.id = f.session_id where s.status <> 'done')
  and not exists (
    select 1 from public.purchases k
    where k.kind = 'package' and k.status = 'paid'
      and (select count(*) from public.package_sessions s where s.package_purchase_id = k.id and s.status = 'done') >= public.package_sessions_total(k.id)
      and not exists (select 1 from public.session_feedback f where f.package_purchase_id = k.id and f.session_no >= public.package_sessions_total(k.id))
      and not exists (select 1 from public.calls c where c.purchase_id = k.id and c.kind = 'final_feedback'));
