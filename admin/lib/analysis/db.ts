import 'server-only';

import postgres from 'postgres';

// The analysis connector's own way into the database (owner, 2026-12-12).
//
// It signs in as `mcp_reader`, a database login that can read the report views of the schema `analysis` and nothing
// else (migration 20261212000000). It never uses the apps' Supabase keys. Every question runs inside a read-only
// transaction, and every query in lib/analysis is written by us with its values passed separately:
// NEVER build a query from text, and never use `sql.unsafe`. A test fails when one appears.

export type Reader = postgres.TransactionSql;

/** The setting is missing or names another login: the connector answers "not set up" and connects to nothing. */
export class AnalysisNotSetUp extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnalysisNotSetUp';
  }
}

/** The only database login the connector will use. On the shared pooler it is written "mcp_reader.<project>". */
export const READER_LOGIN = 'mcp_reader';

/** True when a connection address signs in as the read-only login. Pure: used by the tests too. */
export function isReaderAddress(address: string | undefined): boolean {
  if (!address) return false;
  try {
    const user = decodeURIComponent(new URL(address).username);
    return user === READER_LOGIN || user.startsWith(`${READER_LOGIN}.`);
  } catch {
    return false;
  }
}

const KEY = Symbol.for('mfb.analysis.sql');

function connection(): postgres.Sql {
  const store = globalThis as unknown as Record<symbol, postgres.Sql | undefined>;
  const open = store[KEY];
  if (open) return open;

  const address = process.env.ANALYSIS_DB_URL;
  if (!address) throw new AnalysisNotSetUp('ANALYSIS_DB_URL is not set.');
  // A wrong address here (the apps' own database login, for example) could write. Refuse it before connecting.
  if (!isReaderAddress(address)) throw new AnalysisNotSetUp(`ANALYSIS_DB_URL must sign in as ${READER_LOGIN}.`);

  const sql = postgres(address, {
    max: 2,
    // The shared pooler hands a connection out per transaction: named prepared statements do not survive that.
    prepare: false,
    ssl: 'require',
    idle_timeout: 20,
    connect_timeout: 10,
    query_timeout: 20,
    connection: { application_name: 'mfb-analysis' },
    onnotice: false,
  });
  store[KEY] = sql;
  return sql;
}

/**
 * After the database refuses the login itself, nothing is tried again for this long.
 *
 * Why: Supabase's pooler counts refused logins for the whole project. After about ten in a few minutes it blocks
 * EVERY new connection through the pooler for a while ("too many authentication failures"), the owner's backup and
 * check scripts included (seen on staging, 2026-12-14). A wrong password in ANALYSIS_DB_URL must therefore cost one
 * refused login per pause, not one per question.
 */
export const REFUSED_PAUSE_MS = 5 * 60 * 1000;

/**
 * True when the database or the pooler refused the login itself: a wrong password, or the pooler's temporary block.
 * A slow query, a lost network or a missing view is NOT this. Pure: used by the tests too.
 */
export function isLoginRefused(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  const message = typeof e.message === 'string' ? e.message : '';
  return code === '28P01' || code === '28000' || /ECIRCUITBREAKER|password authentication failed/i.test(message);
}

const REFUSED_KEY = Symbol.for('mfb.analysis.refusedUntil');

function refusedUntil(): number {
  return (globalThis as unknown as Record<symbol, number | undefined>)[REFUSED_KEY] ?? 0;
}

/**
 * Runs the reads of one question in ONE read-only transaction (one consistent picture of the data, one trip for a
 * list of queries). The login is read only by itself as well; this is the second lock.
 */
export async function read<T>(reads: (sql: Reader) => T | Promise<T>): Promise<T> {
  if (Date.now() < refusedUntil()) {
    throw new AnalysisNotSetUp('The database refused the read-only login a moment ago: not trying again yet (check the password in ANALYSIS_DB_URL, then redeploy).');
  }
  try {
    return (await connection().begin('read only', reads)) as T;
  } catch (err) {
    if (!isLoginRefused(err)) throw err;
    (globalThis as unknown as Record<symbol, number | undefined>)[REFUSED_KEY] = Date.now() + REFUSED_PAUSE_MS;
    throw new AnalysisNotSetUp('The database refused the read-only login: the password in ANALYSIS_DB_URL is not the one set for mcp_reader.');
  }
}
