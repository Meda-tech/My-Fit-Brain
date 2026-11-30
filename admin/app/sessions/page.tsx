import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CalendarCheck } from 'lucide-react';
import { requireStaff } from '../../lib/auth';
import { AdminShell } from '../../components/AdminShell';
import { PageHeader } from '../../components/PageHeader';
import { Card } from '../../components/brand';
import { formatDateTime } from '../../components/payments/format';
import { CounsellorFilter } from '../../components/presentations/CounsellorFilter';
import { SessionDoneButton } from '../../components/sessions/SessionDoneButton';
import { SessionNotesList } from '../../components/sessions/SessionNotesList';
import { presentationLabel } from '../../lib/booking';
import { hm } from '../../lib/availability';
import { sessionStartsAt, type MySessionRow, type SessionNote } from '../../lib/sessions';
import { listCounsellorsForFilter } from '../../lib/services/presentations';
import { canViewSessions, listMySessions, sessionNotesOf } from '../../lib/services/sessions';
import { feedbackOfSessions } from '../../lib/services/feedback';
import { ratingText, type SessionFeedback } from '../../lib/feedback';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// My sessions (CRM sessions step 3, 2026-11-28): a counsellor's package sessions (super admins: all, with a counsellor
// filter). Upcoming and past: client, session number, time. "Session done" from the start of the session (super admins
// at any time) opens ONE required notes box; saving marks it done and the CRM's next call is made. Under each session:
// the session notes of that client so far, in date order, for whoever takes the next session. The notes come from the
// database only for the client's counsellors and super admins. A done session also shows the client's feedback (rating
// and text; Session feedback, 2026-11-30): a counsellor sees it only on the sessions they took.
export default async function SessionsPage({ searchParams }: { searchParams: Promise<{ counsellor?: string }> }) {
  const { profile } = await requireStaff();
  if (!canViewSessions(profile.role)) redirect('/dashboard');
  const sp = await searchParams;
  const superAdmin = profile.role === 'super_admin';
  const counsellorId = superAdmin && sp.counsellor && UUID.test(sp.counsellor) ? sp.counsellor : '';

  const [rows, counsellors] = await Promise.all([listMySessions(counsellorId), superAdmin ? listCounsellorsForFilter() : Promise.resolve([])]);
  // Notes of these clients, and the client's feedback on the done sessions (a counsellor: only on sessions they took).
  const [notes, feedback] = await Promise.all([
    sessionNotesOf(rows.map((r) => r.client_id).filter((id): id is string => !!id)),
    feedbackOfSessions(rows.filter((r) => r.status === 'done').map((r) => r.id)),
  ]);
  const now = new Date().getTime();
  const started = (r: MySessionRow) => sessionStartsAt(r).getTime() <= now;
  const upcoming = rows.filter((r) => r.status !== 'done' && !started(r));
  const past = rows.filter((r) => r.status === 'done' || started(r)).reverse();

  return (
    <AdminShell fullName={profile.full_name} role={profile.role}>
      <PageHeader title="My sessions" description={superAdmin ? 'Every booked package session. Pick a counsellor to see theirs.' : 'Your booked package sessions.'} />
      {superAdmin && (
        <div className="mb-5">
          <CounsellorFilter counsellors={counsellors} value={counsellorId} base="/sessions" />
        </div>
      )}

      {rows.length === 0 ? (
        <Card className="p-10 text-center sm:p-12">
          <CalendarCheck size={40} strokeWidth={2} className="mx-auto mb-2 text-teal" aria-hidden />
          <p className="text-[16px] font-medium text-ink">No sessions booked yet.</p>
        </Card>
      ) : (
        <div className="grid gap-6">
          <Section title="Upcoming" rows={upcoming} empty="Nothing upcoming." superAdmin={superAdmin} now={now} notes={notes} feedback={feedback} />
          <Section title="Past" rows={past} empty="No past sessions." superAdmin={superAdmin} now={now} notes={notes} feedback={feedback} />
        </div>
      )}
    </AdminShell>
  );
}

