import { z } from 'zod';

import type { Reader } from '../db';
import { PERIODS, resolvePeriod, type Period, type PeriodName } from '../dates';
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
