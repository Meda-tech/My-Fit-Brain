// Ask the analysis connector a question from this computer (developers; STAGING data through `next dev`).
//
//   node admin/scripts/analysis-ask.mjs                          lists the tools
//   node admin/scripts/analysis-ask.mjs get_overview period=this_month
//   node admin/scripts/analysis-ask.mjs get_call_report staff=Reetu from=2026-12-04 to=2026-12-04
//   node admin/scripts/analysis-ask.mjs get_trend metrics=assessments_paid,calls_made period=last_30_days   (a list: commas)
//   node admin/scripts/analysis-ask.mjs find_clients "search=Asha 4521"
//
//   --as=<email>   the fake staging staff login to ask as (default analyst@example.com)
//   --fresh        sign in again instead of using the pass kept from the last run
//   --renew        renew the kept pass first (tries the renewal)
//   --cancel       press Cancel on the Allow screen instead of Allow (shows what the app gets back)
//
// There is no key that skips the sign-in. The script signs in exactly as Claude does: it signs in to the staff portal
// as a fake STAGING login, opens the Allow screen, presses Allow, exchanges the code for a pass and asks with it.
// It only works against the admin app on this computer (`npm run dev:admin`, port 3001) and only with the staging
// project. The pass is kept in this computer's temp folder between runs; nothing secret is printed.

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createServerClient } from '@supabase/ssr';

const STAGING_REF = 'ndlqjmcpmkkulpinwbxe';
const ENV_FILE = fileURLToPath(new URL('../.env.development.local', import.meta.url));
const DB_ENV_FILE = fileURLToPath(new URL('../../supabase/.env.db', import.meta.url));
const BASE = (process.env.ANALYSIS_URL ?? 'http://localhost:3001').replace(/\/+$/, '').replace(/\/api\/mcp$/, '');
const CLIENT_ID = 'mfb-dev';
const REDIRECT = 'http://127.0.0.1:8976/callback'; // nothing listens there: the script reads the address itself

function fail(message) {
  throw new Error(message);
}

/** One setting from an env file (never printed). */
function setting(file, name, hint) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    fail(`${hint} was not found.`);
  }
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  const value = line?.slice(name.length + 1).trim().replace(/^"|"$/g, '');
  if (!value) fail(`${name} is not in ${hint}.`);
  return value;
}

// --- What was typed --------------------------------------------------------------------------------------------------

const flags = { as: 'analyst@example.com', fresh: false, renew: false, cancel: false };
const words = [];
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--as=')) flags.as = arg.slice(5).trim().toLowerCase();
  else if (arg === '--fresh') flags.fresh = true;
  else if (arg === '--renew') flags.renew = true;
  else if (arg === '--cancel') flags.cancel = true;
  else if (arg.startsWith('--')) fail(`Unknown option ${arg}.`);
  else words.push(arg);
}
const [tool, ...rest] = words;

// --- The sign-in, step by step -----------------------------------------------------------------------------------------

const base64url = (bytes) => bytes.toString('base64url');
const CACHE = join(tmpdir(), `mfb-analysis-ask-${createHash('sha256').update(`${BASE}|${flags.as}`).digest('hex').slice(0, 16)}.json`);

/** Sign in to the staff portal as a fake staging login; returns the session cookies the portal's pages read. */
async function staffCookies() {
  const url = setting(ENV_FILE, 'NEXT_PUBLIC_SUPABASE_URL', 'admin/.env.development.local');
  if (!url.includes(STAGING_REF)) fail('admin/.env.development.local does not point to the staging project. Stopping.');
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
  const { error } = await supabase.auth.signInWithPassword({ email: flags.as, password });
  if (error) fail(`The staging login ${flags.as} could not sign in: ${error.message}`);
  if (jar.size === 0) fail('The sign-in gave no session cookie.');
  return [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
}

/** What the Allow screen says to this person (read from the page, as a person would). */
function screenSays(html) {
  if (html.includes('You do not have analysis access')) return 'no-access';
  if (html.includes('This login cannot be used here')) return 'not-staff';
  if (html.includes('This sign-in link cannot be used')) return 'stopped';
  if (/Allow [^<]{1,40} to read My Fit Brain/.test(html.replace(/<!--.*?-->/g, ''))) return 'allow';
  return 'unknown';
}

async function signIn() {
  const cookie = await staffCookies();
  const verifier = base64url(randomBytes(32));
  const state = base64url(randomBytes(12));
  const request = {
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    code_challenge: createHash('sha256').update(verifier, 'ascii').digest('base64url'),
    code_challenge_method: 'S256',
    state,
    resource: `${BASE}/api/mcp`,
  };

  // 1. The Allow screen, as the signed-in person sees it.
  const page = await fetch(`${BASE}/auth/analysis?${new URLSearchParams(request)}`, { headers: { Cookie: cookie }, redirect: 'manual' });
  if (page.status !== 200) fail(`The Allow screen answered ${page.status}${page.headers.get('location') ? ` (sent to ${new URL(page.headers.get('location'), BASE).pathname})` : ''}.`);
  const says = screenSays(await page.text());
  if (says === 'no-access') console.error(`[the Allow screen says: ${flags.as} does not have analysis access]`);
  else if (says !== 'allow') fail(`The Allow screen did not offer Allow (${says}).`);

  // 2. Press Allow (or Cancel). The portal answers with the address that takes the browser back to the app.
  const pressed = await fetch(`${BASE}/auth/analysis/allow`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: BASE, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...request, decision: flags.cancel ? 'cancel' : 'allow' }).toString(),
    redirect: 'manual',
  });
  const location = pressed.headers.get('location');
  if (pressed.status !== 303 || !location) fail(`Pressing Allow answered ${pressed.status}: ${(await pressed.text()).slice(0, 200)}`);
  const back = new URL(location, BASE);
  if (!back.href.startsWith(`${REDIRECT}?`)) fail(`No sign-in code: the portal sent the browser back to its own page ${back.pathname} (this login may not use the connector).`);
  if (back.searchParams.get('error')) fail(`The app was told: ${back.searchParams.get('error')} (${back.searchParams.get('error_description') ?? ''})`);
  if (back.searchParams.get('state') !== state) fail('The portal did not hand back our marker (state).');
  if (back.searchParams.get('iss') !== BASE) fail('The answer does not say it came from this portal (iss).');
  const code = back.searchParams.get('code') ?? fail('The portal sent no code.');

  // 3. The code for a pass.
  return exchange({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: CLIENT_ID, redirect_uri: REDIRECT, resource: `${BASE}/api/mcp` });
}

