-- Custom payment plan per client package (owner, 2026-12-05). Run after 20261205000000_read_only_mode.sql.
--
-- REMOVES NOTHING. No allowed-values list is touched. New table package_plans, new functions; six existing functions
-- get a new body that is the same as before except for ONE thing: where they read the payment plan from Settings,
-- they now read this client's own plan first (package_balance, package_settle, package_session_blocked,
-- crm_calls_sync, crm_tasks, crm_packages). With no custom plan every one of them answers exactly as before.
--
-- In plain words:
--   1. Every package follows the standard plan from Settings (start ₹10,000; paid in total before a session:
--      ₹10,000 / 1, ₹15,000 / 2, ₹25,000 / 3, ₹31,500 / 4) unless a super admin makes a CUSTOM PAYMENT PLAN for that
--      client's package: a list of instalments, each "pay ₹X before Session N", any sessions, any number of
--      instalments (half before Session 1 and half before Session 5; three parts; one per session; …).
--   2. Only instalments: the package price, the advance and the number of sessions never change. The instalments
--      must add up to exactly the package amount, the first one is paid before Session 1 (it is the amount that
--      starts the sessions and hands the package over to CRM), and the sessions go up.
--   3. Who: super admins only, from the moment the report presentation is done, before or after the handover to CRM,
--      until the package is paid in full. A reason is required (3 to 300 characters).
--   4. A plan is never changed or removed: a new plan replaces it, and "back to the standard plan" ends it; every
--      version stays with who, when and why.
--   5. What follows the plan at once: the amount that starts the package (a package already paid up to it starts
--      when the plan is saved), "₹X more needed to start sessions", which session is locked and for how much, the
--      CRM's Session booking / Instalment call and its "₹X needed for Session N", the next payment on the CRM
--      dashboard. Sessions already booked or done stay as they are. The client app is not changed.
--   6. Who reads a plan: whoever sees the assessment purchase (super admins, the client's coordinator) and the
--      client's CRM. Nobody else.
--
-- Checks: docs/tasks/48-package-plans-verify.sql
-- Behaviour test (staging, rolled back): supabase/staging/staging-test-package-plans.sql

BEGIN;

-- 1. The plans ---------------------------------------------------------------------------------------------------

CREATE TABLE public.package_plans (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id      uuid NOT NULL REFERENCES public.purchases(id),      -- the assessment purchase the package is for
  instalments      jsonb NOT NULL,                                     -- as typed: [{"session": 1, "amount_paise": 1575000}, …]
  milestones       jsonb NOT NULL,                                     -- paid in total before a session: [{"session": 1, "paid_paise": 1575000}, …]
  start_paise      integer NOT NULL CHECK (start_paise > 0),           -- the first instalment: paid in total to start the sessions
  total_paise      integer NOT NULL CHECK (total_paise >= start_paise),-- the package amount the instalments add up to
  reason           text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 300),
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid REFERENCES public.profiles(id),
  created_by_name  text,
  -- Ended: replaced by a newer plan, or the client went back to the standard plan. Empty = the plan in use.
  ended_at         timestamptz,
  ended_by         uuid REFERENCES public.profiles(id),
  ended_by_name    text,
  ended_reason     text
);
COMMENT ON TABLE public.package_plans IS 'Custom payment plan of one client package (by its assessment purchase): instalments "pay X before Session N". One plan in use per purchase (ended_at empty); a new plan or "back to standard" ends it. Never changed or removed. No plan = the standard plan from Settings.';
CREATE UNIQUE INDEX package_plans_current_uniq ON public.package_plans (purchase_id) WHERE ended_at IS NULL;
CREATE INDEX package_plans_purchase_idx ON public.package_plans (purchase_id, created_at);

CREATE OR REPLACE FUNCTION public.package_plans_keep_trigger()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payment plans are never removed.';
  END IF;
  -- The only change ever: a plan in use is ended, once.
  IF OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL
     OR (NEW.id, NEW.purchase_id, NEW.instalments, NEW.milestones, NEW.start_paise, NEW.total_paise, NEW.reason,
         NEW.created_at, NEW.created_by, NEW.created_by_name)
        IS DISTINCT FROM
        (OLD.id, OLD.purchase_id, OLD.instalments, OLD.milestones, OLD.start_paise, OLD.total_paise, OLD.reason,
         OLD.created_at, OLD.created_by, OLD.created_by_name) THEN
    RAISE EXCEPTION 'A payment plan is never changed: a new plan replaces it.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER package_plans_keep BEFORE UPDATE OR DELETE ON public.package_plans
  FOR EACH ROW EXECUTE FUNCTION public.package_plans_keep_trigger();

