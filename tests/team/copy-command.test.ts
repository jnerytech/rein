/** `rein team copy` as a command (ADR 0023, section 3a): its arguments, its run, and what a session may delete. */
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseTeamArgs } from '../../src/team/args.js';
import { runTeam } from '../../src/team/index.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const RUN = 'shop-team-01';
const OTHER = 'shop-team-02';

describe('parseTeamArgs: copy', () => {
  it('takes --delete with a date and time or --all', () => {
    expect(parseTeamArgs(['copy'], {})).toEqual({ kind: 'copy', delete: false });
    expect(parseTeamArgs(['copy', '--delete', '20261223T170000Z', '--run', RUN], {})).toEqual({ kind: 'copy', delete: true, time: '20261223T170000Z', run: RUN });
    expect(parseTeamArgs(['copy', '--delete', '--all'], {})).toEqual({ kind: 'copy', delete: true, all: true });
    for (const wrong of [['copy', 'x'], ['copy', '--all'], ['copy', '--delete', 'x', '--all'], ['copy', '--delete', 'x', 'y'], ['copy', '--force']]) {
      expect(() => parseTeamArgs(wrong, {})).toThrow(/rein team copy/);
    }
  });
});

describe('rein team copy', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  /** A repository with two teams on record; the command runs in it, in a session of `RUN` when `inSession`. */
  function world(inSession = true) {
    const base = realpathSync(tmpDir('rein-team-copy-'));
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    sh(cwd, 'init', '--quiet');
    write(join(cwd, 'a.txt'), 'a\n');
    sh(cwd, 'add', '-A');
    sh(cwd, 'commit', '--quiet', '-m', 'c');
    write(join(cwd, 'new.txt'), 'new\n');
    const teams = join(base, 'state', 'rein', 'teams');
    mkdirSync(teams, { recursive: true });
    for (const run of [RUN, OTHER]) {
      writeFileSync(
        join(teams, `${run}.json`),
        JSON.stringify({ schemaVersion: 5, run, team: 'team', cwd, startedAt: '2026-12-22T09:00:00.000Z', lead: { persona: 'lead', session: `${run}-lead-01` }, members: [], options: { lang: 'en' }, stoppedAt: '2026-12-22T10:00:00.000Z' }),
      );
    }
    for (const [name, value] of Object.entries({ HOME: base, USERPROFILE: base, XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), REIN_TEAM_RUN: inSession ? RUN : '' })) vi.stubEnv(name, value);
    vi.spyOn(process, 'cwd').mockReturnValue(cwd);
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line));
    const run = async (...args: string[]): Promise<string> => {
      lines.length = 0;
      await runTeam(['copy', ...args], new Map());
      return lines.join('\n');
    };
    const refs = () => sh(cwd, 'for-each-ref', '--format=%(refname)', 'refs/rein').split('\n').filter(Boolean);
    return { cwd, run, refs };
  }

  it('copies under the run of the session, and deletes that run\'s copy', async () => {
    const w = world();
    expect(await w.run()).toMatch(/Copied [\s\S]*refs\/rein\/paused\/shop-team-01\//);
    expect(w.refs()).toHaveLength(1);
    expect(await w.run('--delete')).toContain('Deleted refs/rein/paused/shop-team-01/');
    expect(w.refs()).toEqual([]);
    expect(process.exitCode).toBeUndefined();
  });

  it('lets a session delete the copies of its own run alone', async () => {
    const w = world();
    await w.run('--run', OTHER);
    await expect(w.run('--delete', '--run', OTHER)).rejects.toThrow(/copies of its own team/);
    expect(w.refs()).toHaveLength(1);
  });

  it('lets the user, outside a session, delete those of any run', async () => {
    const w = world(false);
    await w.run('--run', OTHER);
    await w.run('--delete', '--run', OTHER);
    expect(w.refs()).toEqual([]);
  });

  it('exits with a failure when a submodule has no copy', async () => {
    const w = world();
    sh(w.cwd, 'init', '--quiet', 'lib');
    sh(join(w.cwd, 'lib'), 'commit', '--quiet', '--allow-empty', '-m', 's');
    sh(w.cwd, 'add', 'lib');
    rmSync(join(w.cwd, 'lib', '.git'), { recursive: true });
    write(join(w.cwd, 'lib', '.git'), 'gitdir: ../nowhere\n');
    expect(await w.run()).toContain('NOT copied: ');
    expect(process.exitCode).toBe(1);
  });

  it('exits with a failure when it deletes nothing of the copies there are', async () => {
    const w = world();
    await w.run();
    expect(await w.run('--delete', '20200101T000000Z')).toContain('Nothing was deleted');
    expect(process.exitCode).toBe(1);
  });
});
