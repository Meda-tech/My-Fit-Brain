import 'server-only';

import { createAdminClient } from '../supabase/admin';
import { challengeOf, fingerprint, newSecret, type AuthorizeRequest } from '../connect/oauth';

// Sign-in codes and passes of the analysis connector (migration 20261212100000_analysis_signin.sql).
//
// The code, the pass and the renewal key are made HERE (long random texts) and go to the app; the database gets only
// their fingerprints. This file reaches the database through five fixed functions and nothing else (no table is read
// or written directly; a test checks that). Whoever calls the token address has no staff session, so the server's own
// key is used; the functions themselves decide (who may use the connector, PKCE, one use, expiry).

/** The person a pass belongs to, as the connector sees them on every question. */
export interface PassPerson {
  passId: string;
  id: string;
  name: string;
  role: string;
}

/** refused = the answer is no. unavailable = it could not be asked (settings, database), so nobody should be told "no". */
type Failed = { ok: false; reason: 'refused' | 'unavailable' };

async function call<T>(fn: string, args: Record<string, unknown>): Promise<{ data: T } | null> {
  try {
    const { data, error } = await createAdminClient().rpc(fn, args);
    if (error) {
      console.error(`[analysis sign-in] ${fn} failed:`, error.message);
      return null;
    }
    return { data: data as T };
  } catch (err) {
    console.error(`[analysis sign-in] ${fn} failed:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** The person pressed Allow: a code for the app. refused = this person may not use the connector. */
export async function makeCode(profileId: string, request: AuthorizeRequest): Promise<{ ok: true; code: string } | Failed> {
  const code = newSecret('code');
  const made = await call<boolean>('analysis_code_add', {
    p_profile: profileId,
    p_code_hash: fingerprint(code),
    p_app_name: request.app.name,
    p_client_id: request.clientId,
    p_redirect_uri: request.redirectUri,
    p_challenge: request.challenge,
    p_resource: request.resource,
  });
  if (!made) return { ok: false, reason: 'unavailable' };
  return made.data === true ? { ok: true, code } : { ok: false, reason: 'refused' };
}

export interface NewPass {
  ok: true;
  access: string;
  refresh: string;
  /** Seconds the pass is good for. */
  expiresIn: number;
}

/** The app exchanges its code for a pass. The app's secret (`verifier`) must match what it showed at the start (PKCE). */
export async function redeemCode(input: {
  code: string;
  verifier: string;
  clientId: string | null;
  redirectUri: string | null;
  resource: string | null;
}): Promise<NewPass | Failed> {
  const access = newSecret('access');
  const refresh = newSecret('refresh');
  const made = await call<number | null>('analysis_code_redeem', {
    p_code_hash: fingerprint(input.code),
    p_challenge: challengeOf(input.verifier),
    p_client_id: input.clientId,
    p_redirect_uri: input.redirectUri,
    p_resource: input.resource,
    p_access_hash: fingerprint(access),
    p_refresh_hash: fingerprint(refresh),
  });
  if (!made) return { ok: false, reason: 'unavailable' };
  return typeof made.data === 'number' ? { ok: true, access, refresh, expiresIn: made.data } : { ok: false, reason: 'refused' };
}

/** The app renews its pass. Both the pass and the renewal key change. */
export async function renewPass(input: { refresh: string; clientId: string | null; resource: string | null }): Promise<NewPass | Failed> {
  const access = newSecret('access');
  const refresh = newSecret('refresh');
  const made = await call<number | null>('analysis_pass_renew', {
    p_refresh_hash: fingerprint(input.refresh),
    p_client_id: input.clientId,
    p_resource: input.resource,
    p_access_hash: fingerprint(access),
    p_new_refresh_hash: fingerprint(refresh),
  });
  if (!made) return { ok: false, reason: 'unavailable' };
  return typeof made.data === 'number' ? { ok: true, access, refresh, expiresIn: made.data } : { ok: false, reason: 'refused' };
}

/**
 * Every question: is the pass good, and whose is it? The database checks again that the person is still active and
 * still allowed, so Make inactive or Analysis access off works at once.
 */
export async function checkPass(access: string): Promise<{ ok: true; person: PassPerson } | Failed> {
  type Row = { pass_id: string; person_id: string; person_name: string; person_role: string };
  const found = await call<Row[] | null>('analysis_pass_check', { p_access_hash: fingerprint(access) });
  if (!found) return { ok: false, reason: 'unavailable' };
  const row = Array.isArray(found.data) ? found.data[0] : null;
  if (!row) return { ok: false, reason: 'refused' };
  return { ok: true, person: { passId: row.pass_id, id: row.person_id, name: row.person_name, role: row.person_role } };
}

/** Disconnect: the person ends their own pass, a super admin anyone's (the database decides). */
export async function endPass(passId: string, byProfileId: string): Promise<{ ok: true; ended: boolean } | Failed> {
  const done = await call<boolean>('analysis_pass_end', { p_pass: passId, p_by: byProfileId });
  if (!done) return { ok: false, reason: 'unavailable' };
  return { ok: true, ended: done.data === true };
}
