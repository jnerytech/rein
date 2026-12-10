import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AmbiguousRunError,
  listRuns,
  nextRunId,
  readRun,
  resolveResumableRun,
  resolveRun,
  runsHere,
  sessionNameFor,
  tmuxNameFor,
  writeRun,
  type TeamRun,
} from '../../src/team/registry.js';

function run(id: string, cwd: string, startedAt: string, stoppedAt: string | null = null): TeamRun {
  return {
    run: id,
    team: 'team',
    cwd,
    startedAt,
    coordinator: { persona: 'coordinator', session: sessionNameFor(id, 'coordinator') },
    members: [{ name: 'tester', persona: 'tester', session: sessionNameFor(id, 'tester'), tmux: tmuxNameFor(id, 'tester'), addedAt: startedAt }],
    options: { lang: 'en', permission: 'yolo' },
    stoppedAt,
  };
}

describe('team registry', () => {
  it('names sessions and tmux sessions', () => {
    expect(sessionNameFor('imgx-team-01', 'tester')).toBe('imgx-team-01-tester');
    expect(tmuxNameFor('my.app-team-01', 'tester')).toBe('rein-my-app-team-01-tester');
  });

  it('writes, reads and lists runs newest first', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-state-'));
    writeRun(run('a-team-01', '/a', '2026-01-01T00:00:00Z'), dir);
    writeRun(run('a-team-02', '/a', '2026-02-01T00:00:00Z'), dir);
    expect(readRun('a-team-01', dir).members[0]!.name).toBe('tester');
    expect(listRuns(dir).map((r) => r.run)).toEqual(['a-team-02', 'a-team-01']);
    expect(() => readRun('missing', dir)).toThrow(/No team run "missing"/);
  });

  it('numbers runs per folder and team', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-state-'));
    expect(nextRunId('/repos/imgx', 'team', dir)).toBe('imgx-team-01');
    writeRun(run('imgx-team-01', '/repos/imgx', '2026-01-01T00:00:00Z'), dir);
    expect(nextRunId('/repos/imgx', 'team', dir)).toBe('imgx-team-02');
    expect(nextRunId('/repos/imgx', 'feature', dir)).toBe('imgx-feature-01');
  });

  it('resolves the active run of a folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-state-'));
    writeRun(run('imgx-team-01', '/repos/imgx', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'), dir);
    writeRun(run('imgx-team-02', '/repos/imgx', '2026-02-01T00:00:00Z'), dir);
    writeRun(run('other-team-01', '/repos/other', '2026-02-01T00:00:00Z'), dir);
    const active = (r: TeamRun) => !r.stoppedAt;

    expect(resolveRun(undefined, '/repos/imgx/src', active, dir).run).toBe('imgx-team-02');
    expect(resolveRun('imgx-team-01', '/anywhere', active, dir).run).toBe('imgx-team-01');
    expect(() => resolveRun(undefined, '/repos/none', active, dir)).toThrow(/No running team/);
    expect(resolveRun(undefined, '/repos/imgx', () => false, dir, true).run).toBe('imgx-team-02');

    writeRun(run('imgx-team-03', '/repos/imgx', '2026-03-01T00:00:00Z'), dir);
    let error: unknown;
    try {
      resolveRun(undefined, '/repos/imgx', active, dir);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(AmbiguousRunError);
    expect((error as AmbiguousRunError).runs.map((r) => r.run)).toEqual(['imgx-team-03', 'imgx-team-02']);
  });

  it('resolves the run to resume', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-state-'));
    writeRun(run('imgx-team-01', '/repos/imgx', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'), dir);
    writeRun(run('imgx-team-02', '/repos/imgx', '2026-02-01T00:00:00Z'), dir);
    writeRun(run('imgx-team-03', '/repos/imgx', '2026-03-01T00:00:00Z'), dir);
    writeRun(run('other-team-01', '/repos/other', '2026-02-01T00:00:00Z'), dir);
    const down = new Set(['imgx-team-02']);
    const resumable = (r: TeamRun) => down.has(r.run);

    expect(runsHere('/repos/imgx/src', dir).map((r) => r.run)).toEqual(['imgx-team-03', 'imgx-team-02', 'imgx-team-01']);
    // Only the run with something down, and never the stopped one, without a name.
    expect(resolveResumableRun(undefined, '/repos/imgx', resumable, dir).run).toBe('imgx-team-02');
    // A stopped run is accepted when named.
    expect(resolveResumableRun('imgx-team-01', '/anywhere', resumable, dir).stoppedAt).not.toBeNull();

    down.add('imgx-team-03');
    let error: unknown;
    try {
      resolveResumableRun(undefined, '/repos/imgx', resumable, dir);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(AmbiguousRunError);
    expect((error as Error).message).toMatch(/can be resumed/);
    expect((error as AmbiguousRunError).runs.map((r) => r.run)).toEqual(['imgx-team-03', 'imgx-team-02']);

    expect(() => resolveResumableRun(undefined, '/repos/imgx', () => false, dir)).toThrow(
      'Nothing to resume here. Stopped teams: imgx-team-01 — resume one with rein team resume <run>.',
    );
    expect(() => resolveResumableRun(undefined, '/repos/none', () => true, dir)).toThrow(/^Nothing to resume here\.$/);
  });

  it('resumes the session own team from $REIN_TEAM_RUN, unless it was stopped', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-state-'));
    writeRun(run('imgx-team-01', '/repos/imgx', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'), dir);
    writeRun(run('imgx-team-02', '/repos/imgx', '2026-02-01T00:00:00Z'), dir);
    const all = () => true;

    expect(resolveResumableRun(undefined, '/anywhere', all, dir, 'imgx-team-02').run).toBe('imgx-team-02');
    // Only <run>/--run counts as naming a stopped team; the environment does not.
    expect(() => resolveResumableRun(undefined, '/repos/imgx', all, dir, 'imgx-team-01')).toThrow(
      'Nothing to resume here. Stopped teams: imgx-team-01 — resume one with rein team resume <run>.',
    );
    expect(resolveResumableRun('imgx-team-01', '/repos/imgx', all, dir, 'imgx-team-02').run).toBe('imgx-team-01');
  });
});
