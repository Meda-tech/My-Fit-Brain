import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The connector's way into the database, with the database itself replaced: what happens when the login is refused.
// Supabase's pooler blocks every new connection of the project after about ten refused logins in a few minutes, so
// a wrong password must cost ONE refused login per pause, not one per question.

const { begin } = vi.hoisted(() => ({ begin: vi.fn() }));
vi.mock('postgres', () => ({ default: () => ({ begin }) }));

import { AnalysisNotSetUp, REFUSED_PAUSE_MS, isLoginRefused, read } from '../lib/analysis/db';

const store = globalThis as unknown as Record<symbol, unknown>;
const wrongPassword = Object.assign(new Error('password authentication failed for user "mcp_reader"'), { code: '28P01' });
const blocked = new Error('(ECIRCUITBREAKER) too many authentication failures, new connections are temporarily blocked');
const slow = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });

describe('a refused database login', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T05:00:00Z'));
    begin.mockReset();
    delete store[Symbol.for('mfb.analysis.sql')];
    delete store[Symbol.for('mfb.analysis.refusedUntil')];
    vi.stubEnv('ANALYSIS_DB_URL', 'postgresql://mcp_reader.abcdefgh:pw@pooler.example.com:6543/postgres');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('knows a refused login from every other failure', () => {
    expect(isLoginRefused(wrongPassword)).toBe(true);
    expect(isLoginRefused(blocked)).toBe(true);
    expect(isLoginRefused({ code: '28000', message: 'role "mcp_reader" is not permitted to log in' })).toBe(true);
    expect(isLoginRefused(slow)).toBe(false);
    expect(isLoginRefused(new Error('connect ETIMEDOUT'))).toBe(false);
    expect(isLoginRefused({ code: '42P01', message: 'relation "analysis.nothing" does not exist' })).toBe(false);
    expect(isLoginRefused(null)).toBe(false);
    expect(isLoginRefused('password authentication failed')).toBe(false);
  });

  it('is tried once, then not again until the pause is over', async () => {
    begin.mockRejectedValue(wrongPassword);

    await expect(read(() => 1)).rejects.toBeInstanceOf(AnalysisNotSetUp);
    expect(begin).toHaveBeenCalledTimes(1);

    // Ten more questions in the next minutes: none of them reaches the database.
    for (let i = 0; i < 10; i += 1) {
      vi.advanceTimersByTime(20_000);
      await expect(read(() => 1)).rejects.toBeInstanceOf(AnalysisNotSetUp);
    }
    expect(begin).toHaveBeenCalledTimes(1);

    // After the pause the login is tried again; once it works, questions are answered as before.
    vi.advanceTimersByTime(REFUSED_PAUSE_MS);
    begin.mockResolvedValue('rows');
    await expect(read(() => 1)).resolves.toBe('rows');
    await expect(read(() => 1)).resolves.toBe('rows');
    expect(begin).toHaveBeenCalledTimes(3);
  });

  it('pauses for the pooler’s own block too', async () => {
    begin.mockRejectedValue(blocked);
    await expect(read(() => 1)).rejects.toBeInstanceOf(AnalysisNotSetUp);
    await expect(read(() => 1)).rejects.toBeInstanceOf(AnalysisNotSetUp);
    expect(begin).toHaveBeenCalledTimes(1);
  });

  it('never keeps the password or the address in what it says', async () => {
    begin.mockRejectedValue(wrongPassword);
    const first = await read(() => 1).catch((err: Error) => err.message);
    const second = await read(() => 1).catch((err: Error) => err.message);
    for (const text of [first, second]) {
      expect(text).not.toContain('pooler.example.com');
      expect(text).not.toContain(':pw@');
    }
  });

  it('does not pause for any other failure', async () => {
    begin.mockRejectedValue(slow);
    await expect(read(() => 1)).rejects.toBe(slow);
    await expect(read(() => 1)).rejects.toBe(slow);
    expect(begin).toHaveBeenCalledTimes(2);
  });
});
