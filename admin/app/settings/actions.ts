'use server';

import { revalidatePath } from 'next/cache';
import { setReadOnly } from '../../lib/services/read-only';

/** Settings: read-only mode on or off (super admins). Every page shows or hides its banner at once. */
export async function setReadOnlyAction(on: boolean): Promise<{ success: boolean; error?: string }> {
  const result = await setReadOnly(on);
  if (result.success) revalidatePath('/', 'layout');
  return result;
}
