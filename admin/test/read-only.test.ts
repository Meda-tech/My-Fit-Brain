import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isBlocked } from '../lib/read-only';

describe('read-only mode: who is blocked', () => {
  it('everyone but super admins while it is on', () => {
    for (const role of ['coordinator', 'counsellor', 'crm', 'pc']) expect(isBlocked({ on: true }, role)).toBe(true);
    expect(isBlocked({ on: true }, 'super_admin')).toBe(false);
  });
  it('nobody while it is off', () => {
    for (const role of ['super_admin', 'coordinator', 'counsellor', 'crm', 'pc']) expect(isBlocked({ on: false }, role)).toBe(false);
  });
});

// Every server action that saves something must start with the read-only guard. Actions that only read (the free
// slots, a balance, a reference check) are listed here by name; a new action is a save until it is listed.
const READS = new Set([
  'freeSlotsAction',
  'sessionOptionsAction',
  'activeCounsellorsAction',
  'packageBalanceAction',
  'packageReferenceUsedAction',
  'referenceUsedAction',
  // Settings: the switch itself (super admins only, never blocked).
  'setReadOnlyAction',
]);

function serverActionFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return serverActionFiles(full);
    if (!/\.(ts|tsx)$/.test(name)) return [];
    return /^\s*['"]use server['"]/.test(readFileSync(full, 'utf8')) ? [full] : [];
  });
}

describe('read-only mode: every save action is guarded', () => {
  const files = serverActionFiles(join(__dirname, '..', 'app'));
  it('finds the action files', () => {
    expect(files.length).toBeGreaterThanOrEqual(14);
  });
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    const fns = [...src.matchAll(/export async function (\w+)\(/g)];
    for (let i = 0; i < fns.length; i++) {
      const name = fns[i][1];
      if (READS.has(name)) continue;
      const body = src.slice(fns[i].index, fns[i + 1]?.index ?? src.length);
      it(`${name} checks read-only mode first`, () => {
        expect(body).toMatch(/const blocked = await readOnlyRefusal\(\);\s*if \(blocked\)/);
      });
    }
  }
});
