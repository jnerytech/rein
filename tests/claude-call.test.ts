/** One question to `claude` with nothing around it (ADRs 0026 and 0034), with a stand-in that behaves badly in each way. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { callArgs, callClaude, type Call, type Caller } from '../src/claude-call.js';
import { fakeProgram } from './fakes/program.js';
import { tmpDir } from './fakes/tmp.js';

/** A `claude` that runs `script`; `at` is where it says which folder it was in. */
function standIn(script: string): { caller: Caller; at: string } {
  const folder = tmpDir('rein-call-test-');
  const at = join(folder, 'at');
  const program = fakeProgram(join(folder, 'claude'), `#!${process.execPath}\nrequire('fs').writeFileSync(${JSON.stringify(at)}, process.cwd());\n${script}\n`);
  return { caller: { program, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } }, at };
}

const ask = (caller: Caller, more: Partial<Call> = {}) => callClaude(caller, { args: [], input: 'question', timeoutMs: 20_000, maxBytes: 1000, ...more });
const ECHO = "process.stdin.on('data', (d) => process.stdout.write('got ' + d));";

describe('callClaude', () => {
  it('gives the question on standard input, in a folder of its own that goes away', async () => {
    const { caller, at } = standIn(ECHO);
    expect(await ask(caller)).toBe('got question');
    const folder = readFileSync(at, 'utf8');
    expect(folder).toContain('rein-call-');
    expect(existsSync(folder)).toBe(false);
  });

  it('keeps a letter that comes in two parts', async () => {
    const { caller } = standIn("const b = Buffer.from('não'); process.stdout.write(b.subarray(0, 2)); setTimeout(() => process.stdout.write(b.subarray(2)), 200);");
    expect(await ask(caller)).toBe('não');
  });

  it.each<[string, string, Partial<Call>, RegExp]>([
    ['too much', "setInterval(() => process.stdout.write('x'.repeat(600)), 20);", {}, /said too much/],
    ['too late', 'setInterval(() => {}, 1000);', { timeoutMs: 1500 }, /in time/],
    ['a bad end', 'process.exit(3);', {}, /ended with 3/],
  ])('refuses an answer with %s, and leaves no folder', async (_what, script, more, why) => {
    const { caller, at } = standIn(script);
    await expect(ask(caller, more)).rejects.toThrow(why);
    if (existsSync(at)) expect(existsSync(readFileSync(at, 'utf8'))).toBe(false);
  });

  it('ends at once when it is told to stop', async () => {
    const stop = new AbortController();
    const { caller, at } = standIn('setInterval(() => {}, 1000);');
    const asked = ask(caller, { stop: stop.signal });
    await expect.poll(() => existsSync(at) && readFileSync(at, 'utf8'), { timeout: 10_000 }).toBeTruthy();
    stop.abort();
    await expect(asked).rejects.toThrow(/abort/i);
  });
});

it('callArgs leaves out tools, settings, servers and skills, whatever the question adds', () => {
  const args = callArgs({ program: 'claude', env: {}, settings: { a: 1 } }, 'sonnet', ['--effort', 'low']);
  expect(args).toEqual(['-p', '--model', 'sonnet', '--no-session-persistence', '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--effort', 'low', '--settings', '{"a":1}']);
});
