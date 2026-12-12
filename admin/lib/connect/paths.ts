// The addresses of the analysis connector's sign-in inside the staff portal. Plain texts only (no server imports), so
// the login page can use them too.

export const MCP_PATH = '/api/mcp';
/** The Allow screen. Under /auth so the session proxy lets a visitor through; the page itself asks for the sign-in. */
export const AUTHORIZE_PATH = '/auth/analysis';
export const ALLOW_PATH = '/auth/analysis/allow';
export const TOKEN_PATH = '/api/oauth/token';
export const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource';
export const SERVER_METADATA_PATH = '/.well-known/oauth-authorization-server';
/** The page with the steps to connect and the list of connections. */
export const ANALYSIS_PAGE = '/analysis';

export const AFTER_LOGIN = '/dashboard';
const NEXT_MAX = 6000;

/**
 * Where the login page goes after a good sign-in: the dashboard, or back to the Allow screen when the person came
 * from there (`/login?next=/auth/analysis?…`). Nothing else is ever followed: not another site, not another page.
 */
export function afterLogin(search: string): string {
  const next = new URLSearchParams(search).get('next');
  if (!next || next.length > NEXT_MAX || !next.startsWith(`${AUTHORIZE_PATH}?`)) return AFTER_LOGIN;
  return next;
}

/** The login page's address that comes back to the Allow screen. `query` = the sign-in request as a query string. */
export function loginThenAllow(query: string): string {
  return `/login?next=${encodeURIComponent(`${AUTHORIZE_PATH}?${query}`)}`;
}
