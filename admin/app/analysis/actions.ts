'use server';

import { revalidatePath } from 'next/cache';

import { ANALYSIS_PAGE } from '../../lib/connect/paths';
import { disconnect } from '../../lib/services/analysis-access';

/**
 * Analysis page: end one connection of the analysis connector (your own; a super admin anyone's).
 *
 * Not guarded by Read-only mode on purpose: disconnecting is a sign-out, not a change to the business data, and it
 * must work at any time (listed with the switch itself in test/read-only.test.ts).
 */
export async function disconnectAnalysisAction(passId: string): Promise<{ success: boolean; error?: string }> {
  const result = await disconnect(typeof passId === 'string' ? passId : '');
  revalidatePath(ANALYSIS_PAGE);
  return result;
}
