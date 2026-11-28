'use client';

import { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Button, Card, Notice, cn, helpTextClasses, inputClasses, labelClasses } from '../brand';
import { SESSION_NOTES_HINT, SESSION_NOTES_MAX, checkSessionNotes } from '../../lib/sessions';
import { markSessionDoneAction } from '../../app/sessions/actions';
import { Portal } from '../Portal';

// "Session done": ONE required notes box ("Session notes"). Saving marks the session done, keeps the notes and makes
// the CRM's next call. The database decides who and when (the session's counsellor from the start of the session;
// super admins at any time) and checks the notes again. It cannot be undone.
export function SessionDoneButton({
  sessionId,
  summary,
  variant = 'primary',
  className,
}: {
  sessionId: string;
  /** What is being marked, e.g. "Asha Test · Session 2 · Thu, 3 Dec 2026, 10:00–10:30 am". */
  summary: string;
  variant?: 'primary' | 'secondary';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const checked = checkSessionNotes(notes);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setSaving(true);
    setError(null);
    const res = await markSessionDoneAction(sessionId, checked.notes);
    setSaving(false);
    if (!res.success) {
      setError(res.error ?? 'It could not be saved.');
      return;
    }
    setOpen(false);
    setNotes('');
  };

  return (
    <>
      <Button
        variant={variant}
        size="sm"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className={cn('whitespace-nowrap', className)}
      >
        Session done
      </Button>
      {open && (
        <Portal>
          <div className="fixed inset-0 z-60 flex items-end justify-center bg-night/40 sm:items-center sm:p-4">
            <Card role="dialog" aria-modal="true" aria-labelledby={`session-done-${sessionId}`} className="max-h-[92dvh] w-full max-w-130 overflow-y-auto rounded-b-none p-5 sm:rounded-b-card sm:p-6">
              <h2 id={`session-done-${sessionId}`} className="m-0 text-[22px] font-semibold leading-[1.3] text-teal">
                Session done
              </h2>
              <p className="m-0 mt-1 text-[15px] text-ink">{summary}</p>
              {error && (
                <Notice variant="error" role="alert" icon={<AlertCircle size={18} strokeWidth={2} className="text-coral-deep" />} className="mt-4">
                  {error}
                </Notice>
              )}
              <form onSubmit={save} className="mt-4">
                <label htmlFor={`session-notes-${sessionId}`} className={labelClasses}>
                  Session notes
                </label>
                <textarea
                  id={`session-notes-${sessionId}`}
                  rows={7}
                  required
                  maxLength={SESSION_NOTES_MAX}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={SESSION_NOTES_HINT}
                  aria-describedby={`session-notes-help-${sessionId}`}
                  className={cn(inputClasses, 'py-2.5')}
                />
                <p id={`session-notes-help-${sessionId}`} className={helpTextClasses}>
                  {SESSION_NOTES_HINT}. Only this client&apos;s counsellors and admins can read these notes.
                </p>
                <p className="m-0 mt-3 text-[14px] text-ink-soft">Saving marks the session done. This cannot be undone.</p>
                <div className="mt-5 flex flex-wrap justify-end gap-3">
                  <Button variant="secondary" onClick={() => setOpen(false)}>
                    Not yet
                  </Button>
                  <Button type="submit" loading={saving} loadingText="Saving...">
                    Save and mark done
                  </Button>
                </div>
              </form>
            </Card>
          </div>
        </Portal>
      )}
    </>
  );
}
