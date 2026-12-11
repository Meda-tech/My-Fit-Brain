'use server';

import { requireStaff } from '../../lib/auth';
import { canViewFollowUps, followUpJourney } from '../../lib/services/follow-ups';
import { FollowJourneyPanel } from '../../components/follow-ups/FollowJourneyPanel';

const TASK_ID = /^(call|presentation|session):[0-9a-f-]{36}$/i;

// The journey behind one task of Team follow-ups, for a row opened in the browser (PanelHost): the page does not
// load again. It only reads, with the same checks as the page: the process coordinator and super admins, and only a
// task that is in this person's own list (followUpJourney()); null otherwise.
export async function loadFollowPanelAction(id: string): Promise<React.ReactNode> {
  const { profile } = await requireStaff();
  if (!canViewFollowUps(profile.role) || typeof id !== 'string' || !TASK_ID.test(id)) return null;
  const journey = await followUpJourney(id);
  if (!journey) return null;
  return <FollowJourneyPanel journey={journey} closeHref="/follow-ups" now={new Date()} />;
}
