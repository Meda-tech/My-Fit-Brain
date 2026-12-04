// The line under the client's name on the report PDF cover (owner, 2026-12-04): age and gender as given at
// registration, e.g. "Age 30 · Female". "Prefer not to say" and anything missing are left out; nothing at all → null.

export function clientDetailsLine(age: number | null | undefined, gender: string | null | undefined, lang: 'en' | 'hi' = 'en'): string | null {
  const parts: string[] = [];
  if (typeof age === 'number' && Number.isFinite(age) && age > 0) parts.push(lang === 'hi' ? `उम्र ${age}` : `Age ${age}`);
  const g = gender?.trim();
  if (g && g !== 'Prefer not to say') parts.push(g);
  return parts.length ? parts.join(' · ') : null;
}
