import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '../app/api/mcp/route';
import { callerIn } from '../lib/analysis/auth';
import { isReaderAddress } from '../lib/analysis/db';
import { INSTRUCTIONS } from '../lib/analysis/guide';
import { ANSWER_MAX, NOT_SET_UP, READ_ONLY_MARKS, TRY_AGAIN, plainInputs, refusal, tableRows } from '../lib/analysis/server';
import { TOOLS } from '../lib/analysis/tools';
import { AskAgain } from '../lib/analysis/tools/types';

// The analysis connector as a whole: who may ask, what a chat app sees, and the locks that keep it read only.
// No database is used here: the pass check is replaced by a stand-in (the real one is tested on staging, see
// supabase/staging/staging-test-analysis-signin.sql), and the tools that read are tested on staging too.

const passes = vi.hoisted(() => ({ checkPass: vi.fn() }));
vi.mock('../lib/services/analysis-passes', () => passes);
// The usage log is a stand-in too (the real one is tested on staging, supabase/staging/staging-test-analysis-usage.sql).
const usage = vi.hoisted(() => ({ recordUse: vi.fn() }));
vi.mock('../lib/services/analysis-usage', () => usage);

/** A pass of the right shape (the stand-in decides whether it is good). */
const PASS = `mfba_${'a'.repeat(43)}`;
const PERSON = { passId: '11111111-1111-4111-8111-111111111111', id: '22222222-2222-4222-8222-222222222222', name: 'Test Analyst', role: 'analyst' };
const ADDRESS = 'http://localhost:3001/api/mcp';
const SIGN_IN_AT = 'resource_metadata="http://localhost:3001/.well-known/oauth-protected-resource/api/mcp"';

/** A chat app (the real MCP client library) talking to the route, without a network. */
async function connect(era: 'legacy' | 'modern', pass: string | null = PASS): Promise<Client> {
  const client = new Client({ name: 'test-app', version: '1.0.0' }, era === 'modern' ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : undefined);
  const transport = new StreamableHTTPClientTransport(new URL(ADDRESS), {
    requestInit: pass ? { headers: { Authorization: `Bearer ${pass}` } } : undefined,
    fetch: async (input, init) => POST(new Request(input as string | URL, init as RequestInit)),
  });
  await client.connect(transport);
  return client;
}

function ask(body: unknown, authorization?: string): Promise<Response> {
  return POST(
    new Request(ADDRESS, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(authorization ? { Authorization: authorization } : {}) },
      body: JSON.stringify(body),
    }),
  );
}

const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

