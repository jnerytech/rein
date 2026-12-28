/** Which conversations `--repo-only` was used for is kept outside the repository, one file each (ADR 0028). */
import { mkdirSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { recordedRepoOnly, recordRepoOnly } from '../src/repo-only.js';
import { tmpDir } from './fakes/tmp.js';

/** Whether a path through a file is answered as Windows answers it: no such entry, where Linux says it is no folder. */
const windows = vi.hoisted(() => ({ on: false }));
vi.mock('node:fs', async (original) => {
  const fs = await original<Record<string, (...args: unknown[]) => unknown>>();
  const answering =
    (look: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) => {
      try {
        return look(...args);
      } catch (error) {
        if (windows.on && (error as NodeJS.ErrnoException).code === 'ENOTDIR' && (args[1] as { throwIfNoEntry?: boolean })?.throwIfNoEntry === false) return undefined;
        throw error;
      }
    };
  return { ...fs, lstatSync: answering(fs.lstatSync!), statSync: answering(fs.statSync!) };
});

const [OLD, SAVED, NEW] = ['1', '2', '3'].map((n) => `${n.repeat(8)}-1111-4222-8333-944455556666`) as [string, string, string];

describe('the record of the conversations opened with --repo-only', () => {
  const setup = () => {
    const base = tmpDir('rein-record-');
    const claudeDir = join(base, 'claude');
    const transcripts = join(claudeDir, 'projects', 'shop');
    mkdirSync(transcripts, { recursive: true });
    return { claudeDir, transcripts, env: { XDG_STATE_HOME: join(base, 'state') } };
  };

  it('knows the ids recorded for a folder of claude, and no others', () => {
    const { claudeDir, env } = setup();
    expect(recordedRepoOnly(claudeDir, undefined, env)).toBe(false);
    recordRepoOnly(claudeDir, SAVED, env);
    expect(recordedRepoOnly(claudeDir, [NEW, SAVED], env)).toBe(true);
    expect(recordedRepoOnly(claudeDir, [NEW, '../escape'], env)).toBe(false);
    expect(recordedRepoOnly(claudeDir, undefined, env)).toBe(true);
    expect(recordedRepoOnly(join(claudeDir, 'other'), [SAVED], env)).toBe(false);
  });

  it('is one record whether the folder of claude is named through a link or not', () => {
    const { claudeDir, env } = setup();
    const link = join(dirname(claudeDir), 'linked');
    symlinkSync(claudeDir, link, 'junction');
    recordRepoOnly(claudeDir, SAVED, env);
    expect(recordedRepoOnly(link, [SAVED], env)).toBe(true);
    recordRepoOnly(link, NEW, env);
    expect(recordedRepoOnly(claudeDir, [NEW], env)).toBe(true);
  });

  it('forgets a conversation whose transcript is gone, once it is old enough to have been written', () => {
    const { claudeDir, transcripts, env } = setup();
    recordRepoOnly(claudeDir, OLD, env);
    recordRepoOnly(claudeDir, SAVED, env);
    writeFileSync(join(transcripts, `${SAVED}.jsonl`), '');
    const [folder] = readdirSync(join(env.XDG_STATE_HOME, 'rein', 'repo-only'));
    const weeksAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    for (const id of [OLD, SAVED]) utimesSync(join(env.XDG_STATE_HOME, 'rein', 'repo-only', folder!, id), weeksAgo, weeksAgo);
    recordRepoOnly(claudeDir, NEW, env);
    expect(recordedRepoOnly(claudeDir, [OLD], env)).toBe(false);
    expect(recordedRepoOnly(claudeDir, [SAVED], env)).toBe(true);
    expect(recordedRepoOnly(claudeDir, [NEW], env)).toBe(true);
  });

  it('cannot tell where the record is not a folder, and does not write', () => {
    const { claudeDir, env } = setup();
    mkdirSync(join(env.XDG_STATE_HOME, 'rein'), { recursive: true });
    writeFileSync(join(env.XDG_STATE_HOME, 'rein', 'repo-only'), '');
    expect(recordedRepoOnly(claudeDir, [SAVED], env)).toBeUndefined();
    expect(recordedRepoOnly(claudeDir, undefined, env)).toBeUndefined();
    expect(() => recordRepoOnly(claudeDir, SAVED, env)).toThrow();
  });

  // A path through a file, or through a link to nothing, can answer "no such entry": the first on Windows, the second anywhere.
  it.each(['rein', join('rein', 'repo-only')])('cannot tell where something that is no folder stands at %s', (place) => {
    for (const stand of [(path: string) => writeFileSync(path, ''), (path: string) => symlinkSync(join(dirname(path), 'nowhere'), path, 'junction')]) {
      const { claudeDir, env } = setup();
      const path = join(env.XDG_STATE_HOME, place);
      mkdirSync(dirname(path), { recursive: true });
      stand(path);
      expect(recordedRepoOnly(claudeDir, [SAVED], env)).toBeUndefined();
      expect(recordedRepoOnly(claudeDir, undefined, env)).toBeUndefined();
    }
  });

  it.each(['rein', join('rein', 'repo-only')])('cannot tell either where a file at %s is answered as on Windows', (place) => {
    const { claudeDir, env } = setup();
    const path = join(env.XDG_STATE_HOME, place);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '');
    windows.on = true;
    try {
      expect(recordedRepoOnly(claudeDir, [SAVED], env)).toBeUndefined();
      expect(recordedRepoOnly(claudeDir, undefined, env)).toBeUndefined();
    } finally {
      windows.on = false;
    }
  });
});
