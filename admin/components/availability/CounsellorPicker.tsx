'use client';

import { useGo } from '../nav-signal';
import { inputClasses } from '../brand';

// Pick a counsellor: opens the same month for them.
export function CounsellorPicker({
  counsellors,
  counsellorId,
  month,
}: {
  counsellors: { id: string; full_name: string }[];
  counsellorId: string;
  month: string;
}) {
  const go = useGo();
  return (
    <label className="block w-full sm:w-72">
      <span className="sr-only">Counsellor</span>
      <select
        value={counsellorId}
        onChange={(e) => go(`/availability?${new URLSearchParams({ c: e.target.value, m: month })}`)}
        className={inputClasses}
      >
        {counsellors.map((c) => (
          <option key={c.id} value={c.id}>
            {c.full_name}
          </option>
        ))}
      </select>
    </label>
  );
}
