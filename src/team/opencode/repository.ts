/**
 * The repository of its own of an isolated opencode member (ADR 0021, section 5, item 6). It shares nothing with the
 * project's: rein keeps it in its private folder and shows it inside at `/rein-git`, the path the member's folder names,
 * so git run outside in that folder stops there. Whatever git does with what the member wrote runs inside an isolation
 * with no network. The project's branches go in by a bundle (`bring`); the member's branch, and only it, comes over by a
 * fetch whose sending side runs inside (`sync`).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { RefusedError } from '../../errors.js';
import { plain, writeFileAtomic } from '../../fs-util.js';
import { contextRoot, runGit, type GitResult } from '../../locations.js';
import { messageFile } from '../../shared/mail.js';
import { programPath } from '../../program-path.js';
import { SWITCHED_OFF, type Git } from '../../git-port.js';
import { copyIncluded, includedFiles, type Created, type CreateOptions, type Held, type OwnFolder, type ResetResult } from '../../member-folder.js';
import { memberView, writeMarker, type Shown } from './isolation.js';
import { whileNotRunning } from './member-state.js';
import { jailCommand, quoted, type JailedCommand, type JailPlan } from './jail.js';
import { SYSTEM_SETTINGS, systemCopies } from './settings-copies.js';
import { textsFor, type OpencodeTexts } from './texts.js';
import { projectStateDir } from './consent.js';
import type { RunMember, TeamRun } from '../../shared/run-record.js';
import { withoutLogin } from './project-logins.js';

/** Where the repository and what rein gives it are, inside. */
export const GIT_INSIDE = '/rein-git';
const IN_INSIDE = '/rein-in';
const GIT_FILE = `gitdir: ${GIT_INSIDE}\n`;
const BUNDLE = 'refs.bundle';
const HASH = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** Where one isolated member works, and what its repository is made from. */
export interface OwnSpec {
  /** The project's repository. */
  repo: string;
  /** The member's folder. */
  path: string;
  /** `rein/<run>/<member>`. */
  branch: string;
  /** The branch the member's work is integrated into. */
  base: string;
  run: string;
  member: string;
  /** The private folder of the project's opencode members (`projectStateDir` of the project). */
  state: string;
}

export interface Limits {
  /** For each git that runs inside, and for the fetch, in milliseconds. */
  time: number;
  /** The bytes the fetch may receive. */
  stream: number;
  /** The bytes of what it brings, unpacked. */
  unpacked: number;
}

export const LIMITS: Limits = { time: 120_000, stream: 200 * 1024 * 1024, unpacked: 500 * 1024 * 1024 };

type Where = Pick<OwnSpec, 'state' | 'run' | 'member' | 'path'>;

/** rein's folder of this member, which holds the repository. */
const homeOf = (spec: Where): string => join(spec.state, 'isolation', spec.run, spec.member);
export const repositoryOf = (spec: Where): string => join(homeOf(spec), 'git');

/**
 * Whether `spec` is a folder with a repository of its own, as rein made it. A record can be written by a member: nothing
 * here acts on a folder that says otherwise, a git worktree above all.
 */
export function isOwnRepository(spec: Where): boolean {
  return isOwnFolder(spec) && existsSync(join(repositoryOf(spec), 'HEAD'));
}

/** Whether the folder's `.git` is the file rein writes there, which the member cannot change. */
function isOwnFolder(spec: Where): boolean {
  try {
    return readFileSync(join(spec.path, '.git'), 'utf8') === GIT_FILE;
  } catch {
    return false;
  }
}

/** What a member with a repository of its own sees of it: the repository, and what it may take from the project. */
export function repositoryShown(spec: Where, lang?: string): Shown[] {
  if (!isOwnRepository(spec)) throw new RefusedError(textsFor(lang).notOwnFolder(plain(spec.path)));
  return [
    { path: repositoryOf(spec), dst: GIT_INSIDE, write: true },
    { path: join(homeOf(spec), 'in'), dst: IN_INSIDE },
  ];
}

interface Inside {
  /** The repository is written. */
  write?: boolean;
  /** The member's folder is shown too, to be written. */
  folder?: boolean;
}

