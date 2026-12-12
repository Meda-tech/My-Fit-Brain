import { protectedResourceMetadata } from '../../../../../lib/connect/oauth';
import { ADMIN_URL } from '../../../../../lib/site';

// The same note under the connector's own path (/api/mcp): the first place a chat app looks.
export function GET(): Response {
  return Response.json(protectedResourceMetadata(ADMIN_URL), { headers: { 'Cache-Control': 'public, max-age=300' } });
}