-- The assessment purchases behind the signed-in CRM's own packages (for the read rule below).
CREATE OR REPLACE FUNCTION public.crm_plan_purchase_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT k.parent_purchase_id
  FROM public.purchases k
  JOIN public.profiles p ON p.id = k.crm_id
  WHERE p.auth_user_id = (SELECT auth.uid()) AND p.role = 'crm' AND p.is_active AND k.kind = 'package'
    AND k.parent_purchase_id IS NOT NULL;
$$;

-- Whoever sees the assessment purchase sees its plans (super admins all, a coordinator their clients); a CRM those of
-- their own clients' packages. No write rule: plans are written only by the functions below.
ALTER TABLE public.package_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY package_plans_select ON public.package_plans FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.purchases p WHERE p.id = package_plans.purchase_id));
CREATE POLICY package_plans_select_crm ON public.package_plans FOR SELECT TO authenticated
  USING (purchase_id IN (SELECT public.crm_plan_purchase_ids()));

-- 2. The plan a package follows ----------------------------------------------------------------------------------

-- The milestones (paid in total before a session) of a purchase: its custom plan, else Settings. p_purchase may be
-- the assessment purchase or its Package purchase.
CREATE OR REPLACE FUNCTION public.package_plan_milestones(p_purchase uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT pl.milestones FROM public.package_plans pl
     WHERE pl.ended_at IS NULL
       AND pl.purchase_id = coalesce((SELECT x.parent_purchase_id FROM public.purchases x WHERE x.id = p_purchase AND x.kind = 'package'),
                                     p_purchase)),
    (SELECT k.milestones FROM public.packages k WHERE k.is_active),
    '[]'::jsonb);
$$;

