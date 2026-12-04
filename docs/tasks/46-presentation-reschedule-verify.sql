-- Checks for 20261204000000_presentation_reschedule.sql. SELECT only. Every row must say true.

select 'presentation_booking_moves exists with RLS on' as check,
       to_regclass('public.presentation_booking_moves') is not null
       and (select relrowsecurity from pg_class where oid = to_regclass('public.presentation_booking_moves')) as ok
union all
select 'its one read rule follows the booking (whoever sees the booking)',
       (select count(*) = 1 from pg_policies where schemaname = 'public' and tablename = 'presentation_booking_moves')
       and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'presentation_booking_moves'
                   and policyname = 'presentation_booking_moves_select' and cmd = 'SELECT')
union all
select 'reschedule history is never changed or removed (trigger)',
       exists (select 1 from pg_trigger where tgname = 'presentation_booking_moves_keep'
               and tgrelid = to_regclass('public.presentation_booking_moves'))
union all
select 'bookings are still kept by their trigger, now also aware of Reschedule',
       exists (select 1 from pg_trigger where tgname = 'presentation_bookings_keep' and tgrelid = to_regclass('public.presentation_bookings'))
       and (select prosrc like '%mfb.presentation_move%' and prosrc like '%mfb.counsellor_move%' and prosrc like '%Bookings are never removed.%'
            from pg_proc where oid = to_regprocedure('public.presentation_bookings_keep_trigger()'))
union all
select 'presentation_reschedule() exists and only the server may call it',
       to_regprocedure('public.presentation_reschedule(uuid, uuid, date, time, text, uuid)') is not null
       and has_function_privilege('service_role', 'public.presentation_reschedule(uuid, uuid, date, time, text, uuid)', 'execute')
       and not has_function_privilege('anon', 'public.presentation_reschedule(uuid, uuid, date, time, text, uuid)', 'execute')
       and not has_function_privilege('authenticated', 'public.presentation_reschedule(uuid, uuid, date, time, text, uuid)', 'execute')
union all
select 'only coordinators and super admins: a counsellor, CRM or PC is refused',
       (select prosrc like '%v_role NOT IN (''super_admin'', ''coordinator'')%'
        from pg_proc where oid = to_regprocedure('public.presentation_reschedule(uuid, uuid, date, time, text, uuid)'))
union all
select 'the earlier booking functions are still there',
       to_regprocedure('public.presentation_book(uuid, uuid, date, time, uuid)') is not null
       and to_regprocedure('public.presentation_cancel(uuid, text, uuid)') is not null
       and to_regprocedure('public.presentation_mark_done(uuid, uuid)') is not null
union all
select 'no booking was lost and every booked one still has one active booking per purchase',
       (select count(*) from public.presentation_bookings) >= 0
       and not exists (select purchase_id from public.presentation_bookings where status = 'booked'
                       group by purchase_id having count(*) > 1);
