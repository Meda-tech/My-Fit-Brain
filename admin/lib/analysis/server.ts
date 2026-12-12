import { McpServer } from '@modelcontextprotocol/server';

import type { Caller } from './auth';
import { AnalysisNotSetUp } from './db';
import { INSTRUCTIONS, SERVER_NAME, SERVER_TITLE, SERVER_VERSION } from './guide';
import { TOOLS } from './tools';
import { AskAgain } from './tools/types';

// The analysis connector as an MCP server: the list of tools and how an answer or a refusal is sent back.
// Every tool is registered here in ONE way, so every tool carries the same "read only" marks and no tool can be
// added without them.

/** What every tool tells the chat app about itself: it only reads, changes nothing, and stays inside our own data. */
export const READ_ONLY_MARKS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** One answer is never longer than this (chat apps cut long tool answers; we cut first and say so). */
export const ANSWER_MAX = 100_000;

export const NOT_SET_UP = 'The analysis connector is not set up on this server. Ask the developer to check its settings.';
export const TRY_AGAIN = 'This could not be read just now. Please try again in a moment.';

function cut(text: string): string {
  return text.length <= ANSWER_MAX ? text : `${text.slice(0, ANSWER_MAX)}\n\n(The answer was cut short. Ask for a narrower list: a person, a stage or a shorter period.)`;
}

/** What goes back for a tool that failed: the person's own mistake in full, anything else without details. */
export function refusal(err: unknown): string {
  if (err instanceof AskAgain) return err.message;
  if (err instanceof AnalysisNotSetUp) return NOT_SET_UP;
  return TRY_AGAIN;
}

/** A fresh server for one request of one signed-in staff member. `clock` is for the tests. */
export function buildServer(caller: Caller, clock: () => Date = () => new Date()): McpServer {
  const server = new McpServer({ name: SERVER_NAME, title: SERVER_TITLE, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.input, annotations: { title: tool.title, ...READ_ONLY_MARKS } },
      async (args) => {
        try {
          const text = await tool.run(args, { now: clock(), caller });
          return { content: [{ type: 'text' as const, text: cut(text) }] };
        } catch (err) {
          // The real reason stays in the server log; the chat never sees table names, queries or connection details.
          if (!(err instanceof AskAgain)) console.error(`[analysis connector] ${tool.name} failed:`, err instanceof Error ? err.message : err);
          return { content: [{ type: 'text' as const, text: refusal(err) }], isError: true };
        }
      },
    );
  }
  return server;
}