function textOf(result: { content?: unknown }): string {
  return ((result.content ?? []) as { type: string; text?: string }[]).map((c) => c.text ?? '').join('\n');
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('VERCEL_ENV', '');
  vi.stubEnv('ANALYSIS_DB_URL', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  passes.checkPass.mockReset();
  passes.checkPass.mockResolvedValue({ ok: true, person: PERSON });
  usage.recordUse.mockReset();
  usage.recordUse.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('who may ask (a pass from the sign-in, checked on every question)', () => {
  it('without a pass: 401, with the address where a chat app starts the sign-in', async () => {
    const res = await ask(LIST);
    expect(res.status).toBe(401);
    const header = res.headers.get('www-authenticate') ?? '';
    expect(header.startsWith('Bearer ')).toBe(true);
    expect(header).toContain(SIGN_IN_AT);
    expect(header).toContain('scope="analysis.read"');
    expect(header).not.toContain('invalid_token');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).not.toContain('get_overview');
    expect(passes.checkPass).not.toHaveBeenCalled();
  });

  it('a text that is not one of our passes is refused without asking the database', async () => {
    for (const header of ['Bearer ' + 'x'.repeat(48), `Bearer mfbr_${'a'.repeat(43)}`, `Bearer ${PASS}a`, `Bearer ${PASS.slice(0, -1)}`]) {
      const res = await ask(LIST, header);
      expect(res.status, header).toBe(401);
      expect(res.headers.get('www-authenticate'), header).toContain('error="invalid_token"');
      expect(res.headers.get('www-authenticate'), header).toContain(SIGN_IN_AT);
    }
    // Not "Bearer <pass>" at all: treated as no pass.
    for (const header of [PASS, `Basic ${PASS}`, 'Bearer ']) expect((await ask(LIST, header)).status, header).toBe(401);
    expect(passes.checkPass).not.toHaveBeenCalled();
  });

  it('a pass the database refuses (ended, too old, person inactive or access off): 401, sign in again', async () => {
    passes.checkPass.mockResolvedValue({ ok: false, reason: 'refused' });
    const res = await ask(LIST, `Bearer ${PASS}`);
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"');
    expect(await res.text()).not.toContain('get_overview');
    expect(passes.checkPass).toHaveBeenCalledWith(PASS);
  });

  it('when the check itself cannot run: "try again" (503), never "your pass is bad"', async () => {
    passes.checkPass.mockResolvedValue({ ok: false, reason: 'unavailable' });
    const res = await ask(LIST, `Bearer ${PASS}`);
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('5');
    expect(res.headers.get('www-authenticate')).toBeNull();
    expect(await res.text()).not.toContain('get_overview');
  });

  it('a good pass is checked on every question, and the answer is never cached', async () => {
    const first = await ask(LIST, `Bearer ${PASS}`);
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(await first.text()).toContain('get_overview');
    await ask(LIST, `Bearer ${PASS}`);
    expect(passes.checkPass).toHaveBeenCalledTimes(2);
  });

  it('there is no key that works without the sign-in, on any build', async () => {
    vi.stubEnv('ANALYSIS_DEV_TOKEN', 'k'.repeat(48));
    expect((await ask(LIST, `Bearer ${'k'.repeat(48)}`)).status).toBe(401);
    vi.stubEnv('NODE_ENV', 'production');
    expect((await ask(LIST, `Bearer ${'k'.repeat(48)}`)).status).toBe(401);
    expect(passes.checkPass).not.toHaveBeenCalled();
  });

  it('a chat app without a pass cannot connect', async () => {
    await expect(connect('legacy', null)).rejects.toThrow();
  });

  it('the person behind the pass is read back only when it is complete', () => {
    expect(callerIn({ caller: PERSON })).toEqual(PERSON);
    expect(callerIn(undefined)).toBeNull();
    expect(callerIn({})).toBeNull();
    expect(callerIn({ caller: { ...PERSON, id: 7 } })).toBeNull();
    expect(callerIn({ caller: { name: 'x' } })).toBeNull();
  });
});

describe.each(['legacy', 'modern'] as const)('what a chat app sees (%s protocol)', (era) => {
  it('the 24 tools, each marked read only, with a title and a description', async () => {
    const client = await connect(era);
    expect(client.getServerVersion()).toMatchObject({ name: 'my-fit-brain-analysis' });
    expect(client.getProtocolEra()).toBe(era);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      'get_guide',
      'get_overview', 'get_funnel', 'get_trend',
      'get_purchase_summary', 'list_purchases', 'list_not_interested', 'get_client_summary', 'find_clients', 'get_client_timeline',
      'list_staff', 'get_team_scorecard', 'get_call_report', 'get_open_tasks', 'list_calls', 'list_call_attempts',
      'get_payment_summary', 'list_payments', 'list_pending_money',
      'list_presentations', 'get_counsellor_availability', 'list_packages', 'list_sessions', 'get_session_summary',
    ]);
    for (const tool of tools) {
      expect(tool.annotations, tool.name).toMatchObject(READ_ONLY_MARKS);
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.annotations?.title, tool.name).toBe(tool.title);
      expect((tool.description ?? '').length, tool.name).toBeGreaterThan(60);
      expect(tool.inputSchema.type, tool.name).toBe('object');
    }
    await client.close();
  });

  it('says once that it is read only', async () => {
    const client = await connect(era);
    expect(client.getInstructions()).toBe(INSTRUCTIONS);
    expect(INSTRUCTIONS).toContain('READ ONLY');
    await client.close();
  });

  it('the guide answers without the database', async () => {
    const client = await connect(era);
    const result = await client.callTool({ name: 'get_guide', arguments: {} });
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain('# My Fit Brain Analysis: guide');
    for (const tool of TOOLS) expect(text).toContain(`\`${tool.name}\``);
    expect(text).toContain('(India time)');
    await client.close();
  });

  it('a wrong date is explained to the person, before the database is asked', async () => {
    const client = await connect(era);
    const result = await client.callTool({ name: 'get_call_report', arguments: { from: '2026-13-40' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('"from" is not a date');
    await client.close();
  });

  it('a tool that reads says "not set up" when the database setting is missing, and nothing more', async () => {
    const client = await connect(era);
    const result = await client.callTool({ name: 'list_staff', arguments: {} });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(NOT_SET_UP);
    await client.close();
  });

  it('refuses to use any database login but the read-only one', async () => {
    vi.stubEnv('ANALYSIS_DB_URL', 'postgresql://postgres.abcdefgh:secret-word@db.example.com:6543/postgres');
    const client = await connect(era);
    const result = await client.callTool({ name: 'get_overview', arguments: {} });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(NOT_SET_UP);
    expect(textOf(result)).not.toContain('secret-word');
    await client.close();
  });

  it('there is no tool to change anything, and an unknown tool is refused', async () => {
    const client = await connect(era);
    const refused = await client.callTool({ name: 'run_sql', arguments: { query: 'select 1' } }).then(
      (r) => r.isError === true,
      () => true,
    );
    expect(refused).toBe(true);
    expect(usage.recordUse).not.toHaveBeenCalled();
    await client.close();
  });

  it('every question goes into the usage log: who, which tool, which inputs, how it ended; never the answer', async () => {
    const client = await connect(era);
    await client.listTools();
    expect(usage.recordUse).not.toHaveBeenCalled(); // looking at the list of tools is not a question

    const guide = await client.callTool({ name: 'get_guide', arguments: {} });
    expect(usage.recordUse).toHaveBeenCalledTimes(1);
    const [pass, line] = usage.recordUse.mock.calls[0];
    expect(pass).toBe(PERSON.passId);
    expect(line).toMatchObject({ tool: 'get_guide', inputs: {}, outcome: 'answered', rows: 0 });
    expect(line.chars).toBe(textOf(guide).length);
    expect(line.ms).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(line)).not.toContain('My Fit Brain Analysis: guide');

    await client.callTool({ name: 'get_call_report', arguments: { from: '2026-13-40', staff: 'Reetu' } });
    expect(usage.recordUse.mock.calls[1][1]).toMatchObject({ tool: 'get_call_report', inputs: { from: '2026-13-40', staff: 'Reetu' }, outcome: 'asked_again', rows: 0 });

    await client.callTool({ name: 'list_staff', arguments: {} });
    expect(usage.recordUse.mock.calls[2][1]).toMatchObject({ tool: 'list_staff', outcome: 'failed' });
    await client.close();
  });

  it('a usage log that cannot be written never costs the person their answer', async () => {
    usage.recordUse.mockRejectedValue(new Error('the log is down'));
    const client = await connect(era);
    const result = await client.callTool({ name: 'get_guide', arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain('# My Fit Brain Analysis: guide');
    await client.close();
  });
});

describe('the tools', () => {
  it('have plain, unique names that start with what they do', () => {
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name).toMatch(/^(get|list|find|compare)_[a-z0-9]+(_[a-z0-9]+)*$/);
      expect(name.length).toBeLessThanOrEqual(64);
    }
  });

  it('never have a name that sounds like a change', () => {
    for (const tool of TOOLS) {
      expect(tool.name).not.toMatch(/(^|_)(add|create|update|set|delete|remove|mark|book|send|move|cancel|run|execute|write|sql|query)(_|$)/);
    }
  });

  it('describe every input', () => {
    for (const tool of TOOLS) {
      for (const [key, field] of Object.entries(tool.input.shape)) {
        expect((field as { description?: string }).description, `${tool.name}.${key}`).toBeTruthy();
      }
    }
  });

  it('the usage log keeps short plain inputs and the size of an answer', () => {
    expect(plainInputs({ period: 'last_7_days', limit: 20, late_now: true, metrics: ['calls_made', 'registrations'], odd: { a: 1 }, none: null })).toEqual({
      period: 'last_7_days',
      limit: 20,
      late_now: true,
      metrics: ['calls_made', 'registrations'],
    });
    expect((plainInputs({ client: 'x'.repeat(500) }).client as string).length).toBeLessThanOrEqual(201);
    expect(plainInputs(undefined)).toEqual({});
    expect(tableRows('**Calls**\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n\nA note.\n\n| C |\n| --- |\n| 5 |')).toBe(3);
    expect(tableRows('No table here.')).toBe(0);
  });

  it('a failure tells the chat nothing about the inside', () => {
    expect(refusal(new AskAgain('"to" is before "from".'))).toBe('"to" is before "from".');
    expect(refusal(new Error('relation "analysis.calls" does not exist'))).toBe(TRY_AGAIN);
    expect(refusal('connect ECONNREFUSED 10.0.0.1:6543')).toBe(TRY_AGAIN);
    expect(ANSWER_MAX).toBeLessThanOrEqual(150_000);
  });
});

