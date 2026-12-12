import { requireSuperAdmin } from '../../lib/auth';
import { AdminShell } from '../../components/AdminShell';
import { analysisAccessGiven } from '../../lib/services/analysis-access';
import { coordinatorClientCounts, counsellorClientCounts, crmClientCounts, listTeam } from '../../lib/services/team';
import { TeamListClient } from './TeamListClient';

export const dynamic = 'force-dynamic';

// Team page (coordinators, counsellors, CRM, process coordinators and analysts), at /team. /coordinators redirects here.
export default async function TeamPage() {
  const staff = await requireSuperAdmin();
  const { profile } = staff;

  // Who has Analysis access switched on does not depend on the list: it is read at the same time.
  const analysisAccess = analysisAccessGiven();
  const team = await listTeam();
  const ids = (role: string) => team.filter((m) => m.role === role).map((m) => m.id);
  const [coordinatorCounts, counsellorCounts, crmCounts, analysis] = await Promise.all([
    coordinatorClientCounts(ids('coordinator')),
    counsellorClientCounts(ids('counsellor')),
    crmClientCounts(ids('crm')),
    analysisAccess,
  ]);

  return (
    <AdminShell fullName={profile.full_name} role={profile.role}>
      <TeamListClient initialTeam={team} clientCounts={{ ...coordinatorCounts, ...counsellorCounts, ...crmCounts }} analysisAccess={analysis} />
    </AdminShell>
  );
}
