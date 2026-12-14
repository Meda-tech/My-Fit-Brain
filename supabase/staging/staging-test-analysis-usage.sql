-- STAGING ONLY. Behaviour test for the usage log of the analysis connector and the view of a counsellor's clients
-- (migration 20261212200000_analysis_usage.sql).
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-test-analysis-usage.sql

\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE email = 'superadmin@example.com') THEN
    RAISE EXCEPTION 'Not the staging database. Stopping.';
  END IF;
END $$;

CREATE TEMP TABLE t ON COMMIT DROP AS
SELECT (SELECT id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin,
       (SELECT full_name FROM public.profiles WHERE email = 'superadmin@example.com') AS admin_name,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin_auth,
       (SELECT id FROM public.profiles WHERE email = 'analyst@example.com') AS analyst,
       (SELECT full_name FROM public.profiles WHERE email = 'analyst@example.com') AS analyst_name,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'analyst@example.com') AS analyst_auth,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'coordinator@example.com') AS coord_auth,
       (SELECT id FROM public.profiles WHERE email = 'counsellor@example.com') AS couns,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'counsellor@example.com') AS couns_auth,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'crm@example.com') AS crm_auth,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'pc@example.com') AS pc_auth,
       '5eed0000-0000-4000-8000-0000000f0a01'::uuid AS pass_analyst,
       '5eed0000-0000-4000-8000-0000000f0a02'::uuid AS pass_admin;
GRANT SELECT ON t TO authenticated, anon, mcp_reader;

CREATE FUNCTION pg_temp.fails(p_sql text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  RETURN true;
END;
$$;
CREATE FUNCTION pg_temp.h(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(p, 'UTF8')), 'hex');
$$;

-- Two passes of this test only (rolled back): one of the analyst, one of the super admin.
INSERT INTO public.analysis_passes (id, profile_id, app_name, client_id, resource, access_hash, access_expires_at, refresh_hash, refresh_expires_at)
VALUES ((SELECT pass_analyst FROM t), (SELECT analyst FROM t), 'Claude', 'test', 'https://admin.example/api/mcp',
        pg_temp.h('usage-a1'), now() + interval '1 hour', pg_temp.h('usage-r1'), now() + interval '30 days'),
       ((SELECT pass_admin FROM t), (SELECT admin FROM t), 'Claude', 'test', 'https://admin.example/api/mcp',
        pg_temp.h('usage-a2'), now() + interval '1 hour', pg_temp.h('usage-r2'), now() + interval '30 days');

CREATE TEMP TABLE e ON COMMIT DROP AS
SELECT (SELECT count(*) FROM public.analysis_usage) AS before_rows,
       (SELECT count(*) FROM (SELECT DISTINCT client_id, counsellor_id FROM public.client_counsellors WHERE ended_at IS NULL) d) AS pairs,
       (SELECT count(DISTINCT client_id) FROM public.client_counsellors WHERE ended_at IS NULL AND counsellor_id = (SELECT couns FROM t)) AS couns_clients;
GRANT SELECT ON e TO authenticated, anon, mcp_reader;

-- 1. Writing a line ----------------------------------------------------------------------------------------------------
SELECT public.analysis_usage_add((SELECT pass_analyst FROM t), 'get_overview', '{"period": "last_7_days"}', 'answered', 14, 1820, 310)::text = '' AS line_1_written;
SELECT 'a line keeps who asked (from the pass), the tool, the inputs, the outcome and the sizes',
  (SELECT count(*) = 1 AND bool_and(profile_id = (SELECT analyst FROM t) AND person_name = (SELECT analyst_name FROM t)
                                    AND person_role = 'analyst' AND tool = 'get_overview'
                                    AND inputs = '{"period": "last_7_days"}'::jsonb AND outcome = 'answered'
                                    AND rows_shown = 14 AND answer_chars = 1820 AND took_ms = 310 AND at = now())
   FROM public.analysis_usage WHERE pass_id = (SELECT pass_analyst FROM t));
SELECT public.analysis_usage_add((SELECT pass_admin FROM t), 'find_clients', '{"search": "Asha 4521"}', 'asked_again', 0, 80, 12)::text = '' AS line_2_written;
SELECT public.analysis_usage_add((SELECT pass_admin FROM t), 'list_calls', NULL, 'failed', NULL, NULL, NULL)::text = '' AS line_3_written;
SELECT 'no inputs and no sizes: the line is written with an empty object and zeros',
  (SELECT count(*) = 1 AND bool_and(inputs = '{}'::jsonb AND rows_shown = 0 AND answer_chars = 0 AND took_ms = 0 AND person_role = 'super_admin')
   FROM public.analysis_usage WHERE pass_id = (SELECT pass_admin FROM t) AND tool = 'list_calls');
