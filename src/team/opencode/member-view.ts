/**
 * The isolation of one opencode member, or of the login, ready to run things in (ADR 0021, section 5, item 6): what
 * `isolation.ts` shows of the system, plus the member's folder, the run as far as the member needs it, opencode's own
 * folders, and copies of the user's and the system's settings without logins.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { RefusedError } from '../../errors.js';
import { plain, writeFileAtomic } from '../../fs-util.js';
import { home, reinStateDir } from '../../locations.js';
import { boardPath, runDir, specsPath, stateDir } from '../../run-paths.js';
import type { RunMember, TeamRun } from '../../shared/run-record.js';
import { addedFolders, givesAway, memberView, reinFiles, within, writeMarker, type Shown } from './isolation.js';
import { jailCommand } from './jail.js';
import { removeProjectLogins } from './project-logins.js';
import { gitCopies, SYSTEM_SETTINGS, systemCopies, type SystemSettings } from './settings-copies.js';
import { repositoryShown } from './repository.js';
import { CHANNEL_ENV, CHANNEL_INSIDE, CHANNEL_SOCKET } from './channel.js';
import { textsFor } from './texts.js';
import { gitSettings, NETWORK_INSIDE, type MemberNetwork } from './network.js';

/** How a command is run in the view: from `cwd`, with no terminal when `detached`. */
export type Wrap = (bin: string, args: readonly string[], options: { cwd: string; detached: boolean }) => { file: string; args: string[] };

export interface Isolation {
  /** The environment of everything that runs in the view. */
  env: NodeJS.ProcessEnv;
  wrap: Wrap;
  /** Keeps the view's copy of the run record current, and answers the member, until the function it returns is called. */
  keep(): () => void;
  /** Where the server is, when the view has a network of its own. */
  server?: { port: number; socket: string };
}

export interface IsolationRequest {
  /** The environment of the member, from the guards. */
  env: NodeJS.ProcessEnv;
  /** rein's own environment. */
  seen: NodeJS.ProcessEnv;
  /** The private folder of the project's opencode members (`projectStateDir`). */
  state: string;
  /** opencode's settings folder. */
  settings: string;
  /** The folder the screen and the login start in. */
  screen: string;
  /** The opencode that runs. */
  bin: string;
  /** The member the view is for; none for the login, which sees no project. */
  member?: { run: TeamRun; member: RunMember };
  /** The text of `/proc/mounts`. */
  mounts?: string;
  /** The system's settings files that can hold a login. */
  system?: SystemSettings;
  /** The folder of the member's channel to its supervisor, and what answers there while the member runs. */
  channel?: { folder: string; serve(): () => void };
  /** A network of its own, and what listens at the end of its way out while the member runs. */
  network?: MemberNetwork & { serve(): () => void };
  lang?: string;
}

/**
 * The folders of rein may be reached through links, as dotfiles make them, and no source of a mount may be one. What is
 * under `folder` is shown from where it really is, under both names. Only for a folder above which no member writes: a
 * link below it still refuses the start.
 */
function reached(shown: readonly Shown[], folder: string): Shown[] {
  const real = realpathSync(folder);
  if (real === folder) return [...shown];
  return shown.flatMap((one) => {
    if (!within(one.path, folder)) return [one];
    const path = join(real, relative(folder, one.path));
    return one.dst === undefined ? [{ ...one, path }, { ...one, path, dst: one.path }] : [{ ...one, path }];
  });
}

/** No key to sign with is inside: a member's commits and tags are not signed, whatever a repository says. */
function unsigned(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return gitSettings(env, { 'commit.gpgsign': 'false', 'tag.gpgsign': 'false' });
}

/** The certificates the environment names, where the system's folders do not hold them. */
function certificates(env: NodeJS.ProcessEnv, seen: NodeJS.ProcessEnv): Shown[] {
  return ['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE', 'GIT_SSL_CAINFO'].flatMap((name) => {
    const path = env[name];
    if (!path?.startsWith('/') || !existsSync(path) || within(path, '/etc') || within(path, '/usr') || givesAway(path, seen) !== undefined) return [];
    return [{ path: realpathSync(path), dst: path }];
  });
}

