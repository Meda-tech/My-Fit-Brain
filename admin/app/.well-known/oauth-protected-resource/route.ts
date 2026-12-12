import { protectedResourceMetadata } from '../../../lib/connect/oauth';
import { ADMIN_URL } from '../../../lib/site';

// "The analysis connector is protected; sign in at the staff portal." A chat app reads this after its first 401.
// Public on purpose: it holds addresses only.
export function GET(): Response {
  return Response.json(protectedResourceMetadata(ADMIN_URL), { headers: { 'Cache-Control': 'public, max-age=300' } });
}
