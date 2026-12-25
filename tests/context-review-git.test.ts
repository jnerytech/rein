import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reviewSession, takeSnapshot, type ReviewIo } from '../src/context-review.js';
import { textsFor } from '../src/menu-texts.js';
import { contextTarget } from '../src/context-command.js';
import { tmpDir } from './fakes/tmp.js';

// The review says what `git status` shows outside the folders it reviews. git names an untracked folder whole, with a
// slash at its end, and that folder may hold a reviewed one.

const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'protocol.file.allow=always', ...args], { encoding: 'utf8' });

/** A committed repository whose configuration names programs: each would add its name to the file `ran`. */
function hostile(): { repo: string; env: NodeJS.ProcessEnv; ran: string; touch(): void } {
  const base = realpathSync(tmpDir('rein-review-hostile-'));
  const repo = join(base, 'shop');
  const inner = join(base, 'inner');
  const ran = join(base, 'ran');
  const mark = (name: string): string => `echo ${name} >> '${ran.replaceAll('\\', '/')}'; cat`;
  for (const folder of [inner, repo]) {
    mkdirSync(folder);
    git(folder, 'init', '--quiet');
    writeFileSync(join(folder, 'plain.txt'), 'plain\n');
    writeFileSync(join(folder, 'equals.md'), 'equals\n');
    git(folder, 'add', '-A');
    git(folder, 'commit', '-qm', 'one');
  }
  git(repo, 'submodule', '--quiet', 'add', inner, 'sub');
  writeFileSync(join(repo, '.gitattributes'), '*.txt filter=plain\n*.md filter=a=b\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'two');
  git(repo, 'config', 'filter.plain.clean', mark('plain'));
  // Required, in a file the configuration includes, under a name `-c` cannot take.
  writeFileSync(join(repo, '.git', 'extra'), `[filter "a=b"]\n\tclean = "${mark('equals')}"\n\trequired = true\n`);
  git(repo, 'config', 'include.path', 'extra');
  // The submodule has a filter of its own, which the repository's configuration does not name.
  git(join(repo, 'sub'), 'config', 'filter.inner.clean', mark('submodule'));
  writeFileSync(join(git(join(repo, 'sub'), 'rev-parse', '--absolute-git-dir').trim(), 'info', 'attributes'), '* filter=inner\n');
  const hook = join(repo, '.git', 'hooks', 'post-index-change');
  writeFileSync(hook, `#!/bin/sh\n${mark('hook')} </dev/null\n`);
  chmodSync(hook, 0o755);
  let at = 0;
  // A time that differs from the index's: git has to read the file to tell whether it changed.
  const touch = (): void => {
    at += 1;
    for (const file of ['plain.txt', 'equals.md', join('sub', 'plain.txt')]) utimesSync(join(repo, file), at, at);
  };
  return { repo, env: { XDG_CONFIG_HOME: join(base, 'config') }, ran, touch };
}

/** Drops the object `name` of `repo`, as a partial clone or a damaged repository lacks one. */
function lose(repo: string, name: string): void {
  const oid = git(repo, 'rev-parse', name).trim();
  rmSync(join(repo, '.git', 'objects', oid.slice(0, 2), oid.slice(2)), { force: true });
}

/** A repository with one committed file, and nothing else. */
function committed(): { repo: string; env: NodeJS.ProcessEnv; base: string } {
  const base = realpathSync(tmpDir('rein-review-one-'));
  const repo = join(base, 'shop');
  mkdirSync(repo);
  git(repo, 'init', '--quiet');
  writeFileSync(join(repo, 'old.txt'), 'one\ntwo\nthree\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'one');
  return { repo, env: { XDG_CONFIG_HOME: join(base, 'config') }, base };
}

async function review(repo: string, env: NodeJS.ProcessEnv, session: () => void): Promise<string[]> {
  const target = contextTarget(repo, 'developer', 'repo', env);
  mkdirSync(join(target.path, '..'), { recursive: true });
  const snapshot = takeSnapshot(repo, [target], env);
  session();
  const said: string[] = [];
  const io: ReviewIo = { interactive: true, out: (line) => said.push(line), confirm: async () => true };
  await reviewSession(snapshot, io, textsFor('en').contextReview);
  return said.filter((line) => /^  (\?\?| M|M |A |D ) /.test(line) || line === textsFor('en').contextReview.gitUnlisted);
}

describe('what else the session touched', () => {
  it('fetches nothing for a partial clone that lacks a file, and still lists its rename', async () => {
    const { repo, env, base } = committed();
    const ran = join(base, 'ran');
    const said = await review(repo, env, () => {
      lose(repo, 'HEAD:old.txt');
      git(repo, 'mv', 'old.txt', 'new.txt');
      writeFileSync(join(repo, 'new.txt'), 'one\ntwo\nfour\n');
      git(repo, 'add', '-A');
      git(repo, 'config', 'core.repositoryformatversion', '1');
      git(repo, 'config', 'extensions.partialClone', 'origin');
      git(repo, 'config', 'remote.origin.promisor', 'true');
      git(repo, 'config', 'remote.origin.url', 'ssh://nowhere.invalid/x');
      git(repo, 'config', 'core.sshCommand', `echo ssh >> '${ran.replaceAll('\\', '/')}'; false`);
    });
    expect(existsSync(ran)).toBe(false);
    expect(said).toEqual(['  A  new.txt', '  D  old.txt']);
  });

  it('says it too when the session leaves a configuration git cannot read', async () => {
    const { repo, env } = committed();
    const said = await review(repo, env, () => {
      writeFileSync(join(repo, 'run.sh'), 'echo\n');
      appendFileSync(join(repo, '.git', 'config'), '[broken\n');
    });
    expect(said).toEqual([textsFor('en').contextReview.gitUnlisted]);
  });

  it('says that it could not list the changes when git status fails', async () => {
    const { repo, env } = committed();
    const said = await review(repo, env, () => {
      writeFileSync(join(repo, 'run.sh'), 'echo\n');
      lose(repo, 'HEAD^{tree}');
    });
    expect(said).toEqual([textsFor('en').contextReview.gitUnlisted]);
  });

  it('runs no program the repository names, before the session or after it, and still lists a real change', async () => {
    const { repo, env, ran, touch } = hostile();
    touch();
    const said = await review(repo, env, () => {
      touch();
      writeFileSync(join(repo, 'equals.md'), 'changed by the session\n');
    });
    expect(existsSync(ran) ? readFileSync(ran, 'utf8') : '').toBe('');
    expect(said).toContain('   M equals.md');
    // Only touched: the same bytes, so nothing to tell.
    expect(said.some((line) => line.includes('plain.txt'))).toBe(false);
  });

  it('is not an untracked folder that holds only what was reviewed', async () => {
    const base = realpathSync(tmpDir('rein-review-git-'));
    const env = { XDG_CONFIG_HOME: join(base, 'config') };
    const repo = join(base, 'shop');
    mkdirSync(repo);
    execFileSync('git', ['-C', repo, 'init', '--quiet']);
    const target = contextTarget(repo, 'developer', 'repo', env);
    mkdirSync(join(target.path, '..'), { recursive: true });
    const snapshot = takeSnapshot(repo, [target], env);
    writeFileSync(target.path, 'mine\n');
    const said: string[] = [];
    const io: ReviewIo = { interactive: true, out: (line) => said.push(line), confirm: async () => true };
    await reviewSession(snapshot, io, textsFor('en').contextReview);
    expect(said.filter((line) => line.startsWith('  ??'))).toEqual([]);
  });
});
