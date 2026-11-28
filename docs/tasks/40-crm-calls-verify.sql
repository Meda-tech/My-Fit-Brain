-- Checks for 20261128100000_crm_calls.sql and 20261128100001_reminder_due_now.sql (CRM sessions, step 2: Welcome,
-- Reminder, Session booking and Instalment calls). SELECT only: reads, never changes anything. Every row must say t.

select 'calls.kind allows the CRM calls and keeps the five older kinds',
  pg_get_constraintdef(oid) like '%payment%' and pg_get_constraintdef(oid) like '%assessment%' and pg_get_constraintdef(oid) like '%booking%'
  and pg_get_constraintdef(oid) like '%''package''%' and pg_get_constraintdef(oid) like '%pending_payment%'
  and pg_get_constraintdef(oid) like '%welcome%' and pg_get_constraintdef(oid) like '%reminder|session_booking|instalment%'
from pg_constraint where conname = 'calls_kind_check';

select 'calls.outcome allows session_booked and session_done (and keeps the older ones)',
  pg_get_constraintdef(oid) like '%session_booked%' and pg_get_constraintdef(oid) like '%session_done%'
  and pg_get_constraintdef(oid) like '%not_interested%' and pg_get_constraintdef(oid) like '%package_started%' and pg_get_constraintdef(oid) like '%part_paid%'
from pg_constraint where conname = 'calls_outcome_check';

select 'call history allows confirmed, session_booked, session_done, session_rescheduled (and keeps the older ones)',
  (select pg_get_constraintdef(oid) like '%confirmed%' and pg_get_constraintdef(oid) like '%talked%' and pg_get_constraintdef(oid) like '%not_picked%'
   from pg_constraint where conname = 'call_logs_choice_check')
  and (select pg_get_constraintdef(oid) like '%session_booked%' and pg_get_constraintdef(oid) like '%session_done%'
              and pg_get_constraintdef(oid) like '%session_rescheduled%' and pg_get_constraintdef(oid) like '%package_started%'
       from pg_constraint where conname = 'call_logs_event_check');

select 'no existing call broke a rule: every call has a kind the new list allows',
  not exists (select 1 from public.calls where not (kind in ('payment', 'assessment', 'booking', 'package', 'pending_payment', 'welcome')
                                                     or kind ~ '^(reminder|session_booking|instalment)_[1-9][0-9]?$'));

select 'calls has session_no; one call per purchase and kind is still the rule',
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'calls' and column_name = 'session_no')
  and exists (select 1 from pg_constraint where conrelid = 'public.calls'::regclass and contype = 'u' and pg_get_constraintdef(oid) = 'UNIQUE (purchase_id, kind)');

select 'the client''s CRM reads the CRM calls (new rule); the older rule is still there',
  (select count(*) = 2 from pg_policies where schemaname = 'public' and tablename = 'calls' and policyname in ('calls_select', 'calls_select_crm') and cmd = 'SELECT')
  and (select qual like '%crm_package_ids%' from pg_policies where schemaname = 'public' and tablename = 'calls' and policyname = 'calls_select_crm');

select 'Reminder times: Tue 10:00 am → Mon 4–6 pm; Tue 2:00 pm → Tue 9–11 am; Sun 10:00 am → Sat 4–6 pm; Mon 9:00 am → Sat 4–6 pm; 11:00 am → same day',
  (select (starts_at, due_at) = ('2026-11-30 16:00+05:30'::timestamptz, '2026-11-30 18:00+05:30'::timestamptz) from public.reminder_times('2026-12-01', '10:00'))
  and (select (starts_at, due_at) = ('2026-12-01 09:00+05:30'::timestamptz, '2026-12-01 11:00+05:30'::timestamptz) from public.reminder_times('2026-12-01', '14:00'))
  and (select (starts_at, due_at) = ('2026-12-05 16:00+05:30'::timestamptz, '2026-12-05 18:00+05:30'::timestamptz) from public.reminder_times('2026-12-06', '10:00'))
  and (select (starts_at, due_at) = ('2026-11-28 16:00+05:30'::timestamptz, '2026-11-28 18:00+05:30'::timestamptz) from public.reminder_times('2026-11-30', '09:00'))
  and (select (starts_at, due_at) = ('2026-12-01 09:00+05:30'::timestamptz, '2026-12-01 11:00+05:30'::timestamptz) from public.reminder_times('2026-12-01', '11:00'));

