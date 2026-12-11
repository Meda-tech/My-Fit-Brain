'use server';

import { getCurrentStaff } from '../../lib/auth';
import { canViewFollowUps, followUpJourney } from '../../lib/services/follow-ups';
import { FollowJourneyPanel } from '../../components/follow-ups/FollowJourneyPanel';
import { PanelNote } from '../../components/panel/PanelNote';

const TASK_ID = /^(call|presentation|session):[0-9a-f-]{36}$/i;

// The journey behind one task of Team follow-ups, for a row opened in the browser (PanelHost): the page does not
// load again. It only reads, with the same checks as the page: the process coordinator and super admins, and only a
// task that is in this person's own list (followUpJourney()). The reads run while React renders this component as
// the action's answer: only there does a request share its lookups (React cache()), as on a page.
async function FollowPanelLoader({ id }: { id: string }) {
  const staff = await getCurrentStaff();
  if (!staff || !canViewFollowUps(staff.profile.role)) return <PanelNote />;
  const journey = await followUpJourney(id);
  if (!journey) return <PanelNote />;
  return <FollowJourneyPanel journey={journey} closeHref="/follow-ups" now={new Date()} />;
}

export async function loadFollowPanelAction(id: string): Promise<React.ReactNode> {
  if (typeof id !== 'string' || !TASK_ID.test(id)) return null;
  return <FollowPanelLoader id={id} />;
}
