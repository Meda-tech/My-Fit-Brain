'use server';

import { readOnlyRefusal } from '../../lib/services/read-only';
import { revalidatePath } from 'next/cache';
import { markCall, type MarkCallInput } from '../../lib/services/calls';

export async function markCallAction(input: MarkCallInput): Promise<{ success: boolean; error?: string }> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { success: false, error: blocked };
  const result = await markCall(input);
  if (result.success) {
    revalidatePath('/tasks');
    revalidatePath('/purchases');
    revalidatePath('/crm');
  }
  return result;
}
