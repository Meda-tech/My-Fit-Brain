-- STAGING ONLY. Behaviour test for the sign-in of the analysis connector (migration 20261212100000_analysis_signin.sql):
-- the Analyst role, Analysis access per person, sign-in codes, passes, renewing and ending them.
-- One transaction, ROLLED BACK at the end: nothing is kept. Every row must end with t.
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-test-analysis-signin.sql

\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE email = 'superadmin@example.com') THEN
    RAISE EXCEPTION 'Not the staging database. Stopping.';
  END IF;
END $$;

-- An analyst login of this test only (rolled back).
INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change)
VALUES ('00000000-0000-0000-0000-000000000000', '5eed0000-0000-4000-8000-0000000e0d01', 'authenticated', 'authenticated',
        'analyst-test@example.com', 'x', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
INSERT INTO public.profiles (id, auth_user_id, email, full_name, role, is_active)
VALUES ('5eed0000-0000-4000-8000-0000000e0c01', '5eed0000-0000-4000-8000-0000000e0d01', 'analyst-test@example.com', 'Zz Test Analyst', 'analyst', true);

CREATE TEMP TABLE t ON COMMIT DROP AS
SELECT (SELECT id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin,
       (SELECT full_name FROM public.profiles WHERE email = 'superadmin@example.com') AS admin_name,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'superadmin@example.com') AS admin_auth,
       (SELECT id FROM public.profiles WHERE email = 'coordinator@example.com') AS coord,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'coordinator@example.com') AS coord_auth,
       (SELECT id FROM public.profiles WHERE email = 'counsellor@example.com') AS couns,
       (SELECT auth_user_id FROM public.profiles WHERE email = 'counsellor@example.com') AS couns_auth,
       '5eed0000-0000-4000-8000-0000000e0c01'::uuid AS analyst,
       '5eed0000-0000-4000-8000-0000000e0d01'::uuid AS analyst_auth,
       'https://claude.ai/oauth/test-client'::text AS client,
       'https://claude.ai/api/mcp/auth_callback'::text AS back,
       'https://admin.example/api/mcp'::text AS resource,
       repeat('a', 43) AS challenge;

