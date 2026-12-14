import { z } from 'zod';

import type { Reader } from '../db';
import { EVERY, PERIODS, resolvePeriod, type Period, type PeriodName } from '../dates';
import { matchStaff, type StaffName } from '../format';
import { AskAgain } from './types';

// The inputs most tools share, written once so every tool asks for them in the same words.

/** `period`, or own dates `from` / `to`. */
export const periodInput = {
  period: z
    .enum(PERIODS)
    .optional()
    .describe('A ready period (India time, weeks run Monday to Sunday). Leave out when you give "from" / "to".'),
  from: z
    .string()
    .optional()
    .describe('First day, as YYYY-MM-DD (India date). For one day give the same date in "from" and "to". Own dates win over "period".'),
  to: z.string().optional().describe('Last day, as YYYY-MM-DD, included. Left out = up to today.'),
};

export function periodOf(args: { period?: string; from?: string; to?: string }, now: Date, fallback: PeriodName): Period {
  const result = resolvePeriod(args, now, fallback);
  if (!result.ok) throw new AskAgain(result.error);
  return result.period;
}

/** A staff member by name. */
export const staffInput = z
  .string()
  .max(80)
  .optional()
  .describe('A staff member by name, for example "Reetu". A part of the name is enough. Use list_staff to see the team.');

export async function allStaff(sql: Reader): Promise<StaffName[]> {
  return sql<StaffName[]>`SELECT staff_id, name, role, is_active FROM analysis.staff ORDER BY name`;
}

/** The staff member a question names, or nothing when no name was given. An unknown name is the person's to fix. */
export async function findStaff(sql: Reader, text: string | undefined): Promise<StaffName | null> {
  if (text === undefined || text.trim() === '') return null;
  const found = matchStaff(await allStaff(sql), text);
  if (!found.ok) throw new AskAgain(found.error);
  return found.staff;
}

/** How many rows of a list one answer may carry. */
export const LIST_DEFAULT = 50;
export const LIST_MAX = 200;
export const limitInput = z
  .number()
  .int()
  .min(1)
  .max(LIST_MAX)
  .optional()
  .describe(`How many rows to list (default ${LIST_DEFAULT}, at most ${LIST_MAX}). The totals always cover everything.`);

/** Which page of a long list. */
export const pageInput = z
  .number()
  .int()
  .min(1)
  .max(500)
  .optional()
  .describe('Which page of the list (default 1). To see the next rows, ask again with the same inputs and the next page number.');

/** How deep into a list a question may page. Beyond this the list is too long to read row by row. */
export const PAGE_ROWS_MAX = 10_000;

/** The rows one answer carries and where they start. */
export function pageOf(args: { limit?: number; page?: number }): { limit: number; page: number; offset: number } {
  const limit = args.limit ?? LIST_DEFAULT;
  const page = args.page ?? 1;
  const offset = (page - 1) * limit;
  if (offset >= PAGE_ROWS_MAX) {
    throw new AskAgain(`That is past row ${PAGE_ROWS_MAX.toLocaleString('en-IN')} of the list. Ask for a narrower list (a shorter period, one person, one status) instead of paging further.`);
  }
  return { limit, page, offset };
}

/** An assessment by its code. */
export const assessmentInput = z.string().max(20).optional().describe('Only this assessment, by its code: IA (Intimacy) or MA (Mind).');

export function assessmentOf(text: string | undefined): string | null {
  return text?.trim().toUpperCase() || null;
}

/** A client by name or by the last 4 digits of the mobile number. */
export const clientInput = z
  .string()
  .max(80)
  .optional()
  .describe('Only this client: a name or a part of it, the last 4 digits of the mobile number, or both ("Asha 4521").');

export interface ClientFilter {
  /** A pattern for the name ("%asha%"), or null. */
  name: string | null;
  /** The last 4 digits, or null. */
  ending: string | null;
  /** The filter in words, for the top of an answer. */
  text: string | null;
}

/**
 * What a question says about a client, as two plain values for a query: a name pattern and the last 4 digits.
 * A longer run of digits is refused: a full number is never searched (and never shown).
 */
export function clientFilter(input: string | undefined): ClientFilter {
  const raw = (input ?? '').trim();
  if (!raw) return { name: null, ending: null, text: null };
  const digits = raw.match(/\d+/g) ?? [];
  if (digits.some((d) => d.length > 4)) {
    throw new AskAgain('A client is found by name or by the LAST 4 digits of the mobile number, never by a whole number. Give the name, the last 4 digits, or both.');
  }
  const four = digits.filter((d) => d.length === 4);
  if (four.length > 1 || digits.some((d) => d.length < 4)) {
    throw new AskAgain('Give exactly the last 4 digits of the mobile number (for example 4521), with or without the name.');
  }
  const ending = four[0] ?? null;
  const words = raw.replace(/\d+/g, ' ').replace(/[(),.]/g, ' ').replace(/\b(mobile|number|ending|ends|with|in)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  if (words && words.length < 2 && !ending) throw new AskAgain('Give at least 2 letters of the client\'s name, or the last 4 digits of the mobile number.');
  const name = words ? `%${words.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const text = [words ? `"${words}"` : null, ending ? `mobile ending ${ending}` : null].filter(Boolean).join(', ');
  return { name, ending, text: `client: ${text}` };
}

/** Per day, week or month. */
export const everyInput = z.enum(EVERY).optional().describe('One row per day, week (Monday to Sunday) or month. Left out: days for up to a month, weeks for up to four months, months beyond.');

/** A staff member in the part they play for a list (a coordinator's clients, a counsellor's slots …). */
export function staffAs<R extends string>(staff: StaffName | null, roles: readonly R[], what: string): R | null {
  if (!staff) return null;
  if ((roles as readonly string[]).includes(staff.role)) return staff.role as R;
  throw new AskAgain(`${staff.name} is not ${what}. Use list_staff to see who is.`);
}