function Section({
  title,
  rows,
  empty,
  superAdmin,
  now,
  notes,
  feedback,
}: {
  title: string;
  rows: MySessionRow[];
  empty: string;
  superAdmin: boolean;
  now: number;
  notes: Map<string, SessionNote[]>;
  feedback: Map<string, SessionFeedback>;
}) {
  return (
    <section>
      <h2 className="mb-2 text-[18px] font-semibold text-teal">
        {title} <span className="text-[14px] font-medium text-ink-muted">({rows.length})</span>
      </h2>
      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <p className="m-0 p-5 text-[14px] text-ink-muted">{empty}</p>
        ) : (
          <ul className="divide-y divide-sand">
            {rows.map((r) => (
              <SessionItem key={r.id} r={r} superAdmin={superAdmin} now={now} notes={(r.client_id && notes.get(r.client_id)) || []} feedback={feedback.get(r.id) ?? null} />
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}

function SessionItem({
  r,
  superAdmin,
  now,
  notes,
  feedback,
}: {
  r: MySessionRow;
  superAdmin: boolean;
  now: number;
  notes: SessionNote[];
  feedback: SessionFeedback | null;
}) {
  const started = sessionStartsAt(r).getTime() <= now;
  const done = r.status === 'done';
  const client = r.client_name ?? r.phone;
  const slot = presentationLabel(r.on_date, r.start_time, r.end_time);
  return (
    <li className="p-4 sm:px-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
        <div className="min-w-0 flex-1">
          <p className="m-0 font-semibold text-ink">{slot}</p>
          <p className="m-0 text-[15px] text-ink">
            {r.client_id ? (
              <Link href={`/clients/${r.client_id}`} className="font-medium text-ink hover:text-teal hover:underline">
                {client}
              </Link>
            ) : (
              client
            )}
            {r.client_name && <span className="ml-2 font-mono text-[12px] text-ink-muted">{r.phone}</span>}
          </p>
          <p className="m-0 text-[14px] text-ink-soft">
            Session {r.session_no} of {r.sessions}
            {superAdmin && <> · Counsellor: {r.counsellor_name ?? '—'}</>}
          </p>
          {done ? (
            <p className="m-0 text-[13px] font-medium text-teal">
              Session done {formatDateTime(r.done_at)}
              {r.done_by_name ? ` by ${r.done_by_name}` : ''}
            </p>
          ) : (
            started && <p className="m-0 text-[13px] font-semibold text-coral-deep">Not marked done yet</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          {!done &&
            (started || superAdmin ? (
              <SessionDoneButton sessionId={r.id} summary={`${client} · Session ${r.session_no} · ${slot}`} variant={started ? 'primary' : 'secondary'} />
            ) : (
              <span className="text-[13px] text-ink-muted">Can be marked done from {hm(r.start_time)} on the day</span>
            ))}
        </div>
      </div>
      {/* What the client said about this session, taken by the CRM in the next call. */}
      {done &&
        (feedback ? (
          <div className="mt-2 rounded-card border border-sand bg-cream p-3">
            <p className="m-0 text-[14px] font-semibold text-ink">
              Client feedback <span className="text-teal">{ratingText(feedback.rating)}</span>
              <span className="font-normal text-ink-muted"> of 5</span>
            </p>
            <p className="m-0 mt-1 whitespace-pre-line text-[14px] leading-6 text-ink-soft">{feedback.feedback}</p>
            <p className="m-0 mt-1 text-[12px] text-ink-muted">
              Taken {formatDateTime(feedback.recorded_at)}
              {feedback.recorded_by_name ? ` by ${feedback.recorded_by_name}` : ''}
            </p>
          </div>
        ) : (
          <p className="m-0 mt-2 text-[13px] text-ink-muted">Client feedback: not taken yet.</p>
        ))}

      {/* The client's session notes so far: for whoever takes the next session. */}
      <details className="group mt-2">
        <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 text-[13px] font-semibold text-teal">
          <span className="transition-transform group-open:rotate-90" aria-hidden>
            ›
          </span>
          Session notes of this client ({notes.length})
        </summary>
        <div className="mt-2">
          <SessionNotesList notes={notes} />
        </div>
      </details>
    </li>
  );
}
