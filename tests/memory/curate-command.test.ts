/** `rein memory curate`, `undo` and `status` (ADR 0026, step 3), and what the script of a `claude` without rein prints. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acceptFacts } from '../../src/memory/accepted.js';
import { runMemory, runMemoryCurate, type CuratePorts } from '../../src/memory/command.js';
import { memoryProject, wordsOf } from '../fakes/memory.js';
import { fakeProgram } from '../fakes/program.js';

const NOW = new Date('2026-12-25T12:00:00Z');

function project(decisions: object[]) {
  const p = memoryProject();
  const program = fakeProgram(
    join(p.base, 'claude'),
    `#!${process.execPath}\nprocess.stdin.resume();\nprocess.stdin.on('end', () => process.stdout.write(${JSON.stringify(JSON.stringify({ structured_output: { decisions } }))}));\n`,
  );
  let started = 0;
  let closed = 0;
  const profiles: { name?: string; noEnv?: boolean }[] = [];
  const ports = (): CuratePorts => ({
    lock: () => () => {},
    reviewer: async (profile) => {
      profiles.push(profile);
      started++;
      return { reviewer: { program, env: process.env }, close: async () => void closed++ };
    },
  });
  const review = async (argv: string[] = []) => wordsOf(await runMemoryCurate(argv, ports(), p.root, p.env, NOW));
  const run = (...argv: string[]) => wordsOf(...runMemory(argv, p.root, p.env, NOW));
  return { ...p, review, run, profiles, calls: () => [started, closed] };
}

describe('rein memory curate', () => {
  it('reviews now, names what it left, and undo takes it back', async () => {
    const r = project([
      { id: 'build', outcome: 'create' },
      { id: 'other', outcome: 'leave', reason: 'ask the team' },
    ]);
    r.put('inbox', 'build', 'npm run build');
    r.put('inbox', 'other', 'something');
    expect((await r.review()).split('\n')).toEqual([
      "rein reviewed the project's memory: 1 fact added.",
      '',
      '    other  The review wrote: ask the team',
      '',
      '  To undo this review:',
      '    rein memory undo 2026-12-25',
      '',
      '  1 fact waits for your decision. To see and answer, in a terminal:',
      '    rein memory',
    ]);
    expect(r.calls()).toEqual([1, 1]);
    expect(r.run('status')).toContain('1 candidate in the inbox, 1 left for you.\n  1 review so far, 0 taken back. 0 candidates said what a fact already said.');
    expect(r.run('undo')).toBe('Review 2026-12-25 is taken back: 1 file is as before it.');
    expect(r.has('facts/build.md')).toBe(false);
    expect(r.run('status')).toContain('1 taken back');
    expect(() => r.run('undo')).toThrow('No review to take back');
  });

  it('says that nothing was taken back when every file changed since, and does not count it', async () => {
    const r = project([{ id: 'build', outcome: 'create' }]);
    r.put('inbox', 'build', 'npm run build');
    await r.review();
    r.put('facts', 'build', 'edited by hand');
    expect(r.run('undo')).toBe('rein: Nothing of review 2026-12-25 was taken back.\n\n  Changed since the review, so they stay as they are: facts/build.md.');
    expect(r.run('status')).toContain('0 taken back');
  });

  it('starts nothing when there is nothing to send', async () => {
    const r = project([]);
    expect(await r.review(['--auto'])).toBe('Nothing was done: fewer than 10 notes wait, and none is older than 14 days.');
    expect((await r.review()).split('\n')).toEqual([
      "rein looked at the project's memory and changed nothing.",
      '',
      '  There was nothing to look at: no note or fact was waiting.',
      // A pipe gets the whole path; a terminal `.rein/memory/`.
      `  This project has no fact yet. Facts and notes go in ${join(r.root, '.rein', 'memory')}/.`,
      '  To add one, ask a session to remember it.',
    ]);
    expect(r.calls()).toEqual([0, 0]);
  });

  it('says what it read when the review changes nothing, and what the memory holds', async () => {
    const r = project([{ id: 'other', outcome: 'leave', reason: 'ask the team' }]);
    r.put('inbox', 'other', 'something');
    const said = await r.review();
    // What was left for the person was worth keeping, so it is not said to be nothing.
    expect(said).toContain('  It read 1 note.\n');
    expect(said).toContain('1 note in the inbox, not yet a fact.');
    expect(said).not.toContain('To add one');
  });

  it('sends no personal line, also when a person starts it', async () => {
    const r = project([{ id: 'db', outcome: 'create' }]);
    r.put('inbox', 'db', 'it is at 192.168.1.20');
    const said = await r.review();
    expect(said).toContain('    db  It holds something personal.');
    // It was there, so it is not said that nothing was.
    expect(said).not.toContain('There was nothing to look at');
    expect([r.has('facts/db.md'), r.calls()]).toEqual([false, [0, 0]]);
  });

  it('turns the review by itself off and on', async () => {
    const r = project([]);
    r.put('inbox', 'x', 'y', { modified: '2026-12-01T12:00:00.000Z' });
    expect(await r.review(['--off'])).toContain('rein does not look after the memory by itself in this project.');
    expect(await r.review(['--auto'])).toBe('Nothing was done: it is off here.');
    expect(await r.review(['--on', '--all-projects'])).toContain('by itself in every project');
  });

  it('is turned on by no session, which would undo what a person turned off', async () => {
    const r = project([]);
    await r.review(['--off']);
    r.env.CLAUDECODE = '1';
    for (const more of [[], ['--all-projects']]) await expect(r.review(['--on', ...more])).rejects.toThrow('Only a person turns this on');
    delete r.env.CLAUDECODE;
    expect(await r.review(['--auto'])).toBe('Nothing was done: it is off here.');
  });

  // What a review that runs by itself is started with: the account of the session that asked.
  it('asks as the profile named, or as the user with --no-env', async () => {
    const r = project([]);
    r.put('inbox', 'x', 'y', { modified: '2026-12-01T12:00:00.000Z' });
    await r.review(['--auto', '--profile', 'work']);
    r.put('inbox', 'z', 'y', { modified: '2026-12-01T12:00:00.000Z' });
    await r.review(['--no-env']);
    expect(r.profiles).toEqual([{ name: 'work' }, { noEnv: true }]);
  });

  it.each([[['--what']], [['--all-projects']], [['--off', '--on']], [['--profile']], [['--profile', '--auto']]])('refuses %j', async (argv) => {
    await expect(project([]).review(argv)).rejects.toThrow('Usage: rein memory');
  });

  it('says which facts wait for a yes, never more than their names', () => {
    const r = project([]);
    r.put('facts', 'build', 'x');
    r.put('facts', 'token', `sk-ant-${'a'.repeat(30)}`);
    expect(r.run('status')).toContain('Not loaded until you accept them: build, token (holds what looks like a key).');
    acceptFacts(r.root, ['build'], r.env);
    expect(r.run('status')).not.toContain('build, ');
  });
});
