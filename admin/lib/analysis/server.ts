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

// --- The usage log ---------------------------------------------------------------------------------------------------

/** One question, as the usage log keeps it. Never the answer itself: only how big it was. */
export interface Use {
  tool: string;
  /** The inputs as asked, shortened. */
  inputs: Record<string, string | number | boolean | string[]>;
  outcome: 'answered' | 'asked_again' | 'failed';
  /** Rows of the tables in the answer. */
  rows: number;
  /** Letters in the answer. */
  chars: number;
  /** How long the tool took. */
  ms: number;
}

/** Writes one line of the usage log. Given by the route, so this folder never touches the apps' own database keys. */
export type OnUse = (caller: Caller, use: Use) => Promise<void>;

const INPUT_TEXT_MAX = 200;
const INPUT_LIST_MAX = 12;
/** The log never holds a question back for longer than this. */
const LOG_WAIT_MS = 2_000;

/** The inputs of a question as plain short values: long texts cut, anything that is not a plain value left out. */
export function plainInputs(args: unknown): Use['inputs'] {
  const out: Use['inputs'] = {};
  if (!args || typeof args !== 'object') return out;
  for (const [key, value] of Object.entries(args as Record<string, unknown>)) {
    if (typeof value === 'string') out[key] = value.length > INPUT_TEXT_MAX ? `${value.slice(0, INPUT_TEXT_MAX)}…` : value;
    else if (typeof value === 'number' || typeof value === 'boolean') out[key] = value;
    else if (Array.isArray(value)) out[key] = value.filter((v): v is string => typeof v === 'string').slice(0, INPUT_LIST_MAX).map((v) => v.slice(0, INPUT_TEXT_MAX));
  }
  return out;
}

/** How many rows the tables of an answer hold (their heading and rule lines are not rows). */
export function tableRows(text: string): number {
  const lines = text.split('\n').filter((line) => line.startsWith('|'));
  const tables = lines.filter((line) => /^\|( --- \|)+$/.test(line)).length;
  return Math.max(lines.length - 2 * tables, 0);
}

/** Writes the line and waits for it, but never long and never loudly: a failed log must not cost anyone their answer. */
async function note(onUse: OnUse | undefined, caller: Caller, use: Use): Promise<void> {
  if (!onUse) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      onUse(caller, use),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, LOG_WAIT_MS);
      }),
    ]);
  } catch (err) {
    console.error('[analysis connector] the usage log could not be written:', err instanceof Error ? err.message : err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A fresh server for one request of one signed-in staff member. `clock` is for the tests; `onUse` writes the usage log. */
export function buildServer(caller: Caller, clock: () => Date = () => new Date(), onUse?: OnUse): McpServer {
  const server = new McpServer({ name: SERVER_NAME, title: SERVER_TITLE, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.input, annotations: { title: tool.title, ...READ_ONLY_MARKS } },
      async (args) => {
        const started = Date.now();
        const inputs = plainInputs(args);
        try {
          const text = cut(await tool.run(args, { now: clock(), caller }));
          await note(onUse, caller, { tool: tool.name, inputs, outcome: 'answered', rows: tableRows(text), chars: text.length, ms: Date.now() - started });
          return { content: [{ type: 'text' as const, text }] };
        } catch (err) {
          // The real reason stays in the server log; the chat never sees table names, queries or connection details.
          if (!(err instanceof AskAgain)) console.error(`[analysis connector] ${tool.name} failed:`, err instanceof Error ? err.message : err);
          const text = refusal(err);
          await note(onUse, caller, { tool: tool.name, inputs, outcome: err instanceof AskAgain ? 'asked_again' : 'failed', rows: 0, chars: text.length, ms: Date.now() - started });
          return { content: [{ type: 'text' as const, text }], isError: true };
        }
      },
    );
  }
  return server;
}
