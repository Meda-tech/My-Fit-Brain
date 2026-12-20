import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET as serverMetadata } from '../app/.well-known/oauth-authorization-server/route';
import { GET as resourceMetadataAtPath } from '../app/.well-known/oauth-protected-resource/api/mcp/route';
import { GET as resourceMetadata } from '../app/.well-known/oauth-protected-resource/route';
import { POST as token } from '../app/api/oauth/token/route';
import { POST as allow } from '../app/auth/analysis/allow/route';
import { ANKUSH_OS_CALLBACK, ANKUSH_OS_CLIENT_ID, CLAUDE_CALLBACKS, CLAUDE_CODE_CLIENT_ID, DEV_CLIENT_ID, TYPED_CLIENT_ID, appFor, devAppsAllowed } from '../lib/connect/apps';
import { endedText, splitConnections } from '../lib/connect/connections';
import {
  REFUSED,
  SCOPE,
  addresses,
  authorizationServerMetadata,
  authorizeQuery,
  backUrl,
  bearerOf,
  challengeHeader,
  challengeOf,
  fingerprint,
  logText,
  looksLike,
  newSecret,
  protectedResourceMetadata,
  readAuthorize,
  readToken,
  tokenAnswer,
  type AuthorizeRequest,
} from '../lib/connect/oauth';
import { AFTER_LOGIN, afterLogin, loginThenAllow } from '../lib/connect/paths';
import { STAFF_ROLES } from '../lib/options';
import { ANALYST_HOME, ROLE_LABELS, TEAM_ROLES, hasAnalysisByRole, isTeamRole, limitedHome } from '../lib/roles';

// The sign-in of the analysis connector: which apps may sign in, what a sign-in request must carry, the Allow
// buttons, and the exchange of a code for a pass. No database here: the service that keeps codes and passes is
// replaced by a stand-in (the real functions are tested on staging, supabase/staging/staging-test-analysis-signin.sql).

const service = vi.hoisted(() => ({ makeCode: vi.fn(), redeemCode: vi.fn(), renewPass: vi.fn(), checkPass: vi.fn(), endPass: vi.fn() }));
vi.mock('../lib/services/analysis-passes', () => service);
const auth = vi.hoisted(() => ({ getCurrentStaff: vi.fn() }));
vi.mock('../lib/auth', () => auth);

const BASE = 'http://localhost:3001';
const MCP = `${BASE}/api/mcp`;
const CLAUDE_ID = 'https://claude.ai/oauth/mcp-client-metadata';
const CALLBACK = CLAUDE_CALLBACKS[0];
const LOOPBACK = 'http://127.0.0.1:52811/callback';
// The example of the PKCE standard (RFC 7636, appendix B).
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

const GOOD: Record<string, string> = {
  response_type: 'code',
  client_id: CLAUDE_ID,
  redirect_uri: CALLBACK,
  code_challenge: CHALLENGE,
  code_challenge_method: 'S256',
  state: 'abc 123',
  resource: MCP,
  scope: SCOPE,
};

/** A request as the Allow screen reads it. A list = the same name sent more than once. */
function asked(values: Record<string, string | string[] | undefined>, dev = false) {
  return readAuthorize((name) => [values[name] ?? []].flat(), { base: BASE, dev });
}

