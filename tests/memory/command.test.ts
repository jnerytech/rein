/** `rein memory status` (ADR 0026, step 1). */
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMemory } from '../../src/memory/command.js';
import { noteText, type Note } from '../../src/notes.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const NOW = new Date('2026-12-24T12:00:00Z');

function project() {
  const base = realpathSync(tmpDir('rein-memory-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  sh(cwd, 'init', '--quiet');
  sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'c');
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') };
  const folder = join(cwd, '.rein', 'memory');
  write(join(folder, '.gitignore'), '*\n');
  const add = (name: string, over: Partial<Note> = {}) => write(join(folder, `${name}.md`), noteText({ name, description: name, modified: '2026-12-23T12:00:00.000Z', ...over }, 'text'));
  return { folder, add, status: () => runMemory(['status'], cwd, env, NOW) };
}

describe('rein memory status', () => {
  it('counts the notes with a subject, and says why each to check is', () => {
    const p = project();
    expect(p.status()).toBe(`No note with a subject in ${p.folder}.`);
    p.add('fine', { source: 'the user', type: 'decision' });
    p.add('old', { modified: '2026-01-01T00:00:00.000Z' });
    p.add('wrong', { source: 'the CI file', check: { file: 'ci.yml', text: 'node' } });
    p.add('shop-team-01_developer-01', { modified: '2026-01-01T00:00:00.000Z' });
    expect(p.status().split('\n')).toEqual([
      `3 notes with a subject in ${p.folder}: 2 to check, 2 with no check.`,
      expect.stringMatching(/^- (old|wrong) /),
      expect.stringMatching(/^- (old|wrong) /),
    ]);
    expect(p.status()).toContain('- old (source: written before reviews): older than 90 days');
    expect(p.status()).toContain('- wrong (source: the CI file): its check does not find the text in ci.yml as committed');
  });

  it('takes nothing but status', () => {
    for (const argv of [[], ['review'], ['status', 'x']]) expect(() => runMemory(argv)).toThrow('Usage: rein memory [status]');
  });
});
