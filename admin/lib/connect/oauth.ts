import { createHash, randomBytes } from 'node:crypto';

import { appFor, type ConnectApp } from './apps';
import { AUTHORIZE_PATH, MCP_PATH, RESOURCE_METADATA_PATH, TOKEN_PATH } from './paths';

// The sign-in of the analysis connector, as plain rules (no Next.js, no database): the addresses a chat app looks
// up, what a sign-in request must carry, how a sign-in code and a pass are made, and what is sent back.
//
// It is standard OAuth 2.1 for a public app: no app secret; PKCE (S256) on every sign-in; a code that lives 5 minutes
// and works once; a pass for 1 hour with a renewal key that changes on every renewal. The database functions
// (migration 20261212100000_analysis_signin.sql) keep the codes and passes, as fingerprints only.

/** The one thing a pass allows: reading the analysis. */
export const SCOPE = 'analysis.read';


export interface Addresses {
  /** Who signs people in: the staff portal itself. */
  issuer: string;
  /** The connector's address, the one a person types into Claude. */
  resource: string;
  authorize: string;
  token: string;
  /** Where a chat app reads "sign in over there" after a 401. */
  resourceMetadata: string;
}

/** `base` = the staff portal's own address, without a slash at the end (ADMIN_URL). */
export function addresses(base: string): Addresses {
  return {
    issuer: base,
    resource: `${base}${MCP_PATH}`,
    authorize: `${base}${AUTHORIZE_PATH}`,
    token: `${base}${TOKEN_PATH}`,
    resourceMetadata: `${base}${RESOURCE_METADATA_PATH}${MCP_PATH}`,
  };
}

/** "This connector is protected; sign in at …" (RFC 9728). */
export function protectedResourceMetadata(base: string) {
  const a = addresses(base);
  return {
    resource: a.resource,
    authorization_servers: [a.issuer],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'My Fit Brain Analysis',
  };
}

/**
 * "This is how to sign in here" (RFC 8414). No registration address on purpose: apps cannot add themselves. Claude
 * names itself with the address of its own published document, which is what `client_id_metadata_document_supported`
 * invites; we never fetch that document, we only let in the apps of `apps.ts`.
 */
export function authorizationServerMetadata(base: string) {
  const a = addresses(base);
  return {
    issuer: a.issuer,
    authorization_endpoint: a.authorize,
    token_endpoint: a.token,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [SCOPE],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

/** The `WWW-Authenticate` header of a 401: where to sign in, and whether the pass shown was a bad one. */
export function challengeHeader(base: string, badPass = false): string {
  const parts = [`Bearer resource_metadata="${addresses(base).resourceMetadata}"`, `scope="${SCOPE}"`];
  if (badPass) parts.push('error="invalid_token"', 'error_description="This pass is not valid any more. Sign in again."');
  return parts.join(', ');
}

// Codes, passes and renewal keys -----------------------------------------------------------------------------------------

const PREFIX = { code: 'mfbc_', access: 'mfba_', refresh: 'mfbr_' } as const;
export type SecretKind = keyof typeof PREFIX;

/** A new code, pass or renewal key: 32 random bytes. Only its fingerprint is ever stored. */
export function newSecret(kind: SecretKind): string {
  return PREFIX[kind] + randomBytes(32).toString('base64url');
}

/** Has the text the shape of one of ours? (Anything else is refused without asking the database.) */
export function looksLike(kind: SecretKind, value: string): boolean {
  return value.length === PREFIX[kind].length + 43 && value.startsWith(PREFIX[kind]) && /^[A-Za-z0-9_-]{43}$/.test(value.slice(PREFIX[kind].length));
}

/** SHA-256 as 64 hex characters: what the database keeps instead of the code or pass itself. */
export function fingerprint(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** The pass in `Authorization: Bearer <pass>`, or null. */
export function bearerOf(header: string | null): string | null {
  const match = /^Bearer ([A-Za-z0-9._~+/=-]+)$/i.exec(header ?? '');
  return match ? match[1] : null;
}

// PKCE: the app keeps a secret from the start of the sign-in and shows only its fingerprint (the challenge). The code
// can be exchanged only by showing the secret itself.

const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

export function challengeOf(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

// The sign-in request (the Allow screen) --------------------------------------------------------------------------------

const TEXT_MAX = 500;
const STATE_MAX = 4096;

/** A value an app sent, made safe for one line of the server log: short, no line breaks. Never used for a secret. */
export function logText(value: string | null | undefined): string {
  if (!value) return '(none)';
  const clean = value.replace(/[^\x20-\x7e]/g, '?');
  return clean.length > 200 ? `${clean.slice(0, 200)}…` : clean;
}

/** Every value a request carries under one name (a name given twice is refused). */
export type ReadAll = (name: string) => string[];

export interface AuthorizeRequest {
  app: ConnectApp;
  clientId: string;
  redirectUri: string;
  /** The app's own marker; handed back untouched. */
  state: string | null;
  challenge: string;
  /** Always the connector's own address. */
  resource: string;
}

export type AuthorizeRead =
  | { ok: true; request: AuthorizeRequest }
  /** Not an app we know: show a message here, never send the person anywhere. */
  | { ok: false; kind: 'stop' }
  /** An app we know, but the request is wrong: send the person back to it with the reason. */
  | { ok: false; kind: 'back'; url: string };

function isOurResource(value: string, base: string): boolean {
  const ours = addresses(base).resource;
  return value === ours || value === `${ours}/`;
}

/** The address that takes the person back to the app, with a code or with a reason. Always says who answered (`iss`). */
export function backUrl(redirectUri: string, params: Record<string, string | null>, base: string): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(params)) {
    if (value !== null) url.searchParams.set(name, value);
  }
  url.searchParams.set('iss', addresses(base).issuer);
  return url.toString();
}

export function readAuthorize(all: ReadAll, opts: { base: string; dev: boolean }): AuthorizeRead {
  // undefined = given more than once.
  const one = (name: string): string | null | undefined => {
    const values = all(name);
    return values.length === 0 ? null : values.length === 1 ? values[0] : undefined;
  };

  const clientId = one('client_id');
  const redirectUri = one('redirect_uri');
  if (!clientId || !redirectUri || clientId.length > TEXT_MAX || redirectUri.length > TEXT_MAX) return { ok: false, kind: 'stop' };
  const app = appFor(clientId, redirectUri, { dev: opts.dev });
  if (!app) return { ok: false, kind: 'stop' };

  const state = one('state');
  const stateOk = state !== undefined && (state === null || state.length <= STATE_MAX);
  const back = (error: string, description: string): AuthorizeRead => ({
    ok: false,
    kind: 'back',
    url: backUrl(redirectUri, { error, error_description: description, state: stateOk ? (state ?? null) : null }, opts.base),
  });
  if (!stateOk) return back('invalid_request', 'The state value is too long or was sent twice.');
  if (one('response_type') !== 'code') return back('unsupported_response_type', 'Only response_type=code is supported.');

  const challenge = one('code_challenge');
  if (!challenge || !CHALLENGE.test(challenge) || one('code_challenge_method') !== 'S256') {
    return back('invalid_request', 'This connector needs PKCE with the S256 method.');
  }
  const resource = one('resource');
  if (resource === undefined || (resource !== null && !isOurResource(resource, opts.base))) {
    return back('invalid_target', 'This sign-in is only for the My Fit Brain analysis connector.');
  }
  const scope = one('scope');
  if (scope === undefined || (scope !== null && scope.length > TEXT_MAX)) return back('invalid_scope', 'The scope value is not valid.');

  return { ok: true, request: { app, clientId, redirectUri, state: state ?? null, challenge, resource: addresses(opts.base).resource } };
}

/** The request again as a query string: the Allow screen's own address (the login page returns to it). */
export function authorizeQuery(request: AuthorizeRequest): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: request.clientId,
    redirect_uri: request.redirectUri,
    code_challenge: request.challenge,
    code_challenge_method: 'S256',
    resource: request.resource,
  });
  if (request.state !== null) query.set('state', request.state);
  return query.toString();
}

