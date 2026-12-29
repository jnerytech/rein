/**
 * The repository of an isolated member (ADR 0021, section 5, item 6), with the member's side run in the member's own
 * view: what comes over, what goes in, and what is refused.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGENT_STATE_VERSION, agentStatePath } from '../../../src/shared/agent-state.js';
import type { HostSpec } from '../../../src/team/host.js';
import { projectStateDir } from '../../../src/team/opencode/consent.js';
import { memberEnvironment, screenFolder, settingsDir } from '../../../src/team/opencode/guards.js';
import { canIsolate, isolationReasons } from '../../../src/team/opencode/isolation.js';
import { isolate } from '../../../src/team/opencode/member-view.js';
import { sweepRun } from '../../../src/team/sweep.js';
import { copyStart, ensureWorktree, worktreesDir, worktreeSpec } from '../../../src/team/workspace.js';
import { fakePorts } from '../../fakes/ports.js';
import { bring, createOwn, isOwnRepository, LIMITS, removeLocks, repositoryOf, sync, syncedTip, type OwnSpec } from '../../../src/team/opencode/repository.js';
import type { RunMember, TeamRun } from '../../../src/team/registry.js';
import { realGit } from '../../../src/git-port.js';
import { tmpDir } from '../../fakes/tmp.js';

const CAN = canIsolate(isolationReasons());
const RUN = 'shop-team-01';
const BRANCH = `rein/${RUN}/dev-01`;

/** A project under git, and a member of a run with its repository made. */
function setup(name = 'project') {
  const base = realpathSync(tmpDir('rein-repo-'));
  const at = (...parts: string[]): string => join(base, ...parts);
  const project = at(name);
  mkdirSync(at('home'), { recursive: true });
  mkdirSync(project);
  writeFileSync(at('home', '.gitconfig'), '[user]\n\tname = Ana\n\temail = ana@example.invalid\n');
  const seen: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: at('home'), XDG_STATE_HOME: at('home', 'state'), XDG_CONFIG_HOME: at('home', 'config') };
  // Where rein puts a team's folders, which is where the sweep looks for them.
  const folder = join(worktreesDir(RUN, seen), 'dev-01');
  const run_ = (cwd: string, args: string[]) => {
    const done = spawnSync('git', args, { cwd, env: seen, encoding: 'utf8' });
    return { ok: done.status === 0, out: done.stdout.trim(), err: done.stderr.trim() };
  };
  const git = (...args: string[]): string => {
    const done = run_(project, args);
    if (!done.ok) throw new Error(done.err);
    return done.out;
  };
  git('init', '-q', '-b', 'main');
  writeFileSync(join(project, 'file'), 'one\n');
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  git('tag', 'v1');
  git('branch', 'private');

  const state = projectStateDir(project, seen);
  const spec: OwnSpec = { repo: project, path: folder, branch: BRANCH, base: 'main', run: RUN, member: 'dev-01', state };
  const member = { name: 'dev-01', worktree: { root: folder, cwd: folder, branch: BRANCH, own: true } } as RunMember;
  const run = {
    schemaVersion: 7,
    run: RUN,
    team: 'shop',
    cwd: project,
    startedAt: '2026-12-23T00:00:00Z',
    stoppedAt: null,
    lead: { persona: 'lead', session: 'lead' },
    options: { lang: 'en', worktrees: { base: 'main', dir: worktreesDir(RUN, seen) }, workDir: at('home', 'state', 'rein', 'teams', RUN) },
    members: [{ ...member, persona: 'developer', session: 'ses-dev-01', host: { kind: 'tmux', id: 'dev-01' }, addedAt: '2026-12-23T00:00:00Z' }],
  } as unknown as TeamRun;
  mkdirSync(at('home', 'state', 'rein', 'teams', RUN), { recursive: true });
  writeFileSync(at('home', 'state', 'rein', 'teams', `${RUN}.json`), '{}');
  const rein = realGit(seen);
  const make = () => createOwn(spec, rein, seen);

  /** What the member types in its own shell, inside its view. */
  const inside = (script: string) => {
    const env = memberEnvironment({ cwd: project, env: seen, provider: 'fake', folders: [] });
    const view = isolate({ env, seen, state, settings: settingsDir(seen), screen: screenFolder(project, seen), bin: process.execPath, member: { run, member } });
    const command = view.wrap('/bin/sh', ['-c', `set -e\n${script}`], { cwd: folder, detached: true });
    // `unshare --fork` ignores SIGTERM: without SIGKILL the limit does not hold, and vitest cannot stop a blocked call.
    const done = spawnSync(command.file, command.args, { env: view.env, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' });
    if (done.status !== 0) throw new Error(`${done.stdout}${done.stderr}`);
    return done.stdout.trim();
  };
  const commit = (file = 'new', text = 'work') => inside(`echo ${text} > ${file}; git add ${file}; git commit -q -m ${text}; git rev-parse HEAD`);
  const ports = () => {
    const made = fakePorts(undefined, seen);
    made.git = rein;
    made.runs.put(structuredClone(run));
    return made;
  };
  return { base, at, project, folder, seen, git, run_, spec, run, rein, make, inside, commit, ports, branchTip: () => git('rev-parse', BRANCH) };
}

/** Each of these runs git inside the isolation many times: the limit is for a hung test, also on a busy machine. */
const SLOW = 120_000;

describe.skipIf(!CAN)('the repository of an isolated member', () => {
  it('is made off the base, in a folder that git outside does not open', () => {
    const s = setup();
    s.make();
    expect(isOwnRepository(s.spec)).toBe(true);
    expect(s.branchTip()).toBe(s.git('rev-parse', 'main'));
    expect(syncedTip(s.spec)).toBe(s.branchTip());
    // What git says about a folder whose repository is not there changes with its version.
    expect(s.run_(s.folder, ['status']).ok).toBe(false);
    expect(s.inside('git status --porcelain; git rev-parse --abbrev-ref HEAD; git tag; git branch --format="%(refname:short)"; cat file')).toBe(`${BRANCH}\nv1\nmain\n${BRANCH}\none`);
  });

  it('leaves the files the member writes its messages in out of its commits', () => {
    const s = setup();
    s.make();
    expect(s.inside('echo hello > .rein-message-reviewer-01-lead; git status --porcelain')).toBe('');
  });

  it("brings over the member's commits, and nothing when there are none", () => {
    const s = setup();
    s.make();
    expect(sync(s.spec, s.rein, s.seen)).toMatchObject({ ok: true, moved: false });
    const tip = s.commit();
    expect(sync(s.spec, s.rein, s.seen)).toEqual({ ok: true, tip, moved: true });
    expect(s.branchTip()).toBe(tip);
    expect(s.git('show', `${BRANCH}:new`)).toBe('work');
    expect(s.git('for-each-ref', 'refs/rein/')).toBe('');
    s.git('fsck', '--strict');
    // Rewritten by the member: its own branch, so it follows.
    const amended = s.inside('git commit -q --amend -m again; git rev-parse HEAD');
    expect(sync(s.spec, s.rein, s.seen)).toEqual({ ok: true, tip: amended, moved: true });
  });

  it('refuses when the member is on another branch or on none', () => {
    const s = setup();
    s.make();
    s.commit();
    for (const leave of ['git checkout -q -b other', `git checkout -q --detach ${BRANCH}`]) {
      s.inside(leave);
      expect(sync(s.spec, s.rein, s.seen)).toEqual({ ok: false, reason: expect.stringContaining(`not on your branch ${BRANCH}`) });
    }
    expect(s.branchTip()).toBe(s.git('rev-parse', 'main'));
  });

  it('does not move a branch that was moved outside', () => {
    const s = setup();
    s.make();
    s.commit();
    s.git('commit', '-q', '--allow-empty', '-m', 'outside');
    s.git('update-ref', `refs/heads/${BRANCH}`, 'main');
    expect(sync(s.spec, s.rein, s.seen)).toEqual({ ok: false, reason: expect.stringContaining('was moved outside') });
    expect(s.branchTip()).toBe(s.git('rev-parse', 'main'));
  });

  it('refuses what is over a limit, leaving the branch', () => {
    const s = setup();
    s.make();
    s.inside('head -c 3000000 /dev/zero > zeros; head -c 300000 /dev/urandom > noise; git add .; git commit -q -m big');
    // The stream first: what a fetch received once is not sent again.
    expect(sync(s.spec, s.rein, s.seen, 'en', { ...LIMITS, stream: 100_000 })).toEqual({ ok: false, reason: expect.stringContaining('over the size limit') });
    expect(sync(s.spec, s.rein, s.seen, 'en', { ...LIMITS, unpacked: 1024 * 1024 })).toEqual({ ok: false, reason: expect.stringContaining('over 1 MB unpacked') });
    expect(s.branchTip()).toBe(s.git('rev-parse', 'main'));
    expect(s.git('for-each-ref', 'refs/rein/')).toBe('');
  });

  it('keeps what the project has whatever the member replaces or configures', () => {
    const s = setup();
    s.make();
    const first = s.git('rev-parse', 'main');
    s.commit();
    s.inside(`
      git config core.fsmonitor 'touch ${s.at('ran-outside')}'
      git config core.hooksPath ${s.at('hooks')}
      other=$(echo forged | git commit-tree 'HEAD^{tree}')
      git replace ${first} $other
    `);
    expect(sync(s.spec, s.rein, s.seen)).toMatchObject({ ok: true, moved: true });
    expect(s.git('log', '--format=%s', BRANCH)).toBe('work\nfirst');
    expect(s.git('for-each-ref', 'refs/replace/')).toBe('');
    expect(existsSync(s.at('ran-outside'))).toBe(false);
    s.git('fsck', '--strict');
  });

  it('runs nothing that a path of the project names', () => {
    const s = setup('pro$(touch pwned) `x` \'y');
    s.make();
    const tip = s.commit();
    expect(sync(s.spec, s.rein, s.seen)).toEqual({ ok: true, tip, moved: true });
    expect([s.base, s.project, s.folder].some((dir) => existsSync(join(dir, 'pwned')))).toBe(false);
  });

  it('takes in the newer base and the branches of the run, and never its own nor another branch of the project', () => {
    const s = setup();
    s.make();
    s.inside('git commit -q --allow-empty -m mine');
    s.git('commit', '-q', '--allow-empty', '-m', 'newer');
    s.git('branch', `rein/${RUN}/reviewer-01`);
    expect(bring(s.spec, s.rein, s.seen)).toMatchObject({ ok: true });
    expect(s.inside(`git log --format=%s main; git log --format=%s -1 ${BRANCH}; git branch --format="%(refname:short)"`)).toBe(`newer\nfirst\nmine\nmain\n${BRANCH}\nrein/${RUN}/reviewer-01`);
  });

  it('gives the member the remotes without their logins', () => {
    const s = setup();
    s.git('remote', 'add', 'origin', 'https://ana:FALSE-TOKEN@example.invalid/shop.git');
    s.make();
    expect(s.inside('git remote get-url origin')).toBe('https://example.invalid/shop.git');
    expect(readFileSync(join(s.spec.state, 'isolation', RUN, 'dev-01', 'git', 'config'), 'utf8')).not.toContain('FALSE-TOKEN');
  });

  it('takes a remote with more than one address', () => {
    const s = setup();
    s.git('remote', 'add', 'origin', 'https://one.invalid/shop.git');
    s.git('remote', 'set-url', '--add', 'origin', 'https://two.invalid/shop.git');
    s.make();
    expect(s.inside('git remote get-url --all origin')).toBe('https://one.invalid/shop.git\nhttps://two.invalid/shop.git');
  });

  it('acts on nothing that is not the folder rein made: a git worktree marked as one above all', () => {
    const s = setup();
    s.make();
    const worktree = s.at('plain');
    s.git('worktree', 'add', '-q', '-b', 'rein/x/plain', worktree);
    for (const spec of [{ ...s.spec, path: worktree }, { ...s.spec, member: 'other' }, { ...s.spec, path: s.project }]) {
      expect(isOwnRepository(spec)).toBe(false);
      expect(sync(spec, s.rein, s.seen)).toEqual({ ok: false, reason: expect.stringContaining('is not the folder rein made') });
    }
  });

  it('is not made over what is there, nor for a shallow clone, and leaves nothing when a step fails', () => {
    const s = setup();
    mkdirSync(s.folder, { recursive: true });
    expect(s.make).toThrow('is there already');
    expect(s.git('for-each-ref', `refs/heads/${BRANCH}`)).toBe('');

    const shallow = setup();
    writeFileSync(join(shallow.project, '.git', 'shallow'), `${shallow.git('rev-parse', 'main')}\n`);
    expect(shallow.make).toThrow('shallow or partial');

    const failing = setup();
    expect(() => createOwn(failing.spec, failing.rein, failing.seen, 'en', { ...LIMITS, time: 1 })).toThrow();
    expect(existsSync(failing.folder)).toBe(false);
    expect(failing.git('for-each-ref', `refs/heads/${BRANCH}`)).toBe('');
    expect(failing.make).not.toThrow();
  });
}, SLOW);

describe.skipIf(!CAN)('the sweep of a member with a repository of its own', () => {
  /** The member's worktree line of a sweep, with the ports it ran on. */
  function swept(s: ReturnType<typeof setup>, options: Parameters<typeof sweepRun>[2] = {}) {
    const ports = s.ports();
    const [entry] = sweepRun(RUN, ports, options);
    return { entry: entry!, ports };
  }

  it('gives rein team copy nothing to start from in its folder, and says where the work is', () => {
    const s = setup();
    s.make();
    expect(() => copyStart(join(s.folder), s.ports())).toThrow(`holds a member's own repository, which git does not open from outside, so there is no copy of it. What the member committed is on the branch ${s.spec.branch}`);
  });

  it('runs nothing of the folder, a content filter that the project names there included', () => {
    const s = setup();
    s.make();
    const ran = s.at('ran');
    // The project's settings name a script of the folder, which the member can change.
    const script = join(s.folder, 'filter.sh');
    s.git('config', 'filter.mine.clean', script);
    s.git('config', 'filter.mine.smudge', script);
    s.git('config', 'filter.mine.required', 'false');
    mkdirSync(join(s.project, '.git', 'info'), { recursive: true });
    writeFileSync(join(s.project, '.git', 'info', 'attributes'), '* filter=mine\n');
    writeFileSync(script, `#!/bin/sh\ntouch ${ran}\ncat\n`, { mode: 0o755 });
    s.inside('echo "* filter=mine" > .gitattributes; git add filter.sh .gitattributes; git commit -q -m filter; echo more >> file');
    swept(s, { dryRun: true });
    swept(s);
    expect(() => copyStart(s.folder, s.ports())).toThrow('there is no copy of it');
    swept(s, { leaving: true });
    swept(s, { leaving: true, discard: true, confirmed: new Set([s.folder]) });
    expect(existsSync(ran)).toBe(false);
  });

  it('brings the work over and keeps it while it is not merged, then moves the member to the base', () => {
    const s = setup();
    s.make();
    const tip = s.commit();
    expect(swept(s).entry).toMatchObject({ outcome: 'kept', work: '1 commit not in main' });
    expect(s.branchTip()).toBe(tip);

    s.git('merge', '-q', '--squash', BRANCH);
    s.git('commit', '-q', '-m', 'taken in');
    expect(swept(s).entry).toMatchObject({ outcome: 'reset' });
    expect(s.branchTip()).toBe(s.git('rev-parse', 'main'));
    expect(s.inside('git rev-parse HEAD; git status --porcelain; cat new')).toBe(`${s.git('rev-parse', 'main')}\nwork`);
    expect(syncedTip(s.spec)).toBe(s.git('rev-parse', 'main'));
    expect(swept(s).entry).toMatchObject({ outcome: 'unchanged' });
  });

  it('removes a merged one with its repository, and says what ignored files went', () => {
    const s = setup();
    s.make();
    s.inside("echo noise > noise; echo noise >> /rein-git/info/exclude");
    const { entry, ports } = swept(s, { leaving: true });
    expect(entry).toMatchObject({ outcome: 'removed', note: expect.stringContaining('noise') });
    expect([existsSync(s.folder), existsSync(repositoryOf(s.spec))]).toEqual([false, false]);
    expect(s.git('for-each-ref', `refs/heads/${BRANCH}`)).toBe('');
    expect(ports.runs.read(RUN).members[0]!.worktree).toBeDefined();
  });

  it.each([
    ['a file it did not commit', 'echo x > loose', '1 changed file'],
    ['a stash', 'echo x >> file; git stash -q', 'a stash'],
    ['another branch of its own', 'git checkout -q -b other; git commit -q --allow-empty -m side; git checkout -q -', 'commits of its branch other'],
    ['commits on no branch', 'git checkout -q --detach; git commit -q --allow-empty -m loose', 'commits that are not on a branch'],
  ])('keeps one that holds %s, and deletes it only when told to discard', (_what, script, work) => {
    const s = setup();
    s.make();
    s.inside(script);
    const kept = swept(s, { leaving: true }).entry;
    expect(kept.outcome).toBe('kept');
    expect(kept.work).toContain(work);
    expect(existsSync(repositoryOf(s.spec))).toBe(true);
    expect(swept(s, { discard: true }).entry).toMatchObject({ outcome: 'discarded' });
    expect([existsSync(s.folder), existsSync(repositoryOf(s.spec))]).toEqual([false, false]);
  });

  it("says what keeps one in the team's language", () => {
    const s = setup();
    s.make();
    s.inside('echo x >> file; git stash -q');
    const ports = s.ports();
    ports.runs.update(RUN, (run) => {
      run.options.lang = 'pt-BR';
    });
    const [entry] = sweepRun(RUN, ports, { leaving: true });
    expect(entry!.work).toContain('um stash');
  });

  it('keeps one whose work cannot be brought over, and says why', () => {
    const s = setup();
    s.make();
    s.commit();
    s.inside('git checkout -q -b other');
    const { entry } = swept(s, { leaving: true });
    expect(entry).toMatchObject({ outcome: 'kept', note: expect.stringContaining('not on your branch') });
    expect(entry.work).toContain('not brought over');
    expect(s.branchTip()).toBe(s.git('rev-parse', 'main'));
  });

  it('clears the locks git left behind when nothing of the member runs, and keeps a branch that is no commit', () => {
    const s = setup();
    s.make();
    const tip = s.commit();
    const git = repositoryOf(s.spec);
    for (const lock of ['index.lock', 'HEAD.lock', join('refs', 'heads', `${BRANCH}.lock`)]) writeFileSync(join(git, lock), '');
    writeFileSync(join(s.folder, 'yarn.lock'), 'x\n');
    expect(swept(s).entry).toMatchObject({ outcome: 'kept' });
    expect([existsSync(join(git, 'index.lock')), existsSync(join(s.folder, 'yarn.lock'))]).toEqual([false, true]);
    expect(s.branchTip()).toBe(tip);

    writeFileSync(join(git, 'refs', 'heads', BRANCH), 'no hash\n');
    expect(sync(s.spec, s.rein, s.seen)).toMatchObject({ ok: false });
    expect(swept(s, { leaving: true }).entry).toMatchObject({ outcome: 'kept' });
    expect(s.branchTip()).toBe(tip);
  });

  /** The member as one on opencode, with the state file its supervisor `pid` would keep. */
  function asProgram(s: ReturnType<typeof setup>, state: 'busy' | 'idle', pid: number): void {
    Object.assign(s.run.members[0]!, { program: { name: 'opencode', session: 'ses_dev-01' } });
    const path = agentStatePath(join(s.seen.XDG_STATE_HOME!, 'rein', 'teams'), RUN, 'dev-01');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ version: AGENT_STATE_VERSION, run: RUN, member: 'dev-01', at: Date.now(), state, supervisor: { pid } }));
  }

  it('touches nothing of a member on another program that works in its pane', () => {
    const s = setup();
    s.make();
    s.commit();
    expect(sync(s.spec, s.rein, s.seen)).toMatchObject({ ok: true });
    s.git('merge', '-q', '--squash', BRANCH);
    s.git('commit', '-q', '-m', 'taken in');
    asProgram(s, 'busy', process.pid);
    const lock = join(repositoryOf(s.spec), 'index.lock');
    writeFileSync(lock, '');
    const ports = () => {
      const made = s.ports();
      made.host.start('dev-01', {} as HostSpec);
      return made;
    };
    expect(sweepRun(RUN, ports())[0]).toMatchObject({ outcome: 'busy' });
    expect(sweepRun(RUN, ports(), { leaving: true })[0]).toMatchObject({ outcome: 'kept', note: 'its session is still open' });
    expect([existsSync(lock), existsSync(s.folder), existsSync(repositoryOf(s.spec))]).toEqual([true, true, true]);
  });

  it('takes a member whose pane is gone for open while a process of it runs, and closed once none does', async () => {
    const s = setup();
    s.make();
    const left = spawn('sleep', ['600']);
    try {
      asProgram(s, 'idle', left.pid!);
      const lock = join(repositoryOf(s.spec), 'index.lock');
      writeFileSync(lock, '');
      expect(swept(s, { leaving: true }).entry).toMatchObject({ outcome: 'kept', note: 'its session is still open' });
      removeLocks(s.spec, s.seen);
      expect(existsSync(lock)).toBe(true);

      left.kill('SIGKILL');
      await new Promise((resolve) => left.once('exit', resolve));
      expect(swept(s, { leaving: true }).entry).toMatchObject({ outcome: 'removed' });
      expect([existsSync(s.folder), existsSync(repositoryOf(s.spec))]).toEqual([false, false]);
    } finally {
      left.kill('SIGKILL');
    }
  });

  it('changes nothing in a dry run', () => {
    const s = setup();
    s.make();
    s.commit();
    expect(swept(s, { dryRun: true, leaving: true }).entry).toMatchObject({ outcome: 'kept' });
    expect(s.branchTip()).toBe(s.git('rev-parse', 'main'));
  });

  it('leaves alone a git worktree that the record calls one', () => {
    const s = setup();
    s.git('worktree', 'add', '-q', '-b', BRANCH, s.folder);
    writeFileSync(join(s.folder, 'loose'), 'x\n');
    for (const options of [{ leaving: true }, { discard: true }]) {
      expect(swept(s, options).entry).toMatchObject({ outcome: 'kept', refused: true });
      expect(existsSync(join(s.folder, 'loose'))).toBe(true);
    }
  });

  it('makes the folder again from the repository, or both from the branch, and copies through no link', () => {
    const s = setup();
    writeFileSync(join(s.project, '.gitignore'), 'secret/\n');
    writeFileSync(join(s.project, '.worktreeinclude'), 'secret/key\n');
    s.git('add', '.');
    s.git('commit', '-q', '-m', 'ignore');
    mkdirSync(join(s.project, 'secret'));
    writeFileSync(join(s.project, 'secret', 'key'), 'ignored\n');
    s.make();
    expect(readFileSync(join(s.folder, 'secret', 'key'), 'utf8')).toBe('ignored\n');
    s.inside(`git commit -q --allow-empty -m kept`);
    const ports = s.ports();
    const run = ports.runs.read(RUN);
    const again = () => ensureWorktree(run, run.members[0]!, 'again', ports);

    rmSync(s.folder, { recursive: true });
    expect(again()).toBe('created');
    expect(s.inside('git log --format=%s -1; git status --porcelain')).toBe('kept');
    expect(again()).toBe('present');

    // The member's branch may name a link where an ignored file is to be written.
    const outside = s.at('outside');
    mkdirSync(outside);
    s.inside(`rm -rf secret; ln -s ${outside} secret; git add -f secret; git commit -q -m link`);
    rmSync(s.folder, { recursive: true });
    expect(again()).toBe('created');
    expect(existsSync(join(outside, 'key'))).toBe(false);

    // With the repository lost, it is made from what the project has of the branch.
    rmSync(s.folder, { recursive: true });
    rmSync(join(s.spec.state, 'isolation', RUN, 'dev-01'), { recursive: true });
    expect(again()).toBe('created');
    expect(s.inside('git rev-parse HEAD')).toBe(s.branchTip());
    expect(worktreeSpec(run, run.members[0]!, ports)!.own!.exists()).toBe(true);
  });

  it('deletes nothing that a link in the folder names', () => {
    const s = setup();
    s.make();
    mkdirSync(s.at('outside'));
    writeFileSync(s.at('outside', 'mine'), 'x\n');
    symlinkSync(s.at('outside'), join(s.folder, 'link'));
    expect(swept(s, { discard: true }).entry).toMatchObject({ outcome: 'discarded' });
    expect(existsSync(s.at('outside', 'mine'))).toBe(true);
  });
}, SLOW);
