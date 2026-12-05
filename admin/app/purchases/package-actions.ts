'use server';

import { readOnlyRefusal } from '../../lib/services/read-only';
import { revalidatePath } from 'next/cache';
import {
  packageBalanceFor,
  packageReferenceUses,
  recordPackagePayment,
  savePackage,
  savePackageAmounts,
  type RecordPackageResult,
} from '../../lib/services/packages';
import { clearPackagePlan, savePackagePlan, type PlanResult } from '../../lib/services/package-plans';
import type { PackageBalance } from '../../lib/package';

/**
 * The package balance for "Add package payment" (package amount, paid so far, remaining, first minimum, start
 * amount; calculated by the database), or null when this staff member cannot add a payment for it now.
 */
export async function packageBalanceAction(purchaseId: string): Promise<PackageBalance | null> {
  if (typeof purchaseId !== 'string') return null;
  return packageBalanceFor(purchaseId);
}

export async function recordPackagePaymentAction(purchaseId: string, form: FormData): Promise<RecordPackageResult> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { ok: false, error: blocked };
  const result = await recordPackagePayment(purchaseId, form);
  if (result.ok) {
    revalidatePath('/purchases');
    revalidatePath('/tasks');
    revalidatePath('/payments/packages');
    revalidatePath('/crm');
  }
  return result;
}

/** Warning only (never blocks): how many other payments already use this reference. */
export async function packageReferenceUsedAction(reference: string): Promise<number> {
  if (typeof reference !== 'string' || reference.length > 200) return 0;
  return packageReferenceUses(reference);
}

export async function savePackageAction(fields: { name: string; sessions: string; frequency: string; price: string }): Promise<{ success: boolean; error?: string }> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { success: false, error: blocked };
  const result = await savePackage(fields);
  if (result.success) revalidatePath('/settings');
  return result;
}

/** Package amounts (super admins): first payment minimum, start amount, milestones; all typed in rupees. */
export async function savePackageAmountsAction(fields: {
  firstMin: string;
  start: string;
  milestones: { session: string; amount: string }[];
}): Promise<{ success: boolean; error?: string }> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { success: false, error: blocked };
  const result = await savePackageAmounts(fields);
  if (result.success) {
    revalidatePath('/settings');
    revalidatePath('/purchases');
    revalidatePath('/tasks');
    revalidatePath('/crm');
  }
  return result;
}

function plansChanged() {
  revalidatePath('/purchases');
  revalidatePath('/tasks');
  revalidatePath('/crm');
  revalidatePath('/follow-ups');
}

/**
 * Custom payment plan of one client package (super admins): the instalments, each "pay this amount before this
 * session", typed in rupees, and the reason. Replaces the plan in use.
 */
export async function savePackagePlanAction(purchaseId: string, rows: { session: string; amount: string }[], reason: string): Promise<PlanResult> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { ok: false, error: blocked };
  if (typeof purchaseId !== 'string') return { ok: false, error: 'This purchase was not found.' };
  const result = await savePackagePlan(purchaseId, rows, reason);
  if (result.ok) plansChanged();
  return result;
}

/** Back to the standard payment plan from Settings (super admins), with the reason. */
export async function clearPackagePlanAction(purchaseId: string, reason: string): Promise<PlanResult> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { ok: false, error: blocked };
  if (typeof purchaseId !== 'string') return { ok: false, error: 'This purchase was not found.' };
  const result = await clearPackagePlan(purchaseId, reason);
  if (result.ok) plansChanged();
  return result;
}
