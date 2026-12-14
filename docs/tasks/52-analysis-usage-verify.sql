-- Checks for 20261212200000_analysis_usage.sql. SELECT only. Every row must say true.

select 'the usage log exists, with access rules switched on' as check,
       (select c.relrowsecurity from pg_class c where c.oid = 'public.analysis_usage'::regclass) as ok
union all
select 'the usage log has ONE access rule: super admins read it; nobody has a write rule',
       (select count(*) = 1 and bool_and(cmd = 'SELECT' and roles = '{authenticated}' and permissive = 'PERMISSIVE'
                                         and qual ~ 'is_super_admin')
        from pg_policies where schemaname = 'public' and tablename = 'analysis_usage')
union all
select 'that rule asks its helper once per read',
       (select bool_and(qual ~* '\(\s*select\s+(public\.)?is_super_admin\(\)') from pg_policies
        where schemaname = 'public' and tablename = 'analysis_usage')
union all
select 'a signed-in login cannot add, change or remove a line; a visitor has nothing',
       not has_table_privilege('authenticated', 'public.analysis_usage', 'insert, update, delete, truncate')
       and not has_table_privilege('anon', 'public.analysis_usage', 'select, insert, update, delete, truncate')
union all
select 'a line is never changed or removed (trigger)',
       (select count(*) = 1 from pg_trigger t
        where t.tgrelid = 'public.analysis_usage'::regclass and not t.tgisinternal and t.tgname = 'analysis_usage_keep'
          and (t.tgtype & 2) = 2      -- before
          and (t.tgtype & 8) = 8      -- delete
          and (t.tgtype & 16) = 16)   -- update
union all
select 'only the server writes a line (analysis_usage_add): not a visitor, not a signed-in login, not the connector''s login',
       has_function_privilege('service_role', 'public.analysis_usage_add(uuid, text, jsonb, text, integer, integer, integer)', 'execute')
       and not has_function_privilege('anon', 'public.analysis_usage_add(uuid, text, jsonb, text, integer, integer, integer)', 'execute')
       and not has_function_privilege('authenticated', 'public.analysis_usage_add(uuid, text, jsonb, text, integer, integer, integer)', 'execute')
       and not has_function_privilege('mcp_reader', 'public.analysis_usage_add(uuid, text, jsonb, text, integer, integer, integer)', 'execute')
union all
select 'the summary per person is for signed-in staff only (it checks for a super admin itself) and only reads',
       has_function_privilege('authenticated', 'public.analysis_usage_people()', 'execute')
       and not has_function_privilege('anon', 'public.analysis_usage_people()', 'execute')
       and not has_function_privilege('mcp_reader', 'public.analysis_usage_people()', 'execute')
       and (select p.provolatile = 's' and p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c = 'search_path=public')
            from pg_proc p where p.oid = 'public.analysis_usage_people()'::regprocedure)
union all
select 'the functions that write or decide run with a fixed search_path',
       (select bool_and(exists (select 1 from unnest(p.proconfig) c where c = 'search_path=public'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('analysis_usage_add', 'analysis_usage_people', 'analysis_usage_keep_trigger'))
union all
select 'the connector''s own login reads nothing of the usage log and nothing else outside the schema analysis',
       not has_table_privilege('mcp_reader', 'public.analysis_usage', 'select, insert, update, delete, truncate')
       and not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                       where c.relkind in ('r', 'v', 'm', 'p', 'f')
                         and n.nspname in ('public', 'auth', 'storage', 'vault', 'supabase_migrations')
                         and has_table_privilege('mcp_reader', c.oid, 'select'))
       and not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                       where c.relkind in ('r', 'v', 'm', 'p', 'f')
                         and n.nspname in ('analysis', 'public', 'auth', 'storage', 'vault', 'supabase_migrations')
                         and has_table_privilege('mcp_reader', c.oid, 'insert, update, delete, truncate'))
union all
select 'the login now reads 18 report views: the 17 of step 1 and client_counsellors; still not the inside view _people',
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'analysis' and has_table_privilege('mcp_reader', c.oid, 'select')) = 18
       and has_table_privilege('mcp_reader', 'analysis.client_counsellors', 'select')
       and not has_table_privilege('mcp_reader', 'analysis._people', 'select')
union all
select 'the website, client, staff and server logins cannot read the new view',
       not has_table_privilege('anon', 'analysis.client_counsellors', 'select')
       and not has_table_privilege('authenticated', 'analysis.client_counsellors', 'select')
       and not has_table_privilege('service_role', 'analysis.client_counsellors', 'select')
union all
select 'the new view shows a client as a name and the last 4 digits only: no number, email, note or reason',
       (select array_agg(column_name::text order by ordinal_position)
        from information_schema.columns where table_schema = 'analysis' and table_name = 'client_counsellors')
         = array['client_id', 'person_id', 'client_name', 'mobile_ending', 'counsellor_id', 'counsellor_name', 'since']
       and not exists (select 1 from analysis.client_counsellors where length(mobile_ending) > 4)
union all
select 'the new view reads only the counsellor access table, clients (name and number ending), staff names and the people view',
       not exists (select 1 from pg_rewrite w
                   join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid and d.refclassid = 'pg_class'::regclass
                   join pg_class t on t.oid = d.refobjid
                   join pg_namespace tn on tn.oid = t.relnamespace
                   where w.ev_class = 'analysis.client_counsellors'::regclass
                     and t.oid <> 'analysis.client_counsellors'::regclass
                     and (tn.nspname || '.' || t.relname) not in ('public.client_counsellors', 'public.clients', 'public.profiles', 'analysis._people'))
       and not exists (select 1 from pg_rewrite w
                       join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                       and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
                       join pg_class t on t.oid = d.refobjid
                       join pg_attribute a on a.attrelid = t.oid and a.attnum = d.refobjsubid
                       where w.ev_class = 'analysis.client_counsellors'::regclass
                         and ((t.relname = 'clients' and a.attname not in ('id', 'full_name', 'phone'))
                              or (t.relname = 'profiles' and a.attname not in ('id', 'full_name'))))
union all
select 'the new view has one row for every client a counsellor has today (ended access left out)',
       (select count(*) from analysis.client_counsellors)
         = (select count(*) from (select distinct x.client_id, x.counsellor_id from public.client_counsellors x
                                  where x.ended_at is null) d)
union all
select 'there is still no function in the schema analysis beyond the 6 of step 1',
       (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'analysis') = 6;
