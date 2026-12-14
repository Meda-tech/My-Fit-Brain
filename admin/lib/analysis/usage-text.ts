// The usage log in plain words, for the Analysis page (super admins). Pure: no database.

export const OUTCOME_WORDS: Record<string, string> = {
  answered: 'Answered',
  asked_again: 'Question needed fixing',
  failed: 'Could not be read',
};

/** "get_call_report" → "get call report" (when the tool is not in the list any more). */
export function plainName(tool: string): string {
  return tool.replace(/_/g, ' ');
}

/** The inputs of a question in one line: "period: last 7 days · staff: Reetu". Empty = "No inputs". */
export function inputsText(inputs: Record<string, unknown>): string {
  const parts = Object.entries(inputs)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => {
      const text = Array.isArray(value) ? value.map(String).join(', ') : String(value);
      return `${plainName(key)}: ${plainName(text)}`;
    });
  return parts.length > 0 ? parts.join(' · ') : 'No inputs';
}

/** "0.4 s" · "2 s". */
export function tookText(ms: number): string {
  const s = ms / 1000;
  return s < 10 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`;
}
