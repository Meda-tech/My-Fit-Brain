'use server';

import { revalidatePath } from 'next/cache';
import { bookSession, moveSession, sessionOptions, type SessionSlotInput } from '../../lib/services/sessions';
import type { SessionOptions } from '../../lib/sessions';
import { saveSessionFeedback } from '../../lib/services/feedback';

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

/** "Session N feedback" saved from Book session (the next session cannot be booked before it). */
export async function saveFeedbackAction(sessionId: string, rating: number, text: string): Promise<{ success: boolean; error?: string }> {
  const result = await saveSessionFeedback(sessionId, rating, text);
  if (result.success) {
    revalidatePath('/crm');
    revalidatePath('/tasks');
    revalidatePath('/sessions');
  }
  return result;
}

export async function bookSessionAction(input: SessionSlotInput): Promise<{ success: boolean; error?: string }> {
  const result = await bookSession(input);
  if (result.success) refresh();
  return result;
}

export async function moveSessionAction(input: SessionSlotInput): Promise<{ success: boolean; error?: string }> {
  const result = await moveSession(input);
  if (result.success) refresh();
  return result;
}
