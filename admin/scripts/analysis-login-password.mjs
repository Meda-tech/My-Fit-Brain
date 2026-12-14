// A new password for the analysis connector's read-only database login (mcp_reader), for the OWNER at go-live.
//
// It writes no file. It makes two things:
//   1. ONE SQL line for the Supabase SQL Editor. The line carries only a fingerprint of the password (a
//      SCRAM-SHA-256 verifier, the form in which the database stores a password anyway). So the password itself
//      is never in the editor's saved query and never in the database log, which keeps lines like this one.
//   2. the value of ANALYSIS_DB_URL for Vercel (the only place the password is kept).
//
//   node admin/scripts/analysis-login-password.mjs "--pooler=<the Transaction pooler address from Supabase → Connect>"
//       Copy the address as Supabase shows it, with [YOUR-PASSWORD] left in it. In a terminal it walks through the
//       three steps: it copies the SQL line, waits until it has run, then SIGNS IN ONCE as mcp_reader (read only) to
//       show that the password works, and only then copies the value for Vercel. The value is copied, not shown, so
//       a screenshot of the window gives nothing away. (Why: on 2026-12-14 the line in the database and the value in
//       Vercel came from two different runs, and nothing said so until the connector was refused.)
//   … "--pooler=<address>" --show
//       The same steps, but the value is shown in the window instead of copied (when copying does not work).
//   … "--pooler=<address>" --print
//       The old way: prints the SQL line and the complete ANALYSIS_DB_URL, asks nothing, connects to nothing.
//       (Also what happens when it is not run in a terminal; --guide asks for the steps all the same.)
//   node admin/scripts/analysis-login-password.mjs
//       Prints the SQL line and the password alone. Connects to nothing.
//
// Run it again for another password (the old one stops working a few seconds after the new SQL line has run).

import { spawnSync } from 'node:child_process';
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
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

/**
 * Why a login did not work. Pure: used by the tests too.
 * 'password' = the database refused the password · 'paused' = Supabase's pooler takes no new logins for a few
 * minutes after several refused ones · 'other' = anything else (no network, a wrong address).
 */
export function refusalKind(err) {
  const code = typeof err?.code === 'string' ? err.code : '';
  const message = typeof err?.message === 'string' ? err.message : '';
  if (/ECIRCUITBREAKER|too many authentication failures/i.test(message)) return 'paused';
  if (code === '28P01' || code === '28000' || /password authentication failed/i.test(message)) return 'password';
  return 'other';
}

