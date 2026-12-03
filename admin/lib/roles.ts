import { STAFF_ROLES, type StaffRole } from './options';

export const ROLE_LABELS: Record<StaffRole, string> = {
  super_admin: 'Super Admin',
  coordinator: 'Coordinator',
  counsellor: 'Counsellor',
  crm: 'CRM',
  pc: 'Process Coordinator',
};

/**
 * CRM staff work only on the CRM page (package purchases of their own clients). Every other page sends them there,
 * and the database closes clients, assessments and reports for a CRM login (migration 20261124000000).
 */
export const CRM_HOME = '/crm';
export function isCrm(role: string): boolean {
  return role === 'crm';
}

/**
 * The process coordinator (PC, owner 2026-12-03) follows up with the team, never with clients: one page, Team
 * follow-ups (read only). Every other page sends them there, and the database closes clients, assessments and reports
 * for a PC login (migration 20261203100000).
 */
export const PC_HOME = '/follow-ups';
export function isPc(role: string): boolean {
  return role === 'pc';
}

/** Staff who work on their own pages only (CRM, PC): where every other page sends them. null = the normal menu. */
export function limitedHome(role: string): string | null {
  if (isCrm(role)) return CRM_HOME;
  if (isPc(role)) return PC_HOME;
  return null;
}

/** The CRM page's filter value for packages that wait for a CRM person. */
export const CRM_NOT_ASSIGNED = 'none';

// Roles a super admin can provision on the Team page. Super admins are set up by the owner.
export const TEAM_ROLES = STAFF_ROLES.filter(
  (role): role is Exclude<StaffRole, 'super_admin'> => role !== 'super_admin'
);
export type TeamRole = (typeof TEAM_ROLES)[number];

export function isTeamRole(value: unknown): value is TeamRole {
  return (TEAM_ROLES as readonly unknown[]).includes(value);
}