SELECT public.analysis_usage_add((SELECT pass_admin FROM t), 'list_staff', jsonb_build_object('role', repeat('x', 2100)), 'answered', 3, 100, 5)::text = '' AS line_4_written;
SELECT public.analysis_usage_add((SELECT pass_admin FROM t), 'list_staff', '["not", "an", "object"]', 'answered', -3, -1, -5)::text = '' AS line_5_written;
SELECT 'inputs that are too long or not an object are left out; sizes below zero become zero',
  (SELECT count(*) = 2 AND bool_and(inputs = '{}'::jsonb AND rows_shown >= 0 AND answer_chars >= 0 AND took_ms >= 0)
   FROM public.analysis_usage WHERE pass_id = (SELECT pass_admin FROM t) AND tool = 'list_staff');
SELECT 'an unknown pass, an outcome that is not one of the three, and a tool name that is not a plain name are refused',
  pg_temp.fails(format('SELECT public.analysis_usage_add(%L, ''get_overview'', ''{}'', ''answered'', 0, 0, 0)', '5eed0000-0000-4000-8000-0000000f0a99'))
  AND pg_temp.fails(format('SELECT public.analysis_usage_add(%L, ''get_overview'', ''{}'', ''done'', 0, 0, 0)', (SELECT pass_admin FROM t)))
  AND pg_temp.fails(format('SELECT public.analysis_usage_add(%L, ''Get Overview; --'', ''{}'', ''answered'', 0, 0, 0)', (SELECT pass_admin FROM t)))
  AND pg_temp.fails(format('SELECT public.analysis_usage_add(%L, NULL, ''{}'', ''answered'', 0, 0, 0)', (SELECT pass_admin FROM t)));
SELECT 'five lines were written, no more',
  (SELECT count(*) FROM public.analysis_usage) = (SELECT before_rows FROM e) + 5;

-- An ended pass: the question was asked while it was good, so its line can still be written.
UPDATE public.analysis_passes SET ended_at = now(), ended_reason = 'disconnected' WHERE id = (SELECT pass_analyst FROM t);
SELECT public.analysis_usage_add((SELECT pass_analyst FROM t), 'get_guide', '{}', 'answered', 0, 900, 2)::text = '' AS line_6_written;

-- 2. Never changed or removed ---------------------------------------------------------------------------------------------
SELECT 'a line cannot be changed or removed, not even by the server',
  pg_temp.fails('UPDATE public.analysis_usage SET tool = ''get_guide''')
  AND pg_temp.fails('UPDATE public.analysis_usage SET inputs = ''{}''')
  AND pg_temp.fails('DELETE FROM public.analysis_usage')
  AND (SELECT count(*) FROM public.analysis_usage) = (SELECT before_rows FROM e) + 6;

