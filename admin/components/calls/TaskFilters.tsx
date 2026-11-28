'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cn, inputClasses } from '../brand';
import { TASK_SHOWS, TASK_SHOW_LABELS, tasksHref, type TaskShow } from '../../lib/calls';

// My tasks filters, at the top: All · Late only · Upcoming (everyone), Presentations not marked done and the
// staff member (super admins only: coordinators and CRM people; a CRM person shows their CRM calls).
export function TaskFilters({
  coordinators,
  coordinatorId,
  show,
  counts,
  showUnmarked = false,
}: {
  coordinators: { id: string; full_name: string; role?: 'coordinator' | 'crm' }[] | null;
  coordinatorId: string;
  show: TaskShow;
  counts: Record<TaskShow, number>;
  /** Super admins: the extra filter "Presentations not marked done". */
  showUnmarked?: boolean;
}) {
  const router = useRouter();

  return (
    <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <nav aria-label="Show" className="flex w-full flex-wrap gap-1 rounded-3xl border border-sand bg-white p-1 sm:w-fit sm:rounded-full">
        {[...TASK_SHOWS, ...(showUnmarked ? (['unmarked'] as const) : [])].map((s) => (
          <Link
            key={s}
            href={tasksHref(coordinatorId, s)}
            scroll={false}
            aria-current={s === show ? 'page' : undefined}
            className={cn(
              'flex min-h-10 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-[14px] font-semibold sm:flex-none',
              s === show ? 'bg-teal text-white' : 'text-ink-soft hover:bg-mist hover:text-teal'
            )}
          >
            {TASK_SHOW_LABELS[s]}
            <span className={cn('rounded-full px-1.5 text-[12px] leading-5', s === show ? 'bg-white/20 text-white' : 'bg-cream text-ink-muted')}>
              {counts[s]}
            </span>
          </Link>
        ))}
      </nav>
      {coordinators && (
        <label className="block lg:w-72">
          <span className="sr-only">Staff member</span>
          <select
            value={coordinatorId}
            onChange={(e) => router.push(tasksHref(e.target.value, show), { scroll: false })}
            className={inputClasses}
          >
            <option value="">Everyone</option>
            {coordinators.map((c) => (
              <option key={c.id} value={c.id}>
                {c.role === 'crm' ? `CRM: ${c.full_name}` : c.full_name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
