/**
 * The server of the memory curator's tools (ADR 0026, note of 2026-12-28), started by the `claude` of one run as
 * `node <this file> <project key>`. The tools are memory/curator-tools.ts, the protocol is protocol.ts.
 */
import { appendFileSync } from 'node:fs';
import { envSecretValues } from '../egress-secrets.js';
import { thisMachine } from '../memory/checks.js';
import { readJob } from '../memory/curator-files.js';
import { callCuratorTool, CURATOR_SERVER, CURATOR_TOOLS, STARTED, type Job } from '../memory/curator-tools.js';
import { serveTools } from './protocol.js';

function jobOfRun(): Job {
  try {
    return readJob(process.argv[2] ?? '');
  } catch (err) {
    console.error(`rein: ${(err as Error).message}`);
    process.exit(1);
  }
}

const job = jobOfRun();
appendFileSync(job.log, STARTED, { mode: 0o600 });
const who = thisMachine(job.root);
// The project's .env values are not written into the job file; the server reads them itself, on this machine.
const values = envSecretValues(job.root);

serveTools({
  name: CURATOR_SERVER,
  tools: () => CURATOR_TOOLS,
  // One at a time, as each is asked and answered without waiting: the ceilings count on it.
  call: async (name, args) => callCuratorTool(job, name, args, who, values),
});
