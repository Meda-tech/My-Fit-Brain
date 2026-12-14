import { REFUSED, logText, readToken, tokenAnswer } from '../../../../lib/connect/oauth';
import { redeemCode, renewPass } from '../../../../lib/services/analysis-passes';
import { ADMIN_URL } from '../../../../lib/site';

// The exchange address of the analysis connector's sign-in: a chat app turns its sign-in code into a pass here, and
// renews the pass later. No staff session and no app secret: the code (5 minutes, one use, bound to the app's own
// PKCE secret) or the renewal key is the proof. Nothing is ever cached.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 15;

const HEADERS = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };
const BODY_MAX = 8 * 1024;

function refuse(status: number, error: string, description: string): Response {
  return Response.json({ error, error_description: description }, { status, headers: HEADERS });
}

export async function POST(request: Request): Promise<Response> {
  const type = (request.headers.get('content-type') ?? '').toLowerCase();
  if (!type.startsWith('application/x-www-form-urlencoded')) {
    return refuse(400, 'invalid_request', 'Send the request as a form (application/x-www-form-urlencoded).');
  }
  const body = await request.text();
  if (body.length > BODY_MAX) return refuse(400, 'invalid_request', 'The request is too long.');

  const read = readToken(new URLSearchParams(body), ADMIN_URL);
  if (!read.ok) {
    console.warn(`[analysis sign-in] exchange not understood: ${read.error}`);
    return refuse(400, read.error, read.description);
  }

  const pass = read.grant === 'code' ? await redeemCode(read) : await renewPass(read);
  if (!pass.ok) {
    // Server log only: which step was refused and for which app. Never the code, the renewal key or the PKCE secret.
    if (pass.reason === 'refused') console.warn(`[analysis sign-in] ${read.grant === 'code' ? 'code' : 'renewal'} refused: client_id=${logText(read.clientId)}`);
    return pass.reason === 'refused'
      ? refuse(400, 'invalid_grant', REFUSED)
      : refuse(503, 'temporarily_unavailable', 'The sign-in could not be checked just now. Please try again.');
  }
  return Response.json(tokenAnswer(pass), { headers: HEADERS });
}