/** The view of the repository alone, and of the folder when asked: no network, no login, nothing else of rein's. */
function viewOf(spec: OwnSpec, env: NodeJS.ProcessEnv, { write, folder }: Inside): { plan: JailPlan; env: NodeJS.ProcessEnv; git: string } {
  for (const name of ['root', 'scratch', 'git', 'in']) mkdirSync(join(homeOf(spec), name), { recursive: true, mode: 0o700 });
  const home = realpathSync(homeOf(spec));
  writeMarker(join(home, 'marker'));
  const found = programPath('git', env);
  if (found === undefined) throw new RefusedError(textsFor(undefined).gitMissing);
  const git = realpathSync(found);
  const view = memberView({
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
    seen: env,
    root: join(home, 'root'),
    keptHome: join(home, 'scratch'),
    marker: join(home, 'marker'),
    shown: [
      { path: join(home, 'git'), dst: GIT_INSIDE, write },
      { path: join(home, 'in'), dst: IN_INSIDE },
      ...(folder ? [{ path: spec.path, write: true }, { path: join(spec.path, '.git') }] : []),
      ...systemCopies(SYSTEM_SETTINGS, env, home),
    ],
    programs: [git],
    added: [],
    project: spec.repo,
  });
  // The settings of the system and of the user are not the repository's: only its own apply.
  return { plan: view.plan, env: { ...view.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, git };
}

const ids = (): JailedCommand['ids'] => ({ uid: process.getuid!(), gid: process.getgid!() });

/**
 * Runs `script` with `sh` inside, in the member's repository; `values` are `$1` and on. `git` in it runs with the
 * commands a repository's settings can name switched off. What it prints comes from what the member wrote.
 */
function inside(spec: OwnSpec, env: NodeJS.ProcessEnv, limits: Limits, script: string, values: readonly string[], options: Inside = {}): GitResult {
  const view = viewOf(spec, env, options);
  const git = `git() { command ${quoted(view.git)} ${SWITCHED_OFF.map(quoted).join(' ')} "$@"; }`;
  const prepared = ['set -e', git, ...(options.folder ? [`export GIT_DIR=${GIT_INSIDE} GIT_WORK_TREE=${quoted(spec.path)}`, `cd ${quoted(spec.path)}`] : [`export GIT_DIR=${GIT_INSIDE}`]), script].join('\n');
  const command = jailCommand(view.plan, { cwd: '/', bin: '/bin/sh', args: ['-c', prepared, 'rein', ...values], path: view.env.PATH!, detached: true, offline: true, ids: ids() });
  const done = spawnSync(command.file, command.args, { env: view.env, encoding: 'utf8', timeout: limits.time, killSignal: 'SIGKILL', maxBuffer: 1 << 24 });
  return { ok: done.status === 0, status: done.status, out: done.stdout ?? '', err: (done.stderr || done.error?.message || '').trim() };
}

/**
 * What git runs for the fetch's sending side: `git upload-pack` inside, with a limit of time and of bytes. git gives this
 * to a shell, so every part is quoted, and the command to run goes by a file named in the environment.
 */
const UPLOAD = String.raw`
const spec = JSON.parse(require('node:fs').readFileSync(process.env.REIN_UPLOAD, 'utf8'));
const env = process.env.GIT_PROTOCOL ? { ...spec.env, GIT_PROTOCOL: process.env.GIT_PROTOCOL } : spec.env;
const child = require('node:child_process').spawn(spec.file, spec.args, { env, stdio: ['inherit', 'pipe', 'inherit'] });
const stop = (why) => { process.stderr.write(why + '\n'); child.kill('SIGKILL'); process.exit(1); };
setTimeout(() => stop('rein-upload: over the time limit'), spec.time).unref();
let left = spec.limit;
child.stdout.on('data', (chunk) => {
  left -= chunk.length;
  if (left < 0) stop('rein-upload: over the size limit');
  if (!process.stdout.write(chunk)) { child.stdout.pause(); process.stdout.once('drain', () => child.stdout.resume()); }
});
child.on('close', (code) => process.stdout.write('', () => process.exit(code ?? 1)));
`;

/** The `--upload-pack` of a fetch from the member's repository. */
function uploadPack(spec: OwnSpec, env: NodeJS.ProcessEnv, limits: Limits): { command: string; env: NodeJS.ProcessEnv } {
  const view = viewOf(spec, env, {});
  const jail = jailCommand(view.plan, { cwd: '/', bin: view.git, args: [...SWITCHED_OFF, 'upload-pack', GIT_INSIDE], path: view.env.PATH!, detached: true, offline: true, ids: ids() });
  const file = join(homeOf(spec), 'upload.json');
  writeFileAtomic(file, JSON.stringify({ ...jail, env: view.env, time: limits.time, limit: limits.stream }), 0o600);
  return { command: `${quoted(process.execPath)} -e ${quoted(UPLOAD)} --`, env: { ...env, LC_ALL: 'C', REIN_UPLOAD: file } };
}

const lines = (text: string): string[] => text.split('\n').filter(Boolean);
const tipOf = (git: Git, repo: string, ref: string): string | undefined => {
  const found = git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  return found.ok ? found.out.trim() : undefined;
};

/** The hash rein last brought over, or made the branch at: the only value the real branch is moved from. */
const syncedFile = (spec: OwnSpec): string => join(homeOf(spec), 'synced');
export function syncedTip(spec: OwnSpec): string | undefined {
  try {
    const text = readFileSync(syncedFile(spec), 'utf8').trim();
    return HASH.test(text) ? text : undefined;
  } catch {
    return undefined;
  }
}

/** Writes what the member may take from the project: the base, the branches of its run and the tags. */
function bundle(spec: OwnSpec, git: Git): void {
  const dir = join(homeOf(spec), 'in');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${BUNDLE}.new`);
  const run = git(spec.repo, ['for-each-ref', '--format=%(refname)', `refs/heads/rein/${spec.run}/`]);
  const refs = [...new Set([`refs/heads/${spec.base}`, `refs/heads/${spec.branch}`, ...lines(run.out)])].filter((ref) => tipOf(git, spec.repo, ref) !== undefined);
  const made = git(spec.repo, ['bundle', 'create', '-q', file, ...refs, '--tags']);
  if (!made.ok) throw new Error(`git bundle create: ${made.err}`);
  // Whole or not at all: the member reads it while rein writes the next one.
  renameSync(file, join(dir, BUNDLE));
}

/** What of the bundle a fetch inside takes: never the member's own branch, nor the one it has checked out. */
function refspecs(spec: OwnSpec, head: string): string[] {
  const own = `refs/heads/${spec.branch}`;
  return [
    // Not forced: a commit the member made on its copy of the base stays.
    `refs/heads/${spec.base}:refs/heads/${spec.base}`,
    `+refs/heads/rein/${spec.run}/*:refs/heads/rein/${spec.run}/*`,
    '+refs/tags/*:refs/tags/*',
    `^${own}`,
    ...(head && head !== own ? [`^${head}`] : []),
  ];
}

/** Takes into the member's repository what the project has now. */
export function bring(spec: OwnSpec, git: Git, env: NodeJS.ProcessEnv, limits: Limits = LIMITS): GitResult {
  bundle(spec, git);
  const head = inside(spec, env, limits, 'git symbolic-ref -q HEAD || true', []).out.trim();
  return inside(spec, env, limits, `git fetch -q --update-head-ok ${IN_INSIDE}/${BUNDLE} "$@"`, refspecs(spec, head), { write: true });
}

/** The project's refs a member takes in, as they are now: a change means there is something to bring. */
export function incoming(spec: OwnSpec, git: Git): string {
  const refs = git(spec.repo, ['for-each-ref', '--format=%(refname) %(objectname)', `refs/heads/${spec.base}`, `refs/heads/rein/${spec.run}/`, 'refs/tags']);
  return lines(refs.out).filter((line) => !line.startsWith(`refs/heads/${spec.branch} `)).join('\n');
}

/** Where `member` of `run` works, when it has a repository of its own. */
export function ownSpecOf(run: TeamRun, member: RunMember, env: NodeJS.ProcessEnv): OwnSpec | undefined {
  const { worktrees } = run.options;
  if (!worktrees || !member.worktree?.own) return undefined;
  const { root, branch } = member.worktree;
  return { repo: contextRoot(run.cwd), path: root, branch, base: worktrees.base, run: run.run, member: member.name, state: projectStateDir(run.cwd, env) };
}

/** The addresses of the project's remotes, without the logins written in them: a public one can be fetched inside. */
function remotes(spec: OwnSpec, git: Git): [string, string][] {
  const found = git(spec.repo, ['config', '-z', '--get-regexp', String.raw`^remote\..*\.url$`]);
  return found.out.split('\0').flatMap((entry): [string, string][] => {
    const at = entry.indexOf('\n');
    return at < 0 ? [] : [[entry.slice('remote.'.length, at - '.url'.length), withoutLogin(entry.slice(at + 1))]];
  });
}

/** Whether writing `file` under `root` would go through a link, which the files of a branch can hold. */
function throughLink(root: string, file: string): boolean {
  let at = root;
  return file.split('/').some((part) => {
    at = join(at, part);
    return lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink() === true;
  });
}

/** The ignored files of `.worktreeinclude`, copied into the member's folder. */
function copy(spec: OwnSpec, git: Git, skip: boolean): { copied: string[]; skipped: string[] } {
  const files = includedFiles(git, spec.repo);
  if (skip) return { copied: [], skipped: files };
  return { copied: copyIncluded(spec.repo, spec.path, files.filter((file) => !throughLink(spec.path, file))), skipped: [] };
}

/** The folder again, from the repository that stayed when it was deleted. */
function restore(spec: OwnSpec, git: Git, env: NodeJS.ProcessEnv, limits: Limits, skip: boolean): { copied: string[]; skipped: string[] } {
  mkdirSync(spec.path, { recursive: true });
  writeFileSync(join(spec.path, '.git'), GIT_FILE, { flag: 'wx' });
  removeLocks(spec, env, limits);
  const back = inside(spec, env, limits, 'git reset -q --hard', [], { write: true, folder: true });
  if (!back.ok) throw new Error(plain(back.err));
  return copy(spec, git, skip);
}

/** `restore` for a folder this call makes: when it fails, the repository may hold work, so only that folder goes. */
function restoreFolder(spec: OwnSpec, git: Git, env: NodeJS.ProcessEnv, limits: Limits, skipIgnored: boolean): ReturnType<typeof restore> {
  try {
    return restore(spec, git, env, limits, skipIgnored);
  } catch (err) {
    rmSync(spec.path, { recursive: true, force: true });
    throw err;
  }
}

/**
 * Makes the member's folder, its repository and its branch off the base, or, with `existingBranch`, makes them again from
 * what is left. Nothing of this call is left when a step fails. Throws when the folder or a new branch exists, and for a
 * shallow or partial copy of the project, which was not tried.
 */
export function createOwn(
  spec: OwnSpec,
  git: Git,
  env: NodeJS.ProcessEnv,
  lang?: string,
  limits: Limits = LIMITS,
  { existingBranch = false, skipIgnored = false }: Pick<CreateOptions, 'existingBranch' | 'skipIgnored'> = {},
): { copied: string[]; skipped: string[] } {
  const t = textsFor(lang);
  const ref = `refs/heads/${spec.branch}`;
  if (git(spec.repo, ['rev-parse', '--is-shallow-repository']).out.trim() === 'true' || git(spec.repo, ['config', '--get-regexp', String.raw`^remote\..*\.promisor$`]).ok) {
    throw new RefusedError(t.partialProject);
  }
  if (existsSync(spec.path)) throw new RefusedError(t.folderTaken(plain(spec.path)));
  if (existsSync(repositoryOf(spec))) {
    if (!existingBranch) throw new RefusedError(t.folderTaken(plain(repositoryOf(spec))));
    return restoreFolder(spec, git, env, limits, skipIgnored);
  }
  const from = `refs/heads/${existingBranch ? spec.branch : spec.base}`;
  const base = tipOf(git, spec.repo, from);
  if (base === undefined) throw new RefusedError(t.branchUnread(plain(from.slice('refs/heads/'.length)), ''));
  if (!existingBranch) {
    // Only when the branch is not there.
    const branch = git(spec.repo, ['update-ref', ref, base, '']);
    if (!branch.ok) throw new RefusedError(t.branchUnread(plain(spec.branch), plain(branch.err)));
  }
  try {
    mkdirSync(spec.path, { recursive: true });
    writeFileSync(join(spec.path, '.git'), GIT_FILE, { flag: 'wx' });
    bundle(spec, git);
    const anyMessage = `/**/${messageFile('*', '*')}`;
    const made = inside(
      spec,
      env,
      limits,
      [
        `unset GIT_DIR GIT_WORK_TREE`,
        `git init -q --bare ${GIT_INSIDE}`,
        `export GIT_DIR=${GIT_INSIDE} GIT_WORK_TREE=${quoted(spec.path)}`,
        'git config core.bare false',
        'git symbolic-ref HEAD "$1"',
        // The files a member writes its messages in stay out of its commits.
        String.raw`mkdir -p ${GIT_INSIDE}/info && printf '%s\n' ${quoted(anyMessage)} >> ${GIT_INSIDE}/info/exclude`,
        `git fetch -q --update-head-ok ${IN_INSIDE}/${BUNDLE} '+refs/heads/*:refs/heads/*' '+refs/tags/*:refs/tags/*'`,
        'git reset -q --hard',
        'shift',
        // A remote may have more than one address.
        'while [ $# -gt 1 ]; do if git config "remote.$1.url" >/dev/null; then git remote set-url --add -- "$1" "$2"; else git remote add -- "$1" "$2"; fi; shift 2; done',
      ].join('\n'),
      [ref, ...remotes(spec, git).flat()],
      { write: true, folder: true },
    );
    if (!made.ok) throw new Error(plain(made.err));
    const files = copy(spec, git, skipIgnored);
    writeFileAtomic(syncedFile(spec), `${base}\n`, 0o600);
    return files;
  } catch (err) {
    rmSync(spec.path, { recursive: true, force: true });
    rmSync(homeOf(spec), { recursive: true, force: true });
    if (!existingBranch) git(spec.repo, ['update-ref', '-d', ref, base]);
    throw err;
  }
}

export type SyncResult = { ok: true; tip: string; moved: boolean } | { ok: false; reason: string };

/**
 * git's own lock files, which a process killed in the middle leaves and which stop the next git. Only with no process of
 * the member: under its lock, so that none starts meanwhile, and from inside, where no link leads out of its repository.
 */
export function removeLocks(spec: OwnSpec, env: NodeJS.ProcessEnv, limits: Limits = LIMITS): void {
  if (!existsSync(repositoryOf(spec))) return;
  whileNotRunning(spec.run, spec.member, env, () => {
    const done = inside(spec, env, limits, `find ${GIT_INSIDE} -type f -name '*.lock' -delete`, [], { write: true });
    if (!done.ok) throw new Error(plain(done.err));
  });
}

/**
 * Brings the member's branch into the project: a fetch into a name of rein's, then the real branch moves, only if it is
 * still where the last sync left it. Refused, with the reason, when the member is not on its branch, when the fetch does
 * not bring what the member's side says it has, or when it is over a limit.
 */
export function sync(spec: OwnSpec, git: Git, env: NodeJS.ProcessEnv, lang?: string, limits: Limits = LIMITS): SyncResult {
  const t: OpencodeTexts = textsFor(lang);
  const refused = (reason: string): SyncResult => ({ ok: false, reason });
  if (!isOwnRepository(spec)) return refused(t.notOwnFolder(plain(spec.path)));
  const ref = `refs/heads/${spec.branch}`;
  const look = inside(spec, env, limits, 'git symbolic-ref -q HEAD || echo; git rev-parse -q --verify "$1^{commit}" || true', [ref]);
  if (!look.ok) return refused(t.syncFailed(plain(look.err)));
  const [head = '', tip = ''] = look.out.split('\n');
  // Anything else would bring nothing new, and a message would name a commit that nobody has.
  if (head !== ref || !HASH.test(tip)) return refused(t.offBranch(plain(spec.branch)));
  const last = syncedTip(spec);
  const now = tipOf(git, spec.repo, ref);
  // Already there, by a sync that ran beside this one or was ended before it wrote that down.
  if (now === tip) {
    if (last !== tip) writeFileAtomic(syncedFile(spec), `${tip}\n`, 0o600);
    return { ok: true, tip, moved: false };
  }
  if (last === undefined || now !== last) return refused(t.movedOutside(plain(spec.branch)));

  const incoming = `refs/rein/incoming/${spec.run}/${spec.member}`;
  const drop = (): void => {
    git(spec.repo, ['update-ref', '-d', incoming]);
  };
  // Deleted first: git can end well and bring nothing.
  drop();
  try {
    const sender = uploadPack(spec, env, limits);
    const fetched = runGit(
      spec.repo,
      [
        ...['-c', 'fetch.fsckObjects=true', '-c', 'protocol.version=2', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false'],
        ...['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', `--negotiation-tip=${ref}`],
        `--upload-pack=${sender.command}`,
        GIT_INSIDE,
        `+${ref}:${incoming}`,
      ],
      // The one fetch of an isolation: from the member's folder, by no other transport than git's own for a local path.
      { env: { ...sender.env, GIT_ALLOW_PROTOCOL: 'file', GIT_NO_LAZY_FETCH: '1' }, timeout: limits.time, fetch: true },
    );
    if (!fetched.ok) {
      // git says how it ended; why rein ended it, when it did, is above.
      const said = lines(fetched.err);
      const mine = said.filter((line) => line.startsWith('rein-upload:'));
      return refused(t.syncFailed(plain((mine.length ? mine : said.slice(-3)).join(' '))));
    }
    if (tipOf(git, spec.repo, incoming) !== tip) return refused(t.syncFailed(''));
    // What the project did not have: the member's branch may have taken in a newer base.
    const listed = git(spec.repo, ['rev-list', '--objects', '--no-object-names', incoming, '--not', '--branches', '--tags']);
    const sizes = git(spec.repo, ['cat-file', '--batch-check=%(objectsize)'], listed.out);
    if (!listed.ok || !sizes.ok) return refused(t.syncFailed(plain(listed.err || sizes.err)));
    if (lines(sizes.out).reduce((sum, size) => sum + Number(size), 0) > limits.unpacked) return refused(t.syncTooBig(Math.floor(limits.unpacked / (1024 * 1024))));
    const moved = git(spec.repo, ['update-ref', ref, tip, last]);
    if (!moved.ok) return refused(t.movedOutside(plain(spec.branch)));
    writeFileAtomic(syncedFile(spec), `${tip}\n`, 0o600);
    return { ok: true, tip, moved: true };
  } finally {
    drop();
  }
}

/** Whether a ref of the project leads to `commit`, so that it is not lost with the member's repository. */
const hasCommit = (git: Git, repo: string, commit: string): boolean => {
  const found = git(repo, ['for-each-ref', '--count=1', '--format=%(refname)', `--contains=${commit}`, 'refs/heads', 'refs/tags', 'refs/remotes']);
  return found.ok && found.out.trim() !== '';
};

const NOTHING: Held = { changes: [], submodules: [], onBranch: true };

/** What the member's repository and folder hold that the project does not. Everything read inside is data. */
function holds(spec: OwnSpec, git: Git, env: NodeJS.ProcessEnv, limits: Limits): Held {
  if (!existsSync(repositoryOf(spec))) {
    return existsSync(spec.path) ? { ...NOTHING, other: ['its repository is gone, so what its folder holds cannot be told'] } : NOTHING;
  }
  const folder = isOwnFolder(spec);
  const script = [
    'git symbolic-ref -q HEAD || echo',
    'echo ====',
    folder ? 'git status --porcelain --untracked-files=normal --ignore-submodules=dirty --ignored=traditional' : ':',
    'echo ====',
    "git for-each-ref --format='%(objectname) %(refname)' refs/heads/",
    'echo "$(git rev-parse -q --verify HEAD) HEAD"',
    'echo ====',
    'if git rev-parse -q --verify refs/stash >/dev/null; then echo "a stash"; fi',
    `if [ -n "$(ls -A ${GIT_INSIDE}/modules 2>/dev/null)" ]; then echo "commits of submodules"; fi`,
  ].join('\n');
  const looked = inside(spec, env, limits, script, [], { folder });
  if (!looked.ok) return { ...NOTHING, other: [`what its repository holds could not be read: ${plain(looked.err)}`] };
  const sections: string[][] = [[]];
  for (const line of looked.out.split('\n')) {
    if (line === '====') sections.push([]);
    else if (line) sections.at(-1)!.push(line);
  }
  const [head = [], status = [], refs = [], more = []] = sections;
  const own = `refs/heads/${spec.branch}`;
  const other = refs.flatMap((line) => {
    const [commit = '', ref = ''] = line.split(' ');
    if (!HASH.test(commit) || hasCommit(git, spec.repo, commit)) return [];
    if (ref === own) return [`commits of ${spec.branch} that were not brought over`];
    return [ref === 'HEAD' ? 'commits that are not on a branch of the project' : `commits of its branch ${plain(ref.replace(/^refs\/heads\//, ''))}`];
  });
  const copied = includedFiles(git, spec.repo);
  return {
    changes: status.filter((line) => !line.startsWith('!! ')).map(plain),
    submodules: [],
    onBranch: !existsSync(spec.path) || head[0] === own,
    other: [...new Set([...other, ...more.filter((line) => line === 'a stash' || line === 'commits of submodules')])],
    ignored: status
      .filter((line) => line.startsWith('!! '))
      .map((line) => plain(line.slice(3)))
      .filter((name) => !copied.some((file) => file === name || (name.endsWith('/') && file.startsWith(name)))),
  };
}

/** Moves the member's branch, its files and the project's branch from `tip` to `base`. */
function resetOwn(spec: OwnSpec, git: Git, env: NodeJS.ProcessEnv, lang: string | undefined, limits: Limits, tip: string, base: string): ResetResult {
  const failed = (reason: string): ResetResult => ({ ok: false, reason });
  const brought = bring(spec, git, env, limits);
  if (!brought.ok) return failed(`its repository could not take ${spec.base} in: ${plain(brought.err)}`);
  // Only from where the checks left it; `--keep` refuses to overwrite a change made since.
  const moved = inside(
    spec,
    env,
    limits,
    'test "$(git symbolic-ref -q HEAD)" = "$1" && test "$(git rev-parse HEAD)" = "$2" && git reset -q --keep "$3"',
    [`refs/heads/${spec.branch}`, tip, base],
    { write: true, folder: true },
  );
  if (!moved.ok) return failed(`git reset in its repository: ${plain(moved.err) || 'the branch moved'}`);
  const synced = sync(spec, git, env, lang, limits);
  if (!synced.ok) return failed(synced.reason);
  return synced.tip === base ? { ok: true } : failed(`the branch ${spec.branch} is not at ${base} after the reset`);
}

/** The folder of an isolated member, as the worktree functions ask of it. */
export function ownFolder(spec: OwnSpec, env: NodeJS.ProcessEnv, lang?: string, limits: Limits = LIMITS): OwnFolder {
  const exists = (): boolean => existsSync(spec.path) || existsSync(repositoryOf(spec));
  return {
    make(git, options): Created {
      const sub = relative(spec.repo, options.cwd ?? spec.repo);
      const made = createOwn(spec, git, env, lang, limits, options);
      return { cwd: join(spec.path, sub), ...made };
    },
    sync(git, closed) {
      if (!existsSync(repositoryOf(spec))) return undefined;
      if (closed) removeLocks(spec, env, limits);
      const done = sync(spec, git, env, lang, limits);
      return done.ok ? undefined : done.reason;
    },
    holds: (git) => holds(spec, git, env, limits),
    reset: (git, tip, base) => resetOwn(spec, git, env, lang, limits, tip, base),
    delete() {
      if (existsSync(spec.path) && !isOwnFolder(spec)) return textsFor(lang).notOwnFolder(plain(spec.path));
      try {
        // Neither follows a link: what a link in them names stays.
        rmSync(spec.path, { recursive: true, force: true });
        rmSync(homeOf(spec), { recursive: true, force: true });
      } catch (err) {
        return plain((err as Error).message);
      }
      return undefined;
    },
    exists,
    isOurs: () => !existsSync(spec.path) || isOwnFolder(spec),
  };
}
