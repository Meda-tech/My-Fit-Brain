'use server';

import { requireStaff } from '../../lib/auth';
import { PurchasePanel } from '../../components/purchases/PurchasePanel';
import { canViewPurchases, getPurchase } from '../../lib/services/purchases';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only reads (listed in test/read-only.test.ts). The right-side panel of one purchase, for a row opened on Purchases
// or My tasks without loading the list again (components/panel/PanelHost). The same rules as the page: super admins
// and coordinators, and the row is read with the staff member's own session, so a coordinator gets only their own
// clients' rows (RLS). Null when the row does not exist or is not theirs.
export async function loadPurchasePanelAction(where: 'purchases' | 'tasks', id: string): Promise<React.ReactNode> {
  const { profile } = await requireStaff();
  if (!canViewPurchases(profile.role) || typeof id !== 'string' || !UUID.test(id)) return null;
  const purchase = await getPurchase(id);
  if (!purchase) return null;
  const superAdmin = profile.role === 'super_admin';
  return (
    <PurchasePanel
      purchase={purchase}
      closeHref={where === 'tasks' ? '/tasks' : '/purchases'}
      now={new Date()}
      canCancelBooking={superAdmin}
      canReschedule={superAdmin || profile.role === 'coordinator'}
    />
  );
}