select 'a package start and every session change keep the CRM calls in line (two triggers)',
  (select count(*) = 2 from pg_trigger where not tgisinternal and tgname in ('purchases_crm_calls', 'package_sessions_crm_calls'));

select 'Mark as call done: CRM calls have no Not interested, Talked closes a Reminder call; the coordinators'' rules are still there',
  pg_get_functiondef('public.call_mark(uuid, uuid, text, text, text, timestamptz)'::regprocedure) like '%A CRM call cannot be marked Not interested.%'
  and pg_get_functiondef('public.call_mark(uuid, uuid, text, text, text, timestamptz)'::regprocedure) like '%confirmed%'
  and pg_get_functiondef('public.call_mark(uuid, uuid, text, text, text, timestamptz)'::regprocedure) like '%Only this client''''s CRM can mark this call.%'
  and pg_get_functiondef('public.call_mark(uuid, uuid, text, text, text, timestamptz)'::regprocedure) like '%within 3 working days.%'
  and pg_get_functiondef('public.call_mark(uuid, uuid, text, text, text, timestamptz)'::regprocedure) like '%within 2 working days.%'
  and pg_get_functiondef('public.call_mark(uuid, uuid, text, text, text, timestamptz)'::regprocedure) like '%At least 2 calls are needed first.%';

select 'Payment, Assessment and Booking calls are never made on a Package purchase (trigger and sync)',
  pg_get_functiondef('public.calls_before_system_trigger()'::regprocedure) like '%pu.kind <> ''assessment''%'
  and pg_get_functiondef('public.calls_sync()'::regprocedure) like '%pu.kind = ''assessment''%'
  and not exists (select 1 from public.calls c join public.purchases k on k.id = c.purchase_id
                  where k.kind = 'package' and c.kind in ('payment', 'assessment', 'booking', 'package', 'pending_payment'));

select 'CRM calls sit only on Package purchases',
  not exists (select 1 from public.calls c join public.purchases k on k.id = c.purchase_id
              where k.kind <> 'package' and (c.kind = 'welcome' or c.kind ~ '^(reminder|session_booking|instalment)_'));

select 'every started package has the call its sessions ask for (Welcome, a Reminder, or Session booking / Instalment), or all sessions are done',
  not exists (
    select 1 from public.purchases k
    where k.kind = 'package' and k.status = 'paid'
      and not exists (select 1 from public.package_sessions s where s.package_purchase_id = k.id)
      and not exists (select 1 from public.calls c where c.purchase_id = k.id and c.kind = 'welcome'))
  and not exists (
    select 1 from public.package_sessions s
    where s.status = 'booked'
      and not exists (select 1 from public.calls c where c.purchase_id = s.package_purchase_id and c.kind = 'reminder_' || s.session_no));

select 'crm_tasks() is for signed-in staff (it checks the user itself); the writers are for the server only',
  has_function_privilege('authenticated', 'public.crm_tasks()', 'execute') and not has_function_privilege('anon', 'public.crm_tasks()', 'execute')
  and not has_function_privilege('authenticated', 'public.crm_calls_sync(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.crm_reminder_set(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.call_mark(uuid, uuid, text, text, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.call_mark(uuid, uuid, text, text, text, timestamptz)', 'execute');

select 'a session booked after its normal reminder time: the Reminder call is due by the session''s start (20261128100001)',
  pg_get_functiondef('public.crm_reminder_set(uuid)'::regprocedure) like '%greatest((s.on_date + s.start_time) AT TIME ZONE ''Asia/Kolkata'', now())%';

select 'no open Reminder call is due after its session starts',
  not exists (select 1 from public.calls c join public.package_sessions s on s.package_purchase_id = c.purchase_id and c.kind = 'reminder_' || s.session_no
              where c.status = 'open' and s.status = 'booked' and c.due_at > (s.on_date + s.start_time) at time zone 'Asia/Kolkata'
                and not exists (select 1 from public.call_logs l where l.call_id = c.id and l.entry = 'call'));
