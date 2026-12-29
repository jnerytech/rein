/**
 * The view of one member of a run (ADR 0021, section 5, item 6): its folder, what it sees of the run, and the logins for
 * publishing that the project's files hold.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { askConsent, projectStateDir } from '../../../src/team/opencode/consent.js';
import { RefusedError } from '../../../src/args.js';
import { memberEnvironment, opencodeGuards, screenFolder, settingsDir, unblockedPush, withoutNpmCredentials } from '../../../src/team/opencode/guards.js';
import { textsFor } from '../../../src/team/opencode/texts.js';
import { acceptUnisolated, canIsolate, isolationReasons, type Reason } from '../../../src/team/opencode/isolation.js';
import { isolate, type IsolationRequest } from '../../../src/team/opencode/member-view.js';
import { createOwn } from '../../../src/team/opencode/repository.js';
import { stateDir } from '../../../src/team/registry.js';
import { realGit } from '../../../src/git-port.js';
import { gitCopies } from '../../../src/team/opencode/settings-copies.js';
import { programPath } from '../../../src/program-path.js';
import { givesLogin, removeProjectLogins } from '../../../src/team/opencode/project-logins.js';
import type { RunMember, TeamRun } from '../../../src/team/registry.js';
import { WINDOWS } from '../../fakes/machine.js';
import { tmpDir } from '../../fakes/tmp.js';

const RUN = 'shop-team-01';
/** No test here writes over the member's channel. */
const noTell = async () => ({ line: 'not delivered', isOnItsWay: false });

/** A project under git with the worktree of a member, and the record of its run and of another. */
function setup() {
  const base = realpathSync(tmpDir('rein-member-'));
  const at = (...parts: string[]): string => join(base, ...parts);
  const project = at('project');
  const folder = at('worktree');
  mkdirSync(at('home'), { recursive: true });
  mkdirSync(project);
  writeFileSync(at('home', '.gitconfig'), '[user]\n\tname = Ana\n\temail = ana@example.invalid\n[credential]\n\thelper = store\n[url "https://ana:FALSE-TOKEN@example.invalid/"]\n\tinsteadOf = shop:\n');
  const seen: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: at('home'), XDG_STATE_HOME: at('home', 'state'), XDG_CONFIG_HOME: at('home', 'config') };
  const git = (cwd: string, ...args: string[]) => {
    const done = spawnSync('git', args, { cwd, env: seen, encoding: 'utf8' });
    if (done.status !== 0) throw new Error(done.stderr);
    return done.stdout;
  };
  git(project, 'init', '-q', '-b', 'main');
  writeFileSync(join(project, '.npmrc'), 'registry=https://registry.invalid/\n//registry.invalid/:_authToken=${NPM_TOKEN}\n');
  writeFileSync(join(project, '.gitignore'), 'local/\n');
  git(project, 'add', '.');
  git(project, 'commit', '-q', '-m', 'first');
  git(project, 'worktree', 'add', '-q', '-b', `rein/${RUN}/reviewer-01`, folder);

  const member = { name: 'reviewer-01', worktree: { root: folder, cwd: folder, branch: `rein/${RUN}/reviewer-01` } } as RunMember;
  const run = { run: RUN, cwd: project, options: { workDir: at('home', 'state', 'rein', 'teams', RUN) }, members: [member] } as unknown as TeamRun;
  const teams = at('home', 'state', 'rein', 'teams');
  mkdirSync(join(teams, RUN), { recursive: true });
  mkdirSync(join(teams, 'other-team-01'), { recursive: true });
  writeFileSync(join(teams, `${RUN}.json`), '{"first":true}');
  writeFileSync(join(teams, 'other-team-01.json'), '{"other":true}');
  writeFileSync(join(teams, RUN, 'board.md'), 'BOARD\n');

  const request = (): IsolationRequest => {
    const env = memberEnvironment({ cwd: folder, env: seen, provider: 'fake', folders: [] });
    return { env, seen, state: projectStateDir(folder, seen), settings: settingsDir(seen), screen: screenFolder(folder, seen), bin: process.execPath, member: { run, member } };
  };
  return { base, at, project, folder, seen, git, member, run, teams, request };
}

