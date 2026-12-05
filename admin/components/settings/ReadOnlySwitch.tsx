'use client';

import { useState } from 'react';
import { AlertCircle, Lock, LockOpen } from 'lucide-react';
import { Button, Notice, cn } from '../brand';
import { setReadOnlyAction } from '../../app/settings/actions';
import { formatDateTime } from '../payments/format';
import type { ReadOnlyState } from '../../lib/read-only';

// Settings → Read-only mode (super admins). On: everyone can read every page but nobody can add or change anything,
// super admins included, and every page shows a banner. This switch is the one thing that still works.
export function ReadOnlySwitch({ state }: { state: ReadOnlyState }) {
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = async (on: boolean) => {
    setSaving(true);
    setError(null);
    const res = await setReadOnlyAction(on);
    setSaving(false);
    setConfirming(false);
    if (!res.success) setError(res.error ?? 'The switch could not be saved. Please try again.');
  };

  return (
    <div className="space-y-4">
      {error && (
        <Notice variant="error" role="alert" icon={<AlertCircle size={18} strokeWidth={2} className="text-coral-deep" />}>
          {error}
        </Notice>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[14px] font-semibold',
            state.on ? 'bg-coral-deep text-white' : 'bg-mist text-teal'
          )}
        >
          {state.on ? <Lock size={15} strokeWidth={2} aria-hidden /> : <LockOpen size={15} strokeWidth={2} aria-hidden />}
          {state.on ? 'On: everyone can only read' : 'Off: everyone works as usual'}
        </span>
        {state.changedAt && (
          <span className="text-[13px] text-ink-muted">
            {state.on ? 'Switched on' : 'Switched off'} {formatDateTime(state.changedAt)}
            {state.changedByName ? ` by ${state.changedByName}` : ''}
          </span>
        )}
      </div>

      {state.on ? (
        <Button type="button" variant="secondary" size="sm" loading={saving} loadingText="Switching off…" onClick={() => change(false)}>
          Switch off: allow changes again
        </Button>
      ) : confirming ? (
        <div className="rounded-input border border-sand bg-cream p-4">
          <p className="m-0 mb-3 text-[14px] text-ink-soft">
            Every staff member, super admins included, will see a banner and will not be able to add or change anything
            until it is switched off. Clients, payments and automatic calls are not affected.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" loading={saving} loadingText="Switching on…" onClick={() => change(true)}>
              Yes, switch on
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="secondary" size="sm" onClick={() => setConfirming(true)}>
          Switch on read-only mode
        </Button>
      )}
    </div>
  );
}
