-- Checks for 20261128000000_package_sessions.sql and 20261128000001_package_sessions_keep_fix.sql (CRM sessions, step 1:
-- package sessions and booking).
-- SELECT only: reads, never changes anything. Every row must say t.

select 'package_sessions and package_session_moves exist, with RLS on',
  (select count(*) = 2 from pg_class where relnamespace = 'public'::regnamespace and relname in ('package_sessions', 'package_session_moves') and relrowsecurity);

select 'one row per session number, and one session per counsellor slot (unique indexes)',
  (select indexdef like '%UNIQUE%(package_purchase_id, session_no)%' from pg_indexes where schemaname = 'public' and indexname = 'package_sessions_no_uniq')
  and (select indexdef like '%UNIQUE%(counsellor_id, on_date, start_time)%' from pg_indexes where schemaname = 'public' and indexname = 'package_sessions_slot_uniq');

select 'status is Booked or Done; a done session has when and who',
  (select pg_get_constraintdef(oid) like '%booked%' and pg_get_constraintdef(oid) like '%done%' from pg_constraint where conname = 'package_sessions_status_check')
  and exists (select 1 from pg_constraint where conname = 'package_sessions_done');

select 'sessions are never removed, reschedule history never changed (triggers)',
  (select count(*) = 2 from pg_trigger where not tgisinternal and tgname in ('package_sessions_keep', 'package_session_moves_keep'));

select 'who reads sessions: super admins and the CRM of the package (one rule each, SELECT only)',
  (select count(*) = 1 and bool_and(cmd = 'SELECT' and qual like '%is_super_admin%' and qual like '%crm_package_ids%')
   from pg_policies where schemaname = 'public' and tablename = 'package_sessions')
  and (select count(*) = 1 and bool_and(cmd = 'SELECT') from pg_policies where schemaname = 'public' and tablename = 'package_session_moves');

select 'a session assigns the client to its counsellor: client_counsellors.session_id, the wider source rule, the trigger',
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'client_counsellors' and column_name = 'session_id')
  and (select pg_get_constraintdef(oid) like '%session_id%' and pg_get_constraintdef(oid) like '%booking_id%' and pg_get_constraintdef(oid) like '%move_id%'
              and pg_get_constraintdef(oid) like '%at_go_live%'
       from pg_constraint where conname = 'client_counsellors_source')
  and exists (select 1 from pg_trigger where not tgisinternal and tgname = 'package_sessions_assign');

select 'no assignment was changed by the wider rule: every row still has exactly one source',
  not exists (select 1 from public.client_counsellors where num_nonnulls(booking_id, move_id, session_id) + at_go_live::int <> 1);

select 'a slot is booked by a presentation or by a session (availability_booked reads both)',
  pg_get_functiondef('public.availability_booked(uuid, date, time, time)'::regprocedure) like '%presentation_bookings%'
  and pg_get_functiondef('public.availability_booked(uuid, date, time, time)'::regprocedure) like '%package_sessions%';

select 'counsellor availability is unchanged: counsellor_slots() still as in 20261121000001 (default + custom, booked / off / free)',
  pg_get_functiondef('public.counsellor_slots(uuid, date, date)'::regprocedure) like '%availability_booked%'
  and pg_get_functiondef('public.counsellor_slots(uuid, date, date)'::regprocedure) not like '%package_sessions%';

select 'week_monday: Sat 28 Nov and Sun 29 Nov 2026 → Mon 23 Nov; Mon 30 Nov → itself',
  public.week_monday('2026-11-28') = '2026-11-23' and public.week_monday('2026-11-29') = '2026-11-23' and public.week_monday('2026-11-30') = '2026-11-30';

select 'a session after the last milestone needs the full package amount',
  public.package_session_required(99, 3150000) = 3150000;

select 'the rules are in the booking and reschedule functions',
  pg_get_functiondef('public.package_session_day_reason(uuid, date, uuid)'::regprocedure) like '%Needs 4 days after%'
  and pg_get_functiondef('public.package_session_day_reason(uuid, date, uuid)'::regprocedure) like '%One session per week%'
  and pg_get_functiondef('public.package_session_day_reason(uuid, date, uuid)'::regprocedure) like '%Pick a date in this week or next week.%'
  and pg_get_functiondef('public.package_session_day_reason(uuid, date, uuid)'::regprocedure) like '%only inside its own week%'
  and pg_get_functiondef('public.package_session_blocked(uuid)'::regprocedure) like '%must be marked done first.%'
  and pg_get_functiondef('public.package_session_blocked(uuid)'::regprocedure) like '%needed to unlock Session%'
  and pg_get_functiondef('public.package_session_book(uuid, uuid, date, time, uuid)'::regprocedure) like '%counsellor_slots%'
  and pg_get_functiondef('public.package_session_move(uuid, uuid, date, time, uuid)'::regprocedure) like '%package_session_moves%';

select 'book, reschedule and the options are for the server only',
  (select bool_and(has_function_privilege('service_role', p, 'execute') and not has_function_privilege('authenticated', p, 'execute') and not has_function_privilege('anon', p, 'execute'))
   from unnest(array['public.package_session_book(uuid, uuid, date, time, uuid)', 'public.package_session_move(uuid, uuid, date, time, uuid)',
                     'public.package_session_options(uuid, uuid, uuid)']) p);

select 'crm_package_sessions() is for signed-in staff (it checks the user itself), never for anonymous visitors',
  has_function_privilege('authenticated', 'public.crm_package_sessions(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.crm_package_sessions(uuid)', 'execute');

select 'Move clients (counsellor) also moves upcoming sessions; no Make inactive while a counsellor has upcoming sessions',
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'counsellor_client_moves' and column_name = 'session_ids')
  and pg_get_functiondef('public.move_counsellor_clients(uuid, uuid, uuid)'::regprocedure) like '%package_sessions%'
  and pg_get_functiondef('public.counsellor_move_clashes(uuid, uuid)'::regprocedure) like '%package_sessions%'
  and pg_get_functiondef('public.profiles_keep_counsellor_clients_trigger()'::regprocedure) like '%package_sessions%';

select 'a direct change of a session''s slot is always refused (the fix of 20261128000001 is in place)',
  pg_get_functiondef('public.package_sessions_keep_trigger()'::regprocedure) like '%coalesce(current_setting(''mfb.session_move'', true), '''') = ''on''%';
