-- Report views for the read-only analysis connector (MCP) (owner, 2026-12-12). Step 1 of
-- docs/tasks/50-analysis-mcp-research.md. Run after 20261211000000_access_rules_once_per_query.sql.
--
-- REMOVES NOTHING. No DELETE, no DROP, no TRUNCATE. No existing table, column, function, trigger or access rule is
-- changed, and no row is written. Only new things are added:
--   * a schema `analysis` with report views and a few read-only functions;
--   * a database role `mcp_reader`, the only login the connector will use to read.
--
-- In plain words:
--   1. Senior people will ask questions about the business from their own Claude ("how many came", "is Reetu calling
--      on time"). The connector answers from the views in this file and from nowhere else.
--   2. The views show a client as NAME + LAST 4 DIGITS of the number. They never give a full phone number, an email,
--      an assessment answer, score or report, a counsellor's conclusion, a client detail, a session note, a note typed
--      by staff, a payment proof link or a reference ID. Those columns are simply not in any view.
--   3. `mcp_reader` is granted SELECT on the views (and EXECUTE on the functions they need) and nothing else: it has
--      no right on any real table and no right to write anywhere. Its sessions start read only, with a time limit.
--      It CANNOT LOG IN until the owner sets a password by hand (never in a file):
--        ALTER ROLE mcp_reader WITH LOGIN PASSWORD '<a long random password>';
--   4. The views follow the screens: the same "stage now" as Purchases (stageText), the same payment words as
--      Payments (paymentLabel, paymentStage, receivedOf), the same open tasks as Team follow-ups (pc_tasks()), the
--      same package numbers as CRM (crm_packages()).
--   5. A call's due time: its FIRST due time is the due time it has while nobody changed it; once a follow-up or a
--      reopen changed it, the first one is worked out by the rule the calls follow (start + 2 working hours; a
--      Reminder call at its fixed time; a Pending payment call at the date promised with the first part payment).
--      A call attempt is "on time" when it was made at or before the due time in force then.
--
-- Checks: docs/tasks/50-analysis-views-verify.sql · behaviour test supabase/staging/staging-test-analysis-views.sql

BEGIN;

-- 1. The schema and the login ----------------------------------------------------------------------------------------

CREATE SCHEMA analysis;
REVOKE ALL ON SCHEMA analysis FROM PUBLIC;
COMMENT ON SCHEMA analysis IS 'Report views of the read-only analysis connector (MCP). A client is a name and the last 4 digits of the number; no reports, answers, notes or full numbers. Read by the role mcp_reader only.';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_reader') THEN
    CREATE ROLE mcp_reader NOLOGIN NOINHERIT;
  END IF;
END $$;
-- Guard rails for every session of the login (the real lock is that it is granted nothing to write to).
ALTER ROLE mcp_reader SET default_transaction_read_only = on;
ALTER ROLE mcp_reader SET statement_timeout = '15s';
ALTER ROLE mcp_reader SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE mcp_reader SET search_path = analysis;
COMMENT ON ROLE mcp_reader IS 'The read-only login of the analysis connector (MCP): SELECT on the views of schema analysis, nothing else. Cannot log in until the owner sets a password by hand.';

-- 2. Inside only (not granted to the login) ---------------------------------------------------------------------------

-- One row per phone number (its last 10 digits): a stable person id that says nothing about the number (the id of the
-- number's first purchase row, else of its client record) and the client registered with it. Views join it; the
-- number itself never leaves this view.
CREATE VIEW analysis._people AS
WITH reg AS (
  SELECT DISTINCT ON (right(c.phone, 10)) right(c.phone, 10) AS p10, c.id AS client_id, c.full_name, c.created_at
  FROM public.clients c
  ORDER BY right(c.phone, 10), c.created_at, c.id
), firsts AS (
  SELECT DISTINCT ON (right(p.phone, 10)) right(p.phone, 10) AS p10, p.id AS first_purchase, p.created_at
  FROM public.purchases p
  ORDER BY right(p.phone, 10), p.created_at, p.id
)
SELECT coalesce(f.p10, r.p10) AS p10, coalesce(f.first_purchase, r.client_id) AS person_id, r.client_id, r.full_name AS name,
       least(f.created_at, r.created_at) AS first_seen_at
FROM firsts f
FULL JOIN reg r ON r.p10 = f.p10;

-- 3. Read-only functions the views need -------------------------------------------------------------------------------
-- A view runs its functions with the rights of whoever reads it, and the login has no right on the functions of
-- schema public. These wrappers (STABLE = they cannot write) take ids only, never a phone number.

-- Text written by the payment gateway or by a rule (why a payment failed, why a call closed), made safe to show:
-- anything that looks like an email / UPI id, and any run of 6 or more digits, is replaced by "…".
CREATE FUNCTION analysis.safe_text(p text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT regexp_replace(regexp_replace(p, '\S+@\S+', '…', 'g'), '[0-9]{6,}', '…', 'g');
$$;

-- "Before the system" and "open purchase", exactly as the database decides them.
CREATE FUNCTION analysis.purchase_flags(p_purchase uuid, OUT before_system boolean, OUT is_open boolean)
RETURNS record LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.before_system(p), public.purchase_is_open(p) FROM public.purchases p WHERE p.id = p_purchase;
$$;

-- A call's due time when it starts at p_at: 2 working hours later (Mon–Sat 9:00–18:00 India time).
CREATE FUNCTION analysis.working_due(p_at timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.add_working_hours(p_at, 2);
$$;

-- The due time of a session's Reminder call (crm_reminder_set): its fixed time, or the start of the session when the
-- session was booked or moved after that time.
CREATE FUNCTION analysis.reminder_due(p_session uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN t.due_at <= b.at THEN greatest((s.on_date + s.start_time) AT TIME ZONE 'Asia/Kolkata', b.at) ELSE t.due_at END
  FROM public.package_sessions s
  CROSS JOIN LATERAL public.reminder_times(s.on_date, s.start_time) t
  CROSS JOIN LATERAL (
    SELECT coalesce((SELECT max(m.moved_at) FROM public.package_session_moves m WHERE m.session_id = s.id), s.booked_at) AS at
  ) b
  WHERE s.id = p_session;
$$;

-- A started package: its sessions, the next session to book (empty once all are booked), the money still needed
-- before that session can be booked (empty = none), and the next instalment of its payment plan (the client's own
-- plan, else the standard one): "paid in total before session N".
CREATE FUNCTION analysis.package_next(p_package uuid, OUT sessions_total integer, OUT next_session_no integer,
                                      OUT needed_paise integer, OUT instalment_session integer, OUT instalment_paise integer)
RETURNS record LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.sessions,
         CASE WHEN t.next_no <= t.sessions THEN t.next_no END,
         CASE WHEN t.next_no <= t.sessions
              THEN nullif(greatest(public.package_session_required(t.next_no, k.amount_paise, k.id) - t.paid, 0), 0) END,
         n.session, n.paid_paise
  FROM public.purchases k
  CROSS JOIN LATERAL (
    SELECT public.package_sessions_total(k.id) AS sessions,
           (SELECT count(*) FROM public.package_sessions s WHERE s.package_purchase_id = k.id)::integer + 1 AS next_no,
           public.package_paid_paise(k.id) AS paid
  ) t
  LEFT JOIN LATERAL public.package_next_milestone(t.paid, k.amount_paise, k.id) n ON true
  WHERE k.id = p_package AND k.kind = 'package';
$$;

-- Per active counsellor and day: how many slots are free, booked and off (counsellor_slots()). At most 93 days a call.
CREATE FUNCTION analysis.counsellor_days(p_from date, p_to date)
RETURNS TABLE (counsellor_id uuid, counsellor_name text, on_date date, slots_free integer, slots_booked integer, slots_off integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id, p.full_name, s.on_date,
         (count(*) FILTER (WHERE s.state = 'free'))::integer,
         (count(*) FILTER (WHERE s.state = 'booked'))::integer,
         (count(*) FILTER (WHERE s.state = 'off'))::integer
  FROM public.profiles p
  CROSS JOIN LATERAL public.counsellor_slots(p.id, p_from, least(p_to, p_from + 92)) s
  WHERE p.role = 'counsellor' AND p.is_active AND p_from IS NOT NULL AND p_to >= p_from
  GROUP BY p.id, p.full_name, s.on_date;
$$;

-- 4. The views --------------------------------------------------------------------------------------------------------
-- Money is in paise, times are timestamps (the connector turns them into rupees and India time).

-- The team. No email.
CREATE VIEW analysis.staff AS
SELECT p.id AS staff_id, p.full_name AS name, p.role, p.is_active, p.created_at AS added_at
FROM public.profiles p;

-- Assessments by code (names only, never a definition).
CREATE VIEW analysis.questionnaires AS
SELECT q.code, q.name_en AS name, q.is_active
FROM public.questionnaires q;

-- Everyone who ever came: one row per number, registered or not (a number that only tried to pay has no name).
CREATE VIEW analysis.people AS
SELECT pe.person_id, pe.client_id, pe.name, right(pe.p10, 4) AS mobile_ending,
       pe.client_id IS NOT NULL AS registered, pe.first_seen_at
FROM analysis._people pe;

-- Registered clients. Age only as a band; no email, no relationship status.
CREATE VIEW analysis.clients AS
SELECT c.id AS client_id,
       pe.person_id,
       c.full_name AS name,
       right(c.phone, 4) AS mobile_ending,
       c.gender,
       CASE WHEN c.age IS NULL THEN NULL
            WHEN c.age < 25 THEN '18-24' WHEN c.age < 35 THEN '25-34' WHEN c.age < 45 THEN '35-44'
            WHEN c.age < 55 THEN '45-54' ELSE '55+' END AS age_band,
       c.city,
       c.state,
       c.created_at AS registered_at,
       c.created_by_profile_id IS NOT NULL AS added_by_staff,
       cc.coordinator_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = cc.coordinator_id) AS coordinator_name,
       cr.crm_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = cr.crm_id) AS crm_name,
       (SELECT string_agg(p.full_name, ', ' ORDER BY x.assigned_at)
        FROM public.client_counsellors x JOIN public.profiles p ON p.id = x.counsellor_id
        WHERE x.client_id = c.id AND x.ended_at IS NULL) AS counsellor_names
FROM public.clients c
LEFT JOIN analysis._people pe ON pe.p10 = right(c.phone, 10)
LEFT JOIN LATERAL (
  SELECT x.coordinator_id FROM public.client_coordinators x WHERE right(x.phone, 10) = right(c.phone, 10)
  ORDER BY x.assigned_at DESC LIMIT 1
) cc ON true
LEFT JOIN LATERAL (
  SELECT x.crm_id FROM public.client_crms x WHERE right(x.phone, 10) = right(c.phone, 10)
  ORDER BY x.assigned_at DESC LIMIT 1
) cr ON true;

-- Assessment purchases and tries, the rows the Purchases screen shows (a try replaced by a later row, or closed as
-- not needed, is left out there and here). One row = one journey.
--   stage_now: before_system · payment · assessment_not_started · assessment_started · presentation_booking ·
--              report_presentation · package_call · package_started · all_done · none (refunded / cancelled).
--              The same decision as stageText() in the admin app; the two must match.
--   assessment_state: not_logged_in · not_started · in_progress · completed (the Payments page's words).
--   not_interested_at: the call where Not interested was marked (payment, assessment, booking, package,
--              pending_payment), else empty.
CREATE VIEW analysis.purchases AS
SELECT pu.id AS purchase_id,
       pe.person_id,
       coalesce(pu.client_id, pe.client_id) AS client_id,
       coalesce(cl.full_name, pe.name) AS client_name,
       right(pu.phone, 4) AS mobile_ending,
       pu.test_code AS assessment_code,
       (SELECT q.name_en FROM public.questionnaires q WHERE q.code = pu.test_code) AS assessment_name,
       pu.status,
       pu.source,
       pu.amount_paise,
       pu.coordinator_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = pu.coordinator_id) AS coordinator_name,
       pu.created_at AS first_tried_at,
       coalesce(tr.last_tried_at, pu.created_at) AS last_tried_at,
       coalesce(tr.tries, 0) AS tries,
       coalesce(tr.last_try_failed, false) AS last_try_failed,
       pu.paid_at,
       coalesce(f.before_system, false) AS before_system,
       coalesce(f.is_open, false) AS is_open,
       CASE
         WHEN coalesce(f.before_system, false) AND pb.id IS NULL THEN 'before_system'
         WHEN pu.status = 'not_paid' THEN 'payment'
         WHEN pu.status <> 'paid' THEN 'none'
         WHEN st.current_stage = 'assessment'
           THEN CASE WHEN tr.started AND NOT tr.completed THEN 'assessment_started' ELSE 'assessment_not_started' END
         WHEN kp.id IS NOT NULL THEN 'package_started'
         WHEN st.current_stage IS NOT NULL THEN st.current_stage
         ELSE 'all_done'
       END AS stage_now,
       CASE WHEN pu.status = 'not_paid' THEN CASE WHEN pu.closed_reason = 'not_interested' THEN 'payment' END
            ELSE ni.kind END AS not_interested_at,
       CASE WHEN pu.status = 'not_paid' THEN CASE WHEN pu.closed_reason = 'not_interested' THEN pu.closed_at END
            ELSE ni.closed_at END AS not_interested_on,
       CASE WHEN pu.status = 'not_paid' THEN NULL
            WHEN tr.completed THEN 'completed'
            WHEN tr.has_attempt THEN 'in_progress'
            WHEN tr.logged_in_at IS NOT NULL THEN 'not_started'
            ELSE 'not_logged_in' END AS assessment_state,
       tr.logged_in_at,
       tr.opened_at AS assessment_opened_at,
       tr.started_at AS assessment_started_at,
       tr.completed_at AS assessment_completed_at,
       pb.id AS presentation_id,
       pb.booked_at AS presentation_booked_at,
       pb.counsellor_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = pb.counsellor_id) AS counsellor_name,
       pb.on_date AS presentation_date,
       pb.start_time AS presentation_start,
       pb.end_time AS presentation_end,
       pb.done_at AS presentation_done_at,
       coalesce(pb.marked_by_admin, false) AS presentation_marked_by_admin,
       pk.first_paid_at AS package_first_paid_at,
       coalesce(pk.paid_paise, 0) AS package_paid_paise,
       pk.total_paise AS package_total_paise,
       kp.id AS package_id,
       kp.paid_at AS package_started_at,
       pk.total_paise IS NOT NULL AND coalesce(pk.paid_paise, 0) >= pk.total_paise AS package_fully_paid
FROM public.purchases pu
LEFT JOIN public.clients cl ON cl.id = pu.client_id
LEFT JOIN analysis._people pe ON pe.p10 = right(pu.phone, 10)
LEFT JOIN LATERAL analysis.purchase_flags(pu.id) f ON true
-- The row's tries and the assessment the paid one started.
LEFT JOIN LATERAL (
  SELECT count(*)::integer AS tries,
         max(pay.created_at) AS last_tried_at,
         (array_agg(pay.status ORDER BY pay.created_at DESC, pay.id DESC))[1] = 'failed' AS last_try_failed,
         min(pay.claimed_at) FILTER (WHERE pay.status = 'paid') AS logged_in_at,
         count(a.id) > 0 AS has_attempt,
         coalesce(bool_or(a.status IN ('in_progress', 'completed')), false) AS started,
         coalesce(bool_or(a.status = 'completed'), false) AS completed,
         min(a.created_at) AS opened_at,
         min(a.started_at) AS started_at,
         max(a.completed_at) AS completed_at
  FROM public.purchase_payments pp
  JOIN public.payments pay ON pay.id = pp.payment_id
  LEFT JOIN public.attempts a ON a.id = pay.attempt_id
  WHERE pp.purchase_id = pu.id
) tr ON true
-- The stage that is open now (currentStage()).
LEFT JOIN LATERAL (
  SELECT s.stage AS current_stage FROM public.purchase_stages s
  WHERE s.purchase_id = pu.id AND s.status <> 'done' ORDER BY s.position LIMIT 1
) st ON true
-- The booked report presentation (one active booking per purchase).
LEFT JOIN LATERAL (
  SELECT b.id, b.counsellor_id, b.on_date, b.start_time, b.end_time, b.booked_at, b.done_at, b.marked_by_admin
  FROM public.presentation_bookings b
  WHERE b.purchase_id = pu.id AND b.status = 'booked' ORDER BY b.booked_at DESC LIMIT 1
) pb ON true
-- Package payments that count, and the package amount fixed by the first of them.
LEFT JOIN LATERAL (
  SELECT sum(pp.amount_paise)::integer AS paid_paise,
         min(pp.counted_at) AS first_paid_at,
         (array_agg(pp.price_paise - pp.advance_paise ORDER BY pp.counted_at, pp.created_at, pp.id))[1] AS total_paise
  FROM public.package_payments pp
  WHERE pp.purchase_id = pu.id AND pp.status = 'paid' AND pp.refund_status IS NULL AND pp.counted_at IS NOT NULL
) pk ON true
-- The started package (one per assessment purchase).
LEFT JOIN LATERAL (
  SELECT x.id, x.paid_at FROM public.purchases x
  WHERE x.parent_purchase_id = pu.id AND x.kind = 'package' AND x.status = 'paid' ORDER BY x.paid_at LIMIT 1
) kp ON true
-- A paid purchase finished as Not interested: on which call.
LEFT JOIN LATERAL (
  SELECT c.kind, c.closed_at FROM public.calls c
  WHERE c.purchase_id = pu.id AND c.status = 'closed' AND c.outcome = 'not_interested'
    AND c.kind IN ('assessment', 'booking', 'package', 'pending_payment')
  ORDER BY c.closed_at DESC LIMIT 1
) ni ON true
WHERE pu.kind = 'assessment'
  AND (pu.status <> 'not_paid' OR pu.closed_at IS NULL OR pu.closed_reason = 'not_interested');

-- The purchase journey's five steps with planned and actual times.
CREATE VIEW analysis.stages AS
SELECT s.purchase_id, s.stage, s.position::integer AS position, s.planned_at, s.done_at, s.status
FROM public.purchase_stages s
JOIN public.purchases pu ON pu.id = s.purchase_id AND pu.kind = 'assessment';

-- Every assessment payment and try (the Payments page, Assessment payments).
--   payment_state: not_paid · failed · cancelled · refund_needed · refunded · paid (paymentLabel()).
--   received: money received and not refunded (receivedOf()).
--   assessment_state: for a paid payment, as on the Payments page (paymentStage()).
CREATE VIEW analysis.assessment_payments AS
SELECT pay.id AS payment_id,
       pp.purchase_id,
       pe.person_id,
       coalesce(pay.client_id, pe.client_id) AS client_id,
       coalesce(cl.full_name, pe.name) AS client_name,
       right(pay.phone, 4) AS mobile_ending,
       pay.test_code AS assessment_code,
       (SELECT q.name_en FROM public.questionnaires q WHERE q.code = pay.test_code) AS assessment_name,
       pay.created_at AS tried_at,
       pay.paid_at,
       coalesce(pay.paid_at, pay.created_at) AS payment_time,
       pay.status,
       pay.refund_status,
       CASE WHEN pay.status = 'created' THEN 'not_paid'
            WHEN pay.status = 'failed' THEN 'failed'
            WHEN pay.status = 'cancelled' THEN 'cancelled'
            WHEN pay.refund_status = 'needed' THEN 'refund_needed'
            WHEN pay.refund_status = 'refunded' THEN 'refunded'
            ELSE 'paid' END AS payment_state,
       pay.status = 'paid' AND pay.refund_status IS DISTINCT FROM 'refunded' AS received,
       pay.provider,
       pay.method,
       pay.provider = 'offline' AS manual,
       pay.amount_paise,
       analysis.safe_text(pay.failure_reason) AS failure_reason,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = pay.recorded_by) AS recorded_by_name,
       pp.accounts_check,
       pp.extra_paid_at IS NOT NULL AS extra_payment,
       pay.claimed_at AS logged_in_at,
       pay.cancelled_at,
       CASE WHEN pay.status <> 'paid' OR pay.refund_status IS NOT NULL THEN NULL
            WHEN a.status = 'completed' THEN 'completed'
            WHEN a.id IS NOT NULL THEN 'in_progress'
            WHEN pay.claimed_at IS NOT NULL THEN 'not_started'
            ELSE 'not_logged_in' END AS assessment_state,
       pu.coordinator_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = pu.coordinator_id) AS coordinator_name,
       EXISTS (SELECT 1 FROM public.age_stops s WHERE right(s.phone, 10) = right(pay.phone, 10)) AS under_18
FROM public.payments pay
LEFT JOIN public.purchase_payments pp ON pp.payment_id = pay.id
LEFT JOIN public.purchases pu ON pu.id = pp.purchase_id
LEFT JOIN public.clients cl ON cl.id = pay.client_id
LEFT JOIN analysis._people pe ON pe.p10 = right(pay.phone, 10)
LEFT JOIN public.attempts a ON a.id = pay.attempt_id;

-- Every package payment and try (the Payments page, Package payments).
--   counted: it counts towards the package (paid, not refunded, counted by the database).
--   after_handover: made after the package started (collected by the CRM).
CREATE VIEW analysis.package_payments AS
SELECT pp.id AS payment_id,
       pp.purchase_id,
       pp.package_purchase_id AS package_id,
       pe.person_id,
       coalesce(pp.client_id, pe.client_id) AS client_id,
       coalesce(cl.full_name, pe.name) AS client_name,
       right(pp.phone, 4) AS mobile_ending,
       pp.package_name,
       pp.sessions AS package_sessions,
       pp.price_paise,
       pp.advance_paise,
       pp.created_at AS tried_at,
       pp.paid_at,
       coalesce(pp.paid_at, pp.created_at) AS payment_time,
       pp.status,
       pp.refund_status,
       CASE WHEN pp.status = 'created' THEN 'not_paid'
            WHEN pp.status = 'failed' THEN 'failed'
            WHEN pp.refund_status = 'needed' THEN 'refund_needed'
            WHEN pp.refund_status = 'refunded' THEN 'refunded'
            ELSE 'paid' END AS payment_state,
       pp.status = 'paid' AND pp.refund_status IS DISTINCT FROM 'refunded' AS received,
       pp.status = 'paid' AND pp.refund_status IS NULL AND pp.counted_at IS NOT NULL AS counted,
       pp.counted_at,
       pp.after_handover,
       pp.provider,
       pp.method,
       pp.provider = 'offline' AS manual,
       pp.amount_paise,
       analysis.safe_text(pp.failure_reason) AS failure_reason,
       pp.recorded_by_name,
       pp.accounts_check,
       pp.follow_up_at,
       pu.coordinator_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = pu.coordinator_id) AS coordinator_name,
       kp.crm_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = kp.crm_id) AS crm_name
