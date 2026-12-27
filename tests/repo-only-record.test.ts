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
    const transcripts = join(base, 'transcripts');
    mkdirSync(transcripts);
    return { transcripts, env: { XDG_STATE_HOME: join(base, 'state') } };
  };

  it('knows the ids recorded for a folder of transcripts, and no others', () => {
    const { transcripts, env } = setup();
    expect(recordedRepoOnly(transcripts, undefined, env)).toBe(false);
    recordRepoOnly(transcripts, SAVED, env);
    expect(recordedRepoOnly(transcripts, [NEW, SAVED], env)).toBe(true);
    expect(recordedRepoOnly(transcripts, [NEW, '../escape'], env)).toBe(false);
    expect(recordedRepoOnly(transcripts, undefined, env)).toBe(true);
    expect(recordedRepoOnly(join(transcripts, 'other'), [SAVED], env)).toBe(false);
  });

  it('forgets a conversation whose transcript is gone, once it is old enough to have been written', () => {
    const { transcripts, env } = setup();
    recordRepoOnly(transcripts, OLD, env);
    recordRepoOnly(transcripts, SAVED, env);
    writeFileSync(join(transcripts, `${SAVED}.jsonl`), '');
    const [folder] = readdirSync(join(env.XDG_STATE_HOME, 'rein', 'repo-only'));
    const weeksAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    for (const id of [OLD, SAVED]) utimesSync(join(env.XDG_STATE_HOME, 'rein', 'repo-only', folder!, id), weeksAgo, weeksAgo);
    recordRepoOnly(transcripts, NEW, env);
    expect(recordedRepoOnly(transcripts, [OLD], env)).toBe(false);
    expect(recordedRepoOnly(transcripts, [SAVED], env)).toBe(true);
    expect(recordedRepoOnly(transcripts, [NEW], env)).toBe(true);
  });

  it('cannot tell where the record is not a folder, and does not write', () => {
    const { transcripts, env } = setup();
    mkdirSync(join(env.XDG_STATE_HOME, 'rein'), { recursive: true });
    writeFileSync(join(env.XDG_STATE_HOME, 'rein', 'repo-only'), '');
    expect(recordedRepoOnly(transcripts, [SAVED], env)).toBeUndefined();
    expect(recordedRepoOnly(transcripts, undefined, env)).toBeUndefined();
    expect(() => recordRepoOnly(transcripts, SAVED, env)).toThrow();
  });
});