/** An error's text without any address in it (an address holds the password). Pure. */
export function withoutAddress(text) {
  return String(text ?? '').replace(/postgres(?:ql)?:\/\/\S+/gi, '<address>').slice(0, 160);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Signs in once as the read-only login and reads one harmless line. At most two tries: the pooler needs a few
 * seconds to learn a new password (staging, 2026-12-14: refused 1 second after the SQL line, accepted after 3).
 * Never more, because the pooler counts refused logins for the whole project.
 */
async function checkLogin(address) {
  let postgres;
  try {
    postgres = (await import('postgres')).default;
  } catch {
    return { ok: false, kind: 'driver', message: '' };
  }
  let last = null;
  for (const wait of [4000, 6000]) {
    await pause(wait);
    const sql = postgres(address, {
      max: 1,
      prepare: false,
      ssl: 'require',
      connect_timeout: 10,
      onnotice: false,
      connection: { application_name: 'mfb-analysis-check' },
    });
    try {
      const rows = await sql.begin(
        'read only',
        (t) => t`select current_user as who, current_setting('transaction_read_only') as read_only, (select count(*) from analysis.staff) >= 0 as views`,
      );
      return { ok: true, row: rows[0] };
    } catch (err) {
      last = err;
      if (refusalKind(err) !== 'password') break;
    } finally {
      await sql.end({ timeout: 1 }).catch(() => {});
    }
  }
  return { ok: false, kind: refusalKind(last), message: withoutAddress(last?.message) };
}

let clipboard = true; // --show switches it off

/** Puts a text on the Windows clipboard. False when that cannot be done: the text is then shown instead. */
function copy(text) {
  if (!clipboard || process.platform !== 'win32') return false;
  try {
    return spawnSync('clip', { input: text, windowsHide: true }).status === 0;
  } catch {
    return false;
  }
}

const say = (line = '') => console.log(line);

/** The three steps, one at a time, with the login checked before Vercel is touched. */
async function guided(target, sql) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const project = target.project;
  try {
    say(`A new password for the read-only login ${LOGIN} of project ${project}.`);
    say('It is kept only in this window. Three steps; this window checks the first one before you go on.');
    say();

    say('STEP 1 of 3 · the database');
    let checked = false;
    for (let round = 1; round <= 3 && !checked; round += 1) {
      const copied = copy(sql);
      say(`  Supabase → SQL Editor of project ${project} → a new query.`);
      say(copied ? '  The line below is already copied: paste it (Ctrl+V) so that it is the only thing there, and press Run.' : '  Copy the line below, paste it so that it is the only thing there, and press Run.');
      say('  "Success. No rows returned" is right. The line holds a fingerprint of the password, not the password.');
      say();
      say(sql);
      say();
      await rl.question('  When it has run, press Enter here… ');
      say('  Signing in once as the read-only login to check…');
      const result = await checkLogin(target.address);
      if (result.ok) {
        say(`  ✓ The login works: signed in as ${result.row.who}, read only ${result.row.read_only}, the report views can be read.`);
        checked = true;
      } else if (result.kind === 'driver') {
        say('  The check could not run on this computer (run "npm install" in the project folder for it). Going on unchecked.');
        checked = true;
      } else if (result.kind === 'paused') {
        say('  ✗ Supabase is taking no new logins for a few minutes, after several refused ones.');
        say('    Wait 10 minutes, then run this command again from the start. Nothing is broken.');
        process.exitCode = 1;
        return;
      } else if (result.kind === 'password') {
        say('  ✗ The database refused this password. So the line that ran is not the line of THIS window:');
        say('    an older line, a line cut short while copying, or the SQL Editor of another project (staging).');
        if (round < 3) say('    Once more, with the line of this window:');
      } else {
        say(`  ✗ The database could not be reached from this computer: ${result.message}`);
        say('    Check the internet connection and that the address is the one under "Transaction pooler", then run again.');
        process.exitCode = 1;
        return;
      }
      say();
    }
    if (!checked) {
      say('Stopped after three tries, so that Supabase does not pause new logins. Send this window\'s text to the developer');
      say('(it holds no password).');
      process.exitCode = 1;
      return;
    }

    say('STEP 2 of 3 · Vercel');
    say('  Vercel → project my-fit-brain (the admin app) → Settings → Environment Variables.');
    say('    · ANALYSIS_DB_URL is already in the list: its three dots → Edit → empty the Value box → paste → Save.');
    say('    · It is not there: Add → Name ANALYSIS_DB_URL → paste the Value → Production only → Sensitive → Save.');
    let onClipboard = copy(target.address);
    if (onClipboard) {
      say(`  The value is copied (${target.address.length} characters; it starts postgresql://${LOGIN}.${project}:). Paste it with Ctrl+V.`);
      say('  It is not shown here, so a screenshot of this window gives nothing away.');
    } else {
      say('  Value (do not show it to anyone or paste it anywhere else):');
      say(`  ${target.address}`);
    }
    for (;;) {
      const answer = (await rl.question(onClipboard ? '  When it is saved, press Enter here (c + Enter copies the value again)… ' : '  When it is saved, press Enter here… ')).trim().toLowerCase();
      if (answer !== 'c') break;
      onClipboard = copy(target.address);
      say(onClipboard ? '  Copied again.' : '  Could not copy.');
    }
    if (onClipboard && copy(' ')) say('  The copied value is wiped from the clipboard.');
    say();

    say('STEP 3 of 3 · Redeploy');
    say('  Vercel → Deployments → the top one → its three dots → Redeploy → Redeploy. Wait for "Ready" (about 2 minutes).');
    say('  The new value does nothing until then. After it: ask Claude again; there is no need to connect again.');
    say();
    say('Close this window now. The password is in Vercel and nowhere else.');
  } finally {
    rl.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const arg = args.find((a) => a.startsWith('--pooler='));
  const FLAGS = ['--print', '--guide', '--show'];
  const print = args.includes('--print');
  const guide = args.includes('--guide') || args.includes('--show');
  if (args.includes('--show')) clipboard = false;
  const unknown = args.filter((a) => !a.startsWith('--pooler=') && !FLAGS.includes(a));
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

  // In a terminal, with the address: the guided way. Asked to print, or not in a terminal: the plain print.
  if (target && !print && (guide || (process.stdin.isTTY && process.stdout.isTTY))) {
    await guided(target, sql);
    return;
  }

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
  console.log('3. Both must come from this ONE run. Redeploy the admin project on Vercel, then close this window.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
