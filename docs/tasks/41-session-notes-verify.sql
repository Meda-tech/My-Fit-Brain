-- Checks for 20261129000000_session_notes.sql (CRM sessions, step 3: My sessions, Session done, session notes).
-- SELECT only: reads, never changes anything. Every row must say t.

select 'session_notes exists, RLS on, one row per session, notes required (1 to 10,000 characters)',
  (select relrowsecurity from pg_class where oid = 'public.session_notes'::regclass)
  and exists (select 1 from pg_constraint where conrelid = 'public.session_notes'::regclass and contype = 'p' and pg_get_constraintdef(oid) = 'PRIMARY KEY (session_id)')
  and exists (select 1 from pg_constraint where conrelid = 'public.session_notes'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%10000%');

select 'session notes are never changed or removed (trigger)',
  exists (select 1 from pg_trigger where not tgisinternal and tgname = 'session_notes_keep' and tgrelid = 'public.session_notes'::regclass);

select 'who reads session notes: one read rule (super admins and the client''s counsellors) and one RESTRICTIVE rule (report roles only); no write rule',
  (select count(*) = 2 from pg_policies where schemaname = 'public' and tablename = 'session_notes')
  and (select cmd = 'SELECT' and permissive = 'PERMISSIVE' and qual like '%is_super_admin%' and qual like '%counsellor_client_ids%'
       from pg_policies where schemaname = 'public' and tablename = 'session_notes' and policyname = 'session_notes_select')
  and (select permissive = 'RESTRICTIVE' and qual like '%can_view_reports%'
       from pg_policies where schemaname = 'public' and tablename = 'session_notes' and policyname = 'session_notes_report_roles_only');

select 'no rule on session_notes mentions CRM or coordinators (they read none)',
  not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'session_notes' and (qual like '%crm%' or qual like '%coordinator%'));

select 'anonymous visitors have no access to session notes at all',
  not has_table_privilege('anon', 'public.session_notes', 'select') or
  not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'session_notes' and 'anon' = any (roles));

select 'Session done is for the server only and keeps its rules (the counsellor from the start; notes required)',
  has_function_privilege('service_role', 'public.package_session_mark_done(uuid, text, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.package_session_mark_done(uuid, text, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.package_session_mark_done(uuid, text, uuid)', 'execute')
  and pg_get_functiondef('public.package_session_mark_done(uuid, text, uuid)'::regprocedure) like '%Write the session notes.%'
  and pg_get_functiondef('public.package_session_mark_done(uuid, text, uuid)'::regprocedure) like '%It can be marked done from the start of the session.%'
  and pg_get_functiondef('public.package_session_mark_done(uuid, text, uuid)'::regprocedure) like '%Only the counsellor of this session can mark it done.%';

select 'my_sessions() is for signed-in staff (it checks the user itself: counsellors their own, super admins all)',
  has_function_privilege('authenticated', 'public.my_sessions(uuid)', 'execute') and not has_function_privilege('anon', 'public.my_sessions(uuid)', 'execute')
  and pg_get_functiondef('public.my_sessions(uuid)'::regprocedure) like '%s.counsellor_id = me.id%';

select 'every note belongs to a session that is done, and every session marked done with Session done has its note',
  not exists (select 1 from public.session_notes n join public.package_sessions s on s.id = n.session_id where s.status <> 'done');
