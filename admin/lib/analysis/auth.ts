import { timingSafeEqual } from 'node:crypto';

// Who may ask the analysis connector. No Next.js or database imports, so this runs before anything is read.
//
// STEP 2 (owner, 2026-12-12): there is no sign-in yet. The only way in is a developer key, and only on a developer's
// computer: a production build (Vercel, `next start`) refuses EVERY request, whatever key it carries. The real
// sign-in (the admin login with an Allow screen, a pass per person) comes in step 3 and replaces this file's key.

/** A developer key shorter than this is not accepted (so a short, guessable one can never open the door). */
export const DEV_TOKEN_MIN = 40;

export interface Caller {
  /** Shown in the server log only. */
  name: string;
  kind: 'developer';
}

type Env = Record<string, string | undefined>;

/** The developer key works only outside a production build. */
export function devKeyAllowed(env: Env = process.env): boolean {
  return env.NODE_ENV !== 'production' && env.VERCEL_ENV !== 'production';
}

/**
 * The caller behind `Authorization: Bearer <key>`, or null. Closed unless everything is right: not a production
 * build, a key of at least 40 characters set on the server, and the same key in the request (compared in constant
 * time).
 */
export function callerOf(header: string | null, env: Env = process.env): Caller | null {
  if (!devKeyAllowed(env)) return null;
  const expected = env.ANALYSIS_DEV_TOKEN;
  if (!expected || expected.length < DEV_TOKEN_MIN) return null;
  const match = /^Bearer (\S+)$/.exec(header ?? '');
  if (!match) return null;
  const given = Buffer.from(match[1], 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  return { name: 'developer key', kind: 'developer' };
}
