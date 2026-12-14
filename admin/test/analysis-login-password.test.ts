import { describe, expect, it } from 'vitest';

// The owner's helper for the password of the read-only database login (admin/scripts/analysis-login-password.mjs).
// Its pure parts: the password, its fingerprint, the SQL line, the address for Vercel, and how a refused login is
// read. The sign-in check itself was tried on staging (2026-12-14): refused while the line had not run, accepted
// after it had.

import { isReaderAddress } from '../lib/analysis/db';
import { newPassword, readerAddress, refusalKind, sqlFor, verifierFor, withoutAddress } from '../scripts/analysis-login-password.mjs';

const POOLER = 'postgresql://postgres.abcdefghijklmnopqrst:[YOUR-PASSWORD]@aws-0-ap-south-1.pooler.supabase.com:6543/postgres';

describe('the password and its fingerprint', () => {
  it('makes a new password every time, safe to write inside an address', () => {
    const a = newPassword();
    const b = newPassword();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(b).not.toBe(a);
  });

  it('writes the fingerprint in the database’s own form, and never the password', () => {
    const password = newPassword();
    const verifier = verifierFor(password);
    expect(verifier).toMatch(/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/);
    expect(verifier).toHaveLength(133);
    expect(verifier).not.toContain(password);
  });

  it('gives the same fingerprint for the same password and salt, another for another password', () => {
    const salt = Buffer.alloc(16, 7);
    expect(verifierFor('one-password', salt)).toBe(verifierFor('one-password', salt));
    expect(verifierFor('other-password', salt)).not.toBe(verifierFor('one-password', salt));
  });

  it('refuses a password with letters outside plain ASCII', () => {
    expect(() => verifierFor('पासवर्ड')).toThrow();
  });

  it('puts the fingerprint in ONE line for the SQL Editor', () => {
    const line = sqlFor(verifierFor('one-password', Buffer.alloc(16, 7)));
    expect(line).toMatch(/^ALTER ROLE mcp_reader WITH LOGIN PASSWORD 'SCRAM-SHA-256\$4096:[^']+';$/);
    expect(line).not.toContain('\n');
    expect(() => sqlFor("a'b")).toThrow();
  });
});

describe('the address for Vercel', () => {
  it('turns Supabase’s Transaction pooler address into the read-only login’s address', () => {
    const { project, address } = readerAddress(`  ${POOLER}\n`, 'the-password');
    expect(project).toBe('abcdefghijklmnopqrst');
    expect(address).toBe('postgresql://mcp_reader.abcdefghijklmnopqrst:the-password@aws-0-ap-south-1.pooler.supabase.com:6543/postgres');
  });

  it('is an address the connector accepts, and the copied pooler address is not', () => {
    expect(isReaderAddress(readerAddress(POOLER, newPassword()).address)).toBe(true);
    expect(isReaderAddress(POOLER)).toBe(false);
  });

  it('refuses the Session pooler and the Direct connection address', () => {
    expect(() => readerAddress(POOLER.replace(':6543/', ':5432/'), 'x')).toThrow(/Transaction pooler/);
    expect(() => readerAddress('postgresql://postgres:[YOUR-PASSWORD]@db.abcdefghijklmnopqrst.supabase.co:5432/postgres', 'x')).toThrow(
      /Transaction pooler/,
    );
  });
});

describe('why a login did not work', () => {
  it('knows a refused password', () => {
    expect(refusalKind({ code: '28P01', message: 'password authentication failed for user "mcp_reader"' })).toBe('password');
    expect(refusalKind(new Error('password authentication failed for user "mcp_reader"'))).toBe('password');
  });

  it('knows the pooler’s pause after several refused logins', () => {
    expect(refusalKind(new Error('(ECIRCUITBREAKER) too many authentication failures, new connections are temporarily blocked'))).toBe('paused');
    expect(refusalKind({ code: '28P01', message: 'too many authentication failures' })).toBe('paused');
  });

  it('calls everything else something else', () => {
    expect(refusalKind(new Error('getaddrinfo ENOTFOUND aws-0-ap-south-1.pooler.supabase.com'))).toBe('other');
    expect(refusalKind({ code: 'XX000', message: 'Tenant or user not found' })).toBe('other');
    expect(refusalKind(undefined)).toBe('other');
  });

  it('never repeats an address in an error text', () => {
    const text = withoutAddress('could not connect to postgresql://mcp_reader.abc:secret-word@host:6543/postgres today');
    expect(text).toBe('could not connect to <address> today');
    expect(withoutAddress(undefined)).toBe('');
  });
});