FROM public.package_payments pp
LEFT JOIN public.purchases pu ON pu.id = pp.purchase_id
LEFT JOIN public.purchases kp ON kp.id = pp.package_purchase_id
LEFT JOIN public.clients cl ON cl.id = pp.client_id
LEFT JOIN analysis._people pe ON pe.p10 = right(pp.phone, 10);

-- Every call of the team.
--   team: coordinator (calls on an assessment purchase) · crm (calls on a package).
--   kind: payment · assessment · booking · package · pending_payment · welcome · reminder · session_booking · instalment.
--   owner: the client's coordinator, or the package's CRM, as of today.
--   shows_at: from when it is in My tasks.  first_due_at: see the top of this file.  due_at: its due time now.
--   response: what happened by the first due time, as facts:
--     called_on_time    the first call attempt was made at or before the first due time
--     called_late       the first call attempt was made after it
--     closed_before_due no call attempt; the call closed by itself before it was due (the client did the step)
--     closed_after_due  no call attempt; the call closed by itself after it was due
--     open_overdue      open, no call attempt yet, past the first due time
--     open_not_due      open, no call attempt yet, not due yet
--     no_call_due       closed by a rule, never due (before go-live / before the system / not needed)
CREATE VIEW analysis.calls AS
SELECT c.id AS call_id,
       CASE WHEN k.kind = 'package' THEN 'crm' ELSE 'coordinator' END AS team,
       regexp_replace(c.kind, '_[0-9]+$', '') AS kind,
       c.session_no::integer AS session_no,
       ow.owner_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = ow.owner_id) AS owner_name,
       CASE WHEN k.kind = 'package' THEN k.parent_purchase_id ELSE k.id END AS purchase_id,
       CASE WHEN k.kind = 'package' THEN k.id END AS package_id,
       pe.person_id,
       coalesce(cl.full_name, pe.name) AS client_name,
       right(k.phone, 4) AS mobile_ending,
       c.status,
       c.outcome,
       analysis.safe_text(c.closed_note) AS closed_note,
       c.created_at AS shows_at,
       fd.first_due_at,
       c.due_at,
       c.closed_at,
       la.attempts,
       la.first_attempt_at,
       la.last_attempt_at,
       la.last_choice,
       CASE WHEN c.outcome IN ('before_go_live', 'not_needed') THEN 'no_call_due'
            WHEN la.first_attempt_at IS NOT NULL
              THEN CASE WHEN la.first_attempt_at <= fd.first_due_at THEN 'called_on_time' ELSE 'called_late' END
            WHEN c.status = 'closed'
              THEN CASE WHEN c.closed_at <= fd.first_due_at THEN 'closed_before_due' ELSE 'closed_after_due' END
            WHEN fd.first_due_at < now() THEN 'open_overdue'
            ELSE 'open_not_due' END AS response,
       c.status = 'open' AND c.created_at <= now() AND c.due_at < now() AS late_now