function backParams(read: ReturnType<typeof asked>): URLSearchParams {
  if (read.ok || read.kind !== 'back') throw new Error('expected a way back to the app');
  expect(read.url.startsWith(`${CALLBACK}?`)).toBe(true);
  return new URL(read.url).searchParams;
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('VERCEL_ENV', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const fn of Object.values(service)) fn.mockReset();
  auth.getCurrentStaff.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the apps that may sign in (a closed list)', () => {
  it('Claude: its own name and its exact return address', () => {
    for (const callback of CLAUDE_CALLBACKS) {
      expect(appFor(CLAUDE_ID, callback, { dev: false })).toEqual({ key: 'claude', name: 'Claude' });
      expect(appFor('https://claude.com/oauth/anything.json', callback, { dev: false })?.key).toBe('claude');
      expect(appFor(TYPED_CLIENT_ID, callback, { dev: false })?.key).toBe('claude');
    }
  });

  it('never an app that only says it is Claude: the return address decides', () => {
    for (const redirect of [
      'https://claude.ai.evil.example/api/mcp/auth_callback',
      'https://evil.example/api/mcp/auth_callback',
      'https://claude.ai/api/mcp/auth_callback/',
      'https://claude.ai/api/mcp/auth_callback?next=https://evil.example',
      'https://claude.ai/api/mcp/auth_callback#x',
      'http://claude.ai/api/mcp/auth_callback',
      'https://claude.ai/other',
      LOOPBACK,
      '',
    ]) {
      expect(appFor(CLAUDE_ID, redirect, { dev: false }), redirect).toBeNull();
      expect(appFor(TYPED_CLIENT_ID, redirect, { dev: false }), redirect).toBeNull();
    }
  });

  it('never an unknown name, even with Claude\'s return address', () => {
    for (const id of [
      'https://evil.example/client.json',
      'https://claude.ai.evil.example/client.json',
      'https://user@claude.ai/client.json',
      'https://claude.ai:8443/client.json',
      'http://claude.ai/client.json',
      'https://claude.ai/client.json#x',
      'claude',
      DEV_CLIENT_ID,
      '',
    ]) {
      expect(appFor(id, CALLBACK, { dev: false }), id).toBeNull();
      expect(appFor(id, CALLBACK, { dev: true }), id).toBeNull();
    }
  });

  it('Ankush OS: its own client ID and its one return address, also in production', () => {
    expect(ANKUSH_OS_CALLBACK).toBe('https://os.ankushmehta.in/api/connect/mfb/callback');
    expect(appFor(ANKUSH_OS_CLIENT_ID, ANKUSH_OS_CALLBACK, { dev: false })).toEqual({ key: 'ankush-os', name: 'Ankush OS' });
    expect(appFor(ANKUSH_OS_CLIENT_ID, ANKUSH_OS_CALLBACK, { dev: true })?.key).toBe('ankush-os');
    // Any other return address, the old vercel.app one included, is refused.
    for (const redirect of [
      'https://ankush-os.vercel.app/api/connect/mfb/callback',
      'https://os.ankushmehta.in/api/connect/mfb/callback/',
      'https://os.ankushmehta.in/api/connect/mfb/callback?next=https://evil.example',
      'https://os.ankushmehta.in/api/connect/mfb/callback#x',
      'http://os.ankushmehta.in/api/connect/mfb/callback',
      'https://os.ankushmehta.in.evil.example/api/connect/mfb/callback',
      'https://os.ankushmehta.in/api/connect/other/callback',
      ...CLAUDE_CALLBACKS,
      LOOPBACK,
      '',
    ]) {
      expect(appFor(ANKUSH_OS_CLIENT_ID, redirect, { dev: false }), redirect).toBeNull();
    }
    // Its return address never lets another name in: not Claude's, not a near miss.
    for (const id of [CLAUDE_ID, TYPED_CLIENT_ID, DEV_CLIENT_ID, 'Ankush-OS', 'ankush-os ', 'ankush', '']) {
      expect(appFor(id, ANKUSH_OS_CALLBACK, { dev: false }), id).toBeNull();
    }
  });

  it('the two developer apps exist only on a developer\'s computer', () => {
    expect(appFor(DEV_CLIENT_ID, LOOPBACK, { dev: true })).toEqual({ key: 'dev', name: 'Developer test' });
    expect(appFor(CLAUDE_CODE_CLIENT_ID, 'http://localhost:40123/callback', { dev: true })).toEqual({ key: 'claude-code', name: 'Claude Code' });
    expect(appFor(DEV_CLIENT_ID, LOOPBACK, { dev: false })).toBeNull();
    expect(appFor(CLAUDE_CODE_CLIENT_ID, 'http://localhost:40123/callback', { dev: false })).toBeNull();
    // Their return address is the developer's own computer, nothing else.
    for (const redirect of ['http://127.0.0.1:52811/other', 'https://127.0.0.1:52811/callback', 'http://192.168.1.20:52811/callback', 'http://localhost.evil.example/callback', 'http://127.0.0.1:52811/callback?x=1', CALLBACK]) {
      expect(appFor(DEV_CLIENT_ID, redirect, { dev: true }), redirect).toBeNull();
    }
    expect(devAppsAllowed({ NODE_ENV: 'development' })).toBe(true);
    expect(devAppsAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(devAppsAllowed({ NODE_ENV: 'development', VERCEL_ENV: 'production' })).toBe(false);
  });
});