describe('the database login', () => {
  it('only the read-only login is accepted', () => {
    expect(isReaderAddress('postgresql://mcp_reader.abcdefgh:pw@pooler.example.com:6543/postgres')).toBe(true);
    expect(isReaderAddress('postgresql://mcp_reader:pw@db.example.com:5432/postgres')).toBe(true);
    expect(isReaderAddress('postgresql://postgres.abcdefgh:pw@pooler.example.com:6543/postgres')).toBe(false);
    expect(isReaderAddress('postgresql://mcp_reader_admin:pw@db.example.com:5432/postgres')).toBe(false);
    expect(isReaderAddress('postgresql://service_role:pw@db.example.com/postgres')).toBe(false);
    expect(isReaderAddress('not an address')).toBe(false);
    expect(isReaderAddress(undefined)).toBe(false);
  });
});

// --- The locks in the code itself -------------------------------------------------------------------------------------
// The connector may only run queries WE wrote, and only on the report views its login was given.

const ADMIN = fileURLToPath(new URL('..', import.meta.url));

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

const SOURCES = [...filesUnder(join(ADMIN, 'lib', 'analysis')), join(ADMIN, 'app', 'api', 'mcp', 'route.ts')].map((path) => ({
  path: path.slice(ADMIN.length).replace(/\\/g, '/'),
  code: readFileSync(path, 'utf8'),
}));

