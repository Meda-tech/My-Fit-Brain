// Who is asking the analysis connector.
//
// Since step 3 (owner, 2026-12-12) every question carries a PASS: the person signed in to the staff portal from their
// own Claude and pressed Allow (app/auth/analysis). The route (app/api/mcp/route.ts) asks the database about the pass
// before the protocol or any data is touched, on every question, so Make inactive or Analysis access off works at
// once. There is no developer key any more: a developer signs in like everyone else (scripts/analysis-ask.mjs).
//
// This folder (lib/analysis) holds the tools and their fixed queries; it never touches the apps' Supabase keys. The
// pass check lives outside it, in lib/services/analysis-passes.ts.

/** The staff member behind a question. Tools get it to know who asks; it never changes what a tool may read. */
export interface Caller {
  /** The connection (pass) the question came through. */
  passId: string;
  /** The staff member's profile id. */
  id: string;
  name: string;
  /** super_admin, analyst, or another role with Analysis access switched on. */
  role: string;
}

/** The caller the route handed to the protocol library, read back when a server is built for the request. */
export function callerIn(extra: Record<string, unknown> | undefined): Caller | null {
  const caller = extra?.caller as Partial<Caller> | undefined;
  if (!caller || typeof caller.passId !== 'string' || typeof caller.id !== 'string' || typeof caller.name !== 'string' || typeof caller.role !== 'string') {
    return null;
  }
  return { passId: caller.passId, id: caller.id, name: caller.name, role: caller.role };
}
