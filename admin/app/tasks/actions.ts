'use server';

import { revalidatePath } from 'next/cache';
import { markCall, type MarkCallInput } from '../../lib/services/calls';
import { feedbackNeedOfCall } from '../../lib/services/feedback';

export async function markCallAction(input: MarkCallInput): Promise<{ success: boolean; error?: string }> {
  const result = await markCall(input);
  if (result.success) {
    revalidatePath('/tasks');
    revalidatePath('/purchases');
    revalidatePath('/crm');
    revalidatePath('/sessions');
  }
  return result;
}

/**
 * The "Session N feedback" form this call needs before Talked to client (a Session booking, Instalment or Final
 * feedback call whose session has no feedback yet), or null.
 */
export async function feedbackNeedAction(callId: string): Promise<{ sessionId: string; sessionNo: number } | null> {
  try {
    return await feedbackNeedOfCall(callId);
  } catch {
    return null;
  }
}
