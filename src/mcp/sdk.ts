/**
 * What rein uses of the MCP SDK (ADR 0020). The SDK is a development dependency: the build writes this module over
 * `dist/mcp/sdk.js` with the SDK bundled in it (scripts/bundle-sdk.mjs). Only server.ts imports it.
 */
export { fromJsonSchema, McpServer } from '@modelcontextprotocol/server';
export { serveStdio } from '@modelcontextprotocol/server/stdio';
