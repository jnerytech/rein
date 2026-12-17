/**
 * A child process for the test of the proxy variables (ADR 0019, section 3): they are read when the process starts, so the test
 * starts one with them set. It asks the gateway once with `fetch` (which the proxy variables send to the proxy: the control), starts
 * the translator, prints its address and key as one line of JSON, and stays until its input closes.
 */
import './ts-register.mjs';

const { startTranslator } = await import('../../src/translator/index.ts');
const upstream = process.env.TRANSLATOR_UPSTREAM;
await fetch(upstream, { signal: AbortSignal.timeout(500) }).catch(() => undefined);
const translator = await startTranslator({ upstream, key: 'sk-FAKE-child-key', model: 'nemo', models: ['nemo'], thinking: false });
process.stdout.write(`${JSON.stringify({ url: translator.url, localKey: translator.localKey })}\n`);
process.stdin.resume();
process.stdin.on('close', () => void translator.close().then(() => process.exit(0)));
