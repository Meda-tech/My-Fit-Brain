'use server';

import { readOnlyRefusal } from '../../lib/services/read-only';
import {
  createTeamMember,
  toggleTeamMemberStatus,
  resetTeamMemberPassword,
  moveCoordinatorClients,
  moveCounsellorClients,
  moveCrmClients,
} from '../../lib/services/team';
import { setAnalysisAccess } from '../../lib/services/analysis-access';
import { ROLE_LABELS } from '../../lib/roles';
import { revalidatePath } from 'next/cache';

export interface TeamActionState {
  success: boolean;
  error?: string;
  message?: string;
  /** Move clients (counsellors): the upcoming presentations the new counsellor is not free for. */
  clashes?: string[];
}

export async function createTeamMemberAction(
  prevState: TeamActionState | null,
  formData: FormData
): Promise<TeamActionState> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { success: false, error: blocked };
  const email = (formData.get('email') as string) || '';
  const fullName = (formData.get('fullName') as string) || '';
  const password = (formData.get('password') as string) || '';
  const role = (formData.get('role') as string) || '';

  const result = await createTeamMember({ email, fullName, password, role });

  if (!result.success || !result.data) {
    return { success: false, error: result.error || 'Failed to add team member.' };
  }

  revalidatePath('/team');
  revalidatePath('/dashboard');
  return {
    success: true,
    message: `${ROLE_LABELS[result.data.role]} ${result.data.full_name} added.`,
  };
}

export async function toggleStatusAction(
  profileId: string,
  newStatus: boolean
): Promise<TeamActionState> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { success: false, error: blocked };
  const result = await toggleTeamMemberStatus(profileId, newStatus);
  if (!result.success) {
    return { success: false, error: result.error };
  }
  revalidatePath('/team');
  revalidatePath('/dashboard');
  return { success: true };
}

export async function moveClientsAction(
  fromId: string,
  toId: string,
  role: 'coordinator' | 'counsellor' | 'crm'
): Promise<TeamActionState> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { success: false, error: blocked };
  if (role === 'crm') {
    const result = await moveCrmClients(fromId, toId);
    if (!result.success || !result.data) {
      return { success: false, error: result.error || 'The clients could not be moved.' };
    }
    revalidatePath('/team');
    revalidatePath('/crm');
    const { moved, toName } = result.data;
    return { success: true, message: `${moved} ${moved === 1 ? 'client' : 'clients'} moved to ${toName}.` };
  }
  if (role === 'counsellor') {
    const result = await moveCounsellorClients(fromId, toId);
    if (!result.success || !result.data) {
      return { success: false, error: result.error || 'The clients could not be moved.', clashes: result.clashes };
    }
    revalidatePath('/team');
    revalidatePath('/presentations');
    revalidatePath('/crm');
    const { clients, presentations, sessions, toName } = result.data;
    const parts = [`${clients} ${clients === 1 ? 'client' : 'clients'}`];
    if (presentations > 0) parts.push(`${presentations} upcoming ${presentations === 1 ? 'presentation' : 'presentations'}`);
    if (sessions > 0) parts.push(`${sessions} upcoming ${sessions === 1 ? 'session' : 'sessions'}`);
    const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
    return { success: true, message: `${list} moved to ${toName}.` };
  }
  const result = await moveCoordinatorClients(fromId, toId);
  if (!result.success || !result.data) {
    return { success: false, error: result.error || 'The clients could not be moved.' };
  }
  revalidatePath('/team');
  revalidatePath('/purchases');
  const { moved, toName } = result.data;
  return { success: true, message: `${moved} ${moved === 1 ? 'client' : 'clients'} moved to ${toName}.` };
}

/** Team: switch Analysis access (the read-only connector for Claude) on or off for one staff member. */
export async function setAnalysisAccessAction(profileId: string, on: boolean): Promise<TeamActionState> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { success: false, error: blocked };
  const result = await setAnalysisAccess(profileId, on);
  if (!result.success) {
    return { success: false, error: result.error };
  }
  revalidatePath('/team');
  revalidatePath('/analysis');
  return { success: true };
}

export async function resetPasswordAction(
  profileId: string,
  newPassword: string
): Promise<TeamActionState> {
  const blocked = await readOnlyRefusal();
  if (blocked) return { success: false, error: blocked };
  const result = await resetTeamMemberPassword(profileId, newPassword);
  if (!result.success) {
    return { success: false, error: result.error };
  }
  revalidatePath('/team');
  return { success: true, message: 'Password updated successfully.' };
}
