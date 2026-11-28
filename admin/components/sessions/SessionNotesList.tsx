import { dayLabel } from '../../lib/availability';
import type { SessionNote } from '../../lib/sessions';

// Session notes of one client, in date order: session number, date, counsellor, then the notes as written.
// Shown only to the counsellors who have access to that client and to super admins (the database returns nothing to
// anyone else). Never shown to CRM, coordinators or the client.
export function SessionNotesList({ notes, empty = 'No session notes yet.' }: { notes: SessionNote[]; empty?: string }) {
  if (notes.length === 0) return <p className="m-0 text-[14px] text-ink-muted">{empty}</p>;
  return (
    <ol className="m-0 grid list-none gap-3 p-0">
      {notes.map((n) => (
        <li key={n.session_id} className="rounded-card border border-sand bg-white p-4">
          <p className="m-0 text-[14px] font-semibold text-ink">
            Session {n.session_no} <span className="font-normal text-ink-muted">· {dayLabel(n.session_date)}</span>
          </p>
          <p className="m-0 text-[13px] text-ink-muted">
            Counsellor: {n.counsellor_name ?? '—'}
            {n.written_by_name && n.written_by_name !== n.counsellor_name ? ` · written by ${n.written_by_name}` : ''}
          </p>
          <p className="m-0 mt-2 whitespace-pre-line text-[15px] leading-6 text-ink-soft">{n.notes}</p>
        </li>
      ))}
    </ol>
  );
}
