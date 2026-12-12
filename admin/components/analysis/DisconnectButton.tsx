'use client';

import { useState } from 'react';

import { disconnectAnalysisAction } from '../../app/analysis/actions';
import { Button } from '../brand';

/** Ends one connection of the analysis connector. Two taps: Disconnect, then "Yes, disconnect". */
export function DisconnectButton({ passId, who }: { passId: string; who: string }) {
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const end = async () => {
    setSaving(true);
    setError(null);
    const res = await disconnectAnalysisAction(passId);
    setSaving(false);
    setAsking(false);
    if (!res.success) setError(res.error ?? 'The connection could not be ended. Please try again.');
  };

  if (!asking) {
    return (
      <div className="flex flex-col items-start gap-1 sm:items-end">
        <Button type="button" variant="secondary" size="sm" onClick={() => setAsking(true)} aria-label={`Disconnect ${who}`}>
          Disconnect
        </Button>
        {error && (
          <p role="alert" className="m-0 text-[13px] text-coral-deep">
            {error}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" loading={saving} loadingText="Disconnecting…" onClick={end}>
        Yes, disconnect
      </Button>
      <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => setAsking(false)}>
        Keep
      </Button>
    </div>
  );
}
