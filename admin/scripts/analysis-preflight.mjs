// Rehearsal before a real Claude app connects (developers; STAGING data only).
//
// It does, step by step, what Claude does when a person adds the connector: asks without a pass, reads the two
// "where to sign in" notes, opens the Allow screen as a signed-in staff member, presses Allow, takes the code that
// would go back to Claude, turns it into a pass, asks a question and renews the pass. It names itself the way Claude
// does (an address on claude.ai) and uses Claude's own return address, so it also works on a production build, where
// the developer test client of analysis-ask.mjs is refused.
//
//   node admin/scripts/analysis-preflight.mjs                              the admin app on this computer (port 3002)
//   node admin/scripts/analysis-preflight.mjs https://<public test address>
//   --as=<email>   the fake staging staff login to sign in as (default analyst@example.com)
//
// The code is read from the address the portal sends the browser to; that address (on claude.ai) is never opened.
// The script signs in at the STAGING project only, so it cannot work against production, and it refuses to try.
// Nothing secret is printed. Each run leaves one connection named "Claude" for that login (Analysis → Disconnect).

import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createServerClient } from '@supabase/ssr';

const STAGING_REF = 'ndlqjmcpmkkulpinwbxe';
const ENV_FILE = fileURLToPath(new URL('../.env.development.local', import.meta.url));
const DB_ENV_FILE = fileURLToPath(new URL('../../supabase/.env.db', import.meta.url));

// How Claude names itself is the address of a document Anthropic publishes; the connector accepts any https address
// on claude.ai or claude.com together with Claude's exact return address. This is the name the real Claude app gave
// when it signed in on 2026-12-14.
const CLAUDE_CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
// The names Claude's own servers call with (the User-Agent of their requests). Some hosts block them outright:
// Cloudflare's free quick tunnel (trycloudflare.com) answers 403 "Your request was blocked" to every one of these
// before the request reaches the connector (seen with the real Claude app, 2026-12-14).
const CLAUDE_AGENTS = ['Claude-User', 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)', 'ClaudeBot/1.0', 'anthropic-ai'];
// Claude gives up on the notes and on the exchange after 10 seconds.
const CLAUDE_WAITS_MS = 10_000;

