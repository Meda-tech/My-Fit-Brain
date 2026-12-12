import { PERIODS, nowLabel } from './dates';
import { RESPONSE_LABELS, STAGES_NOW, STAGE_NOW_LABELS } from './format';

// What the connector tells an AI about itself. Pure text: no database.

export const SERVER_NAME = 'my-fit-brain-analysis';
export const SERVER_TITLE = 'My Fit Brain Analysis';
export const SERVER_VERSION = '0.2.0';

/** Sent once when a chat app connects. Short on purpose: the long version is the tool get_guide. */
export const INSTRUCTIONS = [
  'This connector answers questions about the My Fit Brain Assessments business: people who came, purchases, payments, the team\'s calls and whether they are made on time, report presentations, packages and sessions.',
  'It is READ ONLY. Nothing can be added, changed, sent or deleted through it, and it has no tool for that. If someone asks for a change, say it must be done in the admin app.',
  'A client is shown only as a name and the last 4 digits of the mobile number. Assessment answers, reports, notes and other private details are not available here: do not guess them.',
  'All dates and times are India time. Money is in Indian rupees. Give the numbers exactly as the tools return them and say which period they cover.',
  'When unsure which tool fits or what a word means (a stage, "on time", "before the system"), call get_guide first.',
].join('\n');

export interface ToolLine {
  name: string;
  title: string;
}

/** The answer of get_guide. */
export function guideText(tools: ToolLine[], now: Date): string {
  return [
    '# My Fit Brain Analysis: guide',
    `Now: ${nowLabel(now)}.`,
    '## What this is',
    'A read-only window on the My Fit Brain Assessments business, for the company\'s own senior team. It answers questions; it cannot change anything.',
    '## The business in one paragraph',
    'A person pays for an assessment (Intimacy "IA" or Mind "MA") on a pay page, then logs in and registers, completes the assessment, a coordinator books a report presentation with a counsellor, and after the presentation the client is offered a counselling package of sessions. ' +
      'A coordinator looks after the client up to the package; once the package starts, a CRM person takes over and books the sessions with counsellors.',
    '## The tools',
    ...tools.map((t) => `- \`${t.name}\`: ${t.title}`),
    '## Periods',
    `Most tools take a period: ${PERIODS.join(', ')}; or your own dates as "from" and "to" (YYYY-MM-DD, India dates, both included). For one day give the same date in both. Weeks run Monday to Sunday.`,
    '## What the words mean',
    '**Stage (where a purchase stands today)**',
    ...STAGES_NOW.map((s) => `- ${s}: ${STAGE_NOW_LABELS[s]}${STAGE_NOTES[s] ? ` (${STAGE_NOTES[s]})` : ''}`),
    '**Calls and "on time"**',
    '- The system gives the team a call for each step a client has not done: Payment call (tried, not paid), Assessment call (paid, assessment not completed), Booking call (assessment completed, presentation not booked), Package call (presentation done), Pending payment call (package part paid). CRM calls: Welcome, Reminder (before each session), Session booking, Instalment.',
    '- A call is due 2 working hours after it starts. Working hours: Monday to Saturday, 9 am to 6 pm India time; Sunday off.',
    '- What happened to a call by its first due time:',
    ...Object.entries(RESPONSE_LABELS).map(([key, label]) => `  - ${key}: ${label}`),
    '- A call closes by itself when the client does the step (pays, completes, books). The team never "closes" a call; they mark each call they make: Talked to client, Not picked / Call later (with a follow-up time), or Not interested.',
    '**Not interested**: the client said no on a call (allowed after at least 2 calls). The purchase stops there.',
    '**Before the system**: paid before the team started using this system (go-live); those purchases were not followed up here and are never late.',
    '**Money received**: paid and not refunded. An assessment costs a fixed price; a package is paid in parts.',
    '## What is never shown',
    'Full mobile numbers, email addresses, assessment answers, scores and reports, counsellor notes and session notes, what a client typed, payment proofs and gateway IDs. A client appears as a name and the last 4 digits of the mobile number.',
    '## Limits worth saying',
    '- The system keeps who has each client TODAY, not who had them earlier. After clients are moved to another staff member, older calls show under the new person. Who made each call is always kept.',
    '- Calls exist since go-live only; older purchases have no call history.',
    '- "Right now" numbers (stages, open tasks) are as of the moment you ask.',
  ].join('\n\n');
}

const STAGE_NOTES: Partial<Record<(typeof STAGES_NOW)[number], string>> = {
  payment: 'tried on the pay page, not paid yet',
  assessment_not_started: 'paid, has not begun the assessment',
  assessment_started: 'began the assessment, not finished',
  presentation_booking: 'assessment completed, report presentation not booked yet',
  report_presentation: 'presentation booked, not done yet',
  package_call: 'presentation done, package offered',
  package_started: 'paid enough for the package to start; now with a CRM person',
  all_done: 'nothing is open on it',
  none: 'refunded or cancelled',
};
