-- Checks for 20261212000000_analysis_views.sql. SELECT only. Every row must say true.

select 'the schema analysis exists; only the login mcp_reader may use it, and it cannot create anything there' as check,
       exists (select 1 from pg_namespace where nspname = 'analysis')
       and has_schema_privilege('mcp_reader', 'analysis', 'usage')
       and not has_schema_privilege('mcp_reader', 'analysis', 'create')
       and not has_schema_privilege('anon', 'analysis', 'usage')
       and not has_schema_privilege('authenticated', 'analysis', 'usage')
       and not has_schema_privilege('service_role', 'analysis', 'usage') as ok
union all
select 'mcp_reader is a plain login: no special rights, member of no group',
       (select not rolsuper and not rolcreaterole and not rolcreatedb and not rolbypassrls and not rolreplication
        from pg_roles where rolname = 'mcp_reader')
       and not exists (select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = 'mcp_reader')
union all
select 'its sessions start read only, with a time limit',
       (select rolconfig @> array['default_transaction_read_only=on', 'statement_timeout=15s',
                                  'idle_in_transaction_session_timeout=30s', 'search_path=analysis']
        from pg_roles where rolname = 'mcp_reader')
union all
select 'the login reads the 17 report views (and client_counsellors, once 20261212200000 has run), nothing else in analysis',
       not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname = 'analysis' and has_table_privilege('mcp_reader', c.oid, 'select')
                     and c.relname not in ('staff', 'questionnaires', 'people', 'clients', 'purchases', 'stages', 'assessment_payments',
                                           'package_payments', 'calls', 'call_attempts', 'call_events', 'presentations', 'packages',
                                           'sessions', 'open_tasks', 'under_18_stops', 'settings', 'client_counsellors'))
       and (select bool_and(has_table_privilege('mcp_reader', 'analysis.' || v, 'select'))
            from unnest(array['staff', 'questionnaires', 'people', 'clients', 'purchases', 'stages', 'assessment_payments',
                              'package_payments', 'calls', 'call_attempts', 'call_events', 'presentations', 'packages',
                              'sessions', 'open_tasks', 'under_18_stops', 'settings']) v)
union all
select 'the inside view that holds the numbers (_people) is not open to the login',
       to_regclass('analysis._people') is not null and not has_table_privilege('mcp_reader', 'analysis._people', 'select')
union all
select 'the login can write to nothing of the app: no insert, update, delete or truncate',
       not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where c.relkind in ('r', 'v', 'm', 'p', 'f')
                     and n.nspname in ('analysis', 'public', 'auth', 'storage', 'vault', 'supabase_migrations')
                     and has_table_privilege('mcp_reader', c.oid, 'insert, update, delete, truncate'))
union all
select 'the login reads no table of the app directly (public, auth, storage, vault)',
       not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where c.relkind in ('r', 'v', 'm', 'p', 'f')
                     and n.nspname in ('public', 'auth', 'storage', 'vault', 'supabase_migrations')
                     and has_table_privilege('mcp_reader', c.oid, 'select'))
       and not has_schema_privilege('mcp_reader', 'auth', 'usage')
       and not has_schema_privilege('mcp_reader', 'storage', 'usage')
union all
select 'everything granted to the login by name is in the schema analysis',
       not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) a
                   where a.grantee = (select oid from pg_roles where rolname = 'mcp_reader') and n.nspname <> 'analysis')
       and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(p.proacl) a
                       where a.grantee = (select oid from pg_roles where rolname = 'mcp_reader') and n.nspname <> 'analysis')
       and not exists (select 1 from pg_namespace n, aclexplode(n.nspacl) a
                       where a.grantee = (select oid from pg_roles where rolname = 'mcp_reader') and n.nspname <> 'analysis')
       and not exists (select 1 from pg_attribute t, aclexplode(t.attacl) a
                       where a.grantee = (select oid from pg_roles where rolname = 'mcp_reader'))
       and not exists (select 1 from pg_database d, aclexplode(d.datacl) a
                       where a.grantee = (select oid from pg_roles where rolname = 'mcp_reader'))
       and not exists (select 1 from pg_default_acl d, aclexplode(d.defaclacl) a
                       where a.grantee = (select oid from pg_roles where rolname = 'mcp_reader'))
union all
select 'the login may call the 6 functions of the report views; there is no other function in analysis',
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'analysis') = 6
       and (select bool_and(has_function_privilege('mcp_reader', p.oid, 'execute'))
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'analysis')
union all
select 'those functions only read (none is VOLATILE) and each has a fixed search_path',
       (select bool_and(p.provolatile in ('s', 'i') and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'analysis')
union all
select 'the website, client, staff and server logins have nothing in analysis',
       not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace,
                                 unnest(array['anon', 'authenticated', 'service_role']) r
                   where n.nspname = 'analysis' and has_table_privilege(r, c.oid, 'select, insert, update, delete'))
       and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
                                     unnest(array['anon', 'authenticated', 'service_role']) r
                       where n.nspname = 'analysis' and has_function_privilege(r, p.oid, 'execute'))
