'use server';

import { getCurrentStaff } from '../../lib/auth';
import { canViewPurchases, getPurchase } from '../../lib/services/purchases';
import { PurchasePanel } from '../../components/purchases/PurchasePanel';
import { PanelNote } from '../../components/panel/PanelNote';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The page the row was opened on: Purchases, My tasks, or the Purchases section of a client's page. */
type Where = 'purchases' | 'tasks' | 'clients';
const CLOSE_HREF: Record<Where, string> = { purchases: '/purchases', tasks: '/tasks', clients: '/clients' };

// The side panel of one purchase, for a row opened in the browser (PanelHost): the list page does not load again.
// It only reads, with the same checks and the same reads as the pages: getPurchase() uses the staff member's own
// session, so the database decides (a coordinator only their own clients' rows).
//
// The reads run while React renders this component as the action's answer, NOT in the action itself: only there
// does a request share its lookups (React cache(): the staff member, the staff names, the package amounts). Read in
// the action's own body, each of them would be fetched again by every service that asks.
async function PurchasePanelLoader({ where, id }: { where: Where; id: string }) {
  const staff = await getCurrentStaff();
  if (!staff || !canViewPurchases(staff.profile.role)) return <PanelNote />;
  const purchase = await getPurchase(id);
  if (!purchase) return <PanelNote />;
  const superAdmin = staff.profile.role === 'super_admin';
  return (
    <PurchasePanel
      purchase={purchase}
      closeHref={CLOSE_HREF[where]}
      now={new Date()}
      canCancelBooking={superAdmin}
      canReschedule={superAdmin || staff.profile.role === 'coordinator'}
    />
  );
}

export async function loadPurchasePanelAction(where: Where, id: string): Promise<React.ReactNode> {
  if (!Object.hasOwn(CLOSE_HREF, where) || typeof id !== 'string' || !UUID.test(id)) return null;
  return <PurchasePanelLoader where={where} id={id} />;
}