-- 3. Who reads it ---------------------------------------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT 'as super admin', set_config('request.jwt.claims', json_build_object('sub', (SELECT admin_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a super admin reads every line, and the summary per person (7 and 30 days, last asked)',
  (SELECT count(*) = (SELECT before_rows FROM e) + 6 FROM public.analysis_usage)
  AND (SELECT count(*) = 1 AND bool_and(questions_7d >= 2 AND questions_30d >= questions_7d AND person_role = 'analyst' AND last_at = now())
       FROM public.analysis_usage_people() WHERE person_id = (SELECT analyst FROM t))
  AND (SELECT count(*) = 1 AND bool_and(questions_30d >= 4) FROM public.analysis_usage_people() WHERE person_id = (SELECT admin FROM t));
SELECT 'a super admin cannot add, change or remove a line, and cannot call the server''s function',
  pg_temp.fails(format('INSERT INTO public.analysis_usage (pass_id, profile_id, person_name, person_role, tool, outcome) VALUES (%L, %L, ''x'', ''super_admin'', ''get_guide'', ''answered'')', (SELECT pass_admin FROM t), (SELECT admin FROM t)))
  AND pg_temp.fails('UPDATE public.analysis_usage SET tool = ''get_guide''')
  AND pg_temp.fails('DELETE FROM public.analysis_usage')
  AND pg_temp.fails(format('SELECT public.analysis_usage_add(%L, ''get_guide'', ''{}'', ''answered'', 0, 0, 0)', (SELECT pass_admin FROM t)));
SELECT 'a super admin cannot read the report views directly (they are for the connector''s login only)',
  pg_temp.fails('SELECT count(*) FROM analysis.client_counsellors') AND pg_temp.fails('SELECT count(*) FROM analysis.staff');

SELECT 'as the analyst', set_config('request.jwt.claims', json_build_object('sub', (SELECT analyst_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'an analyst reads no line of the log (not even their own) and gets no summary',
  (SELECT count(*) = 0 FROM public.analysis_usage) AND (SELECT count(*) = 0 FROM public.analysis_usage_people());
SELECT 'as the coordinator', set_config('request.jwt.claims', json_build_object('sub', (SELECT coord_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a coordinator reads no line and gets no summary',
  (SELECT count(*) = 0 FROM public.analysis_usage) AND (SELECT count(*) = 0 FROM public.analysis_usage_people());
SELECT 'as the counsellor', set_config('request.jwt.claims', json_build_object('sub', (SELECT couns_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a counsellor reads no line and gets no summary',
  (SELECT count(*) = 0 FROM public.analysis_usage) AND (SELECT count(*) = 0 FROM public.analysis_usage_people());
SELECT 'as the CRM', set_config('request.jwt.claims', json_build_object('sub', (SELECT crm_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a CRM reads no line and gets no summary',
  (SELECT count(*) = 0 FROM public.analysis_usage) AND (SELECT count(*) = 0 FROM public.analysis_usage_people());
SELECT 'as the process coordinator', set_config('request.jwt.claims', json_build_object('sub', (SELECT pc_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a process coordinator reads no line and gets no summary',
  (SELECT count(*) = 0 FROM public.analysis_usage) AND (SELECT count(*) = 0 FROM public.analysis_usage_people());
SELECT 'as someone who is not staff (a client login)', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000f0d99', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a signed-in client reads no line and gets no summary',
  (SELECT count(*) = 0 FROM public.analysis_usage) AND (SELECT count(*) = 0 FROM public.analysis_usage_people());
RESET ROLE;

SELECT 'as a visitor who is not signed in', set_config('request.jwt.claims', '', true) IS NOT NULL;
SET LOCAL ROLE anon;
SELECT 'a visitor reads nothing and calls nothing',
  pg_temp.fails('SELECT count(*) FROM public.analysis_usage') AND pg_temp.fails('SELECT count(*) FROM public.analysis_usage_people()')
  AND pg_temp.fails(format('SELECT public.analysis_usage_add(%L, ''get_guide'', ''{}'', ''answered'', 0, 0, 0)', (SELECT pass_admin FROM t)));
RESET ROLE;

-- 4. The connector's own login ---------------------------------------------------------------------------------------------
GRANT mcp_reader TO postgres WITH SET TRUE, INHERIT FALSE;
SET LOCAL ROLE mcp_reader;
SELECT 'now reading as the connector''s login', current_user = 'mcp_reader';
SELECT 'the connector''s login cannot read or write the usage log, the passes or the codes',
  pg_temp.fails('SELECT count(*) FROM public.analysis_usage') AND pg_temp.fails('SELECT count(*) FROM public.analysis_passes')
  AND pg_temp.fails('SELECT count(*) FROM public.analysis_codes')
  AND pg_temp.fails(format('SELECT public.analysis_usage_add(%L, ''get_guide'', ''{}'', ''answered'', 0, 0, 0)', (SELECT pass_admin FROM t)))
  AND pg_temp.fails('SELECT count(*) FROM public.analysis_usage_people()');
SELECT 'the connector''s login reads the new view: one row for every client a counsellor has today',
  (SELECT count(*) = (SELECT pairs FROM e) FROM analysis.client_counsellors)
  AND (SELECT count(*) = (SELECT couns_clients FROM e) FROM analysis.client_counsellors WHERE counsellor_id = (SELECT couns FROM t));
SELECT 'in the new view a client is a name and 4 digits, and every row names its counsellor',
  (SELECT coalesce(bool_and(length(mobile_ending) = 4 AND client_name IS NOT NULL AND counsellor_name IS NOT NULL AND since IS NOT NULL), true)
   FROM analysis.client_counsellors)
  AND (SELECT coalesce(bool_and(client_name !~ '[0-9]{6,}' AND counsellor_name !~ '[0-9]{6,}|@'), true) FROM analysis.client_counsellors);
SELECT 'the new view agrees with the clients view: the same clients carry the same counsellor names',
  (SELECT count(*) = 0 FROM analysis.client_counsellors x
   WHERE NOT EXISTS (SELECT 1 FROM analysis.clients c WHERE c.client_id = x.client_id AND c.counsellor_names LIKE '%' || x.counsellor_name || '%'));
SELECT 'the connector''s login still cannot read the inside view or the counsellor access table itself, and cannot write',
  pg_temp.fails('SELECT count(*) FROM analysis._people') AND pg_temp.fails('SELECT count(*) FROM public.client_counsellors')
  AND pg_temp.fails('DELETE FROM analysis.client_counsellors') AND pg_temp.fails('CREATE TABLE analysis.x (a int)');
RESET ROLE;

ROLLBACK;