// The exchange (code → pass) and the renewal -----------------------------------------------------------------------------

export type TokenRead =
  | { ok: true; grant: 'code'; code: string; verifier: string; clientId: string | null; redirectUri: string | null; resource: string | null }
  | { ok: true; grant: 'refresh'; refresh: string; clientId: string | null; resource: string | null }
  | { ok: false; error: 'invalid_request' | 'unsupported_grant_type' | 'invalid_grant' | 'invalid_target'; description: string };

export const REFUSED = 'The code or renewal key is not valid, was used before or is too old. Sign in again.';

export function readToken(form: URLSearchParams, base: string): TokenRead {
  const bad = (error: 'invalid_request' | 'unsupported_grant_type' | 'invalid_grant' | 'invalid_target', description: string): TokenRead => ({ ok: false, error, description });
  for (const name of new Set(form.keys())) {
    if (form.getAll(name).length > 1) return bad('invalid_request', `"${name.slice(0, 40)}" was sent twice.`);
  }
  const grant = form.get('grant_type');
  if (grant !== 'authorization_code' && grant !== 'refresh_token') {
    return bad('unsupported_grant_type', 'Use grant_type=authorization_code or grant_type=refresh_token.');
  }
  const clientId = form.get('client_id');
  const redirectUri = form.get('redirect_uri');
  if ((clientId !== null && clientId.length > TEXT_MAX) || (redirectUri !== null && redirectUri.length > TEXT_MAX)) return bad('invalid_request', 'A value is too long.');
  const given = form.get('resource');
  if (given !== null && !isOurResource(given, base)) return bad('invalid_target', 'This sign-in is only for the My Fit Brain analysis connector.');
  const resource = given === null ? null : addresses(base).resource;

  if (grant === 'authorization_code') {
    const code = form.get('code');
    const verifier = form.get('code_verifier');
    if (!code || !verifier) return bad('invalid_request', 'code and code_verifier are needed.');
    if (!looksLike('code', code) || !VERIFIER.test(verifier)) return bad('invalid_grant', REFUSED);
    return { ok: true, grant: 'code', code, verifier, clientId: clientId || null, redirectUri: redirectUri || null, resource };
  }
  const refresh = form.get('refresh_token');
  if (!refresh) return bad('invalid_request', 'refresh_token is needed.');
  if (!looksLike('refresh', refresh)) return bad('invalid_grant', REFUSED);
  return { ok: true, grant: 'refresh', refresh, clientId: clientId || null, resource };
}

/** What the app gets for a good exchange or renewal. */
export function tokenAnswer(pass: { access: string; refresh: string; expiresIn: number }) {
  return { access_token: pass.access, token_type: 'Bearer', expires_in: pass.expiresIn, refresh_token: pass.refresh, scope: SCOPE };
}
