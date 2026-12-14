import 'server-only';

import { getCurrentStaff } from '../auth';
import { createAdminClient } from '../supabase/admin';
import { createClient } from '../supabase/server';

// The usage log of the analysis connector (migration 20261212200000_analysis_usage.sql): who asked which tool, when,
// with which inputs, and whether it was answered. Never the answer.
//
// WRITING: one line per question, through analysis_usage_add() with the server's own key (a question comes with a
// pass, not a staff session); the database reads who asked from the pass. READING: super admins only, with their own
// session, so the database decides (RLS on the table, and analysis_usage_people() checks the signed-in user).

export interface UseLine {
  tool: string;
  inputs: Record<string, unknown>;
  outcome: 'answered' | 'asked_again' | 'failed';
  rows: number;
  chars: number;
  ms: number;
}

/** One question into the log. A failure is logged on the server and never reaches the person who asked. */
export async function recordUse(passId: string, use: UseLine): Promise<void> {
  try {
    const { error } = await createAdminClient().rpc('analysis_usage_add', {
      p_pass: passId,
      p_tool: use.tool,
      p_inputs: use.inputs,
      p_outcome: use.outcome,
      p_rows: Math.max(0, Math.round(use.rows)),
      p_chars: Math.max(0, Math.round(use.chars)),
      p_ms: Math.max(0, Math.round(use.ms)),
    });
    if (error) console.error('[analysis usage] analysis_usage_add failed:', error.message);
  } catch (err) {
    console.error('[analysis usage] analysis_usage_add failed:', err instanceof Error ? err.message : err);
  }
}

export interface UsagePerson {
  personId: string;
  personName: string;
  personRole: string;
  questions7d: number;
  questions30d: number;
  lastAt: string | null;
}

export interface UsageQuestion {
  id: string;
  at: string;
  personName: string;
  personRole: string;
  tool: string;
  inputs: Record<string, unknown>;
  outcome: 'answered' | 'asked_again' | 'failed';
  rows: number;
  ms: number;
}

export interface Usage {
  people: UsagePerson[];
  recent: UsageQuestion[];
}

/** How many of the latest questions the Analysis page shows. */
export const RECENT_QUESTIONS = 50;

/** Analysis page (super admins): who asked how much in the last 30 days, and the latest questions. Anyone else: nothing. */
export async function usageForAdmins(): Promise<Usage | null> {
  const staff = await getCurrentStaff();
  if (!staff?.isSuperAdmin) return null;
  const db = await createClient();
  const [people, recent] = await Promise.all([
    db.rpc('analysis_usage_people'),
    db
      .from('analysis_usage')
      .select('id, at, person_name, person_role, tool, inputs, outcome, rows_shown, took_ms')
      .order('at', { ascending: false })
      .limit(RECENT_QUESTIONS),
  ]);
  if (people.error) console.error('analysis_usage_people failed:', people.error.message);
  if (recent.error) console.error('analysis_usage read failed:', recent.error.message);
  type PersonRow = { person_id: string; person_name: string; person_role: string; questions_7d: number; questions_30d: number; last_at: string | null };
  type QuestionRow = {
    id: string; at: string; person_name: string; person_role: string; tool: string; inputs: Record<string, unknown> | null;
    outcome: UsageQuestion['outcome']; rows_shown: number; took_ms: number;
  };
  return {
    people: ((people.data ?? []) as PersonRow[]).map((r) => ({
      personId: r.person_id,
      personName: r.person_name,
      personRole: r.person_role,
      questions7d: r.questions_7d,
      questions30d: r.questions_30d,
      lastAt: r.last_at,
    })),
    recent: ((recent.data ?? []) as QuestionRow[]).map((r) => ({
      id: r.id,
      at: r.at,
      personName: r.person_name,
      personRole: r.person_role,
      tool: r.tool,
      inputs: r.inputs ?? {},
      outcome: r.outcome,
      rows: r.rows_shown,
      ms: r.took_ms,
    })),
  };
}
