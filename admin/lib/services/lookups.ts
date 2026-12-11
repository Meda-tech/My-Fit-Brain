import 'server-only';
import { cache } from 'react';
import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { getCurrentStaff } from '../auth';

// Small lookups that several reads of one page need. Each is read ONCE per request (React cache()), and a read that
// will need them starts them early with preload(), so they travel to the database together with its main query
// instead of in a later trip.

/**
 * Every staff member's name, by profile id. Read with the service role (a coordinator cannot read other profiles
 * under RLS), so only for a signed-in, active staff member; the names are used on the server to label rows.
 */
export const staffNames = cache(async (): Promise<Map<string, string>> => {
  if (!(await getCurrentStaff())) return new Map();
  const { data } = await createAdminClient().from('profiles').select('id, full_name');
  return new Map(((data ?? []) as { id: string; full_name: string }[]).map((p) => [p.id, p.full_name]));
});

/** Each assessment's name, by its code (every signed-in user may read the names). */
export const questionnaireNames = cache(async (): Promise<Map<string, string>> => {
  const db = await createClient();
  const { data } = await db.from('questionnaires').select('code, name_en');
  return new Map(((data ?? []) as { code: string; name_en: string }[]).map((t) => [t.code, t.name_en]));
});

/** Starts reads whose results are asked for later, without waiting for them now. */
export function preload(...reads: Promise<unknown>[]): void {
  // Whoever awaits the read later gets its error; here it must not count as an unhandled one.
  for (const read of reads) read.catch(() => {});
}
