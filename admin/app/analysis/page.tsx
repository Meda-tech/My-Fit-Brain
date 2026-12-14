import type { Metadata } from 'next';
import { CircleOff, PlugZap } from 'lucide-react';

import { AdminShell } from '../../components/AdminShell';
import { CopyButton } from '../../components/CopyButton';
import { PageHeader } from '../../components/PageHeader';
import { DisconnectButton } from '../../components/analysis/DisconnectButton';
import { Card, Notice, Pill } from '../../components/brand';
import { formatDateTime } from '../../components/payments/format';
import { TOOLS } from '../../lib/analysis/tools';
import { OUTCOME_WORDS, inputsText, plainName, tookText } from '../../lib/analysis/usage-text';
import { requireStaff } from '../../lib/auth';
import { endedText, splitConnections } from '../../lib/connect/connections';
import { addresses } from '../../lib/connect/oauth';
import { ROLE_LABELS } from '../../lib/roles';
import { listConnections, myAnalysisAccess, type Connection } from '../../lib/services/analysis-access';
import { RECENT_QUESTIONS, usageForAdmins, type Usage } from '../../lib/services/analysis-usage';
import { ADMIN_URL } from '../../lib/site';
import { isStaffRole } from '../../lib/options';

// Analysis: how to connect your own Claude to the read-only analysis connector, and your connections (a super admin
// sees everyone's, and the questions that were asked). Every staff member can open it; who may connect is decided by
// role or by the Team switch.

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'My Fit Brain' };

const ASK = ['How is this month going, compared with last month?', 'Is everyone calling on time this week?', 'Which package payments are still to come?'];

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-mist text-[14px] font-semibold text-teal">
        {n}
      </span>
      <div className="min-w-0 flex-1 text-[15px] leading-6 text-ink-soft">{children}</div>
    </li>
  );
}

function roleText(role: string): string {
  return isStaffRole(role) ? ROLE_LABELS[role] : role;
}

function ConnectionRow({ c, showPerson, now }: { c: Connection; showPerson: boolean; now: number }) {
  const ended = endedText(c, now);
  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <div className="min-w-0">
        <p className="m-0 flex flex-wrap items-center gap-2 font-semibold text-ink">
          <span>{showPerson ? c.personName : c.appName}</span>
          {showPerson && <Pill className="whitespace-nowrap">{roleText(c.personRole)}</Pill>}
          {showPerson && <span className="text-[14px] font-normal text-ink-muted">{c.appName}</span>}
        </p>
        <p className="m-0 mt-1 text-[14px] leading-5.5 text-ink-soft">
          Connected {formatDateTime(c.connectedAt)} · {c.lastUsedAt ? `last used ${formatDateTime(c.lastUsedAt)}` : 'not used yet'}
        </p>
        {ended && (
          <p className="m-0 mt-1 text-[14px] leading-5.5 text-ink-muted">
            {ended}
            {c.endedAt ? ` · ${formatDateTime(c.endedAt)}` : ''}
          </p>
        )}
      </div>
      {c.live && <DisconnectButton passId={c.id} who={showPerson ? c.personName : c.appName} />}
    </li>
  );
}

const TOOL_TITLES = new Map(TOOLS.map((tool) => [tool.name, tool.title]));

