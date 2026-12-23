import { chmodSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { guard, LIMITS_FILE, readCounter, readInput, modelCallsText, writeCounter, type BatchInput } from '../../src/hooks/model-calls-guard.js';
import { tmpDir } from '../fakes/tmp.js';
import { FILE_LINKS } from '../fakes/machine.js';

// ADR 0014: the hook that counts the model calls of a turn. It prints only its own text and fails open.

let dir: string;
const args = (member = 'developer-01') => ({ dir, member });
const batch = (turn: string, calls = 1, onlyMessages = false): BatchInput => ({ turn, calls, onlyMessages });
const limits = (warn: number, stop: number) => writeFileSync(join(dir, LIMITS_FILE), JSON.stringify({ warn, stop }));
const block = (kind: Parameters<typeof modelCallsText>[0], calls: number, stop = 6) => ({ decision: 'block', reason: modelCallsText(kind, calls, stop) });
const tell = (kind: Parameters<typeof modelCallsText>[0], calls: number, limit: number) => ({ hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: modelCallsText(kind, calls, limit) } });

beforeEach(() => {
  dir = join(realpathSync(tmpDir('rein-calls-')), 'turns');
  mkdirSync(dir);
  limits(3, 6);
});

describe('model-call guard', () => {
  it('counts the calls of one turn and warns once', () => {
    expect(guard(args(), batch('t1', 2), 1)).toBeUndefined();
    expect(guard(args(), batch('t1', 1), 1)).toEqual(tell('warn', 3, 3));
    expect(guard(args(), batch('t1', 1), 1)).toBeUndefined();
    expect(readCounter(dir, 'developer-01')).toMatchObject({ turn: 't1', calls: 4, warned: true });
  });

  it('a new turn starts from zero, with a new warning', () => {
    guard(args(), batch('t1', 5), 1);
    expect(readCounter(dir, 'developer-01')?.calls).toBe(5);
    expect(guard(args(), batch('t2', 2), 1)).toBeUndefined();
    expect(readCounter(dir, 'developer-01')).toMatchObject({ turn: 't2', calls: 2 });
    expect(guard(args(), batch('t2', 1), 1)).toEqual(tell('warn', 3, 3));
  });

  it('at the stop a member is told to write the lead; later in that turn only messages go through', () => {
    expect(guard(args(), batch('t1', 6), 5)).toEqual(tell('member', 6, 6));
    expect(modelCallsText('member', 6, 6)).toMatch(/Write to the lead \(SendMessage\)/);
    expect(readCounter(dir, 'developer-01')).toMatchObject({ over: 5, streak: 1 });
    expect(guard(args(), batch('t1', 1, true), 6)).toBeUndefined();
    expect(guard(args(), batch('t1', 1, false), 7)).toEqual(block('blocked', 8));
    // The text is said once: the stop time does not move.
    expect(readCounter(dir, 'developer-01')?.over).toBe(5);
  });

  it('a new turn of a member that went over works again, with no person to release it', () => {
    guard(args(), batch('t1', 6), 5);
    expect(guard(args(), batch('t2', 1), 6)).toBeUndefined();
    expect(readCounter(dir, 'developer-01')).toMatchObject({ turn: 't2', calls: 1, streak: 1 });
    expect(readCounter(dir, 'developer-01')?.over).toBeUndefined();
  });

  it('the lead is stopped at once, every batch of that turn, and a new message starts again', () => {
    expect(guard(args('lead'), batch('t1', 6), 5)).toEqual(block('lead', 6));
    expect(guard(args('lead'), batch('t1', 1, true), 6)).toEqual(block('lead', 7));
    expect(modelCallsText('lead', 6, 6)).toMatch(/tell the user/);
    expect(guard(args('lead'), batch('t2', 1), 7)).toBeUndefined();
  });

  it('the third stop in a row pauses the member for its next turn, then it is free', () => {
    guard(args(), batch('t1', 6), 1);
    guard(args(), batch('t2', 6), 2);
    expect(guard(args(), batch('t3', 6), 3)).toEqual(tell('member', 6, 6));
    expect(readCounter(dir, 'developer-01')).toMatchObject({ streak: 3, paused: true });
    // The paused turn: only a message to the lead.
    expect(guard(args(), batch('t4', 1), 4)).toEqual(block('paused', 1));
    expect(guard(args(), batch('t4', 1, true), 5)).toBeUndefined();
    expect(guard(args(), batch('t5', 1), 6)).toBeUndefined();
    expect(readCounter(dir, 'developer-01')).toMatchObject({ turn: 't5', calls: 1 });
    expect(readCounter(dir, 'developer-01')?.paused).toBeUndefined();
    expect(readCounter(dir, 'developer-01')?.streak).toBeUndefined();
  });

  it('a turn that stays under the stop ends the run of stops', () => {
    guard(args(), batch('t1', 6), 1);
    guard(args(), batch('t2', 6), 2);
    guard(args(), batch('t3', 1), 3);
    guard(args(), batch('t4', 6), 4);
    expect(readCounter(dir, 'developer-01')?.streak).toBe(1);
  });

  it('counts the defaults without a limits file, nothing when it says off, and the defaults when it is damaged', () => {
    rmFile(LIMITS_FILE);
    expect(guard(args(), batch('t1', 99), 1)).toBeUndefined();
    expect(guard(args(), batch('t1', 1), 1)).toEqual(tell('warn', 100, 100));
    writeFileSync(join(dir, LIMITS_FILE), '{"off":true}');
    expect(guard(args(), batch('t1', 1000), 1)).toBeUndefined();
    for (const text of ['', 'nope', '[]', '{"warn":9,"stop":2}', '{"warn":-1}']) {
      writeFileSync(join(dir, LIMITS_FILE), text);
      writeCounter(dir, 'developer-01', { turn: 'x', calls: 0 });
      expect(guard(args(), batch('x', 199), 1)).not.toEqual(block('blocked', 199, 200));
      expect(guard(args(), batch('x', 1), 1)).toEqual(tell('member', 200, 200));
    }
  });

  it.skipIf(!FILE_LINKS)('a hostile counter file is ignored, never followed and never trusted', () => {
    for (const text of ['', 'nope', '[]', '{"turn":"../x","calls":1}', '{"turn":"a","calls":-4}', '{"turn":"a","calls":1.5}', 'x'.repeat(5000)]) {
      writeFileSync(join(dir, 'member-developer-01.json'), text);
      expect(readCounter(dir, 'developer-01')).toBeUndefined();
      expect(guard(args(), batch('t1', 1), 1)).toBeUndefined();
      expect(readCounter(dir, 'developer-01')).toMatchObject({ turn: 't1', calls: 1 });
    }
    // Extra fields are dropped, numbers stay numbers.
    writeFileSync(join(dir, 'member-developer-01.json'), '{"turn":"a","calls":2,"over":7,"text":"hello","streak":1e30}');
    expect(readCounter(dir, 'developer-01')).toEqual({ turn: 'a', calls: 2, over: 7 });
    // A link in place of the counter is not read through.
    const target = join(dir, 'real.json');
    writeFileSync(target, '{"turn":"a","calls":599}');
    mkdirSync(join(dir, 'x'), { recursive: true });
    symlinkSync(target, join(dir, 'member-lead.json'));
    expect(readCounter(dir, 'lead')).toBeUndefined();
  });

  it('refuses a relative folder and a bad member name, and fails open when the folder is a file', () => {
    expect(guard({ dir: 'turns', member: 'a' }, batch('t', 999), 1)).toBeUndefined();
    for (const member of ['', '../x', 'A', 'a b', 'a'.repeat(70)]) expect(guard(args(member), batch('t', 999), 1)).toBeUndefined();
    const file = join(dir, 'afile');
    writeFileSync(file, 'x');
    expect(guard({ dir: file, member: 'a' }, batch('t', 999), 1)).toEqual(tell('member', 999, 200));
  });

  // Root writes whatever the modes say. Elsewhere a folder without write access stops the temporary file; on Windows a
  // read-only counter stops the rename, which is tried again for a while first.
  it('leaves no temporary file when its counter cannot be replaced', () => {
    mkdirSync(join(dir, 'member-lead.json', 'inside'), { recursive: true });
    expect(writeCounter(dir, 'lead', { turn: 't1', calls: 1 })).toBe(false);
    expect(readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it.skipIf(process.getuid?.() === 0)('still blocks, soon, when it cannot write its counter', () => {
    writeCounter(dir, 'lead', { turn: 't1', calls: 5 });
    chmodSync(join(dir, 'member-lead.json'), 0o400);
    chmodSync(dir, 0o500);
    try {
      const from = performance.now();
      expect(guard(args('lead'), batch('t1'), 1)).toEqual(block('lead', 6));
      expect(performance.now() - from).toBeLessThan(5000);
      expect(readCounter(dir, 'lead')!.calls).toBe(5);
    } finally {
      chmodSync(dir, 0o700);
      chmodSync(join(dir, 'member-lead.json'), 0o600);
    }
  });

  it('a batch with no turn id is not counted and never blocks; the stop does not outlive its turn', () => {
    guard(args(), batch('t1', 6), 1);
    const noTurn = { calls: 50, onlyMessages: false };
    for (let i = 0; i < 3; i++) {
      expect(guard(args(), noTurn, 2)).toBeUndefined();
      expect(guard(args('lead'), noTurn, 2)).toBeUndefined();
    }
    expect(readCounter(dir, 'developer-01')).toMatchObject({ turn: 't1', calls: 6 });
    expect(readCounter(dir, 'lead')).toBeUndefined();
    expect(guard(args(), batch('t2', 1), 3)).toBeUndefined();
  });

  it('a member called limits does not use the limits file as its counter', () => {
    expect(guard(args('limits'), batch('p1', 1), 1)).toBeUndefined();
    expect(JSON.parse(readFileSync(join(dir, LIMITS_FILE), 'utf8'))).toEqual({ warn: 3, stop: 6 });
    expect(readCounter(dir, 'limits')).toMatchObject({ turn: 'p1', calls: 1 });
    expect(guard(args('limits'), batch('p1', 5), 2)).toEqual(tell('member', 6, 6));
  });

  it('three batches in a row count three, whatever the number of tools in each', () => {
    const call = { tool_name: 'Bash', tool_input: {}, tool_use_id: 'x', tool_response: 'r' };
    const text = JSON.stringify({ prompt_id: 'abc-1', tool_calls: [call, call, call, call, call] });
    for (let i = 1; i <= 3; i++) {
      guard(args(), readInput(text) as BatchInput, i);
      expect(readCounter(dir, 'developer-01')).toMatchObject({ turn: 'abc-1', calls: i });
    }
  });

  it('reads the input: the turn, one call to the model per batch and whether all tools are messages', () => {
    const call = (tool_name: string) => ({ tool_name, tool_input: {}, tool_use_id: 'x', tool_response: 'r' });
    expect(readInput(JSON.stringify({ prompt_id: 'abc-1', tool_calls: [call('Bash'), call('SendMessage')] }))).toEqual({ turn: 'abc-1', calls: 1, onlyMessages: false });
    // A parallel batch of five tools is one call to the model.
    expect(readInput(JSON.stringify({ prompt_id: 'abc-1', tool_calls: [1, 2, 3, 4, 5].map(() => call('Bash')) }))).toEqual({ turn: 'abc-1', calls: 1, onlyMessages: false });
    expect(readInput(JSON.stringify({ prompt_id: 'abc-1', tool_calls: [call('SendMessage')] }))).toEqual({ turn: 'abc-1', calls: 1, onlyMessages: true });
    expect(readInput(JSON.stringify({ prompt_id: 'abc-1', agent_id: 'sub-1', tool_calls: [call('Bash')] }))).toEqual({ calls: 1, onlyMessages: false });
    expect(readInput(JSON.stringify({ prompt_id: '../x', tool_calls: [] }))).toEqual({ calls: 1, onlyMessages: false });
    for (const text of ['', 'nope', 'null', '[]']) expect(readInput(text)).toMatchObject({ calls: 1, onlyMessages: false });
  });

  it('speaks English whatever the language of the team (ADR 0016)', () => {
    for (const kind of ['warn', 'member', 'lead', 'paused', 'blocked'] as const) expect(modelCallsText(kind, 7, 6)).not.toMatch(/[ãçõéíóú]/);
  });
});

function rmFile(name: string): void {
  writeFileSync(join(dir, name), '');
  // An empty file is not a limit: it counts as missing.
}
