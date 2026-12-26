/** `rein memory review`, `undo` and `status` (ADR 0026, step 3), and what the script of a `claude` without rein prints. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acceptFacts } from '../../src/memory/accepted.js';
import { runMemory, runMemoryReview, type ReviewPorts } from '../../src/memory/command.js';
import { memoryProject } from '../fakes/memory.js';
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
  const questions: string[] = [];
  const profiles: { name?: string; noEnv?: boolean }[] = [];
  const ports = (yes?: boolean): ReviewPorts => ({
    lock: () => () => {},
    reviewer: async (profile) => {
      profiles.push(profile);
      started++;
      return { reviewer: { program, env: process.env }, close: async () => void closed++ };
    },
    ...(yes === undefined ? {} : { ask: (question: string) => (questions.push(question), yes) }),
  });
  const review = (argv: string[] = [], yes?: boolean) => runMemoryReview(argv, ports(yes), p.root, p.env, NOW);
  const run = (...argv: string[]) => runMemory(argv, p.root, p.env, NOW);
  return { ...p, review, run, questions, profiles, calls: () => [started, closed] };
}

describe('rein memory review', () => {
  it('reviews now, names what it left, and undo takes it back', async () => {
    const r = project([
      { id: 'build', outcome: 'create' },
      { id: 'other', outcome: 'leave', reason: 'ask the team' },
    ]);
    r.put('inbox', 'build', 'npm run build');
    r.put('inbox', 'other', 'something');
    expect(await r.review()).toBe('memory review: 1 fact added, 0 discarded, 1 left for you. Undo: `rein memory undo 2026-12-25`\n- other: ask the team');
    expect(r.calls()).toEqual([1, 1]);
    expect(r.run('status')).toContain('1 candidate in the inbox, 1 left for you.\nReviews: 1; already known: 0; undone: 0.');
    expect(r.run('undo')).toBe('Review 2026-12-25 taken back: 1 file restored.');
    expect(r.has('facts/build.md')).toBe(false);
    expect(r.run('status')).toContain('undone: 1');
    expect(() => r.run('undo')).toThrow('No review to take back');
  });

  it('says that nothing was taken back when every file changed since, and does not count it', async () => {
    const r = project([{ id: 'build', outcome: 'create' }]);
    r.put('inbox', 'build', 'npm run build');
    await r.review();
    r.put('facts', 'build', 'edited by hand');
    expect(r.run('undo')).toBe('Nothing of review 2026-12-25 was taken back. Changed since, so they stay: facts/build.md.');
    expect(r.run('status')).toContain('undone: 0');
  });

  it('starts nothing when there is nothing to send', async () => {
    const r = project([]);
    expect(await r.review(['--auto'])).toMatch(/^No memory review: fewer than 10/);
    expect(await r.review()).toBe('memory review: 0 facts added, 0 discarded, 0 left for you');
    expect(r.calls()).toEqual([0, 0]);
  });

  it('asks before a personal line goes to the model, and by itself asks nothing', async () => {
    const r = project([{ id: 'db', outcome: 'create' }]);
    r.put('inbox', 'db', 'it is at 192.168.1.20', { modified: '2026-12-01T12:00:00.000Z' });
    await r.review(['--auto'], true);
    expect(r.questions).toEqual([]);
    expect(await r.review([], false)).toContain('- db: line');
    expect(r.has('facts/db.md')).toBe(false);
    await r.review([], true);
    expect(r.questions.at(-1)).toMatch(/^db: line \d+ holds a private network address\. Use it anyway\?$/);
    expect(r.has('facts/db.md')).toBe(true);
  });

  it('turns the review by itself off and on', async () => {
    const r = project([]);
    r.put('inbox', 'x', 'y', { modified: '2026-12-01T12:00:00.000Z' });
    expect(await r.review(['--off'])).toBe('The memory review that runs by itself is off in this project.');
    expect(await r.review(['--auto'])).toBe('No memory review: the review by itself is off.');
    expect(await r.review(['--on', '--all-projects'])).toContain('on in every project');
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
