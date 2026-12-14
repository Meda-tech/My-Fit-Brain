// A new password for the analysis connector's read-only database login (mcp_reader), for the OWNER at go-live.
//
// It connects to nothing and writes no file. It prints two things:
//   1. ONE SQL line for the Supabase SQL Editor. The line carries only a fingerprint of the password (a
//      SCRAM-SHA-256 verifier, the form in which the database stores a password anyway). So the password itself
//      is never in the editor's saved query and never in the database log, which keeps lines like this one.
//   2. the value of ANALYSIS_DB_URL for Vercel (the only place the password is kept).
//
//   node admin/scripts/analysis-login-password.mjs "--pooler=<the Transaction pooler address from Supabase → Connect>"
//       Copy the address as Supabase shows it, with [YOUR-PASSWORD] left in it. Prints the SQL line and the
//       complete ANALYSIS_DB_URL.
//   node admin/scripts/analysis-login-password.mjs
//       Prints the SQL line and the password alone.
//
// Run it again for another password (the old one stops working when the new SQL line has run).

import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const LOGIN = 'mcp_reader';
const ROUNDS = 4096; // the database's own default for SCRAM-SHA-256

/** 43 characters out of A–Z a–z 0–9 - _ : safe inside an address as they are, and plain ASCII for the fingerprint. */
export function newPassword() {
  return randomBytes(32).toString('base64url');
}

/** The password's fingerprint in the database's own format: SCRAM-SHA-256$<rounds>:<salt>$<StoredKey>:<ServerKey>. */
export function verifierFor(password, salt = randomBytes(16), rounds = ROUNDS) {
  if (!/^[\x21-\x7e]+$/.test(password)) throw new Error('Only plain letters, digits and signs, please.');
  const salted = pbkdf2Sync(password, salt, rounds, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  return `SCRAM-SHA-256$${rounds}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

/** The SQL line the owner runs. A fingerprint has no quote in it; checked all the same. */
export function sqlFor(verifier) {
  if (verifier.includes("'")) throw new Error('Unexpected character in the fingerprint.');
  return `ALTER ROLE ${LOGIN} WITH LOGIN PASSWORD '${verifier}';`;
}

/**
 * Supabase's Transaction pooler address, turned into the read-only login's address.
 * In:  postgresql://postgres.<project>:[YOUR-PASSWORD]@<host>:6543/postgres
 * Out: postgresql://mcp_reader.<project>:<password>@<host>:6543/postgres
 */
export function readerAddress(pooler, password) {
  const m = /^postgres(?:ql)?:\/\/postgres\.([a-z0-9]+):.*@([a-z0-9.-]+):(\d+)\/([A-Za-z0-9_]+)(?:\?.*)?$/.exec(pooler.trim());
  if (!m) {
    throw new Error(
      'That is not the Transaction pooler address. It looks like postgresql://postgres.<project>:[YOUR-PASSWORD]@<host>:6543/postgres (Supabase → Connect → Transaction pooler).',
    );
  }
  const [, project, host, port, database] = m;
  if (port !== '6543') {
    throw new Error(`That address uses port ${port}. Copy the one under "Transaction pooler" (port 6543), not Session pooler or Direct connection.`);
  }
  return { project, address: `postgresql://${LOGIN}.${project}:${password}@${host}:${port}/${database}` };
}

function main() {
  const arg = process.argv.slice(2).find((a) => a.startsWith('--pooler='));
  const unknown = process.argv.slice(2).filter((a) => !a.startsWith('--pooler='));
  if (unknown.length) {
    console.error(`Not understood: ${unknown.join(' ')}\nUse: node admin/scripts/analysis-login-password.mjs "--pooler=<Transaction pooler address>"`);
    process.exit(1);
  }

  const password = newPassword();
  let target = null;
  if (arg) {
    try {
      target = readerAddress(arg.slice('--pooler='.length), password);
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  }
  const sql = sqlFor(verifierFor(password));
  const project = target ? ` of project ${target.project}` : '';

  console.log(`A new password for the read-only login ${LOGIN}${project}.`);
  console.log('Nothing was sent anywhere and nothing was saved: it exists only in this window.\n');
  console.log(`1. Supabase → SQL Editor${project}: paste this ONE line and run it. It holds a fingerprint of the`);
  console.log('   password, not the password.\n');
  console.log(`${sql}\n`);
  if (target) {
    console.log('2. Vercel → the admin project → Settings → Environment Variables: add it for Production only, as Sensitive.\n');
    console.log('   Name:   ANALYSIS_DB_URL');
    console.log(`   Value:  ${target.address}\n`);
  } else {
    console.log('2. The password (it goes into ANALYSIS_DB_URL on Vercel, nowhere else):\n');
    console.log(`   ${password}\n`);
    console.log(`   ANALYSIS_DB_URL = postgresql://${LOGIN}.<project>:<this password>@<pooler host>:6543/postgres`);
    console.log('   (run again with "--pooler=<Transaction pooler address>" to get the whole value written out)\n');
  }
  console.log('3. Close this window when both are done.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