describe('what a refused sign-in leaves in the server log', () => {
  it('the names an app gave, on one short line', () => {
    expect(logText('https://claude.ai/oauth/some-client')).toBe('https://claude.ai/oauth/some-client');
    expect(logText(undefined)).toBe('(none)');
    expect(logText('')).toBe('(none)');
    // No line breaks or odd characters (nobody can write a second log line), and never longer than 200 characters.
    expect(logText('a\nb\r\n[analysis sign-in] fake\u0007')).toBe('a?b??[analysis sign-in] fake?');
    expect(logText('x'.repeat(500))).toBe(`${'x'.repeat(200)}…`);
  });
});

describe('the addresses a chat app looks up', () => {
  it('are all on the staff portal', () => {
    expect(addresses(BASE)).toEqual({
      issuer: BASE,
      resource: MCP,
      authorize: `${BASE}/auth/analysis`,
      token: `${BASE}/api/oauth/token`,
      resourceMetadata: `${BASE}/.well-known/oauth-protected-resource/api/mcp`,
    });
  });

  it('say: sign in at the portal, with PKCE, no app secret, and no way for an app to add itself', () => {
    expect(protectedResourceMetadata(BASE)).toMatchObject({ resource: MCP, authorization_servers: [BASE], scopes_supported: [SCOPE] });
    const meta = authorizationServerMetadata(BASE) as Record<string, unknown>;
    expect(meta).toMatchObject({
      issuer: BASE,
      authorization_endpoint: `${BASE}/auth/analysis`,
      token_endpoint: `${BASE}/api/oauth/token`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    });
    expect(meta.registration_endpoint).toBeUndefined();
  });

  it('are served as they are, to anyone (addresses only)', async () => {
    for (const res of [resourceMetadata(), resourceMetadataAtPath()]) {
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(protectedResourceMetadata(BASE));
    }
    const res = serverMetadata();
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual(authorizationServerMetadata(BASE));
  });

  it('the 401 note names the place to sign in, and says when the pass shown was a bad one', () => {
    expect(challengeHeader(BASE)).toBe(`Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/api/mcp", scope="${SCOPE}"`);
    expect(challengeHeader(BASE, true)).toContain('error="invalid_token"');
  });
});

