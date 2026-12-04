import { describe, expect, it } from 'vitest';
import { clientDetailsLine } from '../lib/report-pdf/client-line';

describe('report PDF: age and gender under the name', () => {
  it('age and gender', () => {
    expect(clientDetailsLine(30, 'Female')).toBe('Age 30 · Female');
    expect(clientDetailsLine(42, 'Male')).toBe('Age 42 · Male');
  });
  it('"Prefer not to say" and missing values are left out', () => {
    expect(clientDetailsLine(30, 'Prefer not to say')).toBe('Age 30');
    expect(clientDetailsLine(null, 'Female')).toBe('Female');
    expect(clientDetailsLine(null, null)).toBeNull();
    expect(clientDetailsLine(undefined, 'Prefer not to say')).toBeNull();
  });
  it('Hindi label for an old Hindi report', () => {
    expect(clientDetailsLine(30, 'Female', 'hi')).toBe('उम्र 30 · Female');
  });
});
