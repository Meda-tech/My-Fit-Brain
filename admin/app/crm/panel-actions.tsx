'use server';

import { getCurrentStaff } from '../../lib/auth';
import { canViewCrm } from '../../lib/services/crm';
import { readCrmPanel } from '../../lib/services/crm-panel';
import { CrmPackagePanel } from '../../components/crm/CrmPackagePanel';
import { PanelNote } from '../../components/panel/PanelNote';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The side panel of one package, for a row opened in the browser (PanelHost): the CRM page does not load again. It
// only reads, with the same checks and the same reads as the page (a CRM their own clients' packages, super admins
// all). The reads run while React renders this component as the action's answer: only there does a request share its
// lookups (React cache()), as on a page.
async function CrmPanelLoader({ id }: { id: string }) {
  const staff = await getCurrentStaff();
  if (!staff || !canViewCrm(staff.profile.role)) return <PanelNote />;
  const panel = await readCrmPanel(id);
  if (!panel) return <PanelNote />;
  return (
    <CrmPackagePanel
      pkg={panel.pkg}
      payments={panel.payments}
      sessions={panel.sessions}
      calls={panel.calls}
      plans={panel.plans}
      closeHref="/crm"
      showCrm={staff.profile.role === 'super_admin'}
      now={new Date()}
    />
  );
}

export async function loadCrmPanelAction(id: string): Promise<React.ReactNode> {
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  return <CrmPanelLoader id={id} />;
}
