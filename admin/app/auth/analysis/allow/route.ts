import { getCurrentStaff } from '../../../../lib/auth';
import { devAppsAllowed } from '../../../../lib/connect/apps';
import { authorizeQuery, backUrl, readAuthorize } from '../../../../lib/connect/oauth';
import { AUTHORIZE_PATH } from '../../../../lib/connect/paths';
import { makeCode } from '../../../../lib/services/analysis-passes';
import { ADMIN_URL } from '../../../../lib/site';

// The Allow screen's two buttons post here. Allow makes a sign-in code for the signed-in staff member and sends the
// browser back to the app with it; Cancel sends it back with "access denied".
//
// Three checks before anything is made: the post comes from our own page (the browser's Origin header; the session
// cookie is not sent on a post from another site either), the request names an app on our list with its exact return
// address, and the person is a signed-in, active staff member. Whether they may use the connector is decided by the
// database when the code is made.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function go(location: string): Response {
  return new Response(null, { status: 303, headers: { ...NO_STORE, Location: location } });
}

function stop(status: number, text: string): Response {
  return new Response(text, { status, headers: { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' } });
}

function fromOurPage(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return false;
  return origin === ADMIN_URL || origin === new URL(request.url).origin;
}

export async function POST(request: Request): Promise<Response> {
  if (!fromOurPage(request)) return stop(403, 'This request did not come from the My Fit Brain sign-in page.');

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return stop(400, 'This request could not be read.');
  }
  const all = (name: string) => form.getAll(name).filter((value): value is string => typeof value === 'string');
  const read = readAuthorize(all, { base: ADMIN_URL, dev: devAppsAllowed() });
  if (!read.ok) return read.kind === 'back' ? go(read.url) : stop(400, 'This sign-in link is not from an app we allow.');

  const { request: asked } = read;
  const allowPage = new URL(`${AUTHORIZE_PATH}?${authorizeQuery(asked)}`, request.url);

  const staff = await getCurrentStaff();
  // Signed out meanwhile: the Allow screen sends them to the login page and back.
  if (!staff) return go(allowPage.toString());

  if (form.get('decision') !== 'allow') {
    return go(backUrl(asked.redirectUri, { error: 'access_denied', error_description: 'The request was cancelled.', state: asked.state }, ADMIN_URL));
  }

  const made = await makeCode(staff.profile.id, asked);
  if (!made.ok) {
    // No access (the screen says so), or it could not be saved (the screen says to try again).
    if (made.reason === 'unavailable') allowPage.searchParams.set('failed', '1');
    return go(allowPage.toString());
  }
  return go(backUrl(asked.redirectUri, { code: made.code, state: asked.state }, ADMIN_URL));
}
