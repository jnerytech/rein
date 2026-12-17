/**
 * A child process for the test of the proxy variables on `rein profile test` (ADR 0018, item 5c; ADR 0019, section 3): they are
 * read when the process starts, so the test starts one with them set. It asks the gateway once with `fetch` (which the variables send
 * to the proxy: the control) and prints `control`, then sends the call of the test, with the fake key, and prints its answer as one
 * line of JSON.
 */
import './ts-register.mjs';

const { sendToGateway } = await import('../../src/gateway-call.ts');
const url = process.env.TEST_GATEWAY;
await fetch(url, { signal: AbortSignal.timeout(500) }).catch(() => undefined);
process.stdout.write('control\n');
const answer = await sendToGateway(url, {
  headers: { authorization: 'Bearer sk-FAKE-child-key', 'content-type': 'application/json' },
  body: '{}',
  signal: AbortSignal.timeout(3000),
});
process.stdout.write(`${JSON.stringify(answer)}\n`);