describe('codes, passes and renewal keys', () => {
  it('are long random texts of a known shape; only a fingerprint is kept', () => {
    for (const kind of ['code', 'access', 'refresh'] as const) {
      const a = newSecret(kind);
      const b = newSecret(kind);
      expect(a).not.toBe(b);
      expect(looksLike(kind, a)).toBe(true);
      expect(looksLike(kind, `${a}x`)).toBe(false);
      expect(looksLike(kind, a.slice(0, -1))).toBe(false);
      expect(looksLike(kind, a.replace('_', '-'))).toBe(false);
      expect(fingerprint(a)).toMatch(/^[0-9a-f]{64}$/);
      expect(fingerprint(a)).not.toBe(fingerprint(b));
    }
    expect(looksLike('access', newSecret('refresh'))).toBe(false);
    expect(looksLike('code', newSecret('access'))).toBe(false);
    expect(fingerprint('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('PKCE: the challenge is the fingerprint of the app\'s secret (the standard\'s own example)', () => {
    expect(challengeOf(VERIFIER)).toBe(CHALLENGE);
  });

  it('a pass is read only from "Bearer <pass>"', () => {
    expect(bearerOf('Bearer abc.DEF-123_~')).toBe('abc.DEF-123_~');
    expect(bearerOf('bearer abc')).toBe('abc');
    for (const header of [null, '', 'abc', 'Basic abc', 'Bearer ', 'Bearer a b', 'Bearer  abc', 'Bearer abc\n']) expect(bearerOf(header), String(header)).toBeNull();
  });
});

describe('a sign-in request (what reaches the Allow screen)', () => {
  it('a good request from Claude is accepted, always for the connector\'s own address', () => {
    const read = asked(GOOD);
    expect(read).toEqual({
      ok: true,
      request: { app: { key: 'claude', name: 'Claude' }, clientId: CLAUDE_ID, redirectUri: CALLBACK, state: 'abc 123', challenge: CHALLENGE, resource: MCP },
    });
    // Without state, resource or scope it is still good; a slash at the end of the address is the same address.
    expect(asked({ ...GOOD, state: undefined, resource: undefined, scope: undefined })).toMatchObject({ ok: true, request: { state: null, resource: MCP } });
    expect(asked({ ...GOOD, resource: `${MCP}/` })).toMatchObject({ ok: true, request: { resource: MCP } });
  });

  it('a good request from Ankush OS is accepted in production; a wrong one goes back to its own address', () => {
    const ankush = { ...GOOD, client_id: ANKUSH_OS_CLIENT_ID, redirect_uri: ANKUSH_OS_CALLBACK };
    expect(asked(ankush)).toEqual({
      ok: true,
      request: { app: { key: 'ankush-os', name: 'Ankush OS' }, clientId: ANKUSH_OS_CLIENT_ID, redirectUri: ANKUSH_OS_CALLBACK, state: 'abc 123', challenge: CHALLENGE, resource: MCP },
    });
    expect(asked({ ...ankush, state: undefined, resource: undefined, scope: undefined })).toMatchObject({ ok: true, request: { resource: MCP } });
    // PKCE S256 is required for it too.
    const noPkce = asked({ ...ankush, code_challenge_method: 'plain' });
    expect(noPkce).toMatchObject({ ok: false, kind: 'back' });
    if (!noPkce.ok && noPkce.kind === 'back') expect(noPkce.url.startsWith(`${ANKUSH_OS_CALLBACK}?error=invalid_request`)).toBe(true);
    // The old vercel.app address is not on the list.
    expect(asked({ ...ankush, redirect_uri: 'https://ankush-os.vercel.app/api/connect/mfb/callback' })).toEqual({ ok: false, kind: 'stop' });
  });

  it('an app we do not know is stopped here: the person is never sent anywhere', () => {
    expect(asked({ ...GOOD, redirect_uri: 'https://evil.example/cb' })).toEqual({ ok: false, kind: 'stop' });
    expect(asked({ ...GOOD, client_id: 'https://evil.example/client.json' })).toEqual({ ok: false, kind: 'stop' });
    expect(asked({ ...GOOD, client_id: undefined })).toEqual({ ok: false, kind: 'stop' });
    expect(asked({ ...GOOD, redirect_uri: undefined })).toEqual({ ok: false, kind: 'stop' });
    expect(asked({ ...GOOD, redirect_uri: [CALLBACK, 'https://evil.example/cb'] })).toEqual({ ok: false, kind: 'stop' });
    expect(asked({ ...GOOD, client_id: [CLAUDE_ID, CLAUDE_ID] })).toEqual({ ok: false, kind: 'stop' });
    expect(asked({ ...GOOD, client_id: `https://claude.ai/${'a'.repeat(600)}` })).toEqual({ ok: false, kind: 'stop' });
    expect(asked({ ...GOOD, client_id: DEV_CLIENT_ID, redirect_uri: LOOPBACK })).toEqual({ ok: false, kind: 'stop' });
    expect(asked({ ...GOOD, client_id: DEV_CLIENT_ID, redirect_uri: LOOPBACK }, true)).toMatchObject({ ok: true, request: { app: { key: 'dev' } } });
  });

  it('a known app with a wrong request is sent back with the reason, its own marker and who answered', () => {
    const noPkce = backParams(asked({ ...GOOD, code_challenge: undefined }));
    expect(noPkce.get('error')).toBe('invalid_request');
    expect(noPkce.get('state')).toBe('abc 123');
    expect(noPkce.get('iss')).toBe(BASE);
    expect(noPkce.get('code')).toBeNull();

    expect(backParams(asked({ ...GOOD, code_challenge_method: 'plain' })).get('error')).toBe('invalid_request');
    expect(backParams(asked({ ...GOOD, code_challenge_method: undefined })).get('error')).toBe('invalid_request');
    expect(backParams(asked({ ...GOOD, code_challenge: 'short' })).get('error')).toBe('invalid_request');
    expect(backParams(asked({ ...GOOD, code_challenge: [CHALLENGE, CHALLENGE] })).get('error')).toBe('invalid_request');
    expect(backParams(asked({ ...GOOD, response_type: 'token' })).get('error')).toBe('unsupported_response_type');
    expect(backParams(asked({ ...GOOD, response_type: undefined })).get('error')).toBe('unsupported_response_type');
    expect(backParams(asked({ ...GOOD, resource: 'https://other.example/api/mcp' })).get('error')).toBe('invalid_target');
    expect(backParams(asked({ ...GOOD, resource: [MCP, MCP] })).get('error')).toBe('invalid_target');
    expect(backParams(asked({ ...GOOD, scope: ['a', 'b'] })).get('error')).toBe('invalid_scope');

    // A marker sent twice or far too long is not handed back.
    const twice = backParams(asked({ ...GOOD, state: ['a', 'b'] }));
    expect(twice.get('error')).toBe('invalid_request');
    expect(twice.get('state')).toBeNull();
    expect(backParams(asked({ ...GOOD, state: 's'.repeat(5000) })).get('state')).toBeNull();
  });

  it('the way back keeps what the return address has and adds who answered', () => {
    const url = new URL(backUrl(CALLBACK, { code: 'mfbc_x', state: null }, BASE));
    expect(`${url.origin}${url.pathname}`).toBe(CALLBACK);
    expect([...url.searchParams.keys()]).toEqual(['code', 'iss']);
    expect(url.searchParams.get('iss')).toBe(BASE);
  });

  it('the request survives the trip through the login page and back', () => {
    const read = asked(GOOD);
    if (!read.ok) throw new Error('expected a good request');
    const query = authorizeQuery(read.request);
    const login = loginThenAllow(query);
    expect(login.startsWith('/login?next=')).toBe(true);
    const next = afterLogin(login.slice('/login'.length));
    expect(next).toBe(`/auth/analysis?${query}`);
    const again = new URLSearchParams(next.slice(next.indexOf('?')));
    expect(readAuthorize((name) => again.getAll(name), { base: BASE, dev: false })).toEqual(read);
  });

  it('the login page follows only its way back to the Allow screen, never another address', () => {
    expect(afterLogin('')).toBe(AFTER_LOGIN);
    expect(afterLogin('?next=')).toBe(AFTER_LOGIN);
    for (const next of ['https://evil.example/', '//evil.example/auth/analysis?x=1', '/dashboard', '/auth/analysis', '/auth/analysis/allow?x=1', '/auth/analysisx?x=1', '/clients?next=/auth/analysis?x=1', '\\auth\\analysis?x=1']) {
      expect(afterLogin(`?next=${encodeURIComponent(next)}`), next).toBe(AFTER_LOGIN);
    }
    expect(afterLogin(`?next=${encodeURIComponent(`/auth/analysis?${'a'.repeat(7000)}`)}`)).toBe(AFTER_LOGIN);
    expect(afterLogin(`?next=${encodeURIComponent('/auth/analysis?client_id=x')}`)).toBe('/auth/analysis?client_id=x');
  });
});

// --- The Allow buttons -------------------------------------------------------------------------------------------------

const STAFF = { user: { id: 'u1' }, profile: { id: '33333333-3333-4333-8333-333333333333', full_name: 'Test Analyst', role: 'analyst', is_active: true }, isSuperAdmin: false, isCoordinator: false };
const CODE = `mfbc_${'c'.repeat(43)}`;

function press(decision: string | null, opts: { values?: Record<string, string | undefined>; headers?: Record<string, string> } = {}): Promise<Response> {
  const form = new URLSearchParams();
  for (const [name, value] of Object.entries({ ...GOOD, ...opts.values })) if (value !== undefined) form.set(name, value);
  if (decision !== null) form.set('decision', decision);
  return allow(
    new Request(`${BASE}/auth/analysis/allow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE, 'Sec-Fetch-Site': 'same-origin', ...opts.headers },
      body: form.toString(),
    }),
  );
}

describe('the Allow and Cancel buttons', () => {
  beforeEach(() => {
    auth.getCurrentStaff.mockResolvedValue(STAFF);
    service.makeCode.mockResolvedValue({ ok: true, code: CODE });
  });

  it('Allow: a code for the signed-in staff member goes back to the app, with its marker', async () => {
    const res = await press('allow');
    expect(res.status).toBe(303);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const back = new URL(res.headers.get('location') ?? '');
    expect(`${back.origin}${back.pathname}`).toBe(CALLBACK);
    expect(Object.fromEntries(back.searchParams)).toEqual({ code: CODE, state: 'abc 123', iss: BASE });
    expect(service.makeCode).toHaveBeenCalledTimes(1);
    const [profileId, request] = service.makeCode.mock.calls[0] as [string, AuthorizeRequest];
    expect(profileId).toBe(STAFF.profile.id);
    expect(request).toEqual({ app: { key: 'claude', name: 'Claude' }, clientId: CLAUDE_ID, redirectUri: CALLBACK, state: 'abc 123', challenge: CHALLENGE, resource: MCP });
  });

  it('Cancel (or anything that is not Allow): back to the app with "access denied", no code is made', async () => {
    for (const decision of ['cancel', 'ALLOW', '', null]) {
      const res = await press(decision);
      expect(res.status).toBe(303);
      const back = new URL(res.headers.get('location') ?? '');
      expect(`${back.origin}${back.pathname}`).toBe(CALLBACK);
      expect(back.searchParams.get('error')).toBe('access_denied');
      expect(back.searchParams.get('state')).toBe('abc 123');
      expect(back.searchParams.get('code')).toBeNull();
    }
    expect(service.makeCode).not.toHaveBeenCalled();
  });

  it('a post that did not come from our own page is refused before anything is read', async () => {
    const elsewhere: Record<string, string>[] = [
      { Origin: 'https://evil.example' },
      { Origin: 'null' },
      { Origin: '' },
      { Origin: BASE, 'Sec-Fetch-Site': 'cross-site' },
      { Origin: BASE, 'Sec-Fetch-Site': 'same-site' },
    ];
    for (const headers of elsewhere) {
      const res = await press('allow', { headers });
      expect(res.status, JSON.stringify(headers)).toBe(403);
      expect(res.headers.get('location')).toBeNull();
    }
    expect(auth.getCurrentStaff).not.toHaveBeenCalled();
    expect(service.makeCode).not.toHaveBeenCalled();
  });

  it('an app we do not know gets no code and no redirect, even from a signed-in staff member', async () => {
    const unknown: Record<string, string>[] = [{ redirect_uri: 'https://evil.example/cb' }, { client_id: 'https://evil.example/c.json' }];
    for (const values of unknown) {
      const res = await press('allow', { values });
      expect(res.status, JSON.stringify(values)).toBe(400);
      expect(res.headers.get('location')).toBeNull();
    }
    // A production build does not know the developer test app.
    vi.stubEnv('NODE_ENV', 'production');
    const res = await press('allow', { values: { client_id: DEV_CLIENT_ID, redirect_uri: LOOPBACK } });
    expect(res.status).toBe(400);
    expect(res.headers.get('location')).toBeNull();
    expect(service.makeCode).not.toHaveBeenCalled();
  });

  it('the developer test app works under next dev only', async () => {
    const res = await press('allow', { values: { client_id: DEV_CLIENT_ID, redirect_uri: LOOPBACK } });
    expect(res.status).toBe(303);
    expect((res.headers.get('location') ?? '').startsWith(`${LOOPBACK}?code=`)).toBe(true);
  });

  it('a request without PKCE goes back to the app with the reason, and no code', async () => {
    const res = await press('allow', { values: { code_challenge: undefined } });
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get('location') ?? '').searchParams.get('error')).toBe('invalid_request');
    expect(service.makeCode).not.toHaveBeenCalled();
  });

  it('signed out meanwhile: back to the Allow screen (which asks for the sign-in), no code', async () => {
    auth.getCurrentStaff.mockResolvedValue(null);
    const res = await press('allow');
    expect(res.status).toBe(303);
    const page = new URL(res.headers.get('location') ?? '');
    expect(`${page.origin}${page.pathname}`).toBe(`${BASE}/auth/analysis`);
    expect(page.searchParams.get('client_id')).toBe(CLAUDE_ID);
    expect(page.searchParams.get('code')).toBeNull();
    expect(service.makeCode).not.toHaveBeenCalled();
  });

  it('a staff member without analysis access gets no code: back to the Allow screen, which says so', async () => {
    service.makeCode.mockResolvedValue({ ok: false, reason: 'refused' });
    const res = await press('allow');
    const page = new URL(res.headers.get('location') ?? '');
    expect(`${page.origin}${page.pathname}`).toBe(`${BASE}/auth/analysis`);
    expect(page.searchParams.get('failed')).toBeNull();
    expect(page.searchParams.get('code')).toBeNull();
  });

  it('when the code could not be saved: back to the Allow screen with "press Allow again"', async () => {
    service.makeCode.mockResolvedValue({ ok: false, reason: 'unavailable' });
    const page = new URL((await press('allow')).headers.get('location') ?? '');
    expect(`${page.origin}${page.pathname}`).toBe(`${BASE}/auth/analysis`);
    expect(page.searchParams.get('failed')).toBe('1');
  });
});

// --- The exchange: a code for a pass, and the renewal ----------------------------------------------------------------------

const REFRESH = `mfbr_${'r'.repeat(43)}`;
const NEW_PASS = { ok: true, access: `mfba_${'a'.repeat(43)}`, refresh: `mfbr_${'n'.repeat(43)}`, expiresIn: 3600 };

function exchange(values: Record<string, string | string[]>, type = 'application/x-www-form-urlencoded'): Promise<Response> {
  const form = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) for (const one of [value].flat()) form.append(name, one);
  return token(new Request(`${BASE}/api/oauth/token`, { method: 'POST', headers: { 'Content-Type': type }, body: form.toString() }));
}

const CODE_FORM = { grant_type: 'authorization_code', code: CODE, code_verifier: VERIFIER, client_id: CLAUDE_ID, redirect_uri: CALLBACK, resource: MCP };

describe('the exchange address', () => {
  it('reads a code exchange and a renewal', () => {
    expect(readToken(new URLSearchParams(CODE_FORM), BASE)).toEqual({ ok: true, grant: 'code', code: CODE, verifier: VERIFIER, clientId: CLAUDE_ID, redirectUri: CALLBACK, resource: MCP });
    expect(readToken(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: REFRESH }), BASE)).toEqual({ ok: true, grant: 'refresh', refresh: REFRESH, clientId: null, resource: null });
  });

  it('refuses what is missing, doubled, misshapen or meant for another address', () => {
    const error = (values: Record<string, string>, extra = '') => {
      const read = readToken(new URLSearchParams(`${new URLSearchParams(values).toString()}${extra}`), BASE);
      return read.ok ? 'ok' : read.error;
    };
    expect(error({ ...CODE_FORM, grant_type: 'password' })).toBe('unsupported_grant_type');
    expect(error({ ...CODE_FORM, grant_type: 'client_credentials' })).toBe('unsupported_grant_type');
    expect(error({ code: CODE, code_verifier: VERIFIER })).toBe('unsupported_grant_type');
    expect(error({ grant_type: 'authorization_code', code: CODE })).toBe('invalid_request');
    expect(error({ grant_type: 'authorization_code', code_verifier: VERIFIER })).toBe('invalid_request');
    expect(error({ grant_type: 'refresh_token' })).toBe('invalid_request');
    expect(error(CODE_FORM, `&code=${CODE}`)).toBe('invalid_request');
    expect(error({ ...CODE_FORM, code: 'not-one-of-ours' })).toBe('invalid_grant');
    expect(error({ ...CODE_FORM, code: REFRESH })).toBe('invalid_grant');
    expect(error({ ...CODE_FORM, code_verifier: 'too-short' })).toBe('invalid_grant');
    expect(error({ grant_type: 'refresh_token', refresh_token: CODE })).toBe('invalid_grant');
    expect(error({ ...CODE_FORM, resource: 'https://other.example/api/mcp' })).toBe('invalid_target');
    expect(error({ ...CODE_FORM, client_id: 'x'.repeat(501) })).toBe('invalid_request');
  });

  it('a good code becomes a pass; the answer is never cached', async () => {
    service.redeemCode.mockResolvedValue(NEW_PASS);
    const res = await exchange(CODE_FORM);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ access_token: NEW_PASS.access, token_type: 'Bearer', expires_in: 3600, refresh_token: NEW_PASS.refresh, scope: SCOPE });
    expect(service.redeemCode).toHaveBeenCalledWith(expect.objectContaining({ code: CODE, verifier: VERIFIER, clientId: CLAUDE_ID, redirectUri: CALLBACK, resource: MCP }));
    expect(tokenAnswer({ access: 'a', refresh: 'r', expiresIn: 60 })).toEqual({ access_token: 'a', token_type: 'Bearer', expires_in: 60, refresh_token: 'r', scope: SCOPE });
  });

  it('a renewal gives a new pass and a new renewal key', async () => {
    service.renewPass.mockResolvedValue(NEW_PASS);
    const res = await exchange({ grant_type: 'refresh_token', refresh_token: REFRESH, client_id: CLAUDE_ID });
    expect(res.status).toBe(200);
    expect((await res.json()).refresh_token).toBe(NEW_PASS.refresh);
    expect(service.renewPass).toHaveBeenCalledWith(expect.objectContaining({ refresh: REFRESH, clientId: CLAUDE_ID, resource: null }));
    expect(service.redeemCode).not.toHaveBeenCalled();
  });

  it('a code or key the database refuses: "sign in again" (400), with no hint why', async () => {
    service.redeemCode.mockResolvedValue({ ok: false, reason: 'refused' });
    service.renewPass.mockResolvedValue({ ok: false, reason: 'refused' });
    for (const res of [await exchange(CODE_FORM), await exchange({ grant_type: 'refresh_token', refresh_token: REFRESH })]) {
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'invalid_grant', error_description: REFUSED });
    }
  });

  it('when the check could not run: "try again" (503), never "sign in again"', async () => {
    service.redeemCode.mockResolvedValue({ ok: false, reason: 'unavailable' });
    const res = await exchange(CODE_FORM);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('temporarily_unavailable');
  });

  it('a request that is not a form, is too long or is misshapen never reaches the database', async () => {
    expect((await exchange(CODE_FORM, 'application/json')).status).toBe(400);
    expect((await exchange({ ...CODE_FORM, state: 'x'.repeat(9000) })).status).toBe(400);
    expect((await exchange({ ...CODE_FORM, code: 'guess' })).status).toBe(400);
    expect((await exchange({ ...CODE_FORM, code: [CODE, CODE] })).status).toBe(400);
    expect(service.redeemCode).not.toHaveBeenCalled();
    expect(service.renewPass).not.toHaveBeenCalled();
  });
});

describe('a connection in plain words (the Analysis page)', () => {
  const now = Date.parse('2026-12-12T10:00:00Z');
  const base = { live: false, endedAt: '2026-12-12T09:00:00Z', endedByName: 'Asha', renewBy: '2027-01-11T09:00:00Z' };

  it('says nothing while it works, and why once it does not', () => {
    expect(endedText({ ...base, live: true, endedAt: null, endedReason: null }, now)).toBeNull();
    expect(endedText({ ...base, endedReason: 'disconnected' }, now)).toBe('Disconnected by Asha');
    expect(endedText({ ...base, endedReason: 'disconnected', endedByName: null }, now)).toBe('Disconnected');
    expect(endedText({ ...base, endedReason: 'access_off' }, now)).toBe('Analysis access was switched off by Asha');
    expect(endedText({ ...base, endedReason: 'no_access', endedByName: null }, now)).toContain('could no longer use the connector');
    expect(endedText({ ...base, endedReason: 'renewal_reused', endedByName: null }, now)).toContain('Ended for safety');
    expect(endedText({ ...base, endedReason: 'code_reused', endedByName: null }, now)).toContain('Ended for safety');
    expect(endedText({ ...base, endedAt: null, endedReason: null, renewBy: '2026-12-01T00:00:00Z' }, now)).toBe('Ended by itself: not used for 30 days');
    expect(endedText({ ...base, endedAt: null, endedReason: null }, now)).toContain('cannot use the connector now');
  });

  it('running connections come first', () => {
    const all = [{ id: 1, live: false }, { id: 2, live: true }, { id: 3, live: false }, { id: 4, live: true }];
    expect(splitConnections(all)).toEqual({ running: [all[1], all[3]], ended: [all[0], all[2]] });
  });
});

describe('the Analyst role', () => {
  it('is a team role a super admin can add, with one page of its own', () => {
    expect(STAFF_ROLES).toContain('analyst');
    expect(TEAM_ROLES).toContain('analyst');
    expect(isTeamRole('analyst')).toBe(true);
    expect(ROLE_LABELS.analyst).toBe('Analyst');
    expect(limitedHome('analyst')).toBe(ANALYST_HOME);
    expect(ANALYST_HOME).toBe('/analysis');
  });

  it('super admins and analysts may always use the connector; everyone else needs the Team switch', () => {
    expect(hasAnalysisByRole('super_admin')).toBe(true);
    expect(hasAnalysisByRole('analyst')).toBe(true);
    for (const role of ['coordinator', 'counsellor', 'crm', 'pc', '', 'admin']) expect(hasAnalysisByRole(role), role).toBe(false);
  });
});
