import { Lock } from 'lucide-react';
import { READ_ONLY_BANNER } from '../lib/read-only';

// Shown at the top of every admin page while read-only mode is on (Settings, super admins).
export function ReadOnlyBanner({ superAdmin }: { superAdmin: boolean }) {
  const copy = superAdmin ? READ_ONLY_BANNER.superAdmin : READ_ONLY_BANNER.team;
  return (
    <div role="status" className="bg-teal px-4 py-3 text-white sm:px-6 lg:px-10 print:hidden">
      <div className="mx-auto flex max-w-300 items-start gap-3">
        <Lock size={20} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />
        <div className="min-w-0">
          <p className="m-0 font-heading text-[15px] font-semibold">{copy.title}</p>
          <p className="m-0 mt-0.5 text-[14px] leading-5.5 text-white/90">{copy.text}</p>
        </div>
      </div>
    </div>
  );
}