/** Super admins: who asked how much, and the latest questions (never the answers). */
function QuestionsAsked({ usage }: { usage: Usage }) {
  const asked = usage.people.filter((p) => p.questions30d > 0);
  return (
    <Card className="mt-6 max-w-280 overflow-hidden">
      <div className="border-b border-sand p-4 sm:p-5">
        <h2 className="m-0 text-[20px] font-medium leading-[1.3] text-ink">Questions asked</h2>
        <p className="m-0 mt-1 text-[14px] leading-5.5 text-ink-muted">
          Every question asked through the connector is kept: who asked, what and when. The answers are not kept.
        </p>
      </div>
      {asked.length === 0 ? (
        <p className="m-0 p-5 text-[15px] text-ink-soft">No question was asked in the last 30 days.</p>
      ) : (
        <ul className="divide-y divide-sand">
          {asked.map((p) => (
            <li key={p.personId} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <p className="m-0 flex flex-wrap items-center gap-2 font-semibold text-ink">
                <span>{p.personName}</span>
                <Pill className="whitespace-nowrap">{roleText(p.personRole)}</Pill>
              </p>
              <p className="m-0 text-[14px] leading-5.5 text-ink-soft">
                {p.questions7d} in the last 7 days · {p.questions30d} in the last 30 days · last asked {formatDateTime(p.lastAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {usage.recent.length > 0 && (
        <details className="border-t border-sand">
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-[14px] font-medium text-teal sm:px-5">
            Latest questions ({usage.recent.length === RECENT_QUESTIONS ? `last ${RECENT_QUESTIONS}` : usage.recent.length})
          </summary>
          <ul className="divide-y divide-sand border-t border-sand">
            {usage.recent.map((q) => (
              <li key={q.id} className="p-4 sm:px-5">
                <p className="m-0 flex flex-wrap items-center gap-2 font-semibold text-ink">
                  <span>{TOOL_TITLES.get(q.tool) ?? plainName(q.tool)}</span>
                  {q.outcome !== 'answered' && (
                    <Pill tone="quiet" className="whitespace-nowrap">
                      {OUTCOME_WORDS[q.outcome] ?? q.outcome}
                    </Pill>
                  )}
                </p>
                <p className="m-0 mt-1 wrap-break-word text-[14px] leading-5.5 text-ink-soft">{inputsText(q.inputs)}</p>
                <p className="m-0 mt-1 text-[14px] leading-5.5 text-ink-muted">
                  {q.personName} · {formatDateTime(q.at)}
                  {q.outcome === 'answered' ? ` · ${q.rows} ${q.rows === 1 ? 'row' : 'rows'} · ${tookText(q.ms)}` : ''}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

export default async function AnalysisPage() {
  const { profile } = await requireStaff();
  const superAdmin = profile.role === 'super_admin';
  const [allowed, connections, usage] = await Promise.all([myAnalysisAccess(), listConnections(), usageForAdmins()]);
  const address = addresses(ADMIN_URL).resource;
  const now = new Date().getTime();
  const { running, ended } = splitConnections(connections);

  return (
    <AdminShell fullName={profile.full_name} role={profile.role}>
      <PageHeader
        title="Analysis"
        description="Ask your own Claude about My Fit Brain’s numbers: purchases, payments, calls, sessions and the team. Read only."
      />

      {!allowed && (
        <Notice variant="info" icon={<CircleOff size={18} strokeWidth={2} />} className="mb-6">
          You do not have analysis access. A super admin can switch it on for you in Admin → Team.
        </Notice>
      )}

      <div className="grid max-w-280 gap-6 xl:grid-cols-2 xl:items-start">
        {allowed && (
          <Card className="p-5 sm:p-6">
            <h2 className="m-0 text-[20px] font-medium leading-[1.3] text-ink">Connect your Claude</h2>
            <ol className="mt-4 space-y-4">
              <Step n={1}>
                In Claude (claude.ai or the desktop app) open <span className="font-semibold text-ink">Customize → Connectors</span> (in some
                versions: Settings → Connectors), press <span className="font-semibold text-ink">+ Add</span> and choose{' '}
                <span className="font-semibold text-ink">Add custom connector</span>.
              </Step>
              <Step n={2}>
                Name it <span className="font-semibold text-ink">My Fit Brain</span> and paste this address:
                <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code className="min-w-0 flex-1 break-all rounded-input border border-sand bg-cream px-3 py-2.5 font-mono text-[14px] text-ink">{address}</code>
                  <CopyButton text={address} label="Copy address" />
                </div>
              </Step>
              <Step n={3}>
                Press <span className="font-semibold text-ink">Continue</span>, then <span className="font-semibold text-ink">Connect</span>. Your
                browser opens the staff portal: sign in with your staff email and password, then press{' '}
                <span className="font-semibold text-ink">Allow</span>.
              </Step>
              <Step n={4}>
                Ask Claude in plain words, for example:
                <ul className="mt-1.5 space-y-1">
                  {ASK.map((text) => (
                    <li key={text} className="text-ink">
                      “{text}”
                    </li>
                  ))}
                </ul>
              </Step>
            </ol>
            <p className="mb-0 mt-5 border-t border-sand pt-4 text-[14px] leading-5.5 text-ink-muted">
              Claude sees a client as a name and the last 4 digits of the number. It never sees reports, answers or notes, and it cannot
              change anything. On a Claude Team plan, the plan’s owner adds the connector once (Organization settings → Connectors); everyone then
              presses Connect.
            </p>
          </Card>
        )}

        <Card className="overflow-hidden">
          <div className="border-b border-sand p-4 sm:p-5">
            <h2 className="m-0 text-[20px] font-medium leading-[1.3] text-ink">{superAdmin ? 'Who is connected' : 'Your connections'}</h2>
            <p className="m-0 mt-1 text-[14px] text-ink-muted">
              {running.length === 0 ? 'Nobody is connected right now.' : `${running.length} ${running.length === 1 ? 'connection' : 'connections'} working now.`}
              {superAdmin ? ' Who may connect is set in Team (Analysis access).' : ''}
            </p>
          </div>
          {running.length === 0 ? (
            <div className="p-8 text-center">
              <PlugZap size={36} strokeWidth={2} className="mx-auto mb-2 text-teal" aria-hidden />
              <p className="m-0 text-[15px] text-ink-soft">{allowed ? 'Connect your Claude with the steps on this page.' : 'No connection.'}</p>
            </div>
          ) : (
            <ul className="divide-y divide-sand">
              {running.map((c) => (
                <ConnectionRow key={c.id} c={c} showPerson={superAdmin} now={now} />
              ))}
            </ul>
          )}
          {ended.length > 0 && (
            <details className="border-t border-sand">
              <summary className="flex min-h-11 cursor-pointer items-center px-4 text-[14px] font-medium text-teal sm:px-5">
                Ended connections ({ended.length})
              </summary>
              <ul className="divide-y divide-sand border-t border-sand">
                {ended.map((c) => (
                  <ConnectionRow key={c.id} c={c} showPerson={superAdmin} now={now} />
                ))}
              </ul>
            </details>
          )}
        </Card>
      </div>

      {usage && <QuestionsAsked usage={usage} />}
    </AdminShell>
  );
}
