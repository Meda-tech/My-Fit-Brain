// The closed list of apps that may sign in to the analysis connector. There is NO open registration: an app that is
// not on this list never reaches the Allow screen, whatever it calls itself.
//
// What makes an app safe to let in is where the sign-in code is sent back to (the return address), not the name it
// gives: a code only ever goes to an address on this list, and only the app that started the sign-in can use it
// (PKCE). So every app here is a pair: how it names itself + the exact return address.

export interface ConnectApp {
  key: 'claude' | 'ankush-os' | 'claude-code' | 'dev';
  /** Shown on the Allow screen and in the list of connections. */
  name: string;
}

/** Where Claude (claude.ai on the web, the desktop and mobile apps) takes the sign-in code back. Exact match only. */
export const CLAUDE_CALLBACKS: readonly string[] = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
];

/** Claude names itself with the address of a document that Anthropic publishes on one of these hosts. */
const CLAUDE_HOSTS: readonly string[] = ['claude.ai', 'claude.com'];

/**
 * A fixed name for Claude, for the day Claude asks the person for a "client ID" in the connector's advanced settings
 * instead of sending its own. It is not a secret: the return address is the lock.
 */
export const TYPED_CLIENT_ID = 'my-fit-brain-analysis';

/**
 * Ankush OS, the MD's own app (owner, 2026-12-20). It signs in like Claude does (a public app: no secret, PKCE S256),
 * with a client ID we gave it and ONE return address on its own domain. Both must match exactly.
 */
export const ANKUSH_OS_CLIENT_ID = 'ankush-os';
export const ANKUSH_OS_CALLBACK = 'https://os.ankushmehta.in/api/connect/mfb/callback';

/** Claude Code (the developer tool). Its sign-in comes back to the developer's own computer. Development only. */
export const CLAUDE_CODE_CLIENT_ID = 'https://claude.ai/oauth/claude-code-client-metadata';

/** The developer's own test client (admin/scripts/analysis-ask.mjs). Development only. */
export const DEV_CLIENT_ID = 'mfb-dev';

type Env = Record<string, string | undefined>;

/**
 * The two development apps exist only under `next dev` on a developer's computer. A production build (Vercel,
 * `next start`) knows Claude and Ankush OS and nothing else.
 */
export function devAppsAllowed(env: Env = process.env): boolean {
  return env.NODE_ENV !== 'production' && env.VERCEL_ENV !== 'production';
}

function url(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isClaudeId(clientId: string): boolean {
  if (clientId === TYPED_CLIENT_ID) return true;
  const u = url(clientId);
  return Boolean(
    u && u.protocol === 'https:' && CLAUDE_HOSTS.includes(u.hostname) && u.port === '' && !u.username && !u.password && !u.hash && u.href === clientId,
  );
}

/** http://localhost:<port>/callback or http://127.0.0.1:<port>/callback: the developer's own computer. */
function isOwnComputer(redirectUri: string): boolean {
  const u = url(redirectUri);
  return Boolean(
    u && u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.pathname === '/callback' &&
      !u.username && !u.password && !u.search && !u.hash,
  );
}

/** The app behind a sign-in request, or null when it is not on the list. */
export function appFor(clientId: string, redirectUri: string, opts: { dev: boolean }): ConnectApp | null {
  if (isClaudeId(clientId) && CLAUDE_CALLBACKS.includes(redirectUri)) return { key: 'claude', name: 'Claude' };
  if (clientId === ANKUSH_OS_CLIENT_ID && redirectUri === ANKUSH_OS_CALLBACK) return { key: 'ankush-os', name: 'Ankush OS' };
  if (!opts.dev) return null;
  if (clientId === CLAUDE_CODE_CLIENT_ID && isOwnComputer(redirectUri)) return { key: 'claude-code', name: 'Claude Code' };
  if (clientId === DEV_CLIENT_ID && isOwnComputer(redirectUri)) return { key: 'dev', name: 'Developer test' };
  return null;
}
