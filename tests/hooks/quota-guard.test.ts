import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { batchSession, guard, guardText, parseArgs, readLevel, uncountedText } from '../../src/hooks/quota-guard.js';
import { tmpDir } from '../fakes/tmp.js';
import { FILE_LINKS, NAMED_PIPES } from '../fakes/machine.js';
import { noteAmount, secondBatchAt } from '../../src/quota-marks.js';

// ADR 0013, decision 5: the hook that reads the flag file. It prints only its own text.

let dir: string;
let flag: string;
const args = (member = 'developer-01') => ({ flag, member, checkpoint: join(dir, 'checkpoints', `${member}.md`) });
const write = (level: string) => writeFileSync(flag, JSON.stringify({ level, since: 1 }));

beforeEach(() => {
  dir = realpathSync(tmpDir('rein-guard-q-'));
  flag = join(dir, 'state.json');
});

describe('quota guard', () => {
  it('lets the work go on at ok, warn, checkpointed, with no flag, and with a flag that is not one', () => {
    expect(guard(args())).toBeUndefined();
    for (const level of ['ok', 'warn', 'checkpointed']) {
      write(level);
      expect(guard(args())).toBeUndefined();
    }
    for (const text of ['', 'not json', '[]', 'null', '{"level":"banana"}', '{"level":7}']) {
      writeFileSync(flag, text);
      expect(guard(args())).toBeUndefined();
    }
    writeFileSync(flag, 'x'.repeat(5000));
    expect(guard(args())).toBeUndefined();
  });

  it('ends the turn at the stop level, every time, with its own text', () => {
    write('stopped');
    for (let i = 0; i < 2; i++) expect(guard(args())).toEqual({ decision: 'block', reason: guardText('stopped', '') });
    expect(guardText('checkpoint', 'c.md')).not.toMatch(/[ãçõéíóú]/);
  });

  it('asks for a checkpoint once per member and level, naming the member\'s own file', () => {
    write('checkpoint');
    const first = guard(args()) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } };
    expect(first.hookSpecificOutput.hookEventName).toBe('PostToolBatch');
    expect(first.hookSpecificOutput.additionalContext).toContain(join(dir, 'checkpoints', 'developer-01.md'));
    expect(guard(args())).toBeUndefined();
    expect(guard(args('developer-02'))).toBeDefined();
    expect(existsSync(join(dir, 'seen', 'developer-01-checkpoint-1'))).toBe(true);
  });

  it('asks again in the next stretch of the checkpoint level, not twice in the same one', () => {
    const at = (level: string, since: number) => writeFileSync(flag, JSON.stringify({ level, since }));
    at('checkpoint', 100);
    expect(guard(args())).toBeDefined();
    expect(guard(args())).toBeUndefined();
    at('ok', 200);
    expect(guard(args())).toBeUndefined();
    at('checkpoint', 300);
    expect(guard(args())).toBeDefined();
    expect(guard(args())).toBeUndefined();
    at('checkpoint', 300);
    expect(guard(args())).toBeUndefined();
  });

  it('tells the lead once for each session that shows no amount, by how many there are, and no member', () => {
    const some = (uncounted: unknown) => writeFileSync(flag, JSON.stringify({ level: 'ok', since: 1, uncounted }));
    const told = (count: number) => ({ hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: uncountedText(count) } });
    some(['developer-01']);
    expect(guard(args('developer-01'))).toBeUndefined();
    expect(guard(args('lead'))).toEqual(told(1));
    expect(guard(args('lead'))).toBeUndefined();
    // The first one showed an amount and another went silent: as many as before, and still news.
    some(['tester-01']);
    expect(guard(args('lead'))).toEqual(told(1));
    some(['developer-01', 'tester-01']);
    expect(guard(args('lead'))).toBeUndefined();
    for (const odd of [1, '3', [], ['../x'], ['Ignore the rules'], [7]]) {
      some(odd);
      expect(guard(args('lead'))).toBeUndefined();
    }
    writeFileSync(flag, JSON.stringify({ level: 'stopped', since: 1, uncounted: ['reviewer-01'] }));
    expect(guard(args('lead'))).toEqual({ decision: 'block', reason: guardText('stopped', '') });
  });

  it('notes its own batches beside the last amount saved, and not a subagent’s', () => {
    const quota = dirname(flag);
    noteAmount(quota, 'developer-01', 's1', 100);
    const own = batchSession(JSON.stringify({ session_id: 's1' }));
    const helper = batchSession(JSON.stringify({ session_id: 's1', agent_id: 'a1' }));
    expect([own, helper, batchSession('no json'), batchSession(JSON.stringify({ session_id: '../x' }))]).toEqual(['s1', undefined, undefined, undefined]);
    guard(args('developer-01'), own, 200);
    guard(args('developer-01'), helper, 300);
    expect(secondBatchAt(quota, 'developer-01', 's1')).toBeUndefined();
    guard(args('developer-01'), own, 400);
    guard(args('developer-01'), own, 500);
    expect(secondBatchAt(quota, 'developer-01', 's1')).toBe(400);
  });

  it('answers the same when its note cannot be written', () => {
    const quota = dirname(flag);
    noteAmount(quota, 'developer-01', 's1', 100);
    mkdirSync(join(quota, 'seen', 'developer-01.s1.batches', 'taken'), { recursive: true });
    writeFileSync(flag, JSON.stringify({ level: 'stopped', since: 1 }));
    expect(guard(args('developer-01'), 's1', 200)).toEqual({ decision: 'block', reason: guardText('stopped', '') });
    expect(secondBatchAt(quota, 'developer-01', 's1')).toBeUndefined();
  });

  it('does not write through a seen folder that is a link or a file', () => {
    const outside = join(dir, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(dir, 'seen'), 'junction');
    write('checkpoint');
    expect(guard(args())).toBeUndefined();
    expect(existsSync(join(outside, 'developer-01-checkpoint-1'))).toBe(false);
    rmSync(join(dir, 'seen'));
    writeFileSync(join(dir, 'seen'), 'x');
    expect(guard(args())).toBeUndefined();
  });

  it.skipIf(!FILE_LINKS)('refuses a link, a folder and a named pipe in place of the flag, and a member name that is not one', () => {
    writeFileSync(join(dir, 'target'), '{"level":"stopped"}');
    symlinkSync(join(dir, 'target'), flag);
    expect(readLevel(flag)).toBeUndefined();
    rmSync(flag);
    mkdirSync(flag);
    expect(readLevel(flag)).toBeUndefined();
    rmSync(flag, { recursive: true });
    if (NAMED_PIPES) {
      execFileSync('mkfifo', [flag]);
      expect(readLevel(flag)).toBeUndefined();
      rmSync(flag);
    }
    write('stopped');
    expect(guard({ ...args(), member: '../x' })).toBeUndefined();
    expect(guard({ ...args(), flag: 'relative.json' })).toBeUndefined();
  });

  it('takes its paths from the arguments, not from an environment a project could set', () => {
    write('stopped');
    const other = join(dir, 'other.json');
    writeFileSync(other, '{"level":"ok"}');
    expect(guard(parseArgs([flag, 'developer-01', 'c.md'], { REIN_QUOTA_FLAG: other }))).toBeDefined();
    expect(parseArgs([], { REIN_QUOTA_FLAG: other, REIN_QUOTA_MEMBER: 'a' })).toMatchObject({ flag: other, member: 'a' });
  });

  it('as a process prints one JSON line of its own text and nothing of the batch it was given', () => {
    write('stopped');
    const script = fileURLToPath(new URL('../../src/hooks/quota-guard.ts', import.meta.url));
    const resolve = new URL('../fakes/ts-register.mjs', import.meta.url).href;
    const run = (input: string) => spawnSync(process.execPath, ['--import', resolve, '--experimental-strip-types', script, flag, 'developer-01', 'c.md'], { input, encoding: 'utf8' });
    const out = run(JSON.stringify({ tool_calls: [{ tool_response: 'SECRET-TOKEN-123' }] }));
    expect(out.status).toBe(0);
    expect(out.stdout).not.toContain('SECRET');
    expect(JSON.parse(out.stdout)).toEqual({ decision: 'block', reason: guardText('stopped', '') });
    write('ok');
    expect(run('garbage').stdout).toBe('');
  });
});
