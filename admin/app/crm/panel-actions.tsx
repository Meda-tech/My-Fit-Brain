'use server';

import { requireStaff } from '../../lib/auth';
import { canViewCrm } from '../../lib/services/crm';
import { readCrmPanel } from '../../lib/services/crm-panel';
import { CrmPackagePanel } from '../../components/crm/CrmPackagePanel';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The side panel of one package, for a row opened in the browser (PanelHost): the CRM page does not load again. It
// only reads, with the same checks and the same reads as the page (a CRM their own clients' packages, super admins
// all); null when the package is not this staff member's.
export async function loadCrmPanelAction(id: string): Promise<React.ReactNode> {
  const { profile } = await requireStaff();
  if (!canViewCrm(profile.role) || typeof id !== 'string' || !UUID.test(id)) return null;
  const panel = await readCrmPanel(id);
  if (!panel) return null;
  return (
    <CrmPackagePanel
      pkg={panel.pkg}
      payments={panel.payments}
      sessions={panel.sessions}
      calls={panel.calls}
      plans={panel.plans}
      closeHref="/crm"
      showCrm={profile.role === 'super_admin'}
      now={new Date()}
    />
  );
}
