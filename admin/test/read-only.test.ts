import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { READ_ONLY_MESSAGE, READ_ONLY_MESSAGE_SUPER_ADMIN, isBlocked, refusalFor } from '../lib/read-only';

describe('read-only mode: who is blocked', () => {
  it('everyone while it is on, super admins included; nobody while it is off', () => {
    expect(isBlocked({ on: true })).toBe(true);
    expect(isBlocked({ on: false })).toBe(false);
  });
  it('a super admin is told to switch it off in Settings; the team to note it down', () => {
    expect(refusalFor('super_admin')).toBe(READ_ONLY_MESSAGE_SUPER_ADMIN);
    for (const role of ['coordinator', 'counsellor', 'crm', 'pc', 'analyst']) expect(refusalFor(role)).toBe(READ_ONLY_MESSAGE);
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
  // The side panel of a row opened in the browser (PanelHost): reads one purchase, package or journey.
  'loadPurchasePanelAction',
  'loadCrmPanelAction',
  'loadFollowPanelAction',
  // Settings: the switch itself (super admins only), the one save that works while read-only mode is on.
  'setReadOnlyAction',
  // Analysis page: Disconnect ends a person's own connection of the analysis connector. A sign-out, not a change to
  // the business data, so it works while read-only mode is on (owner's step 3, 2026-12-12). The Team switch
  // (setAnalysisAccessAction) IS guarded.
  'disconnectAnalysisAction',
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
