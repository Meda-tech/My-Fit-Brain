'use client';

import { useState } from 'react';
import { AlertCircle, ArrowLeft, Lock, X } from 'lucide-react';
import { Button, Card, Notice, cn } from '../brand';
import { dayLabel, slotRange } from '../../lib/availability';
import { presentationLabel } from '../../lib/booking';
import { sessionDays, type SessionOptions } from '../../lib/sessions';
import { checkFeedback } from '../../lib/feedback';
import { bookSessionAction, moveSessionAction, saveFeedbackAction, sessionOptionsAction } from '../../app/crm/session-actions';
import { FeedbackFields } from '../feedback/FeedbackFields';
import { Portal } from '../Portal';

interface Picked {
  counsellorId: string;
  counsellorName: string;
  date: string;
  start: string;
  end: string;
}

// "Book session" (the next session of a package) and "Reschedule" (a booked session): one dialog.
// It lists every date of the window: this week and next week for a booking, the session's own week for a reschedule.
// An allowed date shows the FREE slots of all active counsellors; a date that is not allowed shows why ("Needs 4 days
// after Saturday's session."). When nothing can be booked yet it says why ("₹5,000 needed to unlock Session 2.").
// Pick a slot → confirm → booked. The database checks every rule again and refuses a slot someone else took meanwhile.
// Session feedback (2026-11-30): the next session cannot be booked before the previous session's feedback is saved, so
// when it is missing the dialog first shows the "Session N feedback" form; after saving, the dates and slots show.
export function BookSessionButton({
  packageId,
  sessionNo,
  clientLabel,
  reschedule,
  variant = 'secondary',
  className,
}: {
  packageId: string;
  sessionNo: number;
  clientLabel: string;
  /** Reschedule this booked session (its current slot is shown in the dialog). */
  reschedule?: { sessionId: string; current: string };
  variant?: 'primary' | 'secondary';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<SessionOptions | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const [feedback, setFeedback] = useState('');
  const title = reschedule ? `Reschedule Session ${sessionNo}` : `Book Session ${sessionNo}`;
  const id = `session-${reschedule?.sessionId ?? packageId}`;

  const load = async () => {
    setLoading(true);
    const res = await sessionOptionsAction(packageId, reschedule?.sessionId ?? null);
    setOptions(res.options);
    if (res.error) setError(res.error);
    setLoading(false);
  };

  const saveFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!options?.feedback_session_id) return;
    const checked = checkFeedback(rating, feedback);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setSaving(true);
    setError(null);
    const res = await saveFeedbackAction(options.feedback_session_id, checked.rating, checked.feedback);
    setSaving(false);
    if (!res.success) {
      setError(res.error ?? 'The feedback could not be saved.');
      return;
    }
    // Saved: now the dates and free slots.
    setRating(null);
    setFeedback('');
    await load();
  };

  const start = async () => {
    setPicked(null);
    setRating(null);
    setFeedback('');
    setError(null);
    setOpen(true);
    await load();
  };

  const confirm = async () => {
    if (!picked) return;
    setSaving(true);
    setError(null);
    const input = { packageId, sessionId: reschedule?.sessionId, counsellorId: picked.counsellorId, date: picked.date, start: picked.start };
    const res = reschedule ? await moveSessionAction(input) : await bookSessionAction(input);
    setSaving(false);
    if (!res.success) {
      setError(res.error ?? 'The session could not be booked.');
      // The slot may have gone: show the list again, fresh.
      setPicked(null);
      await load();
      return;
    }
    setOpen(false);
  };

  const days = options ? sessionDays(options) : [];
  const anySlot = days.some((d) => d.counsellors.length > 0);

  return (
    <>
      <Button variant={variant} size="sm" onClick={start} className={cn('whitespace-nowrap', className)}>
        {reschedule ? 'Reschedule' : 'Book session'}
      </Button>

      {open && (
        <Portal>
          <div className="fixed inset-0 z-60 flex items-end justify-center bg-night/40 sm:items-center sm:p-4">
            <Card role="dialog" aria-modal="true" aria-labelledby={id} className="flex max-h-[92dvh] w-full max-w-160 flex-col rounded-b-none sm:rounded-b-card">
              <div className="flex items-start justify-between gap-3 border-b border-sand px-5 py-4">
                <div className="min-w-0">
                  <h2 id={id} className="m-0 text-[22px] font-semibold leading-[1.3] text-teal">
                    {picked ? 'Confirm the session' : title}
                  </h2>
                  <p className="m-0 text-[14px] text-ink-muted">
                    {clientLabel}
                    {reschedule ? ` · now ${reschedule.current}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close"
                  className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-mist hover:text-teal"
                >
                  <X size={18} strokeWidth={2} aria-hidden />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-4">
                {error && (
                  <Notice variant="error" role="alert" icon={<AlertCircle size={18} strokeWidth={2} className="text-coral-deep" />} className="mb-4">
                    {error}
                  </Notice>
                )}

                {picked ? (
                  <dl className="m-0 grid gap-2 text-[15px]">
                    {[
                      ['Client', clientLabel],
                      ['Session', `Session ${sessionNo}`],
                      ...(reschedule ? [['Now', reschedule.current]] : []),
                      ['Counsellor', picked.counsellorName],
                      [reschedule ? 'New date and time' : 'Date and time', presentationLabel(picked.date, picked.start, picked.end)],
                    ].map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-4 border-b border-sand pb-2 last:border-0">
                        <dt className="text-ink-muted">{k}</dt>
                        <dd className="m-0 text-right font-medium text-ink">{v}</dd>
                      </div>
                    ))}
                  </dl>
                ) : loading ? (
                  <p className="m-0 text-ink-muted">Loading free slots…</p>
                ) : !options ? null : options.feedback_session_id && options.feedback_session_no ? (
                  <form onSubmit={saveFeedback} className="grid gap-4">
                    <p className="m-0 text-[15px] text-ink">
                      Before booking Session {options.session_no}, save what the client said about Session {options.feedback_session_no}.
                    </p>
                    <FeedbackFields
                      id={`fb-${options.feedback_session_id}`}
                      sessionNo={options.feedback_session_no}
                      rating={rating}
                      onRating={setRating}
                      text={feedback}
                      onText={setFeedback}
                    />
                    <div className="flex justify-end">
                      <Button type="submit" loading={saving} loadingText="Saving...">
                        Save feedback
                      </Button>
                    </div>
                  </form>
                ) : options.blocked ? (
                  <p className="m-0 flex items-start gap-2 text-[15px] font-medium text-ink">
                    <Lock size={18} strokeWidth={2} className="mt-0.5 shrink-0 text-teal" aria-hidden />
                    {options.blocked}
                  </p>
                ) : (
                  <>
                    <p className="m-0 mb-4 text-[14px] text-ink-muted">
                      {reschedule
                        ? 'A session can be moved to another free slot in the same week.'
                        : 'This week and next week. One session per week, at least 4 full days after the last one.'}
                      {!anySlot && ' There is no free slot on the allowed dates. Ask a super admin to add availability.'}
                    </p>
                    <ol className="m-0 grid list-none gap-4 p-0">
                      {days.map((d) => (
                        <li key={d.date}>
                          <h3 className={cn('m-0 text-[16px] font-semibold', d.reason || d.counsellors.length === 0 ? 'text-ink-muted' : 'text-ink')}>{dayLabel(d.date)}</h3>
                          {d.reason ? (
                            <p className="m-0 text-[14px] text-ink-muted">{d.reason}</p>
                          ) : d.counsellors.length === 0 ? (
                            <p className="m-0 text-[14px] text-ink-muted">No free slots.</p>
                          ) : (
                            <div className="mt-2 grid gap-3">
                              {d.counsellors.map((c) => (
                                <div key={c.id}>
                                  <p className="m-0 mb-1.5 text-[14px] font-medium text-ink-soft">{c.name}</p>
                                  <div className="flex flex-wrap gap-2">
                                    {c.slots.map((s) => (
                                      <button
                                        key={s.start}
                                        type="button"
                                        onClick={() => setPicked({ counsellorId: c.id, counsellorName: c.name, date: d.date, start: s.start, end: s.end })}
                                        className="min-h-11 rounded-full border border-teal px-4 text-[14px] font-semibold text-teal transition-colors hover:bg-mist"
                                      >
                                        {slotRange(s.start, s.end)}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              </div>

              {picked && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sand px-5 py-4">
                  <Button variant="ghost" size="sm" onClick={() => setPicked(null)}>
                    <ArrowLeft size={16} strokeWidth={2} aria-hidden />
                    Other slot
                  </Button>
                  <Button onClick={confirm} loading={saving} loadingText={reschedule ? 'Moving...' : 'Booking...'}>
                    {reschedule ? 'Move session' : 'Book'}
                  </Button>
                </div>
              )}
            </Card>
          </div>
        </Portal>
      )}
    </>
  );
}