union all
select 'no report view has a column for a number, email, note, proof, reference, answer or conclusion',
       not exists (select 1 from information_schema.columns
                   where table_schema = 'analysis' and table_name <> '_people'
                     and (column_name in ('phone', 'p10', 'email', 'note', 'notes', 'reference', 'proof_url', 'proof_file_id',
                                          'provider_payment_id', 'provider_order_id', 'cancel_reason', 'marital_status', 'age',
                                          'ip_hash', 'auth_user_id')
                          or column_name ~ '(answer|conclusion|client_detail|definition|session_note)'))
union all
select 'no report view or function reads answers, results, client details, alerts, conclusions, session notes or questionnaire versions',
       not exists (select 1 from pg_rewrite w
                   join pg_class v on v.oid = w.ev_class
                   join pg_namespace n on n.oid = v.relnamespace
                   join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid and d.refclassid = 'pg_class'::regclass
                   join pg_class t on t.oid = d.refobjid
                   where n.nspname = 'analysis'
                     and t.relname in ('attempt_answers', 'attempt_results', 'attempt_details', 'attempt_alerts',
                                       'attempt_conclusions', 'session_notes', 'questionnaire_versions'))
       and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'analysis' and p.prosrc ~ '(attempt|session_notes|questionnaire)')
union all
select 'no report view reads an email, a relationship status, a typed note or reason, a proof link or a reference ID',
       not exists (select 1 from pg_rewrite w
                   join pg_class v on v.oid = w.ev_class
                   join pg_namespace n on n.oid = v.relnamespace
                   join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                   and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
                   join pg_class t on t.oid = d.refobjid
                   join pg_namespace tn on tn.oid = t.relnamespace and tn.nspname = 'public'
                   join pg_attribute a on a.attrelid = t.oid and a.attnum = d.refobjsubid
                   where n.nspname = 'analysis'
                     and (a.attname in ('email', 'marital_status', 'auth_user_id', 'note', 'reference', 'proof_url', 'proof_file_id',
                                        'provider_payment_id', 'provider_order_id', 'ip_hash', 'cancel_reason', 'ended_reason')
                          or (t.relname in ('presentation_booking_moves', 'package_plans') and a.attname = 'reason')
                          -- the under-18 record: its number is used only to match a payment, never shown
                          or (t.relname = 'age_stops' and a.attname in ('full_name', 'age'))))
union all
select 'a number is shown only as its last 4 digits',
       not exists (select 1 from analysis.people where length(mobile_ending) > 4)
       and not exists (select 1 from analysis.clients where length(mobile_ending) > 4)
       and not exists (select 1 from analysis.purchases where length(mobile_ending) > 4)
       and not exists (select 1 from analysis.assessment_payments where length(mobile_ending) > 4)
       and not exists (select 1 from analysis.package_payments where length(mobile_ending) > 4)
       and not exists (select 1 from analysis.calls where length(mobile_ending) > 4)
       and not exists (select 1 from analysis.presentations where length(mobile_ending) > 4)
       and not exists (select 1 from analysis.packages where length(mobile_ending) > 4)
       and not exists (select 1 from analysis.sessions where length(mobile_ending) > 4)
       and not exists (select 1 from analysis.open_tasks where length(mobile_ending) > 4)
union all
select 'text written by the payment gateway or by a rule is masked: no long number, no email or UPI id',
       analysis.safe_text('Paid by 9876543210 from raj@okaxis on 22 Nov 2026, 9:00 pm') = 'Paid by … from … on 22 Nov 2026, 9:00 pm'
       and not exists (select 1 from analysis.calls where closed_note ~ '[0-9]{6,}|@')
       and not exists (select 1 from analysis.assessment_payments where failure_reason ~ '[0-9]{6,}|@')
       and not exists (select 1 from analysis.package_payments where failure_reason ~ '[0-9]{6,}|@')
union all
select 'the views show every row once: staff, clients, calls, call attempts, payments, presentations, sessions, packages',
       (select count(*) from analysis.staff) = (select count(*) from public.profiles)
       and (select count(*) from analysis.clients) = (select count(*) from public.clients)
       and (select count(*) from analysis.calls) = (select count(*) from public.calls)
       and (select count(*) from analysis.call_attempts) = (select count(*) from public.call_logs where entry = 'call')
       and (select count(*) from analysis.call_events) = (select count(*) from public.call_logs where entry = 'event')
       and (select count(*) from analysis.assessment_payments) = (select count(*) from public.payments)
       and (select count(*) from analysis.package_payments) = (select count(*) from public.package_payments)
       and (select count(*) from analysis.presentations) = (select count(*) from public.presentation_bookings)
       and (select count(*) from analysis.sessions) = (select count(*) from public.package_sessions)
       and (select count(*) from analysis.packages) = (select count(*) from public.purchases where kind = 'package' and status = 'paid')
       and (select count(*) from analysis.under_18_stops) = (select count(*) from public.age_stops)
       and (select count(*) from analysis.settings) = 1