FROM public.calls c
JOIN public.purchases k ON k.id = c.purchase_id
CROSS JOIN LATERAL (SELECT CASE WHEN k.kind = 'package' THEN k.crm_id ELSE k.coordinator_id END AS owner_id) ow
LEFT JOIN public.clients cl ON cl.id = k.client_id
LEFT JOIN analysis._people pe ON pe.p10 = right(k.phone, 10)
CROSS JOIN LATERAL (
  SELECT (count(*) FILTER (WHERE l.entry = 'call'))::integer AS attempts,
         min(l.at) FILTER (WHERE l.entry = 'call') AS first_attempt_at,
         max(l.at) FILTER (WHERE l.entry = 'call') AS last_attempt_at,
         (array_agg(l.choice ORDER BY l.at DESC, l.id DESC) FILTER (WHERE l.entry = 'call'))[1] AS last_choice,
         coalesce(bool_or((l.entry = 'call' AND l.follow_up_at IS NOT NULL) OR l.event IN ('reopened', 'session_rescheduled')), false) AS due_changed
  FROM public.call_logs l
  WHERE l.call_id = c.id
) la
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN NOT la.due_changed THEN c.due_at
    WHEN c.kind LIKE 'reminder\_%'
      THEN coalesce((SELECT analysis.reminder_due(s.id) FROM public.package_sessions s
                     WHERE s.package_purchase_id = c.purchase_id AND s.session_no = c.session_no), c.due_at)
    WHEN c.kind = 'pending_payment'
      THEN coalesce((SELECT pp.follow_up_at FROM public.package_payments pp
                     WHERE pp.purchase_id = c.purchase_id AND pp.follow_up_at IS NOT NULL AND pp.counted_at IS NOT NULL
                     ORDER BY pp.counted_at LIMIT 1), analysis.working_due(c.created_at))
    ELSE analysis.working_due(c.created_at)
  END AS first_due_at
) fd;