CREATE FUNCTION pg_temp.fails(p_sql text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  RETURN true;
END;
$$;
-- The fingerprint the server would hand in.
CREATE FUNCTION pg_temp.h(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(p, 'UTF8')), 'hex');
$$;
-- One whole sign-in: Allow (code), then the exchange. The pass is A-<tag>, its renewal key R-<tag>. Returns the pass id.
CREATE FUNCTION pg_temp.sign_in(p_profile uuid, p_tag text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  IF NOT public.analysis_code_add(p_profile, pg_temp.h('C-' || p_tag), 'Claude', (SELECT client FROM t), (SELECT back FROM t),
                                  (SELECT challenge FROM t), (SELECT resource FROM t)) THEN
    RETURN NULL;
  END IF;
  IF public.analysis_code_redeem(pg_temp.h('C-' || p_tag), (SELECT challenge FROM t), (SELECT client FROM t), (SELECT back FROM t),
                                 (SELECT resource FROM t), pg_temp.h('A-' || p_tag), pg_temp.h('R-' || p_tag)) IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT id INTO v FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-' || p_tag);
  RETURN v;
END;
$$;

-- A known start, whatever staging holds: the fake coordinator and counsellor have no Analysis access.
SELECT public.analysis_access_set((SELECT coord FROM t), false, (SELECT admin FROM t))::text = '' AS start_coordinator_off;
SELECT public.analysis_access_set((SELECT couns FROM t), false, (SELECT admin FROM t))::text = '' AS start_counsellor_off;

-- 1. Who may use the connector ------------------------------------------------------------------------------------------
SELECT 'super admins and analysts may use it by role; a coordinator and a counsellor may not; an unknown id may not',
  public.analysis_may_use((SELECT admin FROM t)) AND public.analysis_may_use((SELECT analyst FROM t))
  AND NOT public.analysis_may_use((SELECT coord FROM t)) AND NOT public.analysis_may_use((SELECT couns FROM t))
  AND NOT public.analysis_may_use('5eed0000-0000-4000-8000-0000000e0c99') AND NOT public.analysis_may_use(NULL);
SELECT 'only a super admin switches Analysis access: a coordinator, an analyst and an unknown id are refused',
  pg_temp.fails(format('SELECT public.analysis_access_set(%L, true, %L)', (SELECT couns FROM t), (SELECT coord FROM t)))
  AND pg_temp.fails(format('SELECT public.analysis_access_set(%L, true, %L)', (SELECT couns FROM t), (SELECT analyst FROM t)))
  AND pg_temp.fails(format('SELECT public.analysis_access_set(%L, true, %L)', (SELECT couns FROM t), '5eed0000-0000-4000-8000-0000000e0c99'))
  AND NOT public.analysis_may_use((SELECT couns FROM t));
SELECT 'a super admin or an analyst is never given a switch row (they have access by role); on / off must be said',
  pg_temp.fails(format('SELECT public.analysis_access_set(%L, true, %L)', (SELECT admin FROM t), (SELECT admin FROM t)))
  AND pg_temp.fails(format('SELECT public.analysis_access_set(%L, true, %L)', (SELECT analyst FROM t), (SELECT admin FROM t)))
  AND pg_temp.fails(format('SELECT public.analysis_access_set(%L, NULL, %L)', (SELECT coord FROM t), (SELECT admin FROM t)))
  AND pg_temp.fails(format('SELECT public.analysis_access_set(%L, true, %L)', '5eed0000-0000-4000-8000-0000000e0c99', (SELECT admin FROM t)));
SELECT public.analysis_access_set((SELECT coord FROM t), true, (SELECT admin FROM t))::text = '' AS coordinator_switched_on;
SELECT public.analysis_access_set((SELECT coord FROM t), true, (SELECT admin FROM t))::text = '' AS coordinator_switched_on_again;
SELECT 'switched on: the coordinator may use it; one open row, with who switched it on; on twice changes nothing',
  public.analysis_may_use((SELECT coord FROM t))
  AND (SELECT count(*) = 1 AND bool_and(allowed_by = (SELECT admin FROM t) AND allowed_by_name = (SELECT admin_name FROM t))
       FROM public.analysis_access WHERE profile_id = (SELECT coord FROM t) AND ended_at IS NULL);
SELECT public.analysis_access_set((SELECT coord FROM t), false, (SELECT admin FROM t))::text = '' AS coordinator_switched_off;
SELECT 'switched off: may not use it; the row stays, ended, with who ended it',
  NOT public.analysis_may_use((SELECT coord FROM t))
  AND (SELECT count(*) = 0 FROM public.analysis_access WHERE profile_id = (SELECT coord FROM t) AND ended_at IS NULL)
  AND (SELECT count(*) = 1 AND bool_and(ended_by = (SELECT admin FROM t) AND ended_by_name = (SELECT admin_name FROM t))
       FROM public.analysis_access WHERE profile_id = (SELECT coord FROM t) AND allowed_at = now());
SELECT public.analysis_access_set((SELECT coord FROM t), true, (SELECT admin FROM t))::text = '' AS coordinator_switched_on_once_more;
SELECT 'on once more: a new row next to the ended one (the history is complete)',
  public.analysis_may_use((SELECT coord FROM t))
  AND (SELECT count(*) = 2 AND count(*) FILTER (WHERE ended_at IS NULL) = 1
       FROM public.analysis_access WHERE profile_id = (SELECT coord FROM t) AND allowed_at = now());
UPDATE public.profiles SET is_active = false WHERE id = (SELECT analyst FROM t);
SELECT 'an inactive analyst may not use it', NOT public.analysis_may_use((SELECT analyst FROM t));
UPDATE public.profiles SET is_active = true WHERE id = (SELECT analyst FROM t);

-- 2. Sign-in codes -------------------------------------------------------------------------------------------------------
SELECT 'Allow by someone without access is refused',
  NOT public.analysis_code_add((SELECT couns FROM t), pg_temp.h('C-none'), 'Claude', (SELECT client FROM t), (SELECT back FROM t), (SELECT challenge FROM t), (SELECT resource FROM t));
SELECT '... and makes no code', NOT EXISTS (SELECT 1 FROM public.analysis_codes WHERE code_hash = pg_temp.h('C-none'));
SELECT 'Allow by someone with access makes a code',
  public.analysis_code_add((SELECT coord FROM t), pg_temp.h('C-1'), 'Claude', (SELECT client FROM t), (SELECT back FROM t), (SELECT challenge FROM t), (SELECT resource FROM t));
SELECT '... that lasts 5 minutes and is not used yet',
  (SELECT expires_at = now() + interval '5 minutes' AND used_at IS NULL AND pass_id IS NULL AND profile_id = (SELECT coord FROM t)
   FROM public.analysis_codes WHERE code_hash = pg_temp.h('C-1'));
SELECT 'only a fingerprint is taken: the code itself, or a short text, is refused',
  pg_temp.fails(format('SELECT public.analysis_code_add(%L, %L, %L, %L, %L, %L, %L)', (SELECT coord FROM t), 'mfbc_this-is-the-code-itself-not-its-fingerprint', 'Claude', (SELECT client FROM t), (SELECT back FROM t), (SELECT challenge FROM t), (SELECT resource FROM t)))
  AND pg_temp.fails(format('SELECT public.analysis_code_add(%L, %L, %L, %L, %L, %L, %L)', (SELECT coord FROM t), pg_temp.h('C-bad'), 'Claude', (SELECT client FROM t), (SELECT back FROM t), 'too-short', (SELECT resource FROM t)));
SELECT 'the exchange is refused with the wrong secret (PKCE), another app, another return address or another connector address',
  public.analysis_code_redeem(pg_temp.h('C-1'), repeat('b', 43), (SELECT client FROM t), (SELECT back FROM t), (SELECT resource FROM t), pg_temp.h('A-x'), pg_temp.h('R-x')) IS NULL
  AND public.analysis_code_redeem(pg_temp.h('C-1'), NULL, (SELECT client FROM t), (SELECT back FROM t), (SELECT resource FROM t), pg_temp.h('A-x'), pg_temp.h('R-x')) IS NULL
  AND public.analysis_code_redeem(pg_temp.h('C-1'), (SELECT challenge FROM t), 'https://claude.ai/other', (SELECT back FROM t), (SELECT resource FROM t), pg_temp.h('A-x'), pg_temp.h('R-x')) IS NULL
  AND public.analysis_code_redeem(pg_temp.h('C-1'), (SELECT challenge FROM t), (SELECT client FROM t), 'https://evil.example/cb', (SELECT resource FROM t), pg_temp.h('A-x'), pg_temp.h('R-x')) IS NULL
  AND public.analysis_code_redeem(pg_temp.h('C-1'), (SELECT challenge FROM t), (SELECT client FROM t), (SELECT back FROM t), 'https://other.example/api/mcp', pg_temp.h('A-x'), pg_temp.h('R-x')) IS NULL
  AND public.analysis_code_redeem(pg_temp.h('C-unknown'), (SELECT challenge FROM t), (SELECT client FROM t), (SELECT back FROM t), (SELECT resource FROM t), pg_temp.h('A-x'), pg_temp.h('R-x')) IS NULL;
SELECT '... no pass was made and the code is still unused',
  NOT EXISTS (SELECT 1 FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-x') OR refresh_hash = pg_temp.h('R-x'))
  AND (SELECT used_at IS NULL FROM public.analysis_codes WHERE code_hash = pg_temp.h('C-1'));
SELECT 'the right exchange gives a pass good for 1 hour',
  public.analysis_code_redeem(pg_temp.h('C-1'), (SELECT challenge FROM t), (SELECT client FROM t), (SELECT back FROM t), (SELECT resource FROM t), pg_temp.h('A-1'), pg_temp.h('R-1')) = 3600;
SELECT 'the pass belongs to the person who pressed Allow: 1 hour, renewable for 30 days; the code is used',
  (SELECT profile_id = (SELECT coord FROM t) AND app_name = 'Claude' AND client_id = (SELECT client FROM t) AND resource = (SELECT resource FROM t)
          AND access_expires_at = now() + interval '1 hour' AND refresh_expires_at = now() + interval '30 days'
          AND renewals = 0 AND ended_at IS NULL AND last_used_at IS NULL
   FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-1'))
  AND (SELECT k.used_at IS NOT NULL AND k.pass_id = (SELECT id FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-1'))
       FROM public.analysis_codes k WHERE k.code_hash = pg_temp.h('C-1'));
SELECT 'a code used a second time is refused',
  public.analysis_code_redeem(pg_temp.h('C-1'), (SELECT challenge FROM t), (SELECT client FROM t), (SELECT back FROM t), (SELECT resource FROM t), pg_temp.h('A-1b'), pg_temp.h('R-1b')) IS NULL;
SELECT '... and it ends the pass the first use made (someone else may hold a copy of the code)',
  (SELECT ended_at IS NOT NULL AND ended_reason = 'code_reused' FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-1'))
  AND NOT EXISTS (SELECT 1 FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-1b'))
  AND (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-1')));
INSERT INTO public.analysis_codes (code_hash, profile_id, app_name, client_id, redirect_uri, challenge, resource, created_at, expires_at)
VALUES (pg_temp.h('C-old'), (SELECT coord FROM t), 'Claude', (SELECT client FROM t), (SELECT back FROM t), (SELECT challenge FROM t), (SELECT resource FROM t), now() - interval '6 minutes', now() - interval '1 minute');
SELECT 'a code older than 5 minutes is refused',
  public.analysis_code_redeem(pg_temp.h('C-old'), (SELECT challenge FROM t), (SELECT client FROM t), (SELECT back FROM t), (SELECT resource FROM t), pg_temp.h('A-old'), pg_temp.h('R-old')) IS NULL;
SELECT '... and makes no pass', NOT EXISTS (SELECT 1 FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-old'));
SELECT 'a second Allow makes a second code',
  public.analysis_code_add((SELECT coord FROM t), pg_temp.h('C-2'), 'Claude', (SELECT client FROM t), (SELECT back FROM t), (SELECT challenge FROM t), (SELECT resource FROM t));
SELECT 'the app, the return address and the connector address may be left out of the exchange (the secret is the lock)',
  public.analysis_code_redeem(pg_temp.h('C-2'), (SELECT challenge FROM t), NULL, NULL, NULL, pg_temp.h('A-2'), pg_temp.h('R-2')) = 3600;
SELECT 'a third Allow', public.analysis_code_add((SELECT coord FROM t), pg_temp.h('C-3'), 'Claude', (SELECT client FROM t), (SELECT back FROM t), (SELECT challenge FROM t), (SELECT resource FROM t));
SELECT public.analysis_access_set((SELECT coord FROM t), false, (SELECT admin FROM t))::text = '' AS coordinator_off_before_the_exchange;
SELECT 'access switched off between Allow and the exchange: the exchange is refused',
  public.analysis_code_redeem(pg_temp.h('C-3'), (SELECT challenge FROM t), (SELECT client FROM t), (SELECT back FROM t), (SELECT resource FROM t), pg_temp.h('A-3'), pg_temp.h('R-3')) IS NULL;
SELECT '... no pass', NOT EXISTS (SELECT 1 FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-3'));
SELECT '... and switching off ended the pass the coordinator had',
  (SELECT ended_reason = 'access_off' AND ended_by = (SELECT admin FROM t) AND ended_by_name = (SELECT admin_name FROM t)
   FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-2'));
SELECT public.analysis_access_set((SELECT coord FROM t), true, (SELECT admin FROM t))::text = '' AS coordinator_on_for_the_pass_tests;

-- 3. Passes: every question checks the pass; Claude renews it ------------------------------------------------------------
SELECT 'a sign-in from Allow to pass', pg_temp.sign_in((SELECT coord FROM t), 'p') IS NOT NULL;
SELECT 'a good pass says whose it is (name and role), and nothing for an unknown pass',
  (SELECT count(*) = 1 AND bool_and(person_id = (SELECT coord FROM t) AND person_role = 'coordinator' AND person_name IS NOT NULL
                                    AND pass_id = (SELECT id FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-p')))
   FROM public.analysis_pass_check(pg_temp.h('A-p')))
  AND (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-nobody')))
  AND (SELECT count(*) = 0 FROM public.analysis_pass_check(NULL))
  -- the renewal key is not a pass
  AND (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('R-p')));
SELECT 'a question notes when the pass was last used',
  (SELECT last_used_at = now() FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-p'));
SELECT 'renewing is refused for an unknown renewal key, another app or another connector address; the pass stays',
  public.analysis_pass_renew(pg_temp.h('R-nobody'), (SELECT client FROM t), (SELECT resource FROM t), pg_temp.h('A-y'), pg_temp.h('R-y')) IS NULL
  AND public.analysis_pass_renew(pg_temp.h('R-p'), 'https://claude.ai/other', (SELECT resource FROM t), pg_temp.h('A-y'), pg_temp.h('R-y')) IS NULL
  AND public.analysis_pass_renew(pg_temp.h('R-p'), (SELECT client FROM t), 'https://other.example/api/mcp', pg_temp.h('A-y'), pg_temp.h('R-y')) IS NULL
  -- the pass itself is not a renewal key
  AND public.analysis_pass_renew(pg_temp.h('A-p'), (SELECT client FROM t), (SELECT resource FROM t), pg_temp.h('A-y'), pg_temp.h('R-y')) IS NULL;
SELECT '... the pass is as it was',
  (SELECT ended_at IS NULL AND renewals = 0 AND refresh_hash = pg_temp.h('R-p') FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-p'));
SELECT 'renewing with the renewal key gives a new pass for 1 hour',
  public.analysis_pass_renew(pg_temp.h('R-p'), (SELECT client FROM t), (SELECT resource FROM t), pg_temp.h('A-p2'), pg_temp.h('R-p2')) = 3600;
SELECT 'both keys changed; the new pass works, and the one just replaced still works until its own hour is over',
  (SELECT renewals = 1 AND last_renewed_at = now() AND refresh_hash = pg_temp.h('R-p2') AND old_refresh_hash = pg_temp.h('R-p')
          AND old_access_hash = pg_temp.h('A-p') AND old_refresh_until = now() + interval '2 minutes'
   FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-p2'))
  AND (SELECT count(*) = 1 FROM public.analysis_pass_check(pg_temp.h('A-p2')))
  AND (SELECT count(*) = 1 FROM public.analysis_pass_check(pg_temp.h('A-p')));
SELECT 'the renewal key just replaced is accepted for 2 more minutes (the answer to a renewal can get lost)',
  public.analysis_pass_renew(pg_temp.h('R-p'), (SELECT client FROM t), NULL, pg_temp.h('A-p3'), pg_temp.h('R-p3')) = 3600;
SELECT '... and changes the keys again',
  (SELECT renewals = 2 AND refresh_hash = pg_temp.h('R-p3') AND old_refresh_hash = pg_temp.h('R-p2') AND ended_at IS NULL
   FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-p3'));
SELECT 'a renewal key from before that is simply unknown: refused',
  public.analysis_pass_renew(pg_temp.h('R-p'), (SELECT client FROM t), NULL, pg_temp.h('A-p4'), pg_temp.h('R-p4')) IS NULL;
SELECT '... and the pass stays',
  (SELECT ended_at IS NULL AND renewals = 2 FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-p3'));
-- Passes with times in the past (as the server would have left them).
INSERT INTO public.analysis_passes (profile_id, app_name, client_id, resource, access_hash, access_expires_at, refresh_hash, refresh_expires_at,
                                    old_access_hash, old_access_expires_at, old_refresh_hash, old_refresh_until, renewals, created_at)
VALUES
  -- q: renewed 10 minutes ago; its replaced renewal key is past its 2 minutes
  ((SELECT coord FROM t), 'Claude', (SELECT client FROM t), (SELECT resource FROM t), pg_temp.h('A-q2'), now() + interval '50 minutes', pg_temp.h('R-q2'), now() + interval '30 days',
   pg_temp.h('A-q1'), now() - interval '1 minute', pg_temp.h('R-q1'), now() - interval '8 minutes', 1, now() - interval '70 minutes'),
  -- r: the hour is over, never renewed
  ((SELECT coord FROM t), 'Claude', (SELECT client FROM t), (SELECT resource FROM t), pg_temp.h('A-r'), now() - interval '1 minute', pg_temp.h('R-r'), now() + interval '29 days',
   NULL, NULL, NULL, NULL, 0, now() - interval '61 minutes'),
  -- s: not renewed for 30 days
  ((SELECT coord FROM t), 'Claude', (SELECT client FROM t), (SELECT resource FROM t), pg_temp.h('A-s'), now() - interval '29 days', pg_temp.h('R-s'), now() - interval '1 minute',
   NULL, NULL, NULL, NULL, 0, now() - interval '30 days 1 hour');
SELECT 'a replaced pass whose own hour is over no longer works', (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-q1')));
SELECT '... the current one does', (SELECT count(*) = 1 FROM public.analysis_pass_check(pg_temp.h('A-q2')));
SELECT 'an old renewal key used after its 2 minutes is refused',
  public.analysis_pass_renew(pg_temp.h('R-q1'), (SELECT client FROM t), (SELECT resource FROM t), pg_temp.h('A-q3'), pg_temp.h('R-q3')) IS NULL;
SELECT '... and ends the pass (someone else may hold a copy of the key)',
  (SELECT ended_at IS NOT NULL AND ended_reason = 'renewal_reused' FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-q2'));
SELECT '... the pass answers nothing any more', (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-q2')));
SELECT '... and its current renewal key is refused too',
  public.analysis_pass_renew(pg_temp.h('R-q2'), (SELECT client FROM t), (SELECT resource FROM t), pg_temp.h('A-q4'), pg_temp.h('R-q4')) IS NULL;
SELECT 'after its hour a pass answers nothing', (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-r')));
SELECT '... renewing it works',
  public.analysis_pass_renew(pg_temp.h('R-r'), (SELECT client FROM t), (SELECT resource FROM t), pg_temp.h('A-r2'), pg_temp.h('R-r2')) = 3600;
SELECT '... the new pass answers', (SELECT count(*) = 1 FROM public.analysis_pass_check(pg_temp.h('A-r2')));
SELECT '... the one whose hour was over still does not', (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-r')));
SELECT 'a pass not renewed for 30 days cannot be renewed: the person signs in again',
  public.analysis_pass_renew(pg_temp.h('R-s'), (SELECT client FROM t), (SELECT resource FROM t), pg_temp.h('A-s2'), pg_temp.h('R-s2')) IS NULL;
SELECT '... it answers nothing and was not changed',
  (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-s')))
  AND (SELECT ended_at IS NULL AND renewals = 0 FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-s'));

-- 4. Access taken away = no more answers at once -------------------------------------------------------------------------
SELECT public.analysis_access_set((SELECT coord FROM t), false, (SELECT admin FROM t))::text = '' AS coordinator_switched_off_again;
SELECT 'Analysis access off: every pass of that person is ended, with who switched it off',
  (SELECT count(*) = 0 FROM public.analysis_passes WHERE profile_id = (SELECT coord FROM t) AND ended_at IS NULL)
  AND (SELECT ended_reason = 'access_off' AND ended_by_name = (SELECT admin_name FROM t) FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-p3'))
  AND (SELECT ended_reason = 'access_off' FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-r2'));
SELECT '... none answers', (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-p3')))
  AND (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-r2')));
SELECT '... none renews',
  public.analysis_pass_renew(pg_temp.h('R-p3'), (SELECT client FROM t), NULL, pg_temp.h('A-p5'), pg_temp.h('R-p5')) IS NULL
  AND public.analysis_pass_renew(pg_temp.h('R-r2'), (SELECT client FROM t), NULL, pg_temp.h('A-r3'), pg_temp.h('R-r3')) IS NULL;
SELECT 'an analyst signs in twice', pg_temp.sign_in((SELECT analyst FROM t), 'an1') IS NOT NULL AND pg_temp.sign_in((SELECT analyst FROM t), 'an2') IS NOT NULL;
SELECT '... the pass says it is the analyst',
  (SELECT count(*) = 1 AND bool_and(person_role = 'analyst' AND person_name = 'Zz Test Analyst') FROM public.analysis_pass_check(pg_temp.h('A-an1')));
UPDATE public.profiles SET is_active = false WHERE id = (SELECT analyst FROM t);
SELECT 'made inactive: the next question gets no answer',
  (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-an1')));
SELECT '... and that question ended the pass',
  (SELECT ended_reason = 'no_access' AND ended_by IS NULL FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-an1'));
SELECT 'renewing the other pass is refused',
  public.analysis_pass_renew(pg_temp.h('R-an2'), (SELECT client FROM t), NULL, pg_temp.h('A-an3'), pg_temp.h('R-an3')) IS NULL;
SELECT '... and ends it too', (SELECT ended_reason = 'no_access' FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-an2'));
SELECT 'an inactive person cannot sign in (Allow makes no code)', pg_temp.sign_in((SELECT analyst FROM t), 'an-inactive') IS NULL;
UPDATE public.profiles SET is_active = true WHERE id = (SELECT analyst FROM t);
SELECT 'made active again: the ended passes stay ended',
  (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-an1')))
  AND (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-an2')));
SELECT '... the person presses Allow again', pg_temp.sign_in((SELECT analyst FROM t), 'an4') IS NOT NULL;
SELECT '... and gets answers again', (SELECT count(*) = 1 FROM public.analysis_pass_check(pg_temp.h('A-an4')));

-- 5. Disconnect ------------------------------------------------------------------------------------------------------------
SELECT 'a super admin signs in twice, the analyst once more',
  pg_temp.sign_in((SELECT admin FROM t), 'ad1') IS NOT NULL AND pg_temp.sign_in((SELECT admin FROM t), 'ad2') IS NOT NULL
  AND pg_temp.sign_in((SELECT analyst FROM t), 'an5') IS NOT NULL;
SELECT 'nobody ends someone else''s pass, except a super admin; an unknown or inactive person ends nothing',
  NOT public.analysis_pass_end((SELECT id FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-ad1')), (SELECT analyst FROM t))
  AND NOT public.analysis_pass_end((SELECT id FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-ad1')), (SELECT coord FROM t))
  AND NOT public.analysis_pass_end((SELECT id FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-ad1')), '5eed0000-0000-4000-8000-0000000e0c99');
SELECT '... the pass is still running', (SELECT ended_at IS NULL FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-ad1'));
SELECT 'a person ends their own pass',
  public.analysis_pass_end((SELECT id FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-ad1')), (SELECT admin FROM t));
SELECT '... it says who disconnected',
  (SELECT ended_reason = 'disconnected' AND ended_by = (SELECT admin FROM t) AND ended_by_name = (SELECT admin_name FROM t)
   FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-ad1'));
SELECT '... it answers nothing and cannot be renewed',
  (SELECT count(*) = 0 FROM public.analysis_pass_check(pg_temp.h('A-ad1')))
  AND public.analysis_pass_renew(pg_temp.h('R-ad1'), (SELECT client FROM t), NULL, pg_temp.h('A-ad3'), pg_temp.h('R-ad3')) IS NULL;
SELECT '... their other pass keeps working; ending the first one twice does nothing',
  (SELECT count(*) = 1 FROM public.analysis_pass_check(pg_temp.h('A-ad2')))
  AND NOT public.analysis_pass_end((SELECT id FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-ad1')), (SELECT admin FROM t));
SELECT 'a super admin ends anyone''s pass; the analyst ends their own',
  public.analysis_pass_end((SELECT id FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-an4')), (SELECT admin FROM t))
  AND public.analysis_pass_end((SELECT id FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-an5')), (SELECT analyst FROM t));
SELECT '... each says who ended it',
  (SELECT ended_by_name = (SELECT admin_name FROM t) FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-an4'))
  AND (SELECT ended_by_name = 'Zz Test Analyst' FROM public.analysis_passes WHERE access_hash = pg_temp.h('A-an5'));

-- 6. Never removed, never rewritten ---------------------------------------------------------------------------------------
SELECT 'no row of the three tables can be removed',
  pg_temp.fails('DELETE FROM public.analysis_access WHERE allowed_at = now()')
  AND pg_temp.fails('DELETE FROM public.analysis_passes WHERE created_at = now()')
  AND pg_temp.fails('DELETE FROM public.analysis_codes WHERE created_at = now()')
  AND (SELECT count(*) > 0 FROM public.analysis_access WHERE allowed_at = now())
  AND (SELECT count(*) > 0 FROM public.analysis_passes WHERE created_at = now())
  AND (SELECT count(*) > 0 FROM public.analysis_codes WHERE created_at = now());
SELECT 'an ended access row cannot be opened again or given to someone else; an ended pass cannot be changed',
  pg_temp.fails(format('UPDATE public.analysis_access SET ended_at = NULL, ended_by = NULL, ended_by_name = NULL WHERE profile_id = %L AND ended_at IS NOT NULL', (SELECT coord FROM t)))
  AND pg_temp.fails(format('UPDATE public.analysis_access SET profile_id = %L WHERE profile_id = %L', (SELECT couns FROM t), (SELECT coord FROM t)))
  AND pg_temp.fails(format('UPDATE public.analysis_passes SET ended_at = NULL, ended_reason = NULL WHERE access_hash = %L', pg_temp.h('A-ad1')))
  AND pg_temp.fails(format('UPDATE public.analysis_passes SET access_expires_at = now() + interval ''1 year'' WHERE access_hash = %L', pg_temp.h('A-ad1')));
SELECT 'a running pass cannot be moved to another person; a code cannot be used again or rewritten',
  pg_temp.fails(format('UPDATE public.analysis_passes SET profile_id = %L WHERE access_hash = %L', (SELECT couns FROM t), pg_temp.h('A-ad2')))
  AND pg_temp.fails(format('UPDATE public.analysis_codes SET used_at = NULL, pass_id = NULL WHERE code_hash = %L', pg_temp.h('C-ad2')))
  AND pg_temp.fails(format('UPDATE public.analysis_codes SET expires_at = now() + interval ''1 day'' WHERE code_hash = %L', pg_temp.h('C-old')))
  AND pg_temp.fails(format('UPDATE public.analysis_codes SET profile_id = %L WHERE code_hash = %L', (SELECT admin FROM t), pg_temp.h('C-old')));
SELECT 'a pass cannot be saved as anything but a fingerprint',
  pg_temp.fails(format('INSERT INTO public.analysis_passes (profile_id, app_name, client_id, resource, access_hash, access_expires_at, refresh_hash, refresh_expires_at) VALUES (%L, ''Claude'', ''c'', ''r'', ''mfba_the-pass-itself'', now(), %L, now())', (SELECT admin FROM t), pg_temp.h('R-z')));

-- What the server sees: the numbers the logins below must get.
CREATE TEMP TABLE e ON COMMIT DROP AS
SELECT (SELECT count(*) FROM public.analysis_passes) AS passes,
       (SELECT count(*) FROM public.analysis_passes WHERE profile_id = (SELECT analyst FROM t)) AS analyst_passes,
       (SELECT count(*) FROM public.analysis_passes WHERE profile_id = (SELECT coord FROM t)) AS coord_passes,
       (SELECT count(*) FROM public.analysis_passes WHERE profile_id = (SELECT admin FROM t) AND ended_at IS NULL) AS admin_live,
       (SELECT count(*) FROM public.analysis_access) AS access_rows,
       (SELECT count(*) FROM public.analysis_access WHERE profile_id = (SELECT coord FROM t)) AS coord_access_rows,
       (SELECT count(*) FROM public.clients) AS clients,
       (SELECT count(*) FROM public.purchases) AS purchases;
GRANT SELECT ON t, e TO authenticated, anon;
SELECT 'staging has client and purchase rows to hide, and this test made passes and access rows',
  (SELECT clients > 0 AND purchases > 0 AND passes > 0 AND analyst_passes = 4 AND coord_passes >= 6 AND coord_access_rows >= 3 FROM e);

-- 7. As the analyst --------------------------------------------------------------------------------------------------------
SELECT 'as the analyst', set_config('request.jwt.claims', json_build_object('sub', (SELECT analyst_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT 'the analyst may use the connector and sees only their own connections, never a fingerprint',
  public.analysis_my_access()
  AND (SELECT count(*) = (SELECT analyst_passes FROM e) AND bool_and(person_id = (SELECT analyst FROM t) AND person_role = 'analyst' AND app_name = 'Claude')
       FROM public.analysis_connections())
  AND (SELECT bool_and(to_jsonb(x)::text !~ '[0-9a-f]{64}') FROM public.analysis_connections() x)
  AND (SELECT count(*) FILTER (WHERE live) = 0 AND count(*) FILTER (WHERE ended_reason = 'no_access') = 2
              AND count(*) FILTER (WHERE ended_reason = 'disconnected') = 2
       FROM public.analysis_connections());
SELECT 'the analyst reads NO client, assessment, answer, result, client detail, alert, conclusion or questionnaire version',
  (SELECT count(*) = 0 FROM public.clients) AND (SELECT count(*) = 0 FROM public.attempts)
  AND (SELECT count(*) = 0 FROM public.attempt_answers) AND (SELECT count(*) = 0 FROM public.attempt_results)
  AND (SELECT count(*) = 0 FROM public.attempt_details) AND (SELECT count(*) = 0 FROM public.attempt_alerts)
  AND (SELECT count(*) = 0 FROM public.attempt_conclusions) AND (SELECT count(*) = 0 FROM public.questionnaire_versions);
SELECT 'the analyst reads NO purchase, payment, call, call history, package payment, session, session note or booking row',
  (SELECT count(*) = 0 FROM public.purchases) AND (SELECT count(*) = 0 FROM public.payments)
  AND (SELECT count(*) = 0 FROM public.calls) AND (SELECT count(*) = 0 FROM public.call_logs)
  AND (SELECT count(*) = 0 FROM public.package_payments) AND (SELECT count(*) = 0 FROM public.package_sessions)
  AND (SELECT count(*) = 0 FROM public.session_notes) AND (SELECT count(*) = 0 FROM public.presentation_bookings)
  AND (SELECT count(*) = 0 FROM public.age_stops) AND (SELECT count(*) = 0 FROM public.availability_changes);
SELECT 'the analyst reads only their own profile, and has no Team follow-ups, CRM page, My sessions or CRM tasks',
  (SELECT count(*) = 1 AND bool_and(role = 'analyst') FROM public.profiles)
  AND (SELECT count(*) = 0 FROM public.pc_tasks()) AND (SELECT count(*) = 0 FROM public.crm_packages())
  AND (SELECT count(*) = 0 FROM public.crm_tasks()) AND (SELECT count(*) = 0 FROM public.my_sessions());
SELECT 'the analyst cannot add a client',
  pg_temp.fails($$INSERT INTO public.clients (phone, full_name, gender, age, marital_status) VALUES ('+919999900949', 'Nope', 'Female', 30, 'Single')$$);
SELECT 'a signed-in login cannot read or write codes and passes, and sees no one else''s access row',
  pg_temp.fails('SELECT count(*) FROM public.analysis_passes') AND pg_temp.fails('SELECT count(*) FROM public.analysis_codes')
  AND pg_temp.fails('UPDATE public.analysis_passes SET ended_at = NULL') AND pg_temp.fails('DELETE FROM public.analysis_codes')
  AND (SELECT count(*) = 0 FROM public.analysis_access)
  AND pg_temp.fails(format('INSERT INTO public.analysis_access (profile_id) VALUES (%L)', (SELECT analyst FROM t)));
SELECT 'a signed-in login cannot call the server''s functions (give access, make or check a pass)',
  pg_temp.fails(format('SELECT public.analysis_access_set(%L, true, %L)', (SELECT couns FROM t), (SELECT admin FROM t)))
  AND pg_temp.fails(format('SELECT public.analysis_may_use(%L)', (SELECT admin FROM t)))
  AND pg_temp.fails(format('SELECT public.analysis_code_add(%L, %L, ''Claude'', ''c'', ''r'', %L, ''x'')', (SELECT admin FROM t), repeat('0', 64), repeat('a', 43)))
  AND pg_temp.fails(format('SELECT public.analysis_code_redeem(%L, %L, NULL, NULL, NULL, %L, %L)', repeat('0', 64), repeat('a', 43), repeat('1', 64), repeat('2', 64)))
  AND pg_temp.fails(format('SELECT public.analysis_pass_renew(%L, NULL, NULL, %L, %L)', repeat('0', 64), repeat('1', 64), repeat('2', 64)))
  AND pg_temp.fails(format('SELECT * FROM public.analysis_pass_check(%L)', repeat('0', 64)))
  AND pg_temp.fails(format('SELECT public.analysis_pass_end(%L, %L)', '5eed0000-0000-4000-8000-0000000e0c99', (SELECT admin FROM t)));

-- 8. Everyone else ---------------------------------------------------------------------------------------------------------
SELECT 'as the coordinator (Analysis access off just now)', set_config('request.jwt.claims', json_build_object('sub', (SELECT coord_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a coordinator without access is told so, still sees their own ended connections and access rows, and still reads clients',
  NOT public.analysis_my_access()
  AND (SELECT count(*) = (SELECT coord_passes FROM e) AND bool_and(person_id = (SELECT coord FROM t) AND NOT live) FROM public.analysis_connections())
  AND (SELECT count(*) = (SELECT coord_access_rows FROM e) AND bool_and(profile_id = (SELECT coord FROM t)) FROM public.analysis_access)
  AND (SELECT count(*) > 0 FROM public.clients);
SELECT 'as the counsellor', set_config('request.jwt.claims', json_build_object('sub', (SELECT couns_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a counsellor without access: no access, no connections, no access rows',
  NOT public.analysis_my_access() AND (SELECT count(*) = 0 FROM public.analysis_connections()) AND (SELECT count(*) = 0 FROM public.analysis_access);
SELECT 'as someone who is not staff (a client login)', set_config('request.jwt.claims', json_build_object('sub', '5eed0000-0000-4000-8000-0000000e0d99', 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a signed-in client: no access, no connections, no access rows',
  NOT public.analysis_my_access() AND (SELECT count(*) = 0 FROM public.analysis_connections()) AND (SELECT count(*) = 0 FROM public.analysis_access);
SELECT 'as super admin', set_config('request.jwt.claims', json_build_object('sub', (SELECT admin_auth FROM t), 'role', 'authenticated')::text, true) IS NOT NULL;
SELECT 'a super admin may use it, sees everyone''s connections and every access row, and still reads clients',
  public.analysis_my_access()
  AND (SELECT count(*) = least((SELECT passes FROM e), 300) FROM public.analysis_connections())
  AND (SELECT count(*) FILTER (WHERE live AND person_id = (SELECT admin FROM t)) = (SELECT admin_live FROM e) FROM public.analysis_connections())
  AND (SELECT count(*) = (SELECT access_rows FROM e) FROM public.analysis_access)
  AND (SELECT count(*) = (SELECT clients FROM e) FROM public.clients);
RESET ROLE;
SELECT 'as a visitor who is not signed in', set_config('request.jwt.claims', '', true) IS NOT NULL;
SET LOCAL ROLE anon;
SELECT 'a visitor reads nothing and calls nothing',
  pg_temp.fails('SELECT count(*) FROM public.analysis_access') AND pg_temp.fails('SELECT count(*) FROM public.analysis_passes')
  AND pg_temp.fails('SELECT count(*) FROM public.analysis_codes') AND pg_temp.fails('SELECT public.analysis_my_access()')
  AND pg_temp.fails('SELECT count(*) FROM public.analysis_connections()')
  AND pg_temp.fails(format('SELECT * FROM public.analysis_pass_check(%L)', repeat('0', 64)));
RESET ROLE;

ROLLBACK;