/** The folder of the member, which has to be a worktree of its own. */
function memberFolder(run: TeamRun, member: RunMember, seen: NodeJS.ProcessEnv, lang: string | undefined): { root: string; branch: string } {
  const t = textsFor(lang);
  const worktree = member.worktree;
  const root = worktree && existsSync(worktree.root) ? realpathSync(worktree.root) : undefined;
  if (!worktree || root === undefined || !lstatSync(join(root, '.git'), { throwIfNoEntry: false })?.isFile()) {
    throw new RefusedError(t.needsWorktree(plain(member.name)));
  }
  const user = seen.HOME || home();
  // The record names it, and a member of the run can write the record.
  if (within(realpathSync(user), root) || within(realpathSync(run.cwd), root)) throw new RefusedError(t.needsWorktree(plain(member.name)));
  return { root, branch: worktree.branch };
}

/** What the member sees of the run: the record, as a copy in a `teams` folder of its own, and the folders of the run. */
function runView(run: TeamRun, member: string, request: IsolationRequest, own: string): { shown: Shown[]; keep: () => () => void } {
  const { seen } = request;
  const teams = stateDir(seen);
  const folder = runDir(run.run, seen);
  const mirror = join(own, 'teams');
  rmSync(mirror, { recursive: true, force: true });
  mkdirSync(join(mirror, run.run), { recursive: true, mode: 0o700 });
  const record = join(teams, `${run.run}.json`);
  let last = '';
  const copy = (): void => {
    try {
      const stat = statSync(record);
      const now = `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
      if (now === last) return;
      writeFileAtomic(join(mirror, `${run.run}.json`), readFileSync(record, 'utf8'), 0o600);
      last = now;
    } catch {
      // Being replaced, or gone with the run: the copy stays as it is until the next look.
    }
  };
  copy();

  // With a channel the supervisor writes the member's messages: of the run it sees the record, the board and the specs
  // alone. No mail to read, and none to write in another's name.
  const mail = request.channel ? undefined : join(folder, 'mail');
  const board = boardPath(run, seen);
  const specs = specsPath(run, board);
  const theirs = [specs, ...(mail === undefined ? [] : [mail])];
  for (const path of theirs) mkdirSync(path, { recursive: true, mode: 0o700 });
  // The board's folder is shown to be written only when it is a folder for the board: never one that holds more than that.
  const around = dirname(board);
  const forTheBoard = around !== folder && !existsSync(join(around, '.git')) && !within(run.cwd, around) && givesAway(around, seen) === undefined;
  const theBoard = existsSync(board) ? [board] : [];
  const written = [...theirs, ...(forTheBoard ? [around] : theBoard)];
  return {
    shown: [{ path: mirror, dst: teams }, ...(request.channel ? [] : [{ path: folder }]), ...written.map((path) => ({ path, write: true }))],
    keep: () => {
      const timer = setInterval(copy, 1_000);
      timer.unref();
      return () => clearInterval(timer);
    },
  };
}

/** The mount points that the copy of `teams` has to hold, since inside it cannot be written. */
function mountPoints(shown: readonly Shown[], teams: string, mirror: string, own: string | undefined): void {
  for (const one of shown) {
    const at = one.dst ?? one.path;
    if (at === teams || !within(at, teams) || (own !== undefined && within(at, own))) continue;
    const point = join(mirror, relative(teams, at));
    if (statSync(one.path).isDirectory()) mkdirSync(point, { recursive: true, mode: 0o700 });
    else {
      mkdirSync(dirname(point), { recursive: true, mode: 0o700 });
      writeFileSync(point, '', { flag: 'a', mode: 0o600 });
    }
  }
}

/** Adds to `shown` what a member sees of its run and its folder, and says what keeps that current while it runs. */
function showMember(request: IsolationRequest, member: NonNullable<IsolationRequest['member']>, own: string, shown: Shown[]): () => () => void {
  const { seen, state, lang } = request;
  const { run } = member;
  const folder = memberFolder(run, member.member, seen, lang);
  removeProjectLogins({ folder: folder.root, repository: run.cwd, branch: folder.branch, lang });
  const view = runView(run, member.member.name, request, own);
  let keep = view.keep;
  shown.push({ path: folder.root, write: true }, { path: join(folder.root, '.git') }, ...view.shown);
  if (member.member.worktree!.own) shown.push(...repositoryShown({ state, run: run.run, member: member.member.name, path: folder.root }, lang));
  const { channel } = request;
  if (channel) {
    shown.push({ path: channel.folder, dst: CHANNEL_INSIDE });
    keep = () => {
      const stops = [view.keep(), channel.serve()];
      return () => stops.forEach((stop) => stop());
    };
  }
  return keep;
}

export function isolate(request: IsolationRequest): Isolation {
  const { env, seen, state, member, network } = request;
  const own = join(state, 'isolation', ...(member ? [member.run.run, member.member.name] : ['login']));
  const at = (...parts: string[]): string => join(state, ...parts);
  for (const folder of [join(own, 'root'), at('home')]) mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeMarker(at('marker'));

  const rein = reinFiles();
  const shown: Shown[] = [
    { path: at('bin') },
    { path: at('tools') },
    // The provider's own, of its login and its conversations: no other provider's is in the view.
    { path: env.XDG_DATA_HOME!, write: true },
    { path: dirname(env.OPENCODE_DB!), write: true },
    { path: request.screen },
    { path: request.settings },
    ...rein.folders.map((path) => ({ path })),
    ...certificates(env, seen),
    ...systemCopies(request.system ?? SYSTEM_SETTINGS, seen, realpathSync(own)),
  ];
  // Of Node's own folder, the programs and their libraries: not the rest of what an installation holds.
  const prefix = dirname(dirname(process.execPath));
  const library = join(prefix, 'lib');
  if (basename(dirname(process.execPath)) === 'bin' && existsSync(library) && !within(library, '/usr') && givesAway(library, seen) === undefined) shown.push({ path: realpathSync(library) });

  // The calls to the server are the screen's too; the way out is added for the server alone.
  if (network) shown.push({ path: network.folders.calls, dst: `${NETWORK_INSIDE}/calls`, write: true });
  const keep = member ? showMember(request, member, own, shown) : (): (() => void) => () => {};
  const named = reached(reached(shown, reinStateDir(seen)), request.settings);
  // What is inside a folder that is itself shown needs no point of its own.
  if (member) mountPoints(named, stateDir(seen), join(own, 'teams'), request.channel ? undefined : runDir(member.run.run, seen));

  const view = memberView({
    env,
    seen,
    root: join(own, 'root'),
    keptHome: realpathSync(at('home')),
    marker: at('marker'),
    shown: named,
    copies: gitCopies(seen, own),
    programs: [request.bin, process.execPath],
    links: rein.links,
    added: addedFolders(member?.run.cwd ?? request.screen, seen),
    project: member && realpathSync(member.run.cwd),
    mounts: request.mounts,
  });
  const ids = { uid: process.getuid!(), gid: process.getgid!() };
  const signed = { ...unsigned(view.env), ...(request.channel ? { [CHANNEL_ENV]: CHANNEL_SOCKET } : {}) };
  const inside = network ? network.environment(signed) : signed;
  return {
    env: inside,
    keep: network
      ? () => {
          const stops = [keep(), network.serve()];
          return () => stops.forEach((stop) => stop());
        }
      : keep,
    ...(network ? { server: { port: network.port, socket: network.calls } } : {}),
    wrap: (bin, args, { cwd, detached }) => {
      // The server, which runs the member's commands, is detached and has the way out; the screen has the calls alone.
      const plan = network && detached ? { ...view.plan, entries: [...view.plan.entries, { kind: 'ro' as const, src: network.folders.way, dst: `${NETWORK_INSIDE}/way` }] } : view.plan;
      return jailCommand(plan, {
        cwd: realpathSync(cwd),
        // A link to a folder is not there inside: the program is named by where its folder really is.
        bin: join(realpathSync(dirname(bin)), basename(bin)),
        args,
        path: view.env.PATH!,
        detached,
        ids,
        ...(network ? { network: { forwards: detached ? network.forwards.server : network.forwards.screen, sockets: NETWORK_INSIDE } } : {}),
      });
    },
  };
}
