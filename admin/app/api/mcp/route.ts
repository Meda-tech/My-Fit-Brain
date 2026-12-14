import { createMcpHandler } from '@modelcontextprotocol/server';

import { callerIn, type Caller } from '../../../lib/analysis/auth';
import { buildServer } from '../../../lib/analysis/server';
import { SCOPE, bearerOf, challengeHeader, looksLike } from '../../../lib/connect/oauth';
import { checkPass } from '../../../lib/services/analysis-passes';
import { recordUse } from '../../../lib/services/analysis-usage';
import { ADMIN_URL } from '../../../lib/site';

// The address of the read-only analysis connector (MCP): POST /api/mcp.
//
// WHO MAY ASK is decided first, before the protocol or the data is touched: the request must carry a pass, and the
// database must say, on every question, that the pass is good and its person is still an active staff member who may
// use the connector (a super admin, an analyst, or someone with Analysis access switched on in Team). No pass, or a
// pass that is not good: 401, with the note that tells a chat app where to sign in (the staff portal's Allow screen).
//
// EVERY QUESTION IS LOGGED: which tool, which inputs, who asked, whether it was answered (never the answer itself).
// The line is written here, with the pass that was just checked; the tools themselves have no way to write anything.
//
// Nothing is kept between two questions: every request gets a fresh server (no sessions, no memory of a previous
// question), which is also what a serverless function needs. Both the 2026-07-28 protocol and the older one that
// today's chat apps still speak are answered. Nothing is ever cached.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const handler = createMcpHandler(
  (ctx) => {
    const caller = callerIn(ctx.authInfo?.extra);
    // Cannot happen: serve() below never reaches the handler without a checked pass.
    if (!caller) throw new Error('No signed-in staff member for this request.');
    return buildServer(caller, undefined, (who, use) => recordUse(who.passId, use));
  },
  {
    // A question is a tool name and a few short inputs; nothing bigger has any business here.
    maxRequestBodySize: 64 * 1024,
    onerror: (error) => console.error('[analysis connector]', error.message),
  },
);

const NO_STORE = { 'Cache-Control': 'no-store' };

function signInFirst(badPass: boolean): Response {
  return Response.json(
    {
      error: badPass ? 'invalid_token' : 'unauthorized',
      error_description: badPass
        ? 'This pass is not valid any more. Sign in again to the My Fit Brain analysis connector.'
        : 'Sign-in is needed to use the My Fit Brain analysis connector.',
    },
    { status: 401, headers: { ...NO_STORE, 'WWW-Authenticate': challengeHeader(ADMIN_URL, badPass) } },
  );
}

async function serve(request: Request): Promise<Response> {
  const pass = bearerOf(request.headers.get('authorization'));
  if (!pass) return signInFirst(false);
  // Not even the shape of one of our passes: refused without asking the database.
  if (!looksLike('access', pass)) return signInFirst(true);

  const checked = await checkPass(pass);
  if (!checked.ok) {
    if (checked.reason === 'refused') return signInFirst(true);
    // The check itself could not run: say "try again", never "your pass is bad" (the chat app would sign in again for nothing).
    return Response.json(
      { error: 'temporarily_unavailable', error_description: 'The sign-in could not be checked just now. Please try again.' },
      { status: 503, headers: { ...NO_STORE, 'Retry-After': '5' } },
    );
  }

  const caller: Caller = checked.person;
  // The library only passes this on to the server built for the request; the pass itself never travels further.
  const answer = await handler.fetch(request, {
    authInfo: { token: 'checked', clientId: caller.passId, scopes: [SCOPE], extra: { caller } },
  });
  const headers = new Headers(answer.headers);
  headers.set('Cache-Control', 'no-store');
  return new Response(answer.body, { status: answer.status, statusText: answer.statusText, headers });
}

export { serve as GET, serve as POST, serve as DELETE };