/** The 18 views the login may read (migrations 20261212000000 and 20261212200000) and the one function the tools may call. */
const VIEWS = new Set([
  'staff', 'questionnaires', 'people', 'clients', 'purchases', 'stages', 'assessment_payments', 'package_payments', 'calls',
  'call_attempts', 'call_events', 'presentations', 'packages', 'sessions', 'open_tasks', 'under_18_stops', 'settings',
  'client_counsellors',
]);
const FUNCTIONS = new Set(['counsellor_days']);
/** What may stand before a "(" in a query: counting and choosing, the SQL words that take brackets, our one function. */
const CALLABLE = new Set([
  'count', 'sum', 'min', 'max', 'avg', 'coalesce', 'nullif', 'greatest', 'least', 'upper', 'lower', 'round',
  'filter', 'over', 'and', 'or', 'not', 'where', 'when', 'then', 'else', 'in', 'exists', 'as', 'on', 'by', 'select', 'from', 'distinct',
  'counsellor_days',
]);

/** Every query in the code: the text inside sql`…` (with or without a row type). */
function queries(code: string): string[] {
  return [...code.matchAll(/\bsql(?:<[^`]*?>)?`([^`]*)`/g)].map((m) => m[1]);
}

/** What is wrong with one query; empty = it is a plain read of the report views. */
function queryProblems(query: string): string[] {
  const problems: string[] = [];
  // Inside a query a ${…} holds one plain name (a value). Anything richer (a call, a sum, another query) is refused.
  for (const [, inside] of query.matchAll(/\$\{([^}]*)\}/g)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(inside.trim())) problems.push(`not a plain value: \${${inside}}`);
  }
  const text = query.replace(/\$\{[^}]*\}/g, '$v');
  if (!/^SELECT\b/.test(text.trim())) problems.push('does not start with SELECT');
  if (text.includes(';')) problems.push('more than one statement');
  const word = /\b(insert|update|delete|truncate|drop|alter|create|grant|revoke|copy|call|do|set|execute|prepare|listen|notify|lock|vacuum|into)\b/i.exec(text);
  if (word) problems.push(`the word "${word[1]}"`);
  // Every table-like name after FROM / JOIN is analysis.<a granted view>, written with its schema.
  for (const [, name] of text.matchAll(/\b(?:FROM|JOIN)\s+([^\s(),]+)/gi)) {
    const [schema, view, ...more] = name.split('.');
    if (schema !== 'analysis' || more.length > 0 || !(VIEWS.has(view) || FUNCTIONS.has(view))) problems.push(`reads ${name}`);
  }
  // No name of another schema anywhere (net.http_post, public.link_client_phone, auth.users …).
  for (const [, schema] of text.matchAll(/\b([a-z_][a-z0-9_]*)\.[a-z_$]/gi)) {
    if (schema !== 'analysis' && !/^[a-z]$/.test(schema)) problems.push(`names ${schema}.`); // one letter = a row alias
  }
  // Only a short list of plain functions may be called (so never set_config, pg_sleep, query_to_xml, dblink …).
  for (const [, name] of text.matchAll(/\b([a-z_][a-z0-9_]*)\s*\(/gi)) {
    if (!CALLABLE.has(name.toLowerCase())) problems.push(`calls ${name}()`);
  }
  return problems;
}

describe('read-only locks in the code', () => {
  it('finds the connector\'s files and its queries', () => {
    expect(SOURCES.length).toBeGreaterThanOrEqual(30);
    expect(SOURCES.flatMap((s) => queries(s.code)).length).toBeGreaterThanOrEqual(80);
    // Every tool file is among them.
    for (const tool of TOOLS) {
      if (tool.name === 'get_guide') continue;
      expect(SOURCES.some((s) => s.path.endsWith(`/tools/${tool.name.replace(/_/g, '-')}.ts`)), tool.name).toBe(true);
    }
  });

  it('never builds a query from text', () => {
    for (const { path, code } of SOURCES) {
      const lines = code.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'));
      const live = lines.join('\n');
      expect(live, path).not.toMatch(/\.unsafe\s*\(/);
      expect(live, path).not.toMatch(/\bsql\s*\(/); // sql(…) can put a name or a list into a query
      expect(live, path).not.toMatch(/\.file\s*\(/);
      expect(live, path).not.toMatch(/\.simple\s*\(/);
    }
  });

  it('never uses the apps\' own database keys', () => {
    for (const { path, code } of SOURCES) {
      expect(code, path).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY|createAdminClient|supabase\/admin|supabase\/server|@supabase\//);
      expect(code, path).not.toMatch(/STAGING_DB_URL|PROD_DB_URL/);
    }
  });

  it('the pass check reaches the database only through its five fixed functions', () => {
    const code = readFileSync(join(ADMIN, 'lib', 'services', 'analysis-passes.ts'), 'utf8');
    const live = code.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*')).join('\n');
    // One place talks to the database, and it can only call a function.
    expect([...live.matchAll(/createAdminClient\(\)/g)].length).toBe(1);
    expect(live).toContain('createAdminClient().rpc(fn, args)');
    expect(live).not.toMatch(/\.from\s*\(|\.schema\s*\(|\.storage\b|\.auth\b|\bfetch\s*\(/);
    const called = [...live.matchAll(/\bcall<[^>]*>\(\s*'([^']+)'/g)].map((m) => m[1]).sort();
    expect(called).toEqual(['analysis_code_add', 'analysis_code_redeem', 'analysis_pass_check', 'analysis_pass_end', 'analysis_pass_renew']);
    expect([...live.matchAll(/\bcall\s*(?:<[^>]*>)?\(/g)].length).toBe(called.length + 1); // + the helper itself
  });

  it('the usage log is written through one fixed function, and read only with the staff member\'s own session', () => {
    const code = readFileSync(join(ADMIN, 'lib', 'services', 'analysis-usage.ts'), 'utf8');
    const live = code.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*')).join('\n');
    // The server's own key is used in one place, and there it can only call the function that adds a line.
    expect([...live.matchAll(/createAdminClient\(\)/g)].length).toBe(1);
    expect(live).toContain("createAdminClient().rpc('analysis_usage_add'");
    expect([...live.matchAll(/\.rpc\(\s*'([^']+)'/g)].map((m) => m[1]).sort()).toEqual(['analysis_usage_add', 'analysis_usage_people']);
    expect([...live.matchAll(/\.from\(\s*'([^']+)'/g)].map((m) => m[1])).toEqual(['analysis_usage']);
    expect(live).not.toMatch(/\.(insert|update|upsert|delete)\s*\(|\.schema\s*\(|\.storage\b|\bfetch\s*\(/);
    // The tools cannot reach it: the connector's own folder never names it.
    for (const { path, code: source } of SOURCES) {
      if (path.endsWith('/api/mcp/route.ts')) continue;
      expect(source, path).not.toMatch(/analysis-usage|analysis_usage/);
    }
  });

  it('every query is one SELECT on the report views, with every value passed as a value', () => {
    for (const { path, code } of SOURCES) {
      for (const query of queries(code)) expect(queryProblems(query), `${path}: ${query.trim().slice(0, 60)}`).toEqual([]);
    }
  });

  it('the check itself catches what it should', () => {
    const bad = (query: string) => queryProblems(query).length > 0;
    expect(queryProblems('SELECT name FROM analysis.staff s WHERE s.staff_id = ${who}::uuid')).toEqual([]);
    expect(queryProblems('SELECT * FROM analysis.counsellor_days(${from}::date, ${to}::date)')).toEqual([]);
    expect(bad('UPDATE analysis.staff SET name = ${name}')).toBe(true);
    expect(bad('SELECT 1; DELETE FROM analysis.staff')).toBe(true);
    expect(bad('SELECT * FROM public.clients')).toBe(true);
    expect(bad('SELECT * FROM clients')).toBe(true);
    expect(bad('SELECT * FROM analysis._people')).toBe(true);
    expect(bad('SELECT * FROM analysis.staff JOIN auth.users u ON true')).toBe(true);
    expect(bad('SELECT net.http_post(${url})')).toBe(true);
    expect(bad('SELECT public.link_client_phone(${phone})')).toBe(true);
    expect(bad('SELECT * INTO copy_of FROM analysis.staff')).toBe(true);
    expect(bad('SELECT set_config(${name}, ${value}, false)')).toBe(true);
    expect(bad('SELECT query_to_xml(${text}, true, true, ${ns})')).toBe(true);
    expect(bad('SELECT pg_sleep(${seconds})')).toBe(true);
    expect(bad('SELECT * FROM analysis.staff WHERE ${where}')).toBe(false); // one plain name is a value …
    expect(bad('SELECT * FROM analysis.staff ${sql(order)}')).toBe(true); // … anything richer is refused
    expect(bad('SELECT * FROM analysis.staff WHERE name = ${a + b}')).toBe(true);
    expect(bad('SELECT * FROM analysis.${view}')).toBe(true);
  });
});
