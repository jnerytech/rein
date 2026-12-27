/** Which conversations `--repo-only` was used for is kept outside the repository, one file each (ADR 0028). */
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recordedRepoOnly, recordRepoOnly } from '../src/repo-only.js';
import { tmpDir } from './fakes/tmp.js';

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
});
