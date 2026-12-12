import { createMcpHandler } from '@modelcontextprotocol/server';

import { callerOf } from '../../../lib/analysis/auth';
import { buildServer } from '../../../lib/analysis/server';

// The analysis connector (read-only MCP): the one address a chat app such as Claude talks to.
//   POST /api/mcp   a question in the MCP protocol, answered in the same request (nothing is streamed later).
//
// Read only: the tools behind it only run our own fixed queries on the report views (lib/analysis).
// Who may ask is decided FIRST, before the protocol or the database is touched (lib/analysis/auth.ts).
// Step 2: a developer key on a developer's computer only; a production build refuses everyone.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// Stateless: a fresh server for every request, nothing kept between two questions.
const handler = createMcpHandler(() => buildServer(), {
  maxRequestBodySize: 64 * 1024,
  onerror: (error) => console.error('[analysis connector]', error.message),
});

const NO_STORE = { 'Cache-Control': 'no-store' };

async function serve(request: Request): Promise<Response> {
  if (!callerOf(request.headers.get('authorization'))) {
    return Response.json(
      { error: 'unauthorized', error_description: 'Sign-in is needed to use the My Fit Brain analysis connector.' },
      { status: 401, headers: { ...NO_STORE, 'WWW-Authenticate': 'Bearer realm="My Fit Brain Analysis"' } },
    );
  }
  const answer = await handler.fetch(request);
  const headers = new Headers(answer.headers);
  headers.set('Cache-Control', 'no-store');
  return new Response(answer.body, { status: answer.status, statusText: answer.statusText, headers });
}

export { serve as GET, serve as POST, serve as DELETE };
