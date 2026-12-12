// Ask the analysis connector a question from this computer (developers; STAGING data through `next dev`).
//
//   node admin/scripts/analysis-ask.mjs                          lists the tools
//   node admin/scripts/analysis-ask.mjs get_overview period=this_month
//   node admin/scripts/analysis-ask.mjs get_call_report staff=Reetu from=2026-12-04 to=2026-12-04
//
// It reads the developer key from admin/.env.development.local (never printed) and talks to the admin app that
// `npm run dev:admin` runs on port 3001. A production build refuses the developer key.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ENV_FILE = fileURLToPath(new URL('../.env.development.local', import.meta.url));
const URL_ = process.env.ANALYSIS_URL ?? 'http://localhost:3001/api/mcp';

function devKey() {
  let text;
  try {
    text = readFileSync(ENV_FILE, 'utf8');
  } catch {
    throw new Error('admin/.env.development.local was not found. Run: powershell -File supabase/staging-mcp-login.ps1');
  }
  const line = text.split(/\r?\n/).find((l) => l.startsWith('ANALYSIS_DEV_TOKEN='));
  const key = line?.slice('ANALYSIS_DEV_TOKEN='.length).trim().replace(/^"|"$/g, '');
  if (!key) throw new Error('ANALYSIS_DEV_TOKEN is not in admin/.env.development.local. Run: powershell -File supabase/staging-mcp-login.ps1');
  return key;
}

let nextId = 1;
async function rpc(method, params) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${devKey()}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, ...(params ? { params } : {}) }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`The connector answered ${res.status}: ${body.slice(0, 300)}`);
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
  if (message.error) throw new Error(`${message.error.message} (${message.error.code})`);
  return message.result;
}

function value(text) {
  if (text === 'true') return true;
  if (text === 'false') return false;
  return /^\d+$/.test(text) ? Number(text) : text;
}

const [tool, ...rest] = process.argv.slice(2);
try {
  if (!tool) {
    const { tools } = await rpc('tools/list');
    for (const t of tools) {
      const inputs = Object.keys(t.inputSchema?.properties ?? {});
      console.log(`${t.name}  —  ${t.title ?? ''}${t.annotations?.readOnlyHint ? '  [read only]' : '  [NOT MARKED READ ONLY]'}`);
      if (inputs.length > 0) console.log(`    inputs: ${inputs.join(', ')}`);
    }
  } else {
    const args = {};
    for (const pair of rest) {
      const at = pair.indexOf('=');
      if (at < 1) throw new Error(`Write inputs as name=value (got "${pair}").`);
      args[pair.slice(0, at)] = value(pair.slice(at + 1));
    }
    const result = await rpc('tools/call', { name: tool, arguments: args });
    if (result.isError) console.log('(the tool refused)');
    for (const part of result.content ?? []) console.log(part.type === 'text' ? part.text : JSON.stringify(part));
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
