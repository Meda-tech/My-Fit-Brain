-- Read-only mode for the team (owner, 2026-12-05). Run after 20261204000000_presentation_reschedule.sql.
--
-- REMOVES NOTHING. Two new tables and one new function. No existing table, rule or function is changed.
--
-- In plain words:
--   1. Admin -> Settings has one switch, "Read-only mode" (super admins only). While it is on, coordinators, CRM,
--      counsellors and the process coordinator can open and read every page as always, but they cannot add or change
--      anything; every admin page shows a banner saying the data is being updated. Super admins can still make changes.
--      Used while the team's sheet data is being entered into the system.
--   2. The admin app enforces it on every save (server side). The client app, payments (Razorpay and the webhook) and
--      the automatic steps (calls made or closed by the system) keep running as always.
--   3. read_only_mode = one row: on or off, since when, who switched it. read_only_mode_log = every switch (on / off,
--      who, when); never changed or removed.
--   4. Every active staff member may read the switch (to see the banner); only read_only_set() changes it, called by
--      the server for a super admin.
--
-- Checks: docs/tasks/47-read-only-mode-verify.sql

BEGIN;

CREATE TABLE public.read_only_mode (
  id               boolean PRIMARY KEY DEFAULT true CHECK (id),
  is_on            boolean NOT NULL DEFAULT false,
  changed_at       timestamptz,
  changed_by       uuid REFERENCES public.profiles(id),
  changed_by_name  text
);
COMMENT ON TABLE public.read_only_mode IS 'One row. On: the team (everyone but super admins) can read the admin but not add or change anything. Changed only by read_only_set().';
INSERT INTO public.read_only_mode (id, is_on) VALUES (true, false);

CREATE TABLE public.read_only_mode_log (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  is_on            boolean NOT NULL,
  changed_at       timestamptz NOT NULL DEFAULT now(),
  changed_by       uuid REFERENCES public.profiles(id),
  changed_by_name  text
);
COMMENT ON TABLE public.read_only_mode_log IS 'Every switch of read-only mode: on or off, who, when. Never changed or removed.';

CREATE OR REPLACE FUNCTION public.read_only_mode_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_TABLE_NAME = 'read_only_mode' THEN
    RAISE EXCEPTION 'The read-only switch is never removed.';
  END IF;
  RAISE EXCEPTION 'The read-only history is never changed or removed.';
END;
$$;
CREATE TRIGGER read_only_mode_keep BEFORE DELETE ON public.read_only_mode
  FOR EACH ROW EXECUTE FUNCTION public.read_only_mode_keep_trigger();
CREATE TRIGGER read_only_mode_log_keep BEFORE UPDATE OR DELETE ON public.read_only_mode_log
  FOR EACH ROW EXECUTE FUNCTION public.read_only_mode_keep_trigger();

-- Every active staff member reads the switch (the banner); super admins read the history. No write rules.
ALTER TABLE public.read_only_mode ENABLE ROW LEVEL SECURITY;
CREATE POLICY read_only_mode_select ON public.read_only_mode FOR SELECT TO authenticated
  USING (public.is_active_staff());
ALTER TABLE public.read_only_mode_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY read_only_mode_log_select ON public.read_only_mode_log FOR SELECT TO authenticated
  USING (public.is_super_admin());

-- Switch it on or off: an active super admin only. Switching to the state it already has changes nothing.
CREATE OR REPLACE FUNCTION public.read_only_set(p_on boolean, p_by uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name text;
BEGIN
  SELECT full_name INTO v_name FROM public.profiles WHERE id = p_by AND role = 'super_admin' AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only super admins can switch read-only mode.';
  END IF;
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'Choose on or off.';
  END IF;
  IF (SELECT is_on FROM public.read_only_mode WHERE id) = p_on THEN
    RETURN;
  END IF;
  UPDATE public.read_only_mode SET is_on = p_on, changed_at = now(), changed_by = p_by, changed_by_name = v_name WHERE id;
  INSERT INTO public.read_only_mode_log (is_on, changed_by, changed_by_name) VALUES (p_on, p_by, v_name);
END;
$$;

REVOKE ALL ON FUNCTION public.read_only_mode_keep_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.read_only_set(boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_only_set(boolean, uuid) TO service_role;

COMMIT;