describe('a proxy whose address holds a login', () => {
  it.each(['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'])('in %s, no member starts, and the message names the variable and not its value', (name) => {
    const s = setup();
    for (const value of ['http://ana:hunter2@proxy.invalid:8080', 'ana:hunter2@proxy.invalid:8080']) {
      let refused: Error | undefined;
      try {
        memberEnvironment({ cwd: s.folder, env: { ...s.seen, [name]: value }, provider: 'fake', folders: [] });
      } catch (err) {
        refused = err as Error;
      }
      expect(refused).toBeInstanceOf(RefusedError);
      expect(refused!.message).toContain(name);
      expect(refused!.message).not.toMatch(/ana:|hunter2|proxy\.invalid/);
    }
  });

  it("leaves npm's proxy out of the member's copy when its login has no scheme to be cut at", () => {
    const text = 'proxy=ana:hunter2@proxy.invalid:8080\nhttps-proxy = "ana:hunter2@proxy.invalid:8080"\nhttp-proxy=http://ana:hunter2@proxy.invalid:8080\nnoproxy=localhost\n';
    expect(withoutNpmCredentials(text)).toBe('http-proxy=http://proxy.invalid:8080\nnoproxy=localhost\n');
  });

  it('passes a proxy without one as it is', () => {
    const s = setup();
    const env = memberEnvironment({ cwd: s.folder, env: { ...s.seen, HTTPS_PROXY: 'http://proxy.invalid:8080' }, provider: 'fake', folders: [] });
    expect(env.HTTPS_PROXY).toBe('http://proxy.invalid:8080');
  });
});

describe('a line that gives a login for publishing', () => {
  it.each([
    '//registry.invalid/:_authToken=abc',
    '_auth=YWJj',
    'registry=https://ana:secret@registry.invalid/',
    'npmAuthToken: "abc"',
    'password = abc',
    'token = "abc"',
  ])('is %s', (line) => expect(givesLogin(line)).toBe(true));

  it.each(['//registry.invalid/:_authToken=${NPM_TOKEN}', 'npmAuthToken: "${NPM_TOKEN}"', 'registry=https://registry.invalid/', 'username = ana', '# password = abc', '; _auth=abc', 'password =', ''])('is not %s', (line) =>
    expect(givesLogin(line)).toBe(false),
  );
});

describe.skipIf(WINDOWS)("the copy of the user's git settings", () => {
  const copied = (settings: string) => {
    const s = setup();
    writeFileSync(s.at('home', '.gitconfig'), settings);
    const [copy] = gitCopies(s.seen, s.at('home'));
    return s.git(s.base, 'config', '--file', copy!.src, '--list').split('\n').filter(Boolean);
  };

  it('leaves out every setting that holds a password, or that rein cannot tell holds none', () => {
    const left = copied(`[http]
\tproxy = ana:FALSE@proxy.invalid:3128
[http "https://example.invalid/"]
\tproxy = FALSE@proxy.invalid
[remote "x"]
\tproxy = ana:FALSE@proxy.invalid
[alias]
\tup = !curl -u ana:FALSE https://example.invalid
\tsh = !deploy FALSE
\tfetch-it = -c http.extraHeader=X:FALSE fetch
[core]
\tsshCommand = sshpass -p FALSE ssh
\teditor = env FALSE=1 vim
[filter "x"]
\tclean = x --key FALSE
\trequired = true
[merge "x"]
\tdriver = x -k FALSE %O %A %B
[url "https://example.invalid/"]
\tinsteadOf = ana:FALSE@old.invalid:
[alias]
\tmail = send-email --smtp-pass FALSE
[filter "lfs"]
\tclean = git-lfs clean --key FALSE -- %f
`);
    expect(left.join('\n')).not.toContain('FALSE');
    expect(left.filter((line) => line.startsWith('filter.x.'))).toEqual([]);
  });

  it('keeps the filter of git-lfs only where its program is there for the member', () => {
    const left = copied('[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n\trequired = true\n');
    const there = programPath('git-lfs', { PATH: '/usr/local/bin:/usr/bin:/bin' }) !== undefined;
    expect(left.filter((line) => line.startsWith('filter.lfs.'))).toHaveLength(there ? 4 : 0);
  });

  it('keeps how git works', () => {
    const kept = [
      'user.name=Ana Silva',
      'user.email=ana@example.invalid',
      'http.proxy=http://proxy.invalid:3128',
      'alias.co=checkout',
      'alias.lg=log --graph --oneline',
      'core.editor=code --wait',
      'core.pager=less -FRX',
      'core.autocrlf=input',
      'core.fsmonitor=true',
      'url.git@github.com:.insteadof=https://github.com/',
      'pull.rebase=true',
    ];
    const s = setup();
    for (const [i, line] of kept.entries()) {
      const at = line.indexOf('=');
      s.git(s.base, 'config', '--file', s.at('home', '.gitconfig'), i === 0 ? '--replace-all' : '--add', line.slice(0, at), line.slice(at + 1));
    }
    const [copy] = gitCopies(s.seen, s.at('home'));
    expect(s.git(s.base, 'config', '--file', copy!.src, '--list').split('\n')).toEqual(expect.arrayContaining(kept));
  });
});

