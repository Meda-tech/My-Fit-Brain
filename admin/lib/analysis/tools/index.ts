import { z } from 'zod';

import { guideText } from '../guide';
import { getCallReport } from './get-call-report';
import { getOpenTasks } from './get-open-tasks';
import { getOverview } from './get-overview';
import { listPurchases } from './list-purchases';
import { listStaff } from './list-staff';
import { defineTool, type AnalysisTool } from './types';

// Every tool of the analysis connector, in the order a person meets them. ALL of them only read.
// A new tool: its own file here, added to this list; the tests check its name, words and that it is read only.

const DATA_TOOLS = [getOverview, getCallReport, getOpenTasks, listPurchases, listStaff] as const;

const getGuide = defineTool({
  name: 'get_guide',
  title: 'Guide: what this shows and what the words mean',
  description:
    'Explains this connector: what it can answer, the list of tools, the periods, what the stages and call words mean ("on time", "not interested", "before the system"), what is never shown, and today\'s date in India. ' +
    'Call it first when unsure which tool fits, or when someone asks what a number means.',
  input: z.object({}),
  async run(_args, { now }) {
    return guideText(
      [...DATA_TOOLS, { name: 'get_guide', title: 'Guide: what this shows and what the words mean' }].map((t) => ({ name: t.name, title: t.title })),
      now,
    );
  },
});

export const TOOLS: readonly AnalysisTool[] = [getGuide, ...DATA_TOOLS] as unknown as readonly AnalysisTool[];
