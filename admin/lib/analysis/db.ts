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
 * Runs the reads of one question in ONE read-only transaction (one consistent picture of the data, one trip for a
 * list of queries). The login is read only by itself as well; this is the second lock.
 */
export async function read<T>(reads: (sql: Reader) => T | Promise<T>): Promise<T> {
  return (await connection().begin('read only', reads)) as T;
}