describe.skipIf(WINDOWS)("the project's own files", () => {
  const remove = (s: ReturnType<typeof setup>) => removeProjectLogins({ folder: s.folder, repository: s.project, branch: s.member.worktree!.branch });

  it('keeps what only names a variable, and takes the login out of a file git does not track', () => {
    const s = setup();
    mkdirSync(join(s.folder, 'local', '.cargo'), { recursive: true });
    mkdirSync(join(s.folder, 'local', 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(s.folder, 'local', '.pypirc'), '[pypi]\nusername = ana\npassword = FALSE\n');
    writeFileSync(join(s.folder, 'local', '.cargo', 'credentials.toml'), '[registry]\ntoken = "FALSE"\n');
    writeFileSync(join(s.folder, 'local', 'node_modules', 'pkg', '.npmrc'), '_auth=KEPT\n');
    symlinkSync(join(s.project, '.gitignore'), join(s.folder, 'local', '.npmrc'));
    remove(s);
    expect(readFileSync(join(s.folder, 'local', '.pypirc'), 'utf8')).toBe('[pypi]\nusername = ana\n');
    expect(readFileSync(join(s.folder, 'local', '.cargo', 'credentials.toml'), 'utf8')).toBe('[registry]\n');
    expect(readFileSync(join(s.folder, 'local', 'node_modules', 'pkg', '.npmrc'), 'utf8')).toContain('KEPT');
    expect(readFileSync(join(s.folder, '.npmrc'), 'utf8')).toContain('${NPM_TOKEN}');
  });

  it('refuses a login in a file git tracks, naming the file and the line', () => {
    const s = setup();
    writeFileSync(join(s.folder, '.npmrc'), 'registry=https://registry.invalid/\n_authToken=FALSE\n');
    expect(() => remove(s)).toThrow('.npmrc holds a login for publishing on line 2');
    expect(readFileSync(join(s.folder, '.npmrc'), 'utf8')).toContain('FALSE');
    s.git(s.folder, 'commit', '-qam', 'token');
    writeFileSync(join(s.folder, '.npmrc'), '');
    expect(() => remove(s)).toThrow('on line 2');
  });
});

describe.skipIf(WINDOWS)('the view of a member', () => {
  it.skipIf(process.getuid?.() === 0)('refuses, saying where, when it cannot look for publishing logins', () => {
    const s = setup();
    mkdirSync(join(s.folder, 'closed'), { mode: 0o000 });
    try {
      expect(() => isolate(s.request())).toThrow(`rein cannot read ${join(s.folder, 'closed')}`);
    } finally {
      chmodSync(join(s.folder, 'closed'), 0o700);
    }
  });

  it('names the remotes without their logins to a member with a repository of its own, whose push stays blocked', () => {
    const s = setup();
    s.git(s.project, 'remote', 'add', 'origin', 'https://ana:FALSE-TOKEN@example.invalid/shop.git');
    writeFileSync(s.at('home', '.gitconfig'), '[url "git@example.invalid:"]\n\tpushInsteadOf = https://example.invalid/\n', { flag: 'a' });
    const env = memberEnvironment({ cwd: s.folder, project: s.project, env: s.seen, provider: 'fake', folders: [] });
    expect(JSON.stringify(env)).not.toContain('FALSE-TOKEN');
    expect(readFileSync(env.GIT_CONFIG_GLOBAL!, 'utf8')).not.toContain('FALSE-TOKEN');
    // The member's own repository has the remote so.
    const own = s.at('own-repository');
    s.git(s.base, 'init', '-q', own);
    s.git(own, 'remote', 'add', 'origin', 'https://example.invalid/shop.git');
    expect(unblockedPush(own, env, textsFor('en'))).toBeUndefined();
  });

  it('blocks the push of a remote whatever longer rewrite the user has, where the member sees the project', () => {
    const s = setup();
    s.git(s.project, 'remote', 'add', 'origin', 'https://ana@example.invalid/shop.git');
    writeFileSync(s.at('home', '.gitconfig'), '[url "git@example.invalid:"]\n\tpushInsteadOf = https://ana@example.invalid/\n', { flag: 'a' });
    const env = memberEnvironment({ cwd: s.folder, env: s.seen, provider: 'fake', folders: [] });
    expect(unblockedPush(s.folder, env, textsFor('en'))).toBeUndefined();
  });

  it('needs a worktree of its own', () => {
    const s = setup();
    delete (s.member as { worktree?: unknown }).worktree;
    expect(() => isolate(s.request())).toThrow('needs a team with worktrees');
    s.member.worktree = { root: s.project, cwd: s.project, branch: 'main' };
    expect(() => isolate(s.request())).toThrow('needs a team with worktrees');
  });

  it('keeps a copy of the record as it is now', () => {
    vi.useFakeTimers();
    try {
      const s = setup();
      const stop = isolate(s.request()).keep();
      const copy = join(projectStateDir(s.folder, s.seen), 'isolation', RUN, 'reviewer-01', 'teams', `${RUN}.json`);
      expect(readFileSync(copy, 'utf8')).toBe('{"first":true}');
      writeFileSync(join(s.teams, `${RUN}.json`), '{"first":false,"more":1}');
      vi.advanceTimersByTime(1_100);
      expect(readFileSync(copy, 'utf8')).toBe('{"first":false,"more":1}');
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  const CAN = canIsolate(isolationReasons());

  it.skipIf(!CAN)('shows a member the database of its provider, and that of no other', () => {
    const s = setup();
    const other = memberEnvironment({ cwd: s.folder, env: s.seen, provider: 'paid', folders: [] });
    writeFileSync(other.OPENCODE_DB!, 'FALSE-KEY-OF-PAID');
    writeFileSync(join(other.XDG_DATA_HOME!, 'auth.json'), 'FALSE-KEY-OF-PAID');
    const request = s.request();
    const view = isolate(request);
    writeFileSync(request.env.OPENCODE_DB!, 'own');
    const command = view.wrap('/bin/sh', ['-c', `cat "${request.env.OPENCODE_DB}"; echo; grep -r FALSE-KEY "${projectStateDir(s.folder, s.seen)}" 2>/dev/null || echo none`], { cwd: s.folder, detached: true });
    // `unshare --fork` ignores SIGTERM: without SIGKILL the limit does not hold, and vitest cannot stop a blocked call.
    const done = spawnSync(command.file, command.args, { env: view.env, encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
    expect(done.stdout.split('\n').filter(Boolean)).toEqual(['own', 'none']);
  });

  it.skipIf(!CAN).each([[['home/state', 'home/config']], [['home']]])('works where %j are links, as dotfiles make them', (links) => {
    const s = setup();
    for (const name of links) {
      const real = s.at(`real-${name.replaceAll('/', '-')}`);
      mkdirSync(s.at(name), { recursive: true });
      renameSync(s.at(name), real);
      symlinkSync(real, s.at(name));
    }
    const request = s.request();
    const view = isolate(request);
    const script = `cat ${s.teams}/${RUN}/board.md; test -w "$OPENCODE_DB_FOLDER" && echo db; test -r "$GIT_CONFIG_GLOBAL" && echo git; test -d "$OPENCODE_CONFIG_DIR" && echo settings`;
    for (const cwd of [s.folder, request.screen]) {
      const command = view.wrap('/bin/sh', ['-c', script], { cwd, detached: true });
      const done = spawnSync(command.file, command.args, { env: { ...view.env, OPENCODE_DB_FOLDER: dirname(view.env.OPENCODE_DB!) }, encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
      expect(done.stderr).toBe('');
      expect(done.stdout.split('\n').filter(Boolean)).toEqual(['BOARD', 'db', 'git', 'settings']);
    }
  });

  describe('what the guards give', () => {
    const guards = (s: ReturnType<typeof setup>, reasons: () => Reason[]) => {
      mkdirSync(s.at('bin'));
      writeFileSync(s.at('bin', 'opencode'), '#!/bin/sh\n', { mode: 0o755 });
      const env = { ...s.seen, PATH: `${s.at('bin')}:${process.env.PATH}` };
      return opencodeGuards({ cwd: s.folder, folders: [], provider: 'fake', env, member: { run: s.run, member: s.member }, command: 'rein team add reviewer', reasons, tell: noTell });
    };

    it('refuse to start with less protection than a person accepted', () => {
      expect(() => guards(setup(), () => ['namespaces']).prepare()).toThrow('this Linux does not let a user make namespaces). It could push or publish with them, and reach the services of this machine and of your network, if it tried. Only a person can accept that: run `rein team add reviewer`');
    });

    it('run a member without the isolation where it cannot be had and a person accepted that', () => {
      const s = setup();
      acceptUnisolated({ cwd: s.project, env: s.seen, ask: () => true, command: '' }, ['namespaces']);
      const settings = guards(s, () => ['namespaces']).prepare();
      expect(settings.isolation).toBeUndefined();
      expect(settings.note).toBeUndefined();
    });

    it.skipIf(!CAN)('isolate a member with a repository of its own where the system can, and refuse a worktree there', async () => {
      const s = setup();
      expect(() => guards(s, () => []).prepare()).toThrow('works in a git worktree');
      const folder = s.at('own');
      s.member.worktree = { root: folder, cwd: folder, branch: `rein/${RUN}/dev-01`, own: true };
      s.member.name = 'dev-01';
      s.run.options = { ...s.run.options, worktrees: { base: 'main' } };
      createOwn({ repo: s.project, path: folder, branch: s.member.worktree.branch, base: 'main', run: RUN, member: 'dev-01', state: projectStateDir(s.project, s.seen) }, realGit(s.seen), s.seen);
      const given = opencodeGuards({ cwd: folder, folders: [], provider: 'fake', env: { ...s.seen, PATH: `${s.at('bin')}:${process.env.PATH}` }, member: { run: s.run, member: s.member }, command: '', reasons: () => [], tell: noTell });
      const settings = given.prepare();
      onTestFinished(() => given.release!());
      expect(settings.env).toBe(settings.isolation!.env);
      expect(settings.env.HOME).toBe(join(projectStateDir(s.project, s.seen), 'home'));
      expect(settings.note).toContain('no Docker');
      expect(settings.note).toContain('commit your work on your branch');
      expect(given.check()).toBeUndefined();
      // The server inside is asked of the member's folder, the only one it has; what was allowed is the project's.
      askConsent({ cwd: s.project, provider: 'fake', hosts: ['api.invalid'], env: s.seen, ask: () => true, command: '' });
      const asked: string[] = [];
      const api = {
        call: async (_method: string, path: string) => {
          asked.push(path);
          return { data: [{ id: 'fake', providerID: 'fake', settings: { baseURL: 'https://api.invalid/v1' } }] };
        },
      };
      await expect(given.ready!(api as never)).resolves.toBeUndefined();
      expect(asked.every((path) => path.endsWith(encodeURIComponent(folder)))).toBe(true);
      const inside = (script: string) => {
        const command = settings.isolation!.wrap('/bin/sh', ['-c', script], { cwd: folder, detached: true });
        return spawnSync(command.file, command.args, { env: settings.env, encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' }).stdout;
      };
      expect(inside('git rev-parse --abbrev-ref HEAD; git status --porcelain')).toBe(`rein/${RUN}/dev-01\n`);
      // Every process is under the filter of sockets, the first one too, and no open file of rein's passes to any.
      const held = openSync(s.at('held'), 'w');
      const looked = settings.isolation!.wrap('/bin/sh', ['-c', 'grep -h ^Seccomp: /proc/1/status /proc/self/status; [ -e /proc/self/fd/3 ] || echo closed'], { cwd: folder, detached: true });
      expect(spawnSync(looked.file, looked.args, { env: settings.env, encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe', held] }).stdout).toBe('Seccomp:\t2\nSeccomp:\t2\nclosed\n');
      closeSync(held);
      // It writes through its channel: of the run it sees no mail, its own or another's.
      const mail = join(stateDir(s.seen), RUN, 'mail');
      mkdirSync(join(mail, 'lead'), { recursive: true });
      expect(inside(`test -e ${mail} || echo "$REIN_TEAM_CHANNEL"`)).toBe('/rein-channel/s\n');

      // Newer work of the project goes in before a message is delivered, and the member's commit comes out at a turn's end.
      s.git(s.project, 'commit', '-q', '--allow-empty', '-m', 'newer');
      expect(given.check()).toBeUndefined();
      expect(inside('git log --format=%s -1 main')).toBe('newer\n');
      const tip = inside('git commit -q --allow-empty -m mine && git rev-parse HEAD').trim();
      expect(given.sync!({ out: true })).toBeUndefined();
      expect(s.git(s.project, 'rev-parse', `rein/${RUN}/dev-01`).trim()).toBe(tip);
      inside('git checkout -q -b aside');
      expect(given.sync!({ out: true, closed: true })).toContain('not on your branch');
      // The socket files' folders are made with the view, and go also for a member that never ran in it.
      const sockets = dirname(dirname(settings.isolation!.server!.socket));
      expect(existsSync(sockets)).toBe(true);
      given.release!();
      expect(existsSync(sockets)).toBe(false);
    // It opens the isolation many times: the limit is for a hung test, also on a busy machine.
    }, 120_000);

    it('refuse a member with a repository of its own where the system can no longer isolate', () => {
      const s = setup();
      s.member.worktree!.own = true;
      acceptUnisolated({ cwd: s.project, env: s.seen, ask: () => true, command: '' }, ['namespaces']);
      expect(() => guards(s, () => ['namespaces']).prepare()).toThrow('has a repository of its own');
    });
  });

  it.skipIf(!CAN)('shows the folder and its run: what the member writes there, and nothing of another run or of the project', () => {
    const s = setup();
    // A user who signs what they commit, with no key inside.
    writeFileSync(s.at('home', '.gitconfig'), '[commit]\n\tgpgsign = true\n', { flag: 'a' });
    // Settings that hold a password or a token, under names git itself does not know as logins.
    writeFileSync(s.at('home', '.gitconfig'), '[sendemail]\n\tsmtpPass = FALSE-1\n[github]\n\ttoken = FALSE-2\n[alias]\n\tco = checkout\n\tup = "!curl -H \'Authorization: token FALSE-3\'"\n[http]\n\tcookiefile = /FALSE-4\n', { flag: 'a' });
    mkdirSync(s.at('system'));
    writeFileSync(s.at('system', 'npmrc'), 'registry=https://registry.invalid/\n//registry.invalid/:_authToken=FALSE-TOKEN\n');
    writeFileSync(s.at('system', 'gitconfig'), '[core]\n\tautocrlf = false\n[credential]\n\thelper = store\n[url "https://ana:FALSE@example.invalid/"]\n\tinsteadOf = x:\n');
    const view = isolate({ ...s.request(), system: { npmrc: [s.at('system', 'npmrc'), s.at('system', 'absent')], git: [s.at('system', 'gitconfig')] } });
    const script = `
      cat ${s.teams}/${RUN}.json; echo
      echo ${s.teams}/*
      cat ${s.teams}/${RUN}/board.md
      echo m > ${s.teams}/${RUN}/mail/note && echo mail
      echo s > ${s.teams}/${RUN}/specs/spec && echo specs
      echo x > ${s.teams}/${RUN}.json || echo refused-record
      echo x > ${s.teams}/${RUN}/other || echo refused-run
      echo x > .git || echo refused-git-file
      echo w > made && echo wrote
      [ -e ${s.project} ] || echo no-project
      git config user.name
      git config --global --includes --list | grep -c FALSE
      git config --global --includes alias.co
      grep -c rein-blocked "$GIT_CONFIG_GLOBAL"
      unset GIT_DIR
      git init -q /tmp/own && cd /tmp/own && git config commit.gpgsign true && git config tag.gpgsign true && git commit -q --allow-empty -m x && git tag -m t t1 && echo unsigned
      cat ${s.at('system', 'npmrc')}
      git config --file ${s.at('system', 'gitconfig')} --list
    `;
    const command = view.wrap('/bin/sh', ['-c', script], { cwd: s.folder, detached: true });
    const done = spawnSync(command.file, command.args, { env: { ...view.env, GIT_DIR: '/nonexistent' }, encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
    expect(done.stdout.split('\n').filter(Boolean)).toEqual([
      '{"first":true}',
      `${s.teams}/${RUN} ${s.teams}/${RUN}.json`,
      'BOARD',
      'mail',
      'specs',
      'refused-record',
      'refused-run',
      'refused-git-file',
      'wrote',
      'no-project',
      'Ana',
      '0',
      'checkout',
      '1',
      'unsigned',
      'registry=https://registry.invalid/',
      'core.autocrlf=false',
    ]);
    expect(existsSync(join(s.teams, RUN, 'mail', 'note'))).toBe(true);
    expect(existsSync(join(s.folder, 'made'))).toBe(true);
  });
});
