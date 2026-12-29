/**
 * The four requests of MCP a small server of rein's needs, over standard input and output and without the SDK
 * (ADR 0022, section 5): the team's tools (team-server.ts) and the curator's (curator-server.ts). Standard output carries
 * the protocol alone.
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

/** The newest first: a client that asks for another one is offered it. */
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const NO_METHOD = -32601;

export interface ServedTool {
  name: string;
  description: string;
  /** A JSON Schema of the arguments. */
  input: object;
}

export interface Served {
  name: string;
  tools: () => readonly ServedTool[];
  call: (name: unknown, args: unknown) => Promise<{ text: string; isError?: true }>;
}

interface Message {
  id?: unknown;
  method?: unknown;
  params?: Record<string, unknown>;
}

const send = (message: object): void => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
};
const fail = (id: unknown, code: number, message: string): void => send({ id, error: { code, message } });

async function answer(line: string, { name, tools, call }: Served, version: string): Promise<void> {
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
      return send({ id, result: { protocolVersion: asked ?? PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: { name, version } } });
    }
    case 'ping':
      return send({ id, result: {} });
    case 'tools/list':
      return send({ id, result: { tools: tools().map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.input })) } });
    case 'tools/call': {
      const { text, isError } = await call(params?.name, params?.arguments);
      return send({ id, result: { content: [{ type: 'text', text }], ...(isError ? { isError } : {}) } });
    }
    default:
      return fail(id, NO_METHOD, 'Method not found');
  }
}

/** Answers until the input closes. */
export function serveTools(served: Served): void {
  const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
  // Neither rein nor a module of node may write to standard output, and a message of theirs may hold what a file holds.
  for (const method of ['log', 'info', 'debug', 'warn', 'error'] as const) console[method] = () => {};
  createInterface({ input: process.stdin }).on('line', (line) => {
    if (line.trim()) void answer(line, served, version);
  });
}
