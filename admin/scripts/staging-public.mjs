// Runs the staff portal on this computer as a PRODUCTION BUILD on STAGING data, at the address you give it
// (developers). For trying the analysis connector with a real Claude app before it goes live: Claude's servers must
// reach the connector over the internet, so the address is normally a public tunnel to this computer.
//
//   node admin/scripts/staging-public.mjs                                    http://localhost:3002 (rehearsal only)
//   node admin/scripts/staging-public.mjs https://<name>.trycloudflare.com   behind a tunnel to port 3002
//   --port=3002    the port on this computer
//   --no-build     start what was built last time (same address only)
//
// Why a script: `next build` / `next start` read admin/.env.local, which holds the PRODUCTION settings. This script
// takes every setting from admin/.env.development.local (staging), refuses to run unless they name the staging
// project, and blanks every other setting of the production files, so nothing of production can be reached.
// The address is built into the app (it is the connector's address and the lock of every pass): a new address needs
// a new build. Nothing secret is printed. Stop it with Ctrl+C.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const STAGING_REF = 'ndlqjmcpmkkulpinwbxe';
const ADMIN = fileURLToPath(new URL('..', import.meta.url));
const STAGING_FILE = fileURLToPath(new URL('../.env.development.local', import.meta.url));
// The files a production build reads by itself. Whatever they hold is production.
const PRODUCTION_FILES = ['.env.local', '.env.production.local', '.env.production', '.env'].map((name) => fileURLToPath(new URL(`../${name}`, import.meta.url)));

let address = 'http://localhost:3002';
let port = 3002;
let build = true;
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--port=')) port = Number(arg.slice(7));
  else if (arg === '--no-build') build = false;
  else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}.`);
  else address = arg;
}
address = address.replace(/\/+$/, '');

/** name → value of one env file (no secrets are ever printed from here). */
function settings(file) {
  const out = new Map();
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m) out.set(m[1], m[2].trim().replace(/^"(.*)"$/, '$1'));
  }
  return out;
}

function stop(message) {
  console.error(message);
  process.exit(1);
}

const url = (() => {
  try {
    return new URL(address);
  } catch {
    return stop(`"${address}" is not an address.`);
  }
})();
const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
if (!local && url.protocol !== 'https:') stop('A public address must start with https://.');
if (/(^|\.)myfitbrain\.app$/.test(url.hostname)) stop('Never a myfitbrain.app address: this script is for a temporary test address.');
if (!Number.isInteger(port) || port < 1024 || port > 65535) stop('Give a port between 1024 and 65535.');

const staging = settings(STAGING_FILE);
if (staging.size === 0) stop('admin/.env.development.local was not found: there are no staging settings to run with.');
for (const name of ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'ANALYSIS_DB_URL']) {
  if (!staging.get(name)) stop(`${name} is not in admin/.env.development.local. Stopping (it would be read from the production file).`);
}
if (!staging.get('NEXT_PUBLIC_SUPABASE_URL').includes(STAGING_REF)) stop('admin/.env.development.local does not point to the staging project. Stopping.');
const reader = (() => {
  try {
    return decodeURIComponent(new URL(staging.get('ANALYSIS_DB_URL')).username);
  } catch {
    return '';
  }
})();
if (reader !== `mcp_reader.${STAGING_REF}`) stop('ANALYSIS_DB_URL in admin/.env.development.local is not the read-only login of the staging project. Stopping.');

// Every setting a production build would read from the production files and staging does not have: blanked.
const blanked = [];
const env = { ...process.env };
for (const file of PRODUCTION_FILES) {
  for (const name of settings(file).keys()) {
    if (!staging.has(name) && !blanked.includes(name)) blanked.push(name);
  }
}
for (const name of blanked) env[name] = '';
for (const [name, value] of staging) env[name] = value;
env.NEXT_PUBLIC_ADMIN_URL = address;
env.NEXT_PUBLIC_CLIENTS_URL = 'http://localhost:3000';
delete env.VERCEL_ENV;
delete env.NEXT_PUBLIC_VERCEL_ENV;

const next = createRequire(new URL('../package.json', import.meta.url)).resolve('next/dist/bin/next');
console.log(`Staff portal on STAGING data (fake data only), production build`);
console.log(`  address   ${address}`);
console.log(`  connector ${address}/api/mcp`);
console.log(`  port      ${port} on this computer`);
if (blanked.length > 0) console.log(`  blanked   ${blanked.join(', ')} (production-only settings: not used here)`);
console.log('');

if (build) {
  const built = spawnSync(process.execPath, [next, 'build'], { cwd: ADMIN, env, stdio: 'inherit' });
  if (built.status !== 0) stop('The build failed.');
}
const server = spawn(process.execPath, [next, 'start', '-p', String(port)], { cwd: ADMIN, env, stdio: 'inherit' });
server.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill());