async function exchange(form) {
  const res = await fetch(`${BASE}/api/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, status: res.status, error: body.error ?? 'unknown', description: body.error_description ?? '' };
  const pass = { access: body.access_token, refresh: body.refresh_token, expiresAt: Date.now() + body.expires_in * 1000 };
  writeFileSync(CACHE, JSON.stringify(pass), { mode: 0o600 });
  return { ok: true, pass };
}

const renew = (pass) => exchange({ grant_type: 'refresh_token', refresh_token: pass.refresh, client_id: CLIENT_ID, resource: `${BASE}/api/mcp` });

function keptPass() {
  if (flags.fresh || !existsSync(CACHE)) return null;
  try {
    const pass = JSON.parse(readFileSync(CACHE, 'utf8'));
    return typeof pass.access === 'string' && typeof pass.refresh === 'string' ? pass : null;
  } catch {
    return null;
  }
}

/** A pass to ask with: the kept one (renewed when it is about to run out), else a new sign-in. */
async function getPass() {
  let pass = keptPass();
  if (pass && (flags.renew || pass.expiresAt - Date.now() < 60_000)) {
    const renewed = await renew(pass);
    if (renewed.ok) {
      console.error('[the pass was renewed]');
      return renewed.pass;
    }
    console.error(`[the renewal was refused (${renewed.error}); signing in again]`);
    pass = null;
  }
  if (pass) return pass;
  const made = await signIn();
  if (!made.ok) fail(`The code was not accepted (${made.status} ${made.error}): ${made.description}`);
  console.error(`[signed in as ${flags.as}]`);
  return made.pass;
}

// --- Asking -----------------------------------------------------------------------------------------------------------

let nextId = 1;
async function post(pass, method, params) {
  return fetch(`${BASE}/api/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${pass.access}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, ...(params ? { params } : {}) }),
  });
}

async function rpc(method, params) {
  let pass = await getPass();
  let res = await post(pass, method, params);
  if (res.status === 401) {
    // The kept pass is no longer good (ended, or its hour is over): renew it, else sign in again, and ask once more.
    const renewed = await renew(pass);
    if (renewed.ok) console.error('[the pass was renewed]');
    else rmSync(CACHE, { force: true });
    pass = renewed.ok ? renewed.pass : await (async () => {
      flags.fresh = true;
      return getPass();
    })();
    res = await post(pass, method, params);
  }
  const body = await res.text();
  if (!res.ok) fail(`The connector answered ${res.status}: ${body.slice(0, 300)}`);
  // An older-style request is answered as one event of a stream ("data: {...}"), a newer one as plain JSON.
  const stream = (res.headers.get('content-type') ?? '').includes('text/event-stream');
  const json = stream
    ? body
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('')
    : body;
  const message = JSON.parse(json);
  if (message.error) fail(`${message.error.message} (${message.error.code})`);
  return message.result;
}

/** A typed value as the tool wants it: its own list of inputs says whether it is a text, a number, yes / no or a list. */
function value(text, kind) {
  if (kind === 'array') return text.split(',').map((part) => part.trim()).filter(Boolean);
  if (kind === 'string') return text;
  if (kind === 'boolean') return text === 'true';
  if (kind === 'number' || kind === 'integer') return Number(text);
  if (text === 'true') return true;
  if (text === 'false') return false;
  return /^\d+$/.test(text) ? Number(text) : text;
}

try {
  const host = new URL(BASE).hostname;
  if (host !== 'localhost' && host !== '127.0.0.1') fail('This script only talks to the admin app on this computer (http://localhost:3001).');
  if (!tool) {
    const { tools } = await rpc('tools/list');
    for (const t of tools) {
      const inputs = Object.keys(t.inputSchema?.properties ?? {});
      console.log(`${t.name}  —  ${t.title ?? ''}${t.annotations?.readOnlyHint ? '  [read only]' : '  [NOT MARKED READ ONLY]'}`);
      if (inputs.length > 0) console.log(`    inputs: ${inputs.join(', ')}`);
    }
  } else {
    const { tools } = await rpc('tools/list');
    const shape = tools.find((t) => t.name === tool)?.inputSchema?.properties ?? {};
    const args = {};
    for (const pair of rest) {
      const at = pair.indexOf('=');
      if (at < 1) fail(`Write inputs as name=value (got "${pair}").`);
      const name = pair.slice(0, at);
      args[name] = value(pair.slice(at + 1), shape[name]?.type);
    }
    const result = await rpc('tools/call', { name: tool, arguments: args });
    if (result.isError) console.log('(the tool refused)');
    for (const part of result.content ?? []) console.log(part.type === 'text' ? part.text : JSON.stringify(part));
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
