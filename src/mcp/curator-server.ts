/**
 * The server of the memory curator's tools (ADR 0026, note of 2026-12-28), started by the `claude` of one run as
 * `node <this file> <job file>`. The tools are memory/curator-tools.ts, the protocol is protocol.ts.
 */
import { readFileSync } from 'node:fs';
import { envSecretValues } from '../egress-secrets.js';
import { thisMachine } from '../memory/checks.js';
import { callCuratorTool, CURATOR_SERVER, CURATOR_TOOLS, type Job } from '../memory/curator-tools.js';
import { serveTools } from './protocol.js';

const job = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8')) as Job;
const who = thisMachine(job.root);
// The project's .env values are not written into the job file; the server reads them itself, on this machine.
const values = envSecretValues(job.root);

serveTools({
  name: CURATOR_SERVER,
  tools: () => CURATOR_TOOLS,
  // One at a time, as each is asked and answered without waiting: the ceilings count on it.
  call: async (name, args) => callCuratorTool(job, name, args, who, values),
});