-- Every "Mark as call done". No note.
--   result: talked (Talked to client; older Done / Client agreed) · not_picked (Not picked / Call later) · not_interested.
--   made_by: who really made it (kept with the attempt; the call's owner may have changed since).
--   due_before: the due time in force when it was made.  on_time: made at or before it.
CREATE VIEW analysis.call_attempts AS
SELECT l.id AS attempt_id,
       l.call_id,
       c.team, c.kind, c.session_no, c.owner_id, c.owner_name, c.purchase_id, c.package_id,
       c.person_id, c.client_name, c.mobile_ending,
       (row_number() OVER (PARTITION BY l.call_id ORDER BY l.at, l.id))::integer AS attempt_no,
       l.at,
       l.by_profile_id AS made_by_id,
       coalesce(l.by_name, (SELECT p.full_name FROM public.profiles p WHERE p.id = l.by_profile_id)) AS made_by_name,
       l.choice,
       CASE WHEN l.choice = 'not_interested' THEN 'not_interested'
            WHEN l.choice IN ('not_picked', 'call_later') THEN 'not_picked'
            ELSE 'talked' END AS result,
       l.reason,
       l.follow_up_at,
       d.due_before,
       l.at <= d.due_before AS on_time
FROM public.call_logs l
JOIN analysis.calls c ON c.call_id = l.call_id
CROSS JOIN LATERAL (
  SELECT coalesce(
    (SELECT CASE WHEN x.entry = 'call' THEN x.follow_up_at
                 WHEN x.event = 'session_rescheduled' THEN c.first_due_at
                 ELSE analysis.working_due(x.at) END
     FROM public.call_logs x
     WHERE x.call_id = l.call_id
       AND (x.at < l.at OR (x.at = l.at AND x.id < l.id))
       AND ((x.entry = 'call' AND x.follow_up_at IS NOT NULL) OR x.event IN ('reopened', 'session_rescheduled'))
     ORDER BY x.at DESC, x.id DESC LIMIT 1),
    c.first_due_at) AS due_before
) d
WHERE l.entry = 'call';

-- What happened to a call by itself (created, new try, paid, booked, reopened ...). No note.
CREATE VIEW analysis.call_events AS
SELECT l.id AS event_id,
       l.call_id,
       CASE WHEN k.kind = 'package' THEN k.parent_purchase_id ELSE k.id END AS purchase_id,
       CASE WHEN k.kind = 'package' THEN k.id END AS package_id,
       regexp_replace(c.kind, '_[0-9]+$', '') AS kind,
       c.session_no::integer AS session_no,
       l.at,
       l.event,
       l.by_name
FROM public.call_logs l
JOIN public.calls c ON c.id = l.call_id
JOIN public.purchases k ON k.id = c.purchase_id
WHERE l.entry = 'event';

-- Report presentations, every booking (also cancelled ones). No reason text.
--   state: cancelled · done · not_marked_done (the slot is over) · upcoming.
CREATE VIEW analysis.presentations AS
SELECT b.id AS presentation_id,
       b.purchase_id,
       pe.person_id,
       coalesce(cl.full_name, pe.name) AS client_name,
       right(pu.phone, 4) AS mobile_ending,
       pu.test_code AS assessment_code,
       b.counsellor_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = b.counsellor_id) AS counsellor_name,
       pu.coordinator_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = pu.coordinator_id) AS coordinator_name,
       b.on_date,
       b.start_time,
       b.end_time,
       (b.on_date + b.start_time) AT TIME ZONE 'Asia/Kolkata' AS slot_start,
       (b.on_date + b.end_time) AT TIME ZONE 'Asia/Kolkata' AS slot_end,
       b.status,
       CASE WHEN b.status = 'cancelled' THEN 'cancelled'
            WHEN b.done_at IS NOT NULL THEN 'done'
            WHEN b.end_time IS NOT NULL AND (b.on_date + b.end_time) AT TIME ZONE 'Asia/Kolkata' < now() THEN 'not_marked_done'
            ELSE 'upcoming' END AS state,
       b.booked_at,
       b.booked_by_name,
       b.cancelled_at,
       b.cancelled_by_name,
       b.done_at,
       b.done_by_name,
       b.marked_by_admin,
       (SELECT count(*) FROM public.presentation_booking_moves m WHERE m.booking_id = b.id)::integer AS reschedules
