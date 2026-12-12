import type { z } from 'zod';

import type { Caller } from '../auth';

// The shape of one tool of the analysis connector. Every tool only READS: it takes a few plain inputs, runs our own
// fixed queries on the report views and gives back a short answer in words and small tables.

export interface ToolContext {
  /** The moment the question was asked. */
  now: Date;
  /** The staff member who asks (their pass was checked just before). Every tool answers the same for everyone allowed. */
  caller: Caller;
}

export interface AnalysisTool<S extends z.ZodObject = z.ZodObject> {
  /** snake_case, starts with a verb, at most 64 characters. */
  name: string;
  /** A few plain words, shown to the person in their chat app. */
  title: string;
  /** For the AI: what it answers and when to use it. */
  description: string;
  input: S;
  run(args: z.infer<S>, ctx: ToolContext): Promise<string>;
}

export function defineTool<S extends z.ZodObject>(tool: AnalysisTool<S>): AnalysisTool<S> {
  return tool;
}

/**
 * The question itself needs fixing (a date that does not exist, a name nobody has). The message goes back to the
 * person as it is, so write it for them.
 */
export class AskAgain extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AskAgain';
  }
}
