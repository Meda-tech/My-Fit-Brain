import { PERIODS, nowLabel } from './dates';
import { PAYMENT_STATES, PAYMENT_STATE_LABELS, RESPONSE_LABELS, STAGES_NOW, STAGE_NOW_LABELS } from './format';

// What the connector tells an AI about itself. Pure text: no database.

export const SERVER_NAME = 'my-fit-brain-analysis';
export const SERVER_TITLE = 'My Fit Brain Analysis';
export const SERVER_VERSION = '0.4.0';

/** Sent once when a chat app connects. Short on purpose: the long version is the tool get_guide. */
export const INSTRUCTIONS = [
  'This connector answers questions about the My Fit Brain Assessments business: people who came, purchases, payments, the team\'s calls and whether they are made on time, report presentations, packages and sessions.',
  'It is READ ONLY. Nothing can be added, changed, sent or deleted through it, and it has no tool for that. If someone asks for a change, say it must be done in the admin app.',
  'A client is shown only as a name and the last 4 digits of the mobile number. Assessment answers, reports, notes and other private details are not available here: do not guess them.',
  'All dates and times are India time. Money is in Indian rupees. Give the numbers exactly as the tools return them and say which period they cover.',
  'When unsure which tool fits or what a word means (a stage, "on time", "before the system"), call get_guide first.',
  'For a number, prefer the summary tools (get_…); use the list tools (list_…, find_…) to see who is behind a number. A long list comes in pages: ask again with the next "page".',
].join('\n');

export interface ToolLine {
  name: string;
  title: string;
}

export interface ToolGroup {
  title: string;
  tools: ToolLine[];
}

/** The answer of get_guide. */
export function guideText(groups: ToolGroup[], now: Date): string {
  return [
    '# My Fit Brain Analysis: guide',
    `Now: ${nowLabel(now)}.`,
    '## What this is',
    'A read-only window on the My Fit Brain Assessments business, for the company\'s own senior team. It answers questions; it cannot change anything.',
    '## The business in one paragraph',
    'A person pays for an assessment (Intimacy "IA" or Mind "MA") on a pay page, then logs in and registers, completes the assessment, a coordinator books a report presentation with a counsellor, and after the presentation the client is offered a counselling package of sessions. ' +
      'A coordinator looks after the client up to the package; once the package starts, a CRM person takes over and books the sessions with counsellors.',
    '## The tools',
    ...groups.map((g) => [`**${g.title}**`, ...g.tools.map((t) => `- \`${t.name}\`: ${t.title}`)].join('\n')),
    'The get_… tools give numbers; the list_… and find_… tools give the rows behind them (50 a page, up to 200; ask again with "page": 2 for the next rows).',
    '## Periods',
    `Most tools take a period: ${PERIODS.join(', ')}; or your own dates as "from" and "to" (YYYY-MM-DD, India dates, both included). For one day give the same date in both. Weeks run Monday to Sunday.`,
    'Each tool says which date it places things on (the day paid, the first due time of a call, the slot date of a session …): two tools can give different counts for the same period for that reason.',
    '## Finding a person',
    'A staff member: by name or a part of it ("Reetu"). A client: by name or a part of it, the last 4 digits of the mobile number, or both ("Asha 4521"). Never a whole mobile number.',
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
    '**Money received**: paid and not refunded, counted on the day it was paid. An assessment costs a fixed price; a package is paid in parts.',
    '**Payment status** (the words of the Payments page):',
    ...PAYMENT_STATES.map((s) => `- ${s}: ${PAYMENT_STATE_LABELS[s]}${PAYMENT_NOTES[s] ? ` (${PAYMENT_NOTES[s]})` : ''}`),
    '**Manual payment**: recorded by staff with a proof (UPI, bank transfer, other) instead of paid through Razorpay. The accounts team checks each one ("accounts check: pending").',
    '**Package**: the counselling package offered after the report presentation. Its amount = the package price minus what was paid for the assessment. It STARTS (and moves from the coordinator to a CRM person) once the start amount is paid. Each session can be booked only when the payment plan\'s amount for it is paid (standard plan from Settings, or a custom plan made for that client) and the session before it is marked done.',
    '**Presentation / session states**: upcoming · done (marked by the counsellor) · not_marked_done (the slot is over and nobody marked it) · cancelled (presentations only).',
    '**Funnel**: of the people who started in a period, how many reached each later step (paid, assessment completed, presentation booked and done, package started). **Usual** time or delay = the middle value (half were faster, half slower).',
    '## What is never shown',
    'Full mobile numbers, email addresses, assessment answers, scores and reports, counsellor notes and session notes, what a client typed, payment proofs and gateway IDs. A client appears as a name and the last 4 digits of the mobile number.',
    '## Limits worth saying',
    '- The system keeps who has each client TODAY, not who had them earlier. After clients are moved to another staff member, older calls show under the new person. Who made each call is always kept.',
    '- Calls exist since go-live only; older purchases have no call history.',
    '- "Right now" numbers (stages, open tasks, balances, free slots) are as of the moment you ask.',
    '- City, state, gender and age band are available only as counts (get_client_summary), never per client.',
    '- Every question asked through this connector is kept in a usage log (who, which tool, which inputs, when) that the super admins can see.',
  ].join('\n\n');
}

const PAYMENT_NOTES: Partial<Record<(typeof PAYMENT_STATES)[number], string>> = {
  not_paid: 'the pay page was opened and the payment was not completed',
  failed: 'the bank or the gateway refused it',
  refund_needed: 'money to give back: an under-18 stop, or a second payment that arrived by mistake',
  cancelled: 'a manual payment cancelled by staff',
};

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