FROM public.presentation_bookings b
JOIN public.purchases pu ON pu.id = b.purchase_id
LEFT JOIN public.clients cl ON cl.id = pu.client_id
LEFT JOIN analysis._people pe ON pe.p10 = right(pu.phone, 10);

-- Started packages (the CRM page). purchase_id = the assessment purchase the package belongs to.
--   needed_paise: money still needed before the next session can be booked (empty = not locked by money).
--   instalment: the next amount of the payment plan, "paid in total before session N".
CREATE VIEW analysis.packages AS
SELECT k.id AS package_id,
       k.parent_purchase_id AS purchase_id,
       pe.person_id,
       coalesce(cl.full_name, pe.name) AS client_name,
       right(k.phone, 4) AS mobile_ending,
       k.crm_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = k.crm_id) AS crm_name,
       ap.coordinator_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = ap.coordinator_id) AS coordinator_name,
       k.paid_at AS started_at,
       pd.package_name,
       k.amount_paise AS total_paise,
       coalesce(pd.paid_paise, 0) AS paid_paise,
       greatest(k.amount_paise - coalesce(pd.paid_paise, 0), 0) AS remaining_paise,
       coalesce(pd.paid_paise, 0) >= k.amount_paise AS fully_paid,
       CASE WHEN EXISTS (SELECT 1 FROM public.package_plans pl WHERE pl.purchase_id = k.parent_purchase_id AND pl.ended_at IS NULL)
            THEN 'custom' ELSE 'standard' END AS payment_plan,
       nx.sessions_total,
       (SELECT count(*) FROM public.package_sessions s WHERE s.package_purchase_id = k.id AND s.status = 'done')::integer AS sessions_done,
       bs.session_no AS booked_session_no,
       bs.on_date AS booked_session_date,
       bs.start_time AS booked_session_start,
       bs.end_time AS booked_session_end,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = bs.counsellor_id) AS booked_session_counsellor,
       nx.next_session_no,
       nx.needed_paise,
       nx.instalment_session,
       nx.instalment_paise,
       oc.kind AS open_call_kind,
       oc.session_no AS open_call_session_no,
       oc.shows_at AS open_call_shows_at,
       oc.due_at AS open_call_due_at
