'use server';

import { readOnlyRefusal } from '../../lib/services/read-only';
import { revalidatePath } from 'next/cache';
import { bookSession, moveSession, sessionOptions, type SessionSlotInput } from '../../lib/services/sessions';
import type { SessionOptions } from '../../lib/sessions';

const LOAD_FAILED = 'The free slots could not be loaded. Please try again.';

/** The dates, reasons and free slots for "Book session" (no session) or "Reschedule" (that session). */
export async function sessionOptionsAction(packageId: string, sessionId: string | null): Promise<{ options: SessionOptions | null; error?: string }> {
  try {
    const options = await sessionOptions(packageId, sessionId);
    return options ? { options } : { options: null, error: LOAD_FAILED };
  } catch {
    return { options: null, error: LOAD_FAILED };
  }
}

function refresh() {
  revalidatePath('/crm');
  revalidatePath('/tasks');
  revalidatePath('/availability');
}

export async function bookSessionAction(input: SessionSlotInput): Promise<{ success: boolean; error?: string }> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { success: false, error: blocked };
  const result = await bookSession(input);
  if (result.success) refresh();
  return result;
}

export async function moveSessionAction(input: SessionSlotInput): Promise<{ success: boolean; error?: string }> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { success: false, error: blocked };
  const result = await moveSession(input);
  if (result.success) refresh();
  return result;
}
