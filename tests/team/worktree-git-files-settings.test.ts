import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { removeCommand } from '../../src/team/commands.js';
import { runMemberSession } from '../../src/team/launch.js';
import { sweepRun } from '../../src/team/sweep.js';
import { catalog, config, COMMANDS, fixture, type Fixture, MEMBER, quietConsole, theRun, tried } from '../fakes/git-files.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0005, section 9.5: rein runs git in a member's worktree only when it is the one rein made, with
// the commands that git's settings can name switched off, and it does not look into a repository inside it.

quietConsole();

describe("a worktree's own settings file", () => {
  /** The repository lets each worktree have settings of its own, which git reads for that worktree alone. */
  const withOwnSettings = (): Fixture => {
    const f = fixture((repo) => write(join(repo, 'f'), 'f'));
    sh(f.repo, 'config', 'extensions.worktreeConfig', 'true');
    config(join(f.admin, 'config.worktree'), 'filter.z.clean', `touch '${f.marker}';cat`);
    write(join(f.wt, '.gitattributes'), 'f filter=z\n');
    write(join(f.wt, 'f'), 'g');
    return f;
  };

  it.each(COMMANDS)('keeps git out when it has other keys than a sparse checkout writes: %s keeps the worktree', (_name, run) => {
    const f = withOwnSettings();
    tried(() => run(f));
    expect(existsSync(f.marker)).toBe(false);
    expect(existsSync(join(f.wt, 'a.txt'))).toBe(true);
  });

  it('names the key, not its value', () => {
    const f = withOwnSettings();
    const [entry] = sweepRun(f.run, f.ports);
    expect(entry).toMatchObject({ outcome: 'kept', refused: true, note: expect.stringContaining('filter.z.clean') });
    expect(entry!.note).not.toContain('touch');
  });
});

describe('settings that git copied from your checkout', () => {
  /** A team whose user has settings of their own in the checkout, which git copies into each new worktree. */
  const copied = (...settings: [string, string][]): Fixture => {
    const f = fixture((repo) => {
      sh(repo, 'config', 'extensions.worktreeConfig', 'true');
      for (const [key, value] of settings) sh(repo, 'config', '--worktree', '--add', key, value);
    });
    expect(readFileSync(join(f.admin, 'config.worktree'), 'utf8')).toContain('=');
    return f;
  };
  const swept = (f: Fixture) => sweepRun(f.run, f.ports)[0];
  const refused = (key: string) => ({ outcome: 'kept', refused: true, note: expect.stringContaining(key) });

  it('are accepted: the member starts, and its worktree is swept and removed', async () => {
    const f = copied(['user.email', 'work@b.invalid'], ['rein.list', 'one'], ['rein.list', 'two']);
    await runMemberSession(f.run, MEMBER, catalog, undefined, f.ports);
    expect(f.ports.execs).toHaveLength(2); // The lead's own start, then this one.
    expect(swept(f)).toMatchObject({ outcome: 'unchanged' });
    removeCommand(theRun(f), MEMBER, false, f.ports);
    expect(existsSync(f.wt)).toBe(false);
  });

  it.each([
    ['another value', (f: Fixture) => config(join(f.admin, 'config.worktree'), 'user.email', 'other@b.invalid')],
    ['one value more', (f: Fixture) => void sh(f.repo, 'config', '--file', join(f.admin, 'config.worktree'), '--add', 'user.email', 'work@b.invalid')],
    ['a value your checkout has no longer', (f: Fixture) => void sh(f.repo, 'config', '--worktree', 'user.email', 'new@b.invalid')],
  ])('are compared with your checkout as it is now: %s is refused', (_what, change) => {
    const f = copied(['user.email', 'work@b.invalid']);
    change(f);
    expect(swept(f)).toMatchObject(refused('user.email'));
  });

  it('never count for core.worktree, which git does not copy', () => {
    const f = copied(['user.email', 'work@b.invalid']);
    sh(f.repo, 'config', '--worktree', 'core.worktree', f.repo);
    config(join(f.admin, 'config.worktree'), 'core.worktree', f.repo);
    expect(swept(f)).toMatchObject(refused('core.worktree'));
  });

  it('count for an include with a full path, and not for one read from the folder of each file', () => {
    const full = tmpDir('rein-include-');
    write(join(full, 'extra'), '[user]\n\tname = w\n');
    expect(swept(copied(['include.path', join(full, 'extra')]))).toMatchObject({ outcome: 'unchanged' });
    expect(swept(copied(['include.path', 'extra']))).toMatchObject(refused('include.path'));
  });
});

describe('git in a worktree rein made', () => {
  /** A setting of the user's that names a program by a path inside the worktree. */
  const userSetting = (key: string, value: string) => (repo: string) => {
    write(join(repo, '.gitignore'), '.tools/\n');
    sh(repo, 'config', key, value);
  };
  const tool = (f: Fixture, name: string): void => {
    const file = join(f.wt, '.tools', name);
    write(file, `#!/bin/sh\ntouch '${f.marker}'\n`);
    chmodSync(file, 0o755);
  };

  it.each([
    ['core.hooksPath', '.tools', 'post-merge'],
    ['core.fsmonitor', '.tools/monitor', 'monitor'],
  ])('leaves %s out', (key, value, name) => {
    const f = fixture(userSetting(key, value));
    tool(f, name);
    write(join(f.repo, 'b.txt'), 'b');
    sh(f.repo, 'add', 'b.txt');
    sh(f.repo, 'commit', '-q', '-m', 'b');
    expect(sweepRun(f.run, f.ports)[0]).toMatchObject({ outcome: 'reset' });
    expect(existsSync(f.marker)).toBe(false);
  });
});