FROM public.purchases k
LEFT JOIN public.purchases ap ON ap.id = k.parent_purchase_id
LEFT JOIN public.clients cl ON cl.id = k.client_id
LEFT JOIN analysis._people pe ON pe.p10 = right(k.phone, 10)
LEFT JOIN LATERAL (
  SELECT sum(pp.amount_paise)::integer AS paid_paise,
         (array_agg(pp.package_name ORDER BY pp.counted_at, pp.created_at))[1] AS package_name
  FROM public.package_payments pp
  WHERE pp.package_purchase_id = k.id AND pp.status = 'paid' AND pp.refund_status IS NULL AND pp.counted_at IS NOT NULL
) pd ON true
LEFT JOIN LATERAL analysis.package_next(k.id) nx ON true
-- The session that is booked and not done yet (one at a time).
LEFT JOIN LATERAL (
  SELECT s.session_no::integer AS session_no, s.on_date, s.start_time, s.end_time, s.counsellor_id
  FROM public.package_sessions s
  WHERE s.package_purchase_id = k.id AND s.status = 'booked' ORDER BY s.session_no LIMIT 1
) bs ON true
-- The open CRM call, soonest due.
LEFT JOIN LATERAL (
  SELECT regexp_replace(x.kind, '_[0-9]+$', '') AS kind, x.session_no::integer AS session_no, x.created_at AS shows_at, x.due_at
  FROM public.calls x
  WHERE x.purchase_id = k.id AND x.status = 'open' AND (x.kind = 'welcome' OR x.kind ~ '^(reminder|session_booking|instalment)_')
  ORDER BY x.due_at LIMIT 1
) oc ON true
WHERE k.kind = 'package' AND k.status = 'paid';

