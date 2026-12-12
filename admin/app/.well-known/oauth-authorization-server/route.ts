import { authorizationServerMetadata } from '../../../lib/connect/oauth';
import { ADMIN_URL } from '../../../lib/site';

// "This is how to sign in here": the Allow screen's address, the exchange address, PKCE with S256, no app secret.
// There is no registration address: apps cannot add themselves (lib/connect/apps.ts is the list).
export function GET(): Response {
  return Response.json(authorizationServerMetadata(ADMIN_URL), { headers: { 'Cache-Control': 'public, max-age=300' } });
}
