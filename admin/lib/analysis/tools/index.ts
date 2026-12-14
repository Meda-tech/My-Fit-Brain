import { z } from 'zod';

import { guideText } from '../guide';
import { findClients } from './find-clients';
import { getCallReport } from './get-call-report';
import { getClientSummary } from './get-client-summary';
import { getClientTimeline } from './get-client-timeline';
import { getCounsellorAvailability } from './get-counsellor-availability';
import { getFunnel } from './get-funnel';
import { getOpenTasks } from './get-open-tasks';
import { getOverview } from './get-overview';
import { getPaymentSummary } from './get-payment-summary';
import { getPurchaseSummary } from './get-purchase-summary';
import { getSessionSummary } from './get-session-summary';
import { getTeamScorecard } from './get-team-scorecard';
import { getTrend } from './get-trend';
import { listCallAttempts } from './list-call-attempts';
import { listCalls } from './list-calls';
import { listNotInterested } from './list-not-interested';
import { listPackages } from './list-packages';
import { listPayments } from './list-payments';
import { listPendingMoney } from './list-pending-money';
import { listPresentations } from './list-presentations';
import { listPurchases } from './list-purchases';
import { listSessions } from './list-sessions';
import { listStaff } from './list-staff';
import { defineTool, type AnalysisTool } from './types';

// Every tool of the analysis connector, grouped the way a person thinks about the business. ALL of them only read.
// A new tool: its own file here, added to one group; the tests check its name, words and that it is read only.

interface Named {
  name: string;
  title: string;
}

function group(title: string, ...tools: Named[]): { title: string; tools: readonly AnalysisTool[] } {
  return { title, tools: tools as unknown as readonly AnalysisTool[] };
}

const GROUPS = [
  group('The whole business', getOverview, getFunnel, getTrend),
  group('Clients and purchases', getPurchaseSummary, listPurchases, listNotInterested, getClientSummary, findClients, getClientTimeline),
  group('The team and its calls', listStaff, getTeamScorecard, getCallReport, getOpenTasks, listCalls, listCallAttempts),
  group('Money', getPaymentSummary, listPayments, listPendingMoney),
  group('Presentations, packages and sessions', listPresentations, getCounsellorAvailability, listPackages, listSessions, getSessionSummary),
];

const GUIDE = { name: 'get_guide', title: 'Guide: what this shows and what the words mean' };

const getGuide = defineTool({
  name: GUIDE.name,
  title: GUIDE.title,
  description:
    'Explains this connector: what it can answer, the list of tools by topic, the periods, what the stages, call and payment words mean ("on time", "not interested", "before the system", "received"), what is never shown, and today\'s date in India. ' +
    'Call it first when unsure which tool fits, or when someone asks what a number means.',
  input: z.object({}),
  async run(_args, { now }) {
    return guideText(
      [{ title: 'Start here', tools: [GUIDE] }, ...GROUPS.map((g) => ({ title: g.title, tools: g.tools.map((t) => ({ name: t.name, title: t.title })) }))],
      now,
    );
  },
});

export const TOOLS: readonly AnalysisTool[] = [getGuide as unknown as AnalysisTool, ...GROUPS.flatMap((g) => g.tools)];