union all
select 'people: one row per number; every client, purchase and call belongs to one',
       (select count(*) = count(distinct person_id) from analysis.people)
       and (select count(*) from analysis.people)
           = (select count(distinct right(phone, 10)) from (select phone from public.purchases union all select phone from public.clients) x)
       and not exists (select 1 from analysis.clients where person_id is null)
       and not exists (select 1 from analysis.purchases where person_id is null)
       and not exists (select 1 from analysis.calls where person_id is null)
union all
select 'purchases are the rows the Purchases screen shows, one row each',
       (select count(*) from analysis.purchases)
       = (select count(*) from public.purchases
          where kind = 'assessment' and (status <> 'not_paid' or closed_at is null or closed_reason = 'not_interested'))
       and (select count(*) = count(distinct purchase_id) from analysis.purchases)
union all
select 'every purchase has a known stage that fits its status',
       not exists (select 1 from analysis.purchases
                   where stage_now not in ('before_system', 'payment', 'assessment_not_started', 'assessment_started',
                                           'presentation_booking', 'report_presentation', 'package_call', 'package_started',
                                           'all_done', 'none')
                      or (status = 'not_paid' and stage_now not in ('payment', 'before_system'))
                      or (status in ('refunded', 'cancelled') and stage_now not in ('none', 'before_system'))
                      or (stage_now = 'package_started' and package_id is null)
                      or (stage_now = 'before_system' and not before_system))
union all
select '"before the system" and "open purchase" are the database''s own answers',
       not exists (select 1 from analysis.purchases a join public.purchases p on p.id = a.purchase_id
                   where a.before_system <> public.before_system(p) or a.is_open <> public.purchase_is_open(p))
union all
select 'money received is counted as on the Payments page (paid and not refunded)',
       (select coalesce(sum(amount_paise), 0) from analysis.assessment_payments where received)
       = (select coalesce(sum(amount_paise), 0) from public.payments where status = 'paid' and refund_status is distinct from 'refunded')
       and (select coalesce(sum(amount_paise), 0) from analysis.package_payments where received)
           = (select coalesce(sum(amount_paise), 0) from public.package_payments where status = 'paid' and refund_status is distinct from 'refunded')
union all
select 'a package''s paid and remaining money is what the database counts',
       not exists (select 1 from analysis.packages p
                   where p.paid_paise <> public.package_paid_paise(p.package_id)
                      or p.remaining_paise <> greatest(p.total_paise - p.paid_paise, 0)
                      or p.sessions_total <> public.package_sessions_total(p.package_id))
union all
select 'every call has a team, a plain kind, a first due time and a response',
       not exists (select 1 from analysis.calls
                   where team not in ('coordinator', 'crm')
                      or kind not in ('payment', 'assessment', 'booking', 'package', 'pending_payment',
                                      'welcome', 'reminder', 'session_booking', 'instalment')
                      or first_due_at is null
                      or response not in ('called_on_time', 'called_late', 'closed_before_due', 'closed_after_due',
                                          'open_overdue', 'open_not_due', 'no_call_due'))
union all
select 'a call nobody changed has its own due time as the first due time',
       not exists (select 1 from analysis.calls c
                   where c.first_due_at <> c.due_at
                     and not exists (select 1 from public.call_logs l
                                     where l.call_id = c.call_id
                                       and ((l.entry = 'call' and l.follow_up_at is not null) or l.event in ('reopened', 'session_rescheduled'))))
union all
select 'every call attempt has a number, a result and the due time it is measured against',
       not exists (select 1 from analysis.call_attempts
                   where attempt_no < 1 or due_before is null or on_time is null
                      or result not in ('talked', 'not_picked', 'not_interested'))
       and (select count(*) = count(distinct (call_id, attempt_no)) from analysis.call_attempts)
union all
select 'open tasks are the four lists of Team follow-ups',
       (select count(*) from analysis.open_tasks where team = 'coordinator')
       = (select count(*) from public.calls c join public.purchases k on k.id = c.purchase_id and k.kind = 'assessment'
          where c.status = 'open' and c.kind in ('payment', 'assessment', 'booking', 'package', 'pending_payment'))
       and (select count(*) from analysis.open_tasks where team = 'crm')
           = (select count(*) from public.calls c join public.purchases k on k.id = c.purchase_id and k.kind = 'package'
              where c.status = 'open' and c.created_at <= now() and (c.kind = 'welcome' or c.kind ~ '^(reminder|session_booking|instalment)_'))
       and (select count(*) from analysis.open_tasks where kind = 'presentation')
           = (select count(*) from public.presentation_bookings where status = 'booked' and done_at is null and start_time is not null and end_time is not null)
       and (select count(*) from analysis.open_tasks where kind = 'session')
           = (select count(*) from public.package_sessions where status = 'booked')
       and (select count(*) = count(distinct task_id) from analysis.open_tasks)
union all
select 'counsellor days: the slots of counsellor_slots(), never more than 93 days in one call',
       (select coalesce(max(on_date) - min(on_date), 0) <= 92 from analysis.counsellor_days(current_date, current_date + 400))
       and not exists (select 1 from analysis.counsellor_days(current_date, current_date + 6) d
                       where d.slots_free + d.slots_booked + d.slots_off
                             <> (select count(*) from public.counsellor_slots(d.counsellor_id, d.on_date, d.on_date)));