let as = 'analyst@example.com';
let base = 'http://localhost:3002';
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--as=')) as = arg.slice(5).trim().toLowerCase();
  else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}.`);
  else base = arg;
}
base = base.replace(/\/+$/, '').replace(/\/api\/mcp$/, '');

function setting(file, name, hint) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new Error(`${hint} was not found.`);
  }
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  const value = line?.slice(name.length + 1).trim().replace(/^"|"$/g, '');
  if (!value) throw new Error(`${name} is not in ${hint}.`);
  return value;
}

/** The session cookies of a fake STAGING staff login, as the staff portal's pages read them. */
async function staffCookies() {
  const url = setting(ENV_FILE, 'NEXT_PUBLIC_SUPABASE_URL', 'admin/.env.development.local');
  if (!url.includes(STAGING_REF)) throw new Error('admin/.env.development.local does not point to the staging project. Stopping.');
  const anon = setting(ENV_FILE, 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'admin/.env.development.local');
  const password = setting(DB_ENV_FILE, 'STAGING_STAFF_PASSWORD', 'supabase/.env.db');
  const jar = new Map();
  const supabase = createServerClient(url, anon, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => {
        for (const { name, value } of list) {
          if (value) jar.set(name, value);
          else jar.delete(name);
        }
      },
    },
  });
  const { error } = await supabase.auth.signInWithPassword({ email: as, password });
  if (error) throw new Error(`The staging login ${as} could not sign in: ${error.message}`);
  return [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
}

let failed = 0;
function ok(what, ms) {
  console.log(`  ok    ${what}${ms === undefined ? '' : `  (${ms} ms)`}`);
}
function bad(what) {
  failed += 1;
  console.log(`  FAIL  ${what}`);
}
function check(condition, what, ms) {
  if (condition) ok(what, ms);
  else bad(what);
  return condition;
}
async function timed(run) {
  const start = Date.now();
  const value = await run();
  return { value, ms: Date.now() - start };
}
const quick = (ms) => ms < CLAUDE_WAITS_MS;

let nextId = 1;
async function ask(pass, method, params) {
  const res = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${pass}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, ...(params ? { params } : {}) }),
  });
  const body = await res.text();
  if (!res.ok) return { status: res.status, error: body.slice(0, 200) };
  const stream = (res.headers.get('content-type') ?? '').includes('text/event-stream');
  const json = stream
    ? body
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('')
    : body;
  const message = JSON.parse(json);
  return message.error ? { status: res.status, error: message.error.message } : { status: res.status, result: message.result };
}

async function exchange(form) {
  const res = await fetch(`${base}/api/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function main() {
  const host = new URL(base).hostname;
  if (/(^|\.)myfitbrain\.app$/.test(host) && !host.startsWith('staging')) throw new Error('This rehearsal is for staging only. It never runs against the live staff portal.');
  const local = host === 'localhost' || host === '127.0.0.1';
  if (!local && !base.startsWith('https://')) throw new Error('A public test address must start with https://.');
  const resource = `${base}/api/mcp`;
  console.log(`Rehearsal against ${base}  (signing in as ${as})\n`);

  console.log('1. Asking without a pass');
  const bare = await timed(() => fetch(resource, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }));
  const challenge = bare.value.headers.get('www-authenticate') ?? '';
  const noteAt = /resource_metadata="([^"]+)"/.exec(challenge)?.[1];
  check(bare.value.status === 401, 'the connector answers 401 "sign in first"', bare.ms);
  if (!check(Boolean(noteAt) && noteAt.startsWith(`${base}/`), `it says where to sign in, on this same address (${noteAt ?? 'nothing'})`)) return;
  // Claude's servers name themselves in their requests. A host in front of the connector that blocks those names
  // lets the sign-in through (a browser does that) and then refuses every question: Claude says "it then refused
  // Claude's request".
  const blocked = [];
  for (const agent of CLAUDE_AGENTS) {
    const named = await fetch(resource, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': agent }, body: '{}' });
    if (named.status !== 401 || !named.headers.get('www-authenticate')) blocked.push(`${agent.includes('compatible;') ? 'Claude-User (long form)' : agent}: ${named.status}`);
  }
  if (!check(blocked.length === 0, blocked.length ? `this address BLOCKS callers that name themselves Claude before they reach the connector (${blocked.join(' · ')}): the real Claude app cannot use it` : 'callers that name themselves Claude reach the connector (nothing in front blocks them)')) return;

  console.log('\n2. The two notes Claude reads');
  const note = await timed(async () => (await fetch(noteAt)).json());
  check(note.value.resource === resource, `the connector's address in the note is exactly the one typed into Claude (${note.value.resource})`, note.ms);
  const issuer = note.value.authorization_servers?.[0];
  check(issuer === base, `sign-in happens at this same address (${issuer})`);
  const how = await timed(async () => (await fetch(`${issuer}/.well-known/oauth-authorization-server`)).json());
  const m = how.value;
  check(quick(note.ms) && quick(how.ms), 'both notes answer well inside Claude\'s 10 seconds', how.ms);
  check(m.client_id_metadata_document_supported === true && (m.token_endpoint_auth_methods_supported ?? []).includes('none'), 'the notes let Claude name itself with its own published document (no secret, no registration)');
  check(!('registration_endpoint' in m), 'there is no registration address: apps cannot add themselves');
  check((m.code_challenge_methods_supported ?? []).includes('S256') && (m.grant_types_supported ?? []).includes('refresh_token'), 'PKCE (S256) and renewal are offered');
  check(String(m.authorization_endpoint).startsWith(`${base}/`) && String(m.token_endpoint).startsWith(`${base}/`), 'the Allow screen and the exchange are on this same address');

  console.log('\n3. The Allow screen, as Claude opens it');
  const cookie = await staffCookies();
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(12).toString('base64url');
  const request = {
    response_type: 'code',
    client_id: CLAUDE_CLIENT_ID,
    redirect_uri: CLAUDE_CALLBACK,
    code_challenge: createHash('sha256').update(verifier, 'ascii').digest('base64url'),
    code_challenge_method: 'S256',
    state,
    scope: (note.value.scopes_supported ?? []).join(' '),
    resource,
  };
  const anonymous = await fetch(`${m.authorization_endpoint}?${new URLSearchParams(request)}`, { redirect: 'manual' });
  check([302, 303, 307].includes(anonymous.status) && (anonymous.headers.get('location') ?? '').includes('/login'), 'not signed in: the staff login page comes first');
  const page = await timed(() => fetch(`${m.authorization_endpoint}?${new URLSearchParams(request)}`, { headers: { Cookie: cookie }, redirect: 'manual' }));
  const html = page.value.status === 200 ? (await page.value.text()).replace(/<!--.*?-->/g, '') : '';
  if (html.includes('This sign-in link cannot be used')) {
    bad('the Allow screen refuses Claude\'s name and return address');
    return;
  }
  if (!check(/Allow Claude to read My Fit Brain/.test(html), 'signed in: the screen asks "Allow Claude to read My Fit Brain\'s numbers?"', page.ms)) return;

  const stranger = await fetch(`${m.authorization_endpoint}?${new URLSearchParams({ ...request, redirect_uri: 'https://example.com/callback' })}`, { headers: { Cookie: cookie }, redirect: 'manual' });
  check(stranger.status === 200 && (await stranger.text()).includes('This sign-in link cannot be used'), 'the same name with another return address is refused and sent nowhere');
  const devApp = await fetch(`${m.authorization_endpoint}?${new URLSearchParams({ ...request, client_id: 'mfb-dev', redirect_uri: 'http://127.0.0.1:8976/callback' })}`, { headers: { Cookie: cookie }, redirect: 'manual' });
  const devRefused = devApp.status === 200 && (await devApp.text()).includes('This sign-in link cannot be used');
  console.log(`  note  the developer test app is ${devRefused ? 'refused here: this is a production build, only Claude may sign in' : 'allowed here: this is a development server'}`);

  console.log('\n4. Pressing Allow');
  const pressed = await timed(() =>
    fetch(`${base}/auth/analysis/allow`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...request, decision: 'allow' }).toString(),
      redirect: 'manual',
    }),
  );
  const location = pressed.value.headers.get('location') ?? '';
  if (!check(pressed.value.status === 303 && location.startsWith(`${CLAUDE_CALLBACK}?`), 'the browser is sent back to Claude\'s own return address (not opened by this script)', pressed.ms)) {
    console.log(`        got ${pressed.value.status} ${location ? new URL(location, base).origin + new URL(location, base).pathname : ''}`);
    return;
  }
  const back = new URL(location);
  check(back.searchParams.get('state') === state && back.searchParams.get('iss') === base, 'with Claude\'s own marker and this portal\'s name');
  const code = back.searchParams.get('code');
  if (!check(Boolean(code), 'and a sign-in code')) return;

  console.log('\n5. The code for a pass');
  const wrong = await exchange({ grant_type: 'authorization_code', code: `${code}x`, code_verifier: verifier, client_id: CLAUDE_CLIENT_ID, redirect_uri: CLAUDE_CALLBACK, resource });
  check(wrong.status === 400 && wrong.body.error === 'invalid_grant', 'a wrong code is refused');
  const made = await timed(() => exchange({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: CLAUDE_CLIENT_ID, redirect_uri: CLAUDE_CALLBACK, resource }));
  if (!check(made.value.status === 200 && typeof made.value.body.access_token === 'string' && typeof made.value.body.refresh_token === 'string', 'the code gives a pass and a renewal key', made.ms)) {
    console.log(`        got ${made.value.status} ${made.value.body.error ?? ''}`);
    return;
  }
  check(quick(made.ms), 'inside Claude\'s 10 seconds');
  check(made.value.body.token_type?.toLowerCase() === 'bearer' && made.value.body.expires_in > 0, `the pass says how long it lasts (${Math.round(made.value.body.expires_in / 60)} minutes)`);
  const again = await exchange({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: CLAUDE_CLIENT_ID, redirect_uri: CLAUDE_CALLBACK, resource });
  check(again.status === 400, 'the same code a second time is refused (and ends the pass it made)');

  // The second use of a code ends its pass, as designed. Sign in once more for the questions.
  const pressed2 = await fetch(`${base}/auth/analysis/allow`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...request, decision: 'allow' }).toString(),
    redirect: 'manual',
  });
  const code2 = new URL(pressed2.headers.get('location') ?? base).searchParams.get('code');
  const made2 = await exchange({ grant_type: 'authorization_code', code: code2 ?? '', code_verifier: verifier, client_id: CLAUDE_CLIENT_ID, redirect_uri: CLAUDE_CALLBACK, resource });
  if (!check(made2.status === 200, 'a fresh sign-in gives a new pass')) return;
  const ended = await ask(made.value.body.access_token, 'tools/list');
  check(ended.status === 401, 'the pass of the code that was used twice no longer works');

  console.log('\n6. Asking with the pass');
  let pass = made2.body.access_token;
  const hello = await timed(() => ask(pass, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-rehearsal', version: '1.0.0' } }));
  check(Boolean(hello.value.result?.serverInfo), `the connector says hello (${hello.value.result?.serverInfo?.name ?? hello.value.error ?? 'no answer'}, protocol ${hello.value.result?.protocolVersion ?? '?'})`, hello.ms);
  const list = await timed(() => ask(pass, 'tools/list'));
  const tools = list.value.result?.tools ?? [];
  check(tools.length === 24, `it offers ${tools.length} tools`, list.ms);
  check(tools.length > 0 && tools.every((t) => t.annotations?.readOnlyHint === true), 'every tool is marked read only');
  const answer = await timed(() => ask(pass, 'tools/call', { name: 'get_overview', arguments: { period: 'last_7_days' } }));
  const text = answer.value.result?.content?.[0]?.text ?? '';
  check(!answer.value.result?.isError && text.includes('India time'), `a question is answered (${text.length} characters)`, answer.ms);

  console.log('\n7. Renewing the pass');
  const renewed = await timed(() => exchange({ grant_type: 'refresh_token', refresh_token: made2.body.refresh_token, client_id: CLAUDE_CLIENT_ID, resource }));
  if (check(renewed.value.status === 200 && typeof renewed.value.body.access_token === 'string', 'the renewal key gives a new pass and a new renewal key', renewed.ms)) {
    pass = renewed.value.body.access_token;
    const after = await ask(pass, 'tools/list');
    check(after.status === 200, 'the new pass works');
  }
  const junk = await exchange({ grant_type: 'refresh_token', refresh_token: 'not-a-key', client_id: CLAUDE_CLIENT_ID, resource });
  check(junk.status === 400 && junk.body.error === 'invalid_grant', 'a wrong renewal key is refused with "sign in again"');
}

try {
  await main();
  console.log(failed === 0 ? '\nAll steps passed. A real Claude app can be connected to this address.' : `\n${failed} step${failed === 1 ? '' : 's'} failed.`);
  console.log(`(The rehearsal left one connection named "Claude" for ${as}: staff portal → Analysis → Disconnect.)`);
  if (failed > 0) process.exitCode = 1;
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