-- Package sessions. Never the session notes.
--   state: done · not_marked_done (the slot is over) · upcoming.
CREATE VIEW analysis.sessions AS
SELECT s.id AS session_id,
       s.package_purchase_id AS package_id,
       k.parent_purchase_id AS purchase_id,
       pe.person_id,
       coalesce(cl.full_name, pe.name) AS client_name,
       right(k.phone, 4) AS mobile_ending,
       k.crm_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = k.crm_id) AS crm_name,
       s.counsellor_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = s.counsellor_id) AS counsellor_name,
       s.session_no::integer AS session_no,
       s.on_date,
       s.start_time,
       s.end_time,
       (s.on_date + s.start_time) AT TIME ZONE 'Asia/Kolkata' AS slot_start,
       (s.on_date + s.end_time) AT TIME ZONE 'Asia/Kolkata' AS slot_end,
       s.status,
       CASE WHEN s.status = 'done' THEN 'done'
            WHEN (s.on_date + s.end_time) AT TIME ZONE 'Asia/Kolkata' < now() THEN 'not_marked_done'
            ELSE 'upcoming' END AS state,
       s.booked_at,
       s.booked_by_name,
       s.done_at,
       s.done_by_name,
       (SELECT count(*) FROM public.package_session_moves m WHERE m.session_id = s.id)::integer AS reschedules
FROM public.package_sessions s
JOIN public.purchases k ON k.id = s.package_purchase_id
LEFT JOIN public.clients cl ON cl.id = k.client_id
LEFT JOIN analysis._people pe ON pe.p10 = right(k.phone, 10);

