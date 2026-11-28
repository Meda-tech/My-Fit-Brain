-- STAGING ONLY, one time (2026-11-28). The five fake clients of staging-crm-sessions-setup.sql were first made with the
-- phone numbers +91 99999 00081 … 00085, which older behaviour tests also use inside their own (rolled-back) runs, so
-- those tests stopped with "duplicate key". This gives the five fake clients new numbers: +91 99999 00801 … 00805.
-- Only rows of those five fake clients change (their fake phone number, in every table that keeps it). Nothing is
-- deleted. Running it again changes nothing. NEVER run this on production (it stops there).
-- Run: powershell -File supabase/staging-migrate.ps1 -Run supabase/staging/staging-crm-sessions-renumber.sql

\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE email = 'superadmin@example.com') THEN
    RAISE EXCEPTION 'Not the staging database. Stopping.';
  END IF;
END $$;

-- The rules that keep a purchase's phone fixed are for real data; these are fake rows, changed in one transaction.
SET LOCAL session_replication_role = replica;

DO $$
DECLARE
  n int;
  r record;
  v_old text;
  v_new text;
  v_rows bigint;
BEGIN
  FOR n IN 1..5 LOOP
    v_old := '+91999990008' || n;
    v_new := '+91999990080' || n;
    -- Only when this number still belongs to the fake client made by the setup file.
    IF EXISTS (SELECT 1 FROM public.clients WHERE id = ('5eed0000-0000-4000-8000-00000008c00' || n)::uuid AND phone = v_old) THEN
      FOR r IN
        SELECT c.table_name FROM information_schema.columns c
        JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
        WHERE c.table_schema = 'public' AND c.column_name = 'phone'
        ORDER BY c.table_name
      LOOP
        EXECUTE format('UPDATE public.%I SET phone = %L WHERE phone = %L', r.table_name, v_new, v_old);
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows > 0 THEN
          RAISE WARNING '% → %: % row(s) in %', v_old, v_new, v_rows, r.table_name;
        END IF;
      END LOOP;
    END IF;
  END LOOP;
END $$;

COMMIT;

SELECT c.full_name, c.phone, (SELECT count(*) FROM public.purchases p WHERE p.phone = c.phone) AS purchases,
       (SELECT count(*) FROM public.package_payments p WHERE p.phone = c.phone) AS package_payments
FROM public.clients c WHERE c.id::text LIKE '5eed0000-0000-4000-8000-00000008c00_' ORDER BY c.phone;
SELECT 'no row keeps an old number',
  NOT EXISTS (SELECT 1 FROM public.clients WHERE phone LIKE '+91999990008_')
  AND NOT EXISTS (SELECT 1 FROM public.purchases WHERE phone LIKE '+91999990008_')
  AND NOT EXISTS (SELECT 1 FROM public.payments WHERE phone LIKE '+91999990008_');
