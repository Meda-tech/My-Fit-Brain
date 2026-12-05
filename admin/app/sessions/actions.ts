'use server';

import { readOnlyRefusal } from '../../lib/services/read-only';
import { revalidatePath } from 'next/cache';
import { markSessionDone } from '../../lib/services/sessions';

/** "Session done" with its notes: marks the session done, keeps the notes, and the CRM's next call is made. */
export async function markSessionDoneAction(sessionId: string, notes: string): Promise<{ success: boolean; error?: string }> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { success: false, error: blocked };
  const result = await markSessionDone(sessionId, notes);
  if (result.success) {
    revalidatePath('/sessions');
    revalidatePath('/crm');
    revalidatePath('/tasks');
    revalidatePath('/clients', 'layout');
  }
  return result;
}
