/**
 * `rein mcp`: the queries of tools.ts, and each persona as a prompt, served over standard input and output (ADR 0020).
 * The only module that imports the SDK. Standard output carries the protocol alone, and standard error never the content
 * of a file.
 */
import { realPorts } from '../team/ports.js';
import { fromJsonSchema, McpServer, serveStdio } from './sdk.js';
import { personaPrompts, report, type PersonaText } from './personas.js';
import { callTool, parseOnly, PROMPT_INPUT, TOOLS, type ToolContext } from './tools.js';

/** One server, for one connection: both protocol generations are served by the same tools. */
function buildServer(context: ToolContext, version: string): McpServer {
  const server = new McpServer({ name: 'rein', version });
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: fromJsonSchema<Record<string, unknown>>(tool.input as Parameters<typeof fromJsonSchema>[0]), annotations: { readOnlyHint: true, openWorldHint: false } },
      (args) => {
        const { result, error } = callTool(tool.name, args, context);
        return error
          ? { content: [{ type: 'text' as const, text: `${error.message} (${error.code})` }], isError: true }
          : { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      },
    );
  }
  // Registered for this connection: a persona added since shows in the menu at the next one.
  for (const { name, description } of personaPrompts(context.ports.env)) {
    const get = ({ language }: { language?: string }) => {
      // The same text as the tool's, by the same function.
      const { result, error } = callTool('read_persona', { persona: name, ...(language === undefined ? {} : { language }) }, context);
      if (error) throw new Error(`${error.message} (${error.code})`);
      return { messages: [{ role: 'user' as const, content: { type: 'text' as const, text: (result as PersonaText).text } }] };
    };
    try {
      server.registerPrompt(name, { title: name, description, argsSchema: fromJsonSchema<{ language?: string }>(PROMPT_INPUT as unknown as Parameters<typeof fromJsonSchema>[0]) }, get);
    } catch {
      // The SDK refuses a name an object has already, such as `constructor`: the tools still give that persona.
      report('no_prompt');
    }
  }
  return server;
}

/** Serves until the input closes. `only`: the values of `--only`; absent, every team is seen. */
export function serveMcp(version: string, only?: readonly string[]): void {
  const ports = realPorts();
  const context: ToolContext = {
    // What rein would print of a record or a team goes nowhere.
    ports: { ...ports, out: { info: () => {}, warn: () => {}, notice: () => {}, show: () => {} } },
    ...(only ? { only: parseOnly(only) } : {}),
  };
  // Neither rein nor the SDK may write to standard output, and a message of theirs may hold what a file holds.
  for (const method of ['log', 'info', 'debug', 'warn', 'error'] as const) console[method] = () => {};
  serveStdio(() => buildServer(context, version), { onerror: () => { process.stderr.write('rein mcp: protocol error\n'); } });
}