-- Every open task of the team right now: the same four sources as Team follow-ups (pc_tasks()).
--   team: coordinator · crm · counsellor.  kind: a call's kind, or presentation / session for a counsellor.
--   due_at: a call's due time; a slot's end.  owner empty = nobody is assigned yet.
CREATE VIEW analysis.open_tasks AS
WITH tasks AS (
  SELECT 'call:' || c.id AS task_id, 'coordinator' AS team, c.kind, NULL::integer AS session_no, k.coordinator_id AS owner_id,
         k.id AS purchase_id, NULL::uuid AS package_id, k.client_id, k.phone, c.due_at, c.created_at AS opened_at,
         NULL::date AS slot_date, NULL::time AS slot_start, NULL::time AS slot_end, c.id AS call_id
  FROM public.calls c
  JOIN public.purchases k ON k.id = c.purchase_id AND k.kind = 'assessment'
  WHERE c.status = 'open' AND c.kind IN ('payment', 'assessment', 'booking', 'package', 'pending_payment')
  UNION ALL
  SELECT 'call:' || c.id, 'crm', regexp_replace(c.kind, '_[0-9]+$', ''), c.session_no::integer, k.crm_id,
         k.parent_purchase_id, k.id, k.client_id, k.phone, c.due_at, c.created_at, NULL, NULL, NULL, c.id
  FROM public.calls c
  JOIN public.purchases k ON k.id = c.purchase_id AND k.kind = 'package'
  WHERE c.status = 'open' AND c.created_at <= now()
    AND (c.kind = 'welcome' OR c.kind ~ '^(reminder|session_booking|instalment)_')
  UNION ALL
  SELECT 'presentation:' || b.id, 'counsellor', 'presentation', NULL, b.counsellor_id,
         k.id, NULL, k.client_id, k.phone, (b.on_date + b.end_time) AT TIME ZONE 'Asia/Kolkata', b.booked_at,
         b.on_date, b.start_time, b.end_time, NULL
  FROM public.presentation_bookings b
  JOIN public.purchases k ON k.id = b.purchase_id
  WHERE b.status = 'booked' AND b.done_at IS NULL AND b.start_time IS NOT NULL AND b.end_time IS NOT NULL
  UNION ALL
  SELECT 'session:' || s.id, 'counsellor', 'session', s.session_no::integer, s.counsellor_id,
         k.parent_purchase_id, k.id, k.client_id, k.phone, (s.on_date + s.end_time) AT TIME ZONE 'Asia/Kolkata', s.booked_at,
         s.on_date, s.start_time, s.end_time, NULL
  FROM public.package_sessions s
  JOIN public.purchases k ON k.id = s.package_purchase_id
  WHERE s.status = 'booked'
)
SELECT t.task_id, t.team, t.kind, t.session_no, t.owner_id,
       (SELECT p.full_name FROM public.profiles p WHERE p.id = t.owner_id) AS owner_name,
       t.purchase_id, t.package_id,
       pe.person_id,
       coalesce(cl.full_name, pe.name) AS client_name,
       right(t.phone, 4) AS mobile_ending,
       t.due_at, t.opened_at, t.slot_date, t.slot_start, t.slot_end,
       t.due_at < now() AS late_now,
       (SELECT count(*) FROM public.call_logs l WHERE l.call_id = t.call_id AND l.entry = 'call')::integer AS calls_made,
       last.at AS last_call_at,
       last.choice AS last_call_choice
FROM tasks t
LEFT JOIN public.clients cl ON cl.id = t.client_id
LEFT JOIN analysis._people pe ON pe.p10 = right(t.phone, 10)
LEFT JOIN LATERAL (
  SELECT l.at, l.choice FROM public.call_logs l
  WHERE l.call_id = t.call_id AND l.entry = 'call' ORDER BY l.at DESC LIMIT 1
) last ON true;

-- Under-18 stops, as dates only (no name, no number, no age).
CREATE VIEW analysis.under_18_stops AS
SELECT s.id AS stop_id, s.first_at, s.last_at
FROM public.age_stops s;

-- The settings the answers lean on (one row).
CREATE VIEW analysis.settings AS
SELECT (SELECT go_live_at FROM public.call_settings) AS go_live_at,
       k.name AS package_name,
       k.sessions AS package_sessions,
       k.frequency AS package_frequency,
       k.price_paise AS package_price_paise,
       k.first_min_paise AS package_first_min_paise,
       k.start_paise AS package_start_paise,
       k.milestones AS package_milestones,
       a.slot_minutes,
       a.work_days,
       a.day_start,
       a.day_end
FROM (SELECT 1) one
LEFT JOIN public.packages k ON k.is_active
LEFT JOIN public.availability_settings a ON true;

-- 5. What the login may read -----------------------------------------------------------------------------------------
-- New functions are open to everyone by default: close them, then open exactly what the login needs. The inside view
-- analysis._people is not in the list, so the login cannot read it.

-- The apps' own logins (website visitor, signed-in client or staff member, the apps' server key) get nothing here.

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA analysis FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA analysis FROM PUBLIC, anon, authenticated, service_role;

GRANT USAGE ON SCHEMA analysis TO mcp_reader;
GRANT SELECT ON analysis.staff, analysis.questionnaires, analysis.people, analysis.clients, analysis.purchases,
                analysis.stages, analysis.assessment_payments, analysis.package_payments, analysis.calls,
                analysis.call_attempts, analysis.call_events, analysis.presentations, analysis.packages,
                analysis.sessions, analysis.open_tasks, analysis.under_18_stops, analysis.settings
  TO mcp_reader;
GRANT EXECUTE ON FUNCTION analysis.safe_text(text), analysis.purchase_flags(uuid), analysis.working_due(timestamptz),
                          analysis.reminder_due(uuid), analysis.package_next(uuid), analysis.counsellor_days(date, date)
  TO mcp_reader;

COMMIT;
