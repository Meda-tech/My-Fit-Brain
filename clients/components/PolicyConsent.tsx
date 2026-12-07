'use client';

import { AlertCircle } from 'lucide-react';
import { translations, type Language } from '../lib/i18n';

// One required tick box: the client agrees to our policies before registering and before every payment in the
// app (owner, 2026-12-07). The server refuses a registration or an order without it, so every client record and
// every payment was made after the box was ticked. Nothing about the tick itself is stored. The payment screens
// do not repeat the refund rule: the Refund Policy page states it.

const HREF = { terms: '/terms', privacy: '/privacy', refund: '/refund-policy' } as const;
type Policy = keyof typeof HREF;

function isPolicy(part: string): part is Policy {
  return part in HREF;
}

export function PolicyConsent({
  id,
  lang,
  kind,
  checked,
  onChange,
  showError,
  className,
}: {
  id: string;
  lang: Language;
  /** pay: Terms, Privacy and Refund Policy. register: Terms and Privacy. */
  kind: 'pay' | 'register';
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Pressed the main button without ticking. */
  showError: boolean;
  className?: string;
}) {
  const t = translations[lang].consent;
  const errorId = `${id}-error`;
  return (
    <div className={className}>
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3 py-1 text-[15px] leading-6 text-ink-soft">
        <input
          id={id}
          type="checkbox"
          className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-teal"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={showError || undefined}
          aria-describedby={showError ? errorId : undefined}
        />
        <span>
          {t[kind].split(/\{(terms|privacy|refund)\}/).map((part, i) =>
            // Odd parts are the link names. A new tab, so the form keeps what was typed.
            i % 2 === 1 && isPolicy(part) ? (
              <a
                key={i}
                href={HREF[part]}
                target="_blank"
                rel="noopener"
                className="font-medium text-teal underline underline-offset-2"
              >
                {t[part]}
              </a>
            ) : (
              part
            )
          )}
        </span>
      </label>
      {showError && (
        <p id={errorId} role="alert" className="mt-1 flex items-center gap-1.5 text-[13px] text-coral-deep">
          <AlertCircle size={14} strokeWidth={2} aria-hidden />
          <span>{t.required}</span>
        </p>
      )}
    </div>
  );
}
