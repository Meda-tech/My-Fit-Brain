import { cookies } from 'next/headers';
import { StaffRole } from '../lib/types';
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

  return (
    <AdminShellClient fullName={fullName} role={role} initialCollapsed={initialCollapsed} readOnly={readOnly}>
      {children}
    </AdminShellClient>
  );
}