-- Paid in total needed before a session, by this purchase's plan. The same rule as package_session_required(session,
-- total): the milestone of that session, or of the nearest earlier one; a session after the last milestone needs the
-- full package amount.
CREATE OR REPLACE FUNCTION public.package_session_required(p_session integer, p_total integer, p_purchase uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH m AS (
    SELECT (e->>'session')::integer AS session, least((e->>'paid_paise')::integer, p_total) AS paid_paise
    FROM jsonb_array_elements(public.package_plan_milestones(p_purchase)) e
  )
  SELECT CASE WHEN p_session > coalesce((SELECT max(m.session) FROM m), 0) THEN p_total
              ELSE coalesce((SELECT max(m.paid_paise) FROM m WHERE m.session <= p_session), 0) END;
$$;

-- The next milestone for an amount paid in total, by this purchase's plan (the same rule as
-- package_next_milestone(paid, total)).
CREATE OR REPLACE FUNCTION public.package_next_milestone(p_paid integer, p_total integer, p_purchase uuid)
RETURNS TABLE (session integer, paid_paise integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH m AS (
    SELECT (e->>'session')::integer AS session, least((e->>'paid_paise')::integer, p_total) AS paid_paise
    FROM jsonb_array_elements(public.package_plan_milestones(p_purchase)) e
  ), nxt AS (
    SELECT m.session, m.paid_paise FROM m WHERE m.paid_paise > p_paid ORDER BY m.paid_paise, m.session LIMIT 1
  )
  SELECT session, paid_paise FROM nxt
  UNION ALL
  SELECT NULL::integer, p_total WHERE p_paid < p_total AND NOT EXISTS (SELECT 1 FROM nxt);
$$;

-- 3. The six functions that read the plan (same as before, plus the client's own plan) ---------------------------

-- Same as 20261124000000: the start amount is the custom plan's when there is one (the first payment minimum is
-- never more than the start amount).
CREATE OR REPLACE FUNCTION public.package_balance(p_purchase uuid)
RETURNS TABLE (package_id uuid, name text, sessions integer, frequency text, price_paise integer, advance_paise integer,
               total_paise integer, paid_paise integer, remaining_paise integer, first_min_paise integer, start_paise integer,
               started boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH pu AS (
    SELECT p.id, p.amount_paise FROM public.purchases p
    WHERE p.id = p_purchase AND p.kind = 'assessment' AND p.status = 'paid'
      AND EXISTS (SELECT 1 FROM public.presentation_bookings b WHERE b.purchase_id = p.id AND b.status = 'booked' AND b.done_at IS NOT NULL)
  ), first_pay AS (
    SELECT pp.package_id, pp.package_name, pp.sessions, pp.frequency, pp.price_paise, pp.advance_paise
    FROM public.package_payments pp
    WHERE pp.purchase_id = p_purchase AND pp.status = 'paid' AND pp.refund_status IS NULL AND pp.counted_at IS NOT NULL
    ORDER BY pp.counted_at, pp.created_at, pp.id LIMIT 1
  ), terms AS (
    SELECT f.package_id, f.package_name AS name, f.sessions, f.frequency, f.price_paise, f.advance_paise FROM first_pay f
    UNION ALL
    SELECT k.id, k.name, k.sessions, k.frequency, k.price_paise, pu.amount_paise
    FROM public.packages k CROSS JOIN pu
    WHERE k.is_active AND k.price_paise - pu.amount_paise > 0 AND NOT EXISTS (SELECT 1 FROM first_pay)
  ), paid AS (
    SELECT coalesce(sum(pp.amount_paise), 0)::integer AS paise FROM public.package_payments pp
    WHERE pp.purchase_id = p_purchase AND pp.status = 'paid' AND pp.refund_status IS NULL AND pp.counted_at IS NOT NULL
  ), s AS (
    SELECT (SELECT k.first_min_paise FROM public.packages k WHERE k.is_active) AS first_min,
           coalesce((SELECT pl.start_paise FROM public.package_plans pl WHERE pl.purchase_id = p_purchase AND pl.ended_at IS NULL),
                    (SELECT k.start_paise FROM public.packages k WHERE k.is_active)) AS start
  )
  SELECT t.package_id, t.name, t.sessions, t.frequency, t.price_paise, t.advance_paise,
         t.price_paise - t.advance_paise, paid.paise, t.price_paise - t.advance_paise - paid.paise,
         least(coalesce(s.first_min, 1), coalesce(s.start, t.price_paise - t.advance_paise), t.price_paise - t.advance_paise),
         least(coalesce(s.start, t.price_paise - t.advance_paise), t.price_paise - t.advance_paise),
         EXISTS (SELECT 1 FROM public.purchases x WHERE x.parent_purchase_id = p_purchase AND x.kind = 'package' AND x.status = 'paid')
  FROM pu CROSS JOIN terms t CROSS JOIN paid CROSS JOIN s;
$$;

-- Same as 20261125000000: the start amount is the custom plan's when there is one.
CREATE OR REPLACE FUNCTION public.package_settle(p_payment uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  pp public.package_payments;
  pu public.purchases;
  c public.calls;
  pc public.calls;
  v_total integer;
  v_paid integer;
  v_start integer;
  v_pkg uuid;
  v_due timestamptz;
  v_new uuid;
BEGIN
  SELECT * INTO pp FROM public.package_payments WHERE id = p_payment FOR UPDATE;
  IF NOT FOUND OR pp.status <> 'paid' THEN
    RAISE EXCEPTION 'This package payment is not paid.';
  END IF;
  IF pp.refund_status IS NOT NULL THEN
    RETURN 'duplicate';
  END IF;
  IF pp.counted_at IS NOT NULL THEN
    RETURN 'paid';
  END IF;
  -- One at a time per assessment purchase.
  SELECT * INTO pu FROM public.purchases WHERE id = pp.purchase_id FOR UPDATE;

  -- The package amount is fixed by the first payment that counted; this payment's own copy when it is the first.
  SELECT x.price_paise - x.advance_paise INTO v_total FROM public.package_payments x
  WHERE x.purchase_id = pu.id AND x.status = 'paid' AND x.refund_status IS NULL AND x.counted_at IS NOT NULL
  ORDER BY x.counted_at, x.created_at, x.id LIMIT 1;
  v_total := coalesce(v_total, pp.price_paise - pp.advance_paise);
  SELECT coalesce(sum(x.amount_paise), 0) INTO v_paid FROM public.package_payments x
  WHERE x.purchase_id = pu.id AND x.status = 'paid' AND x.refund_status IS NULL AND x.counted_at IS NOT NULL;
  SELECT id INTO v_pkg FROM public.purchases WHERE parent_purchase_id = pu.id AND kind = 'package' AND status = 'paid';
  SELECT * INTO c FROM public.calls WHERE purchase_id = pu.id AND kind = 'package' FOR UPDATE;

  IF v_paid + pp.amount_paise > v_total THEN
    -- More than the remaining balance: it counts for nothing and is kept apart for a refund.
    UPDATE public.package_payments SET refund_status = 'needed', after_handover = (v_pkg IS NOT NULL) WHERE id = pp.id;
    IF c.id IS NOT NULL AND v_pkg IS NULL THEN
      INSERT INTO public.call_logs (call_id, entry, event, note)
      VALUES (c.id, 'event', 'package_refund_needed',
              public.rupees_text(pp.amount_paise) || ' · more than the remaining ' || public.rupees_text(v_total - v_paid));
    END IF;
    RETURN 'duplicate';
  END IF;

  v_paid := v_paid + pp.amount_paise;
  UPDATE public.package_payments
  SET counted_at = clock_timestamp(), after_handover = (v_pkg IS NOT NULL), package_purchase_id = v_pkg
  WHERE id = pp.id;

  IF v_pkg IS NOT NULL THEN
    -- Already with CRM: the payment belongs to the package. Nothing changes for the coordinator.
    RETURN 'paid';
  END IF;

  v_start := least(coalesce((SELECT pl.start_paise FROM public.package_plans pl WHERE pl.purchase_id = pu.id AND pl.ended_at IS NULL),
                            (SELECT start_paise FROM public.packages WHERE is_active), v_total), v_total);
  IF v_paid >= v_start THEN
    PERFORM public.package_start_if_due(pu.id, pp.paid_at, pp.recorded_by, pp.recorded_by_name);
    RETURN 'paid';
  END IF;

  -- A part payment below the start amount: the Package call is done ("Part payment received") ...
  IF c.id IS NOT NULL THEN
    INSERT INTO public.call_logs (call_id, entry, event, note, by_profile_id, by_name)
    VALUES (c.id, 'event', 'package_part_paid',
            public.rupees_text(pp.amount_paise) || ' · paid ' || public.rupees_text(v_paid) || ' of ' || public.rupees_text(v_start) || ' to start',
            pp.recorded_by, pp.recorded_by_name);
    IF c.status = 'open' OR c.outcome IN ('done', 'not_interested') THEN
      UPDATE public.calls SET status = 'closed', outcome = 'part_paid', closed_at = now() WHERE id = c.id;
    END IF;
  END IF;

  -- ... and the Pending payment call starts, due at the follow-up booked with the client.
  v_due := coalesce(pp.follow_up_at, public.add_working_hours(now(), 2));
  INSERT INTO public.calls (purchase_id, kind, created_at, due_at)
  VALUES (pu.id, 'pending_payment', now(), v_due)
  ON CONFLICT (purchase_id, kind) DO NOTHING
  RETURNING id INTO v_new;
  IF v_new IS NOT NULL THEN
    INSERT INTO public.call_logs (call_id, entry, event, note, by_profile_id, by_name)
    VALUES (v_new, 'event', 'created',
            'Paid ' || public.rupees_text(v_paid) || ' of ' || public.rupees_text(v_start) || ' · ' || public.rupees_text(v_start - v_paid) || ' pending',
            pp.recorded_by, pp.recorded_by_name);
  ELSE
    SELECT * INTO pc FROM public.calls WHERE purchase_id = pu.id AND kind = 'pending_payment' FOR UPDATE;
    IF pc.status = 'closed' THEN
      UPDATE public.calls SET status = 'open', outcome = NULL, closed_at = NULL, due_at = v_due WHERE id = pc.id;
      INSERT INTO public.call_logs (call_id, entry, event) VALUES (pc.id, 'event', 'reopened');
    ELSIF pp.follow_up_at IS NOT NULL THEN
      UPDATE public.calls SET due_at = v_due WHERE id = pc.id;
    END IF;
  END IF;
  PERFORM public.purchase_refresh(pu.id);
  RETURN 'paid';
END;
$$;

-- Same as 20261128000000: the payment needed follows this package's plan.
CREATE OR REPLACE FUNCTION public.package_session_blocked(p_package uuid, OUT session_no integer, OUT sessions integer,
                                                          OUT reason text, OUT needed_paise integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_open integer;
  v_total integer := (SELECT amount_paise FROM public.purchases WHERE id = p_package);
BEGIN
  sessions := public.package_sessions_total(p_package);
  session_no := (SELECT count(*) FROM public.package_sessions WHERE package_purchase_id = p_package) + 1;
  SELECT s.session_no INTO v_open FROM public.package_sessions s
  WHERE s.package_purchase_id = p_package AND s.status <> 'done' ORDER BY s.session_no LIMIT 1;
  IF v_open IS NOT NULL THEN
    reason := 'Session ' || v_open || ' must be marked done first.';
  ELSIF session_no > sessions THEN
    reason := 'All ' || sessions || ' sessions are completed.';
  ELSE
    needed_paise := public.package_session_required(session_no, v_total, p_package) - public.package_paid_paise(p_package);
    IF needed_paise > 0 THEN
      reason := public.rupees_text(needed_paise) || ' needed to unlock Session ' || session_no || '.';
    ELSE
      needed_paise := NULL;
    END IF;
  END IF;
END;
$$;

-- Same as 20261203000000: Session booking or Instalment call by this package's plan.
CREATE OR REPLACE FUNCTION public.crm_calls_sync(p_package uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  k public.purchases;
  s public.package_sessions;
  last public.package_sessions;
  v_total integer;
  v_next integer;
  v_needed integer;
  v_label text;
  v_id uuid;
BEGIN
  SELECT * INTO k FROM public.purchases WHERE id = p_package AND kind = 'package' AND status = 'paid';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_total := public.package_sessions_total(k.id);

  -- Welcome call: from the start of the package until Session 1 is booked.
  IF NOT EXISTS (SELECT 1 FROM public.package_sessions WHERE package_purchase_id = k.id) THEN
    v_id := NULL;
    INSERT INTO public.calls (purchase_id, kind, session_no, created_at, due_at)
    VALUES (k.id, 'welcome', 1, now(), public.add_working_hours(now(), 2))
    ON CONFLICT (purchase_id, kind) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NOT NULL THEN
      INSERT INTO public.call_logs (call_id, entry, event, note) VALUES (v_id, 'event', 'created', 'Package started');
    END IF;
  END IF;

  FOR s IN SELECT * FROM public.package_sessions WHERE package_purchase_id = k.id ORDER BY session_no LOOP
    v_label := 'Session ' || s.session_no || ' booked: ' || coalesce((SELECT full_name FROM public.profiles WHERE id = s.counsellor_id), 'Counsellor')
               || ', ' || public.presentation_label(s.on_date, s.start_time);
    -- The call that asked for this booking closes.
    IF s.session_no = 1 THEN
      PERFORM public.crm_call_close(k.id, 'welcome', 'session_booked', v_label, s.booked_by, s.booked_by_name);
    END IF;
    PERFORM public.crm_call_close(k.id, 'session_booking_' || s.session_no, 'session_booked', v_label, s.booked_by, s.booked_by_name);
    PERFORM public.crm_call_close(k.id, 'instalment_' || s.session_no, 'session_booked', v_label, s.booked_by, s.booked_by_name);
    -- Its Reminder call.
    IF s.status = 'done' THEN
      PERFORM public.crm_call_close(k.id, 'reminder_' || s.session_no, 'session_done', 'Session ' || s.session_no || ' done', s.done_by, s.done_by_name);
    ELSIF NOT EXISTS (SELECT 1 FROM public.calls WHERE purchase_id = k.id AND kind = 'reminder_' || s.session_no) THEN
      PERFORM public.crm_reminder_set(s.id);
    END IF;
  END LOOP;

  -- After a session is done: the call for the next session, by the payment milestones at this moment.
  SELECT * INTO last FROM public.package_sessions WHERE package_purchase_id = k.id ORDER BY session_no DESC LIMIT 1;
  IF last.id IS NOT NULL AND last.status = 'done' AND last.session_no < v_total THEN
    v_next := last.session_no + 1;
    IF NOT EXISTS (SELECT 1 FROM public.calls WHERE purchase_id = k.id AND kind IN ('session_booking_' || v_next, 'instalment_' || v_next)) THEN
      v_needed := greatest(public.package_session_required(v_next, k.amount_paise, k.id) - public.package_paid_paise(k.id), 0);
      v_id := NULL;
      INSERT INTO public.calls (purchase_id, kind, session_no, created_at, due_at)
      VALUES (k.id, CASE WHEN v_needed > 0 THEN 'instalment_' ELSE 'session_booking_' END || v_next, v_next, now(), public.add_working_hours(now(), 2))
      ON CONFLICT (purchase_id, kind) DO NOTHING
      RETURNING id INTO v_id;
      IF v_id IS NOT NULL THEN
        INSERT INTO public.call_logs (call_id, entry, event, note)
        VALUES (v_id, 'event', 'created',
                CASE WHEN v_needed > 0 THEN public.rupees_text(v_needed) || ' needed for Session ' || v_next
                     ELSE 'Session ' || v_next || ' is already paid' END);
      END IF;
    END IF;
  END IF;
END;
$$;

-- Same as 20261203000000: "needed for Session N" by this package's plan.
CREATE OR REPLACE FUNCTION public.crm_tasks()
RETURNS TABLE (call_id uuid, kind text, session_no integer, due_at timestamptz, package_id uuid, parent_purchase_id uuid,
               client_name text, phone text, crm_id uuid, crm_name text, prior_calls integer,
               paid_paise integer, total_paise integer, needed_paise integer, can_book boolean,
               session_id uuid, counsellor_name text, on_date date, start_time time, end_time time, last_done_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (
    SELECT p.id, p.role FROM public.profiles p
    WHERE p.auth_user_id = (SELECT auth.uid()) AND p.is_active AND p.role IN ('super_admin', 'crm')
    LIMIT 1
  )
  SELECT c.id, regexp_replace(c.kind, '_[0-9]+$', ''), c.session_no::integer, c.due_at, k.id, k.parent_purchase_id,
         coalesce((SELECT cl.full_name FROM public.clients cl WHERE cl.id = k.client_id),
                  (SELECT cl.full_name FROM public.clients cl WHERE right(cl.phone, 10) = right(k.phone, 10) ORDER BY cl.created_at LIMIT 1)),
         k.phone, k.crm_id, (SELECT p.full_name FROM public.profiles p WHERE p.id = k.crm_id),
         (SELECT count(*)::integer FROM public.call_logs l WHERE l.call_id = c.id AND l.entry = 'call'),
         paid.paise, k.amount_paise,
         greatest(public.package_session_required(c.session_no, k.amount_paise, k.id) - paid.paise, 0),
         c.kind NOT LIKE 'reminder\_%' AND (SELECT b.reason IS NULL FROM public.package_session_blocked(k.id) b),
         s.id, (SELECT p.full_name FROM public.profiles p WHERE p.id = s.counsellor_id), s.on_date, s.start_time, s.end_time,
         (SELECT max(d.done_at) FROM public.package_sessions d WHERE d.package_purchase_id = k.id)
  FROM public.calls c
  JOIN public.purchases k ON k.id = c.purchase_id AND k.kind = 'package'
  CROSS JOIN me
  CROSS JOIN LATERAL (SELECT public.package_paid_paise(k.id) AS paise) paid
  LEFT JOIN public.package_sessions s ON c.kind LIKE 'reminder\_%' AND s.package_purchase_id = k.id AND s.session_no = c.session_no
  WHERE c.status = 'open' AND c.created_at <= now()
    AND (c.kind = 'welcome' OR c.kind ~ '^(reminder|session_booking|instalment)_')
    AND (me.role = 'super_admin' OR k.crm_id = me.id)
  ORDER BY c.due_at, c.id;
$$;

-- Same as 20261124000000: the milestones and the next milestone are this package's plan.
CREATE OR REPLACE FUNCTION public.crm_packages()
RETURNS TABLE (id uuid, parent_purchase_id uuid, client_name text, phone text, crm_id uuid, crm_name text,
               package_name text, sessions integer, frequency text, started_at timestamptz,
               total_paise integer, paid_paise integer, remaining_paise integer,
               next_session integer, next_paid_paise integer, milestones jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (
    SELECT p.id, p.role FROM public.profiles p
    WHERE p.auth_user_id = (SELECT auth.uid()) AND p.is_active AND p.role IN ('super_admin', 'crm')
    LIMIT 1
  ), k AS (
    SELECT pu.* FROM public.purchases pu, me
    WHERE pu.kind = 'package' AND pu.status = 'paid' AND (me.role = 'super_admin' OR pu.crm_id = me.id)
  ), paid AS (
    SELECT pp.package_purchase_id AS id, sum(pp.amount_paise)::integer AS paise,
           (array_agg(pp.package_name ORDER BY pp.counted_at, pp.created_at))[1] AS package_name,
           (array_agg(pp.sessions ORDER BY pp.counted_at, pp.created_at))[1] AS sessions,
           (array_agg(pp.frequency ORDER BY pp.counted_at, pp.created_at))[1] AS frequency
    FROM public.package_payments pp
    WHERE pp.status = 'paid' AND pp.refund_status IS NULL AND pp.counted_at IS NOT NULL
      AND pp.package_purchase_id IN (SELECT k.id FROM k)
    GROUP BY pp.package_purchase_id
  )
  SELECT k.id, k.parent_purchase_id,
         coalesce((SELECT c.full_name FROM public.clients c WHERE c.id = k.client_id),
                  (SELECT c.full_name FROM public.clients c WHERE right(c.phone, 10) = right(k.phone, 10) ORDER BY c.created_at LIMIT 1)),
         k.phone, k.crm_id, (SELECT p.full_name FROM public.profiles p WHERE p.id = k.crm_id),
         paid.package_name, paid.sessions, paid.frequency, k.paid_at,
         k.amount_paise, coalesce(paid.paise, 0), greatest(k.amount_paise - coalesce(paid.paise, 0), 0),
         n.session, n.paid_paise,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('session', (e->>'session')::integer,
                                                       'paid_paise', least((e->>'paid_paise')::integer, k.amount_paise))
                                    ORDER BY (e->>'paid_paise')::integer), '[]'::jsonb)
          FROM jsonb_array_elements(public.package_plan_milestones(k.id)) e)
  FROM k
  LEFT JOIN paid ON paid.id = k.id
  LEFT JOIN LATERAL public.package_next_milestone(coalesce(paid.paise, 0), k.amount_paise, k.id) n ON true
  ORDER BY k.paid_at DESC, k.id;
$$;

-- 4. Make a custom plan, or go back to the standard plan ---------------------------------------------------------

-- p_instalments: [{"session": 1, "amount_paise": 1575000}, {"session": 5, "amount_paise": 1575000}] in session order.
CREATE OR REPLACE FUNCTION public.package_plan_save(p_purchase uuid, p_instalments jsonb, p_reason text, p_by uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  pu public.purchases;
  b record;
  e jsonb;
  v_name text;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_session integer;
  v_amount integer;
  v_last integer := 0;
  v_sum bigint := 0;
  v_start integer;
  v_instalments jsonb := '[]'::jsonb;
  v_milestones jsonb := '[]'::jsonb;
  v_id uuid;
BEGIN
  SELECT full_name INTO v_name FROM public.profiles WHERE id = p_by AND role = 'super_admin' AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only super admins can make a payment plan.';
  END IF;
  IF length(v_reason) < 3 OR length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Write the reason (3 to 300 characters).';
  END IF;
  SELECT * INTO pu FROM public.purchases WHERE id = p_purchase AND kind = 'assessment' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This purchase was not found.';
  END IF;
  SELECT * INTO b FROM public.package_balance(pu.id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A payment plan can be made after the report presentation is done.';
  END IF;
  IF b.remaining_paise <= 0 THEN
    RAISE EXCEPTION 'This package is already paid in full.';
  END IF;
  IF p_instalments IS NULL OR jsonb_typeof(p_instalments) <> 'array' OR jsonb_array_length(p_instalments) < 1 THEN
    RAISE EXCEPTION 'Add at least one instalment.';
  END IF;
  IF jsonb_array_length(p_instalments) > b.sessions THEN
    RAISE EXCEPTION 'At most one instalment per session (% sessions).', b.sessions;
  END IF;

  FOR e IN SELECT * FROM jsonb_array_elements(p_instalments) LOOP
    IF coalesce(e->>'session', '') !~ '^[0-9]{1,3}$' OR coalesce(e->>'amount_paise', '') !~ '^[0-9]{1,9}$' THEN
      RAISE EXCEPTION 'Each instalment needs a session number and an amount in whole rupees.';
    END IF;
    v_session := (e->>'session')::integer;
    v_amount := (e->>'amount_paise')::integer;
    IF v_last = 0 AND v_session <> 1 THEN
      RAISE EXCEPTION 'The first instalment is paid before Session 1.';
    END IF;
    IF v_session <= v_last OR v_session > b.sessions THEN
      RAISE EXCEPTION 'Instalment sessions must go up, from 1 to %.', b.sessions;
    END IF;
    IF v_amount <= 0 OR v_amount % 100 <> 0 THEN
      RAISE EXCEPTION 'Enter each amount in whole rupees.';
    END IF;
    v_sum := v_sum + v_amount;
    IF v_last = 0 THEN
      v_start := v_amount;
    END IF;
    v_last := v_session;
    v_instalments := v_instalments || jsonb_build_object('session', v_session, 'amount_paise', v_amount);
    v_milestones := v_milestones || jsonb_build_object('session', v_session, 'paid_paise', v_sum);
  END LOOP;
  IF v_sum <> b.total_paise THEN
    RAISE EXCEPTION 'The instalments add up to %. They must add up to the package amount (%).',
      public.rupees_text(v_sum::integer), public.rupees_text(b.total_paise);
  END IF;

  -- The plan in use (if any) ends; the new one takes its place.
  UPDATE public.package_plans
  SET ended_at = now(), ended_by = p_by, ended_by_name = v_name, ended_reason = 'Replaced by a new plan'
  WHERE purchase_id = pu.id AND ended_at IS NULL;
  INSERT INTO public.package_plans (purchase_id, instalments, milestones, start_paise, total_paise, reason, created_by, created_by_name)
  VALUES (pu.id, v_instalments, v_milestones, v_start, b.total_paise, v_reason, p_by, v_name)
  RETURNING id INTO v_id;

  PERFORM public.package_plan_apply(pu.id, p_by, v_name);
  RETURN v_id;
END;
$$;

-- Back to the standard plan from Settings.
CREATE OR REPLACE FUNCTION public.package_plan_clear(p_purchase uuid, p_reason text, p_by uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  pu public.purchases;
  v_name text;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  SELECT full_name INTO v_name FROM public.profiles WHERE id = p_by AND role = 'super_admin' AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only super admins can change a payment plan.';
  END IF;
  IF length(v_reason) < 3 OR length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Write the reason (3 to 300 characters).';
  END IF;
  SELECT * INTO pu FROM public.purchases WHERE id = p_purchase AND kind = 'assessment' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This purchase was not found.';
  END IF;
  UPDATE public.package_plans
  SET ended_at = now(), ended_by = p_by, ended_by_name = v_name, ended_reason = v_reason
  WHERE purchase_id = pu.id AND ended_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This client is already on the standard plan.';
  END IF;
  PERFORM public.package_plan_apply(pu.id, p_by, v_name);
END;
$$;

-- After the plan of a purchase changed: a package already paid up to the (new) start amount starts now, and a
-- started package's CRM calls follow the plan (a session already done gets its next call if it has none).
CREATE OR REPLACE FUNCTION public.package_plan_apply(p_purchase uuid, p_by uuid, p_by_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pkg uuid;
BEGIN
  PERFORM public.package_start_if_due(p_purchase, now(), p_by, p_by_name);
  SELECT id INTO v_pkg FROM public.purchases WHERE parent_purchase_id = p_purchase AND kind = 'package' AND status = 'paid';
  IF v_pkg IS NOT NULL THEN
    PERFORM public.crm_calls_sync(v_pkg);
  END IF;
  PERFORM public.purchase_refresh(p_purchase);
END;
$$;

-- 5. Who may call ------------------------------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.package_plans_keep_trigger() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_plan_purchase_ids() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.package_plan_milestones(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_session_required(integer, integer, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_next_milestone(integer, integer, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_plan_save(uuid, jsonb, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_plan_clear(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.package_plan_apply(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_plan_purchase_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.package_plan_milestones(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.package_session_required(integer, integer, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.package_next_milestone(integer, integer, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.package_plan_save(uuid, jsonb, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.package_plan_clear(uuid, text, uuid) TO service_role;

COMMIT;
