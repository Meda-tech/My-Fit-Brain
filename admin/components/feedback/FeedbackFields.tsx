'use client';

import { cn, helpTextClasses, inputClasses, labelClasses } from '../brand';
import { FEEDBACK_MAX, FEEDBACK_MIN, FEEDBACK_RATINGS, feedbackHint, feedbackLength } from '../../lib/feedback';

// The "Session N feedback" form (Session feedback, 2026-11-30): a rating 1–5 as five tap buttons, and the feedback
// text with a live character count (at least 20 characters). Used inside Mark as call done (Talked to client) and
// inside Book session. The server and the database check both again.
export function FeedbackFields({
  id,
  sessionNo,
  rating,
  onRating,
  text,
  onText,
}: {
  /** Unique on the page (the call or session id). */
  id: string;
  sessionNo: number;
  rating: number | null;
  onRating: (rating: number) => void;
  text: string;
  onText: (text: string) => void;
}) {
  const length = feedbackLength(text);
  const enough = length >= FEEDBACK_MIN;
  return (
    <fieldset className="rounded-card border border-sand bg-cream p-4">
      <legend className="px-1 text-[15px] font-semibold text-teal">Session {sessionNo} feedback</legend>

      <p id={`${id}-rating-label`} className={labelClasses}>
        Rating
      </p>
      <div role="radiogroup" aria-labelledby={`${id}-rating-label`} className="flex flex-wrap gap-2">
        {FEEDBACK_RATINGS.map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={rating === r}
            aria-label={`${r} out of 5`}
            onClick={() => onRating(r)}
            className={cn(
              'flex h-11 w-11 items-center justify-center rounded-full border text-[16px] font-semibold transition-colors',
              rating === r ? 'border-teal bg-teal text-white' : 'border-sand bg-white text-ink-soft hover:border-teal hover:text-teal'
            )}
          >
            {r}
          </button>
        ))}
      </div>
      <p className={helpTextClasses}>1 = not happy · 5 = very happy</p>

      <label htmlFor={`${id}-feedback`} className={cn(labelClasses, 'mt-4')}>
        Feedback
      </label>
      <textarea
        id={`${id}-feedback`}
        rows={4}
        maxLength={FEEDBACK_MAX}
        value={text}
        onChange={(e) => onText(e.target.value)}
        placeholder={feedbackHint(sessionNo)}
        aria-describedby={`${id}-feedback-count`}
        className={cn(inputClasses, 'bg-white py-2.5')}
      />
      <p id={`${id}-feedback-count`} aria-live="polite" className={cn(helpTextClasses, enough && 'text-teal')}>
        {length} {length === 1 ? 'character' : 'characters'}
        {enough ? '' : ` · at least ${FEEDBACK_MIN} needed`}
      </p>
    </fieldset>
  );
}
