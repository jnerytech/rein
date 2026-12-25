/**
 * The server of a team's tools (ADR 0022, section 5): the four requests of MCP it needs, over standard input and output,
 * without the SDK, because every session of a team starts one. Started as `node <this file>`, with `--send` for a session
 * that is offered `send_message` (ADR 0025, section 3); the tools are team-tools.ts.
 * Standard output carries the protocol alone.
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { callTeamTool, SEND_ARGUMENT, TEAM_SERVER, teamToolsOf } from './team-tools.js';

/** The newest first: a client that asks for another one is offered it. */
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const NO_METHOD = -32601;

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

// Neither rein nor a module of node may write to standard output, and a message of theirs may hold what a file holds.
for (const method of ['log', 'info', 'debug', 'warn', 'error'] as const) console[method] = () => {};

const tools = teamToolsOf(process.argv.includes(SEND_ARGUMENT));

const send = (message: object): void => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
};
const fail = (id: unknown, code: number, message: string): void => send({ id, error: { code, message } });

interface Message {
  id?: unknown;
  method?: unknown;
  params?: Record<string, unknown>;
}

async function answer(line: string): Promise<void> {
  let message: Message;
  try {
    message = JSON.parse(line) as Message;
  } catch {
    return fail(null, PARSE_ERROR, 'Parse error');
  }
  if (typeof message !== 'object' || message === null || typeof message.method !== 'string') return fail(null, INVALID_REQUEST, 'Invalid request');
  const { id, method, params } = message;
  // A notification asks for no answer.
  if (id === undefined) return;
  switch (method) {
    case 'initialize': {
      const asked = PROTOCOLS.find((one) => one === params?.protocolVersion);
      return send({ id, result: { protocolVersion: asked ?? PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: { name: TEAM_SERVER, version } } });
    }
    case 'ping':
      return send({ id, result: {} });
    case 'tools/list':
      // The connection is made for a team alone: a server started by hand outside one offers nothing.
      return send({ id, result: { tools: (process.env.REIN_TEAM_RUN ? tools : []).map(({ name, description, input }) => ({ name, description, inputSchema: input })) } });
    case 'tools/call': {
      const { text, isError } = await callTeamTool(params?.name, params?.arguments, tools);
      return send({ id, result: { content: [{ type: 'text', text }], ...(isError ? { isError } : {}) } });
    }
    default:
      return fail(id, NO_METHOD, 'Method not found');
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim()) void answer(line);
});
