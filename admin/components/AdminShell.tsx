import { cookies } from 'next/headers';
import { StaffRole } from '../lib/types';
import { hasAnalysisByRole } from '../lib/roles';
import { myAnalysisAccess } from '../lib/services/analysis-access';
import { getReadOnly } from '../lib/services/read-only';
import { AdminShellClient } from './AdminShellClient';
import { SIDEBAR_COOKIE } from './sidebar-cookie';

interface AdminShellProps {
  fullName: string;
  role: StaffRole;
  children: React.ReactNode;
}

export async function AdminShell({ fullName, role, children }: AdminShellProps) {
  const cookieStore = await cookies();
  const initialCollapsed = cookieStore.get(SIDEBAR_COOKIE)?.value === 'collapsed';
  // Read-only mode is only a banner here (every save checks the switch itself, on the server), so the page does not
  // wait for it: the answer follows the page and the banner shows when it is there.
  const readOnly = getReadOnly().then(
    (state) => state.on,
    () => false
  );

  // The "Analysis" menu item (the read-only connector for Claude): super admins and analysts by role, anyone else when
  // a super admin switched Analysis access on for them. Like the banner, the answer follows the page.
  const analysis = hasAnalysisByRole(role)
    ? Promise.resolve(true)
    : myAnalysisAccess().then(
        (allowed) => allowed,
        () => false
      );

  return (
    <AdminShellClient fullName={fullName} role={role} initialCollapsed={initialCollapsed} readOnly={readOnly} analysis={analysis}>
      {children}
    </AdminShellClient>
  );
}
