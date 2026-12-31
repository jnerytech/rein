import { recordedTexts, recordedLang } from '../menu-language.js';
import { existsSync, lstatSync, mkdirSync, rmdirSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { RefusedError } from '../errors.js';
import { isBelow, isUnder } from '../file-place.js';
import { plain } from '../fs-util.js';
import { checkoutRoot, contextRoot, physical, realRoot, sameFolder, onDiskName } from '../locations.js';
import { textsFor, type MenuTexts } from '../menu-texts.js';
import { attention } from '../message.js';
import { personaWorkspace, type PersonaCatalog, type Workspace } from '../personas.js';
import { defaultRunFolder, worktreesChoice } from '../project-worktrees.js';
import { ignoreWorktrees } from '../storage.js';
import { chosenRunFolder, type WorktreesChoice, allProjectsChoice } from '../worktrees-choice.js';
import { diskOf, isMounted, isWindowsDrive, judgePlace, machineOf, makeOwnFolder, repoPlace, repoPlaceRefusal } from '../place-rules.js';
import type { TeamPorts } from './ports.js';
import { stateDir, type MemberWorktree, type RunMember, type TeamRun } from './registry.js';
import type { Git } from '../git-port.js';
import { ownFolder, ownSpecOf } from './opencode/repository.js';
import { textsFor as opencodeTextsFor } from './opencode/texts.js';
import { create, gitRefusal, inWorktree, isListed, listedWorktrees, lockOnDisk, realFolder, remove, type WorktreeSpec } from './worktree.js';

/**
 * Where each team member works (ADR 0005, step 3): the main checkout, or a git worktree of its own
 * in the run's worktrees folder (section 9), under the state folder. This is the glue between a run and
 * `worktree.ts`: which members get a worktree, where it lives, and how it is made again when it is gone.
 */

/** Where a persona works in a team (its frontmatter `workspace:`); a member of an unknown persona gets a worktree. */
export type WorkspaceOf = (persona: string, lang: string) => Workspace;

export const ALL_WORKTREES: WorkspaceOf = () => 'worktree';

export function catalogWorkspace(catalog: PersonaCatalog): WorkspaceOf {
  return (persona, lang) => {
    const entry = catalog.get(persona);
    return entry ? personaWorkspace(entry, lang).workspace : 'worktree';
  };
}

/** Why a team shares one folder, as before worktrees. */
export type NoWorktrees = 'off' | 'not-git' | 'bare' | 'detached' | 'unborn' | 'linked';

/** What a team's worktrees are based on, or why it has none. */
export type WorktreeBase = { base: string; repo: string } | { reason: NoWorktrees };

/** Where the worktrees of a record without `dir` are, from before the place could be chosen: `<stateDir>/worktrees/<run>`. */
export function worktreesDir(run: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDir(env), 'worktrees', run);
}

/**
 * The folder holding the worktrees of `run`: the one its record names (ADR 0005, section 9.3), else, for a
 * run from before the record named it, the one under the state folder, with its links resolved. A member can
 * write the record, so a folder that rein would not have recorded for this run is refused, not replaced.
 */
export function runWorktreesDir(run: TeamRun, env: NodeJS.ProcessEnv = process.env): string {
  const dir: unknown = run.options.worktrees?.dir;
  if (dir === undefined) return physical(worktreesDir(run.run, env));
  if (typeof dir === 'string' && isAbsolute(dir) && resolve(dir) === dir && basename(dir) === run.run) return dir;
  throw new WorktreeError(recordedTexts(run.options).place.badFolder(plain(typeof dir === 'string' ? dir : JSON.stringify(dir))));
}

/** The branch of a member, for its whole life in the run. */
export function branchFor(run: string, member: string): string {
  return `rein/${run}/${member}`;
}

/**
 * The branch a team's worktrees start from: the one checked out in `cwd` now. Worktrees are on in any
 * git repository unless the team turned them off (`enabled` false); a bare repository, a detached
 * `HEAD` and a repository without a commit have no branch to integrate into. A folder that is itself a linked worktree of the user's
 * (`git worktree add ../wt`) is not under the main checkout, so its team shares it.
 */
export function worktreeBase(cwd: string, enabled: boolean, git: Git): WorktreeBase {
  if (!enabled) return { reason: 'off' };
  const inside = git(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok) return { reason: git(cwd, ['rev-parse', '--is-bare-repository']).out.trim() === 'true' ? 'bare' : 'not-git' };
  if (inside.out.trim() !== 'true') return { reason: 'bare' };
  // The full name: `--short` writes `heads/main` when a tag is called `main` too.
  const branch = git(cwd, ['symbolic-ref', '--quiet', 'HEAD']).out.trim().replace(/^refs\/heads\//, '');
  if (!branch) return { reason: 'detached' };
  // A repository without a commit has no branch to start a worktree from.
  if (!git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).ok) return { reason: 'unborn' };
  const repo = contextRoot(cwd);
  if (!sameFolder(checkoutRoot(cwd), repo)) return { reason: 'linked' };
  return { base: branch, repo };
}

/** Whether a part of `path` is a link, one that leads nowhere included, which `physical` does not see. */
function throughLink(path: string): boolean {
  for (let at = path; dirname(at) !== at; at = dirname(at)) {
    try {
      if (lstatSync(at).isSymbolicLink()) return true;
    } catch {
      // Not there, or not to be looked at: nothing can be reached through it.
    }
  }
  return false;
}

/** Whether nothing is at `path`. Failing to look at it is not that. */
function isDeleted(path: string): boolean {
  try {
    statSync(path);
    return false;
  } catch (err) {
    return codeOf(err) === 'ENOENT';
  }
}

/**
 * The record of a member's worktree in `dir`, the run's worktrees folder: its folder, the folder it works in (the same
 * subfolder of it as `cwd` is of `repo`) and its branch.
 */
export function memberWorktree(dir: string, run: string, member: string, cwd: string, repo: string): MemberWorktree {
  const root = join(dir, member);
  return { root, cwd: join(root, relative(onDiskName(repo), onDiskName(cwd))), branch: branchFor(run, member) };
}

/** The repository roots a command has asked git for, by its ports (one set of ports serves one command). */
const repoRoots = new WeakMap<TeamPorts, Map<string, string>>();

/** `contextRoot(cwd)`, asked of git once per command: a team of twenty members does not ask twenty times. */
export function repoRootOf(cwd: string, ports: TeamPorts): string {
  const roots = repoRoots.get(ports) ?? new Map<string, string>();
  repoRoots.set(ports, roots);
  const root = roots.get(cwd) ?? contextRoot(cwd);
  roots.set(cwd, root);
  return root;
}

/** The spec `worktree.ts` works on for a member, or undefined when the run or the member has no worktree. */
export function worktreeSpec(run: TeamRun, member: RunMember, ports: TeamPorts): WorktreeSpec | undefined {
  const { worktrees } = run.options;
  if (!worktrees || !member.worktree) return undefined;
  const spec = { repo: repoRootOf(run.cwd, ports), path: member.worktree.root, branch: member.worktree.branch, base: worktrees.base };
  const own = ownSpecOf(run, member, ports.env);
  return own ? { ...spec, own: ownFolder(own, ports.env, recordedLang(run.options)) } : spec;
}

/** A worktree rein could not make: refused like a usage error, for the person to fix, with no pointer to the help. */
export class WorktreeError extends RefusedError {}

/**
 * What is at a worktree's folder (ADR 0005, section 9.4). `there`: a folder. `gone`: nothing, on a disk
 * that is there, so it was deleted. `unavailable`: rein cannot tell that it was deleted, since nothing is
 * mounted at the run's mount point (`mount`), or looking at the folder fails (`code`).
 */
export type Place = { state: 'there' | 'gone' } | ({ state: 'unavailable' } & Unavailable);
export type Unavailable = { mount: string | null } | { code: string };

const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException).code ?? (err as Error).message;

/** What is at `folder`, a worktree of `run` or the folder that holds them. Asked before a missing folder is read as deleted. */
export function placeState(run: TeamRun, folder: string, ports: TeamPorts): Place {
  try {
    ports.deviceOf(folder);
    return { state: 'there' };
  } catch (err) {
    // `existsSync` answers false for "permission denied" too, and for a disk that fails.
    if (codeOf(err) !== 'ENOENT') return { state: 'unavailable', code: codeOf(err) };
  }
  const mount: unknown = run.options.worktrees?.mount;
  if (mount === undefined) return { state: 'gone' };
  // A member can write the record. A mount that is no path cannot be asked about, and read as absent it would pass a missing disk for a deletion.
  if (typeof mount !== 'string' || !isAbsolute(mount)) return { state: 'unavailable', mount: null };
  return isMounted(mount, ports.deviceOf) ? { state: 'gone' } : { state: 'unavailable', mount };
}

/** Why a folder is not available, as the sweep and `status` say it. */
export function whyUnavailable(why: Unavailable, texts: MenuTexts['teamStatus']): string {
  if (!('mount' in why)) return texts.awayUnreadable(why.code);
  return why.mount === null ? texts.awayBadMount : texts.awayUnmounted(plain(why.mount));
}

function unavailableText(why: Unavailable, folder: string, texts: MenuTexts['place']): string {
  if (!('mount' in why)) return texts.unreadable(plain(folder), why.code);
  // Both come from the record, which a member can write.
  return why.mount === null ? texts.badMount(plain(folder)) : texts.unmounted(plain(folder), plain(why.mount));
}

/** Refuses when `folder` is not available, in the run's language. `who`: the member whose worktree it is. */
export function requireFolder(run: TeamRun, folder: string, ports: TeamPorts, who?: string): void {
  const place = placeState(run, folder, ports);
  if (place.state !== 'unavailable') return;
  const why = unavailableText(place, folder, recordedTexts(run.options).place);
  throw new WorktreeError(who === undefined ? why : `${who}: ${why}`);
}

/**
 * Refuses when the worktree of one of `members` is not available. A command asks for every member it
 * affects before it stops or starts a session or writes the record, so a refusal changes nothing.
 */
export function requirePlaces(run: TeamRun, members: readonly RunMember[], ports: TeamPorts): void {
  for (const member of members) if (member.worktree) requireFolder(run, member.worktree.root, ports, member.name);
}

/** What a run that gets its worktrees now tells of itself, to find their folder. */
export interface PlaceRequest {
  /** The folder the team runs in, and its main checkout. */
  cwd: string;
  repo: string;
  /** The members that may work in a worktree. */
  members: readonly string[];
  /** The Claude Code folder the team's sessions run in. */
  claude?: string;
}

/** The folder the worktrees of a new run go in, by the user's choice or the default, as it is named, links not resolved. */
function namedRunFolder(run: string, cwd: string, repo: string, env: NodeJS.ProcessEnv): { folder: string; choice?: WorktreesChoice; copyIgnored?: true } {
  const { choice, source, copyIgnored } = worktreesChoice(cwd, env);
  return { choice, copyIgnored, folder: chosenRunFolder(choice, source, run, repo) };
}

/** The warnings a command has said: a team of twenty members says each once. */
const warned = new WeakMap<TeamPorts, Set<string>>();

function warnOnce(ports: TeamPorts, lines: readonly string[]): void {
  const said = warned.get(ports) ?? new Set<string>();
  warned.set(ports, said);
  for (const line of lines) {
    if (said.has(line)) continue;
    said.add(line);
    ports.out.show(attention(line));
  }
}

/**
 * What the rules of ADR 0005, section 9.6 say of `folder`, a run's folder of worktrees: why rein makes nothing
 * there, and what to warn of. Nothing on native Windows, whose modes and mounts these rules cannot read.
 */
function judgeRunFolder(
  folder: string,
  at: { lang: string; cwds: readonly string[]; repo: string; claude?: string },
  ports: TeamPorts,
): { refusal?: string; warnings: string[] } {
  if ((ports.platform ?? process.platform) === 'win32') return { warnings: [] };
  const { unsafe, unfit, warnings } = judgePlace({
    folder: physical(folder),
    cwds: at.cwds,
    repo: at.repo,
    env: ports.env,
    git: ports.git,
    claudeFolders: [at.claude],
    texts: textsFor(at.lang).place,
    machine: machineOf(ports.machine),
  });
  return { refusal: [...unsafe, ...unfit][0], warnings };
}

/**
 * The place of the worktrees of a run that gets them now, by the user's choice: `dir`, the run's folder, and
 * `mount`, the mount point of its disk. Refuses a folder rein cannot or should not put them in, before anything
 * is made.
 */
export function choosePlace(run: string, lang: string, ports: TeamPorts, request: PlaceRequest): { dir: string; mount: string; copyIgnored?: true } {
  const texts = textsFor(lang).place;
  const found = namedRunFolder(run, request.cwd, request.repo, ports.env);
  const { choice, copyIgnored } = found;
  // With no choice made: in the project, or in ~/rein with why (section 10).
  const unchosen =
    choice !== undefined
      ? undefined
      : defaultRunFolder({ run, cwd: request.cwd, repo: request.repo, members: request.members, env: ports.env, git: ports.git, texts, machine: ports.machine, claude: request.claude });
  const named = unchosen?.folder ?? found.folder;
  // The disk of a chosen folder may be away: nothing is made on what is under its mount point.
  if (typeof choice === 'object' && !isMounted(choice.mount, ports.deviceOf)) throw new WorktreeError(texts.unmounted(plain(named), plain(choice.mount)));
  const inRepo = choice === 'repo' ? repoPlaceRefusal(request.repo, texts) : undefined;
  if (inRepo) throw new WorktreeError(inRepo);
  const folder = physical(named);
  // A link at the run's folder would record a folder that `runWorktreesDir` refuses afterwards.
  if (basename(folder) !== run) throw new WorktreeError(texts.linked(plain(named)));
  const cwds = request.members.map((member) => memberWorktree(folder, run, member, request.cwd, request.repo).cwd);
  const judged = judgeRunFolder(folder, { lang, cwds, repo: request.repo, claude: request.claude }, ports);
  if (judged.refusal) throw new WorktreeError(judged.refusal);
  const disk = diskOf(folder, ports.deviceOf);
  if ('unreadable' in disk) throw new WorktreeError(texts.unreadable(plain(folder), disk.unreadable));
  if ('unwritable' in disk) throw new WorktreeError(texts.unwritable(plain(folder)));
  const moved = unchosen?.why === undefined ? [] : [texts.goesTo(plain(dirname(folder)), unchosen.why)];
  warnOnce(ports, [...moved, ...judged.warnings]);
  return { dir: folder, mount: disk.mount, ...(copyIgnored ? { copyIgnored: true } : {}) };
}

/** Whether something is at `path`, a link that leads nowhere included. */
function isPresent(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The worktrees folders of `run` that are there: under the state folder, in the project, or where a run started in `cwd`
 * would get one now. A link left there takes the folder too, also when it leads nowhere. rein's own places and the state
 * folder are looked at whatever the choice is now: an older run of this id may have left something there.
 *
 * A choice that cannot be read throws, unless `unread` takes what is wrong with it: then the other places are looked at.
 */
export function leftFolders(run: string, repo: string, env: NodeJS.ProcessEnv, cwd: string, unread?: (why: string) => void): string[] {
  const folders = [worktreesDir(run, env), join(repoPlace(repo), run), chosenRunFolder(undefined, 'default', run, repo)];
  try {
    folders.push(namedRunFolder(run, cwd, repo, env).folder);
  } catch (err) {
    // A file that cannot be opened throws a system error, not a refusal.
    if (!unread || !(err instanceof Error)) throw err;
    unread(err.message);
  }
  // One folder under two spellings, through a link, is said once.
  return [...new Map(folders.filter(isPresent).map((folder) => [realFolder(folder), folder])).values()];
}

/**
 * Whether anything of a run is left: a branch `rein/<run>/…`, or a worktrees folder of the run (`leftFolders`).
 * A run id with leftovers is not used again (ADR 0005, B2).
 */
export function hasLeftovers(run: string, repo: string, ports: TeamPorts, cwd: string = repo): boolean {
  if (leftFolders(run, repo, ports.env, cwd).length) return true;
  const refs = ports.git(repo, ['for-each-ref', '--count=1', '--format=%(refname)', `refs/heads/rein/${run}/`]);
  return refs.ok && refs.out.trim() !== '';
}

const lockReasonFor = (run: TeamRun): string => `rein team ${run.run}`;

/** Why the folder git lists for the member is not to be used: what it holds is asked about before any git runs in it. */
function openedFolderDenied(spec: WorktreeSpec, git: Git, path: string, texts: MenuTexts['place']): string | undefined {
  // Before any git there. Without its `.git` file a worktree inside a repository would take git to that repository.
  const refused = gitRefusal(git, spec);
  // With no `.git` at all the folder is not a worktree any more: the message for that says so.
  if (refused?.kind === 'files') return existsSync(join(spec.path, '.git')) ? texts.changed(plain(spec.path)) : texts.notWorktree(plain(spec.path));
  if (refused) return texts.ownSettings(plain(spec.path), plain(refused.file), refused.keys.map(plain).join(', '));
  const top = inWorktree(git, spec, ['rev-parse', '--show-toplevel']);
  return top.ok && realFolder(top.out.trim()) === path ? undefined : texts.notWorktree(plain(spec.path));
}

/** Why what git says does not make `spec` this member's worktree (section 9.5, check 4), or undefined when it does. */
function deniedByGit(run: TeamRun, spec: WorktreeSpec, git: Git, lang: string): string | undefined {
  const texts = textsFor(lang).place;
  const listed = listedWorktrees(git, spec.repo);
  if (!listed) {
    // git cannot be asked about a repository that was deleted, and with the worktree gone too there is nothing left to protect.
    const nothingLeft = isDeleted(spec.path) && isDeleted(run.cwd) && !existsSync(join(spec.repo, '.git'));
    return nothingLeft ? undefined : texts.notWorktree(plain(spec.path));
  }
  const path = realFolder(spec.path);
  const ref = `refs/heads/${spec.branch}`;
  // git may delete a branch by `update-ref` while another folder has it checked out.
  const other = listed.find((worktree) => worktree.branch === ref && worktree.path !== path);
  if (other) return texts.branchInUse(spec.branch, plain(other.path));
  const own = listed.find((worktree) => worktree.path === path);
  const there = existsSync(spec.path);
  // A folder that is gone and that git no longer lists leaves only the branch to clean.
  if (!own) return there ? texts.notWorktree(plain(spec.path)) : undefined;
  if (own.branch !== ref && (own.lock ?? lockOnDisk(git, spec.repo, path)) !== lockReasonFor(run)) return texts.notWorktree(plain(spec.path));
  return there ? openedFolderDenied(spec, git, path, texts) : undefined;
}

/**
 * The run's folders that rein picks itself or that the user's own configuration names now. Never read from
 * the record, which a member can write.
 */
function ownRunFolders(run: TeamRun, repo: string, env: NodeJS.ProcessEnv): string[] {
  const folders = [worktreesDir(run.run, env), chosenRunFolder(undefined, 'default', run.run, repo)];
  try {
    const { choice, source } = worktreesChoice(run.cwd, env);
    const all = allProjectsChoice(env);
    if (choice !== undefined && choice !== 'repo') folders.push(chosenRunFolder(choice, source, run.run, repo));
    if (all !== undefined) folders.push(chosenRunFolder(all, 'all', run.run, repo));
  } catch {
    // Settings rein cannot read name no folder.
  }
  // The one inside the project is taken as it is named: a link there is the repository's, and leads to no folder of rein's.
  return [...folders.map(physical), join(repoPlace(physical(repo)), run.run)];
}

/** Whether `path` is where rein itself puts `member` of this run: `<one of the folders above>/<member>`. */
export function inOwnFolder(run: TeamRun, member: string, path: string, repo: string, env: NodeJS.ProcessEnv): boolean {
  // The name is the record's too: one with `..` in it would name a folder above.
  return basename(path) === member && ownRunFolders(run, repo, env).some((folder) => path === join(folder, member));
}

/**
 * Whether `--discard` asks before it deletes `spec`: undefined when it is at `<folder>/<run>/<member>` of one of
 * the folders above and on `rein/<run>/<member>`, or when there is no folder to lose files from. Else the branch
 * it is on, empty when it is on none.
 */
export function discardDoubt(run: TeamRun, member: string, spec: WorktreeSpec, ports: TeamPorts, git: Git): string | undefined {
  if (!existsSync(spec.path)) return undefined;
  const path = realFolder(spec.path);
  // A folder with a repository of its own is on the member's branch as far as the project knows.
  const listed = () => listedWorktrees(git, spec.repo)?.find((w) => w.path === path)?.branch?.replace(/^refs\/heads\//, '') ?? '';
  const ofOwn = () => (spec.own!.isOurs() ? branchFor(run.run, member) : '');
  const on = spec.own ? ofOwn() : listed();
  if (on === branchFor(run.run, member) && ownRunFolders(run, spec.repo, ports.env).some((folder) => path === join(folder, member))) return undefined;
  return on;
}

/**
 * Why `spec` is not the worktree rein made for `member` in `run`, or undefined when it is (ADR 0005, section
 * 9.5). Asked before a reset, a removal or a discard, and before git's entry is dropped. A member can write
 * the record, so it is not enough that the record agrees with itself.
 */
export function ownWorktree(run: TeamRun, member: string, spec: WorktreeSpec, ports: TeamPorts, git: Git, lang = recordedLang(run.options)): string | undefined {
  const texts = textsFor(lang).place;
  let dir: string;
  try {
    dir = runWorktreesDir(run, ports.env);
  } catch (err) {
    return (err as Error).message;
  }
  const notRecorded = texts.notRecorded(plain(spec.path), plain(spec.branch));
  const onePart = member === basename(member) && member !== '..' && member !== '.';
  if (!onePart || !isAbsolute(spec.path) || spec.branch !== branchFor(run.run, member)) return notRecorded;
  // Removing through a link would empty the folder it points to.
  if (throughLink(spec.path) || physical(spec.path) !== spec.path) return texts.linked(plain(spec.path));
  if (spec.path !== join(dir, member)) return notRecorded;
  if (spec.own) return spec.own.isOurs() ? undefined : notRecorded;
  return deniedByGit(run, spec, git, lang);
}

/**
 * Why `member` could not start in its worktree, or undefined when it could: asked before anything stops or
 * starts for it. A folder that is there is asked what its process asks; one that is gone, what making it again asks.
 */
export function startRefusal(run: TeamRun, member: RunMember, ports: TeamPorts): string | undefined {
  const spec = worktreeSpec(run, member, ports);
  if (!spec) return undefined;
  const why = existsSync(spec.path) && !spec.own
    ? deniedByGit(run, spec, ports.git, recordedLang(run.options))
    : (ownWorktree(run, member.name, spec, ports, ports.git, recordedLang(run.options)) ?? makingRefusal(run, member, spec, ports).refusal);
  return why && `${member.name}: ${why}`;
}

/** Why rein would not make the worktree `spec` now (ADR 0005, section 9.6), and what to warn of when it does. */
function makingRefusal(run: TeamRun, member: RunMember, spec: WorktreeSpec, ports: TeamPorts): { refusal?: string; warnings: string[] } {
  const texts = recordedTexts(run.options).place;
  const folder = dirname(spec.path);
  // In the project's `.rein/worktrees`: asked of the path as it is, which a link there would change.
  const inRepo = isBelow(repoPlace(physical(spec.repo)), folder) ? repoPlaceRefusal(spec.repo, texts) : undefined;
  if (inRepo) return { refusal: inRepo, warnings: [] };
  // git would record another path than the one the run has, and rein refuses that one afterwards.
  if (throughLink(folder)) return { refusal: texts.linked(plain(folder)), warnings: [] };
  const at = { lang: recordedLang(run.options), cwds: [member.worktree!.cwd], repo: spec.repo, claude: run.options.profile?.dir };
  return judgeRunFolder(folder, at, ports);
}

/**
 * Makes the folder of the run's worktrees for the user alone, and says whether it can protect an ignored file
 * copied there: it cannot on a Windows drive, nor where mode 700 does not hold.
 */
function makeRunFolder(run: TeamRun, member: RunMember, spec: WorktreeSpec, ports: TeamPorts): { exposed: boolean; windowsDrive: boolean } {
  // Native Windows has no modes for these rules to read.
  if ((ports.platform ?? process.platform) === 'win32') return { exposed: false, windowsDrive: false };
  const texts = recordedTexts(run.options).place;
  const machine = machineOf(ports.machine);
  const folder = dirname(spec.path);
  const repo = physical(spec.repo);
  const windowsDrive = isWindowsDrive(folder, machine.mounts());
  let notOwn: string | undefined;
  try {
    if (isBelow(repoPlace(repo), folder)) {
      // `.rein` as the project has it; what is below it is rein's. git leaves it out before anything is in it.
      mkdirSync(dirname(repoPlace(repo)), { recursive: true });
      notOwn = makeOwnFolder(repoPlace(repo), machine.uid, windowsDrive);
      if (!notOwn) ignoreWorktrees(repoPlace(repo));
    }
    notOwn ??= makeOwnFolder(folder, machine.uid, windowsDrive);
  } catch (err) {
    throw new WorktreeError(`${member.name}: ${texts.cannotMake(plain(folder), (err as Error).message)}`);
  }
  if (notOwn) throw new WorktreeError(`${member.name}: ${texts.notOwnFolder(plain(notOwn))}`);
  return { exposed: windowsDrive || !machine.keepsMode(folder), windowsDrive };
}

/**
 * `git clean -fdx` keeps the worktrees inside a project and deletes the file that keeps them out of git (ADR 0005,
 * section 10): it is written again. Never throws.
 */
export function keepWorktreesIgnored(run: TeamRun, ports: TeamPorts): void {
  try {
    const repo = physical(repoRootOf(run.cwd, ports));
    const place = repoPlace(repo);
    // Never through a link, and nothing where the folder itself is gone.
    if (!isBelow(place, runWorktreesDir(run, ports.env)) || !existsSync(place)) return;
    if (!repoPlaceRefusal(repo, recordedTexts(run.options).place)) ignoreWorktrees(place);
  } catch (err) {
    ports.out.show(attention(`${run.run}: ${(err as Error).message}`));
  }
}

/** Whether rein may read the member's folder with git: it has no worktree, its folder is gone, or `gitRefusal` allows it. */
export function mayReadFolder(run: TeamRun, member: RunMember, ports: TeamPorts): boolean {
  const spec = worktreeSpec(run, member, ports);
  // git is not run in a folder with a repository of its own.
  return !spec || (!spec.own && (!existsSync(spec.path) || !gitRefusal(ports.git, spec)));
}

/** Refuses to copy from a member's worktree, at `root`, where git may not run or has nothing to take. */
function requireCopyable(run: TeamRun, root: string, spec: WorktreeSpec | undefined, ports: TeamPorts): void {
  // Its repository opens only inside its isolation, so there is nothing for git to take here.
  if (spec?.own) throw new WorktreeError(opencodeTextsFor(recordedLang(run.options)).noCopyOfOwnFolder(plain(root), spec.branch));
  const refused = spec && gitRefusal(ports.git, spec);
  if (refused) {
    const texts = recordedTexts(run.options).place;
    const folder = plain(root);
    throw new WorktreeError(refused.kind === 'files' ? texts.changed(folder) : texts.ownSettings(folder, plain(refused.file), refused.keys.map(plain).join(', ')));
  }
}

/**
 * The folder `rein team copy` starts from when run in `cwd`. Inside a member's worktree it is that worktree,
 * and only when rein may run git there: not a repository the member made below it.
 */
export function copyStart(cwd: string, ports: TeamPorts): string {
  const at = realFolder(cwd);
  for (const run of ports.runs.list()) {
    for (const member of run.members) {
      if (!member.worktree || !isUnder(realFolder(member.worktree.root), at)) continue;
      requireCopyable(run, member.worktree.root, worktreeSpec(run, member, ports), ports);
      return member.worktree.root;
    }
  }
  return cwd;
}

/** Refuses to start a member in a folder that git does not confirm as its worktree. */
export function requireOwnFolder(run: TeamRun, member: RunMember, ports: TeamPorts): void {
  const why = startRefusal(run, member, ports);
  if (why) throw new WorktreeError(why);
}

/**
 * Refuses a worktree that is still there and that rein will not start `member` in. Asked before anything is read
 * from it with git. A folder that is gone, or has no `.git`, is left to `ensureWorktree`.
 */
export function requireWorktreeStillThere(run: TeamRun, member: RunMember, ports: TeamPorts): void {
  const spec = worktreeSpec(run, member, ports);
  if (!spec || !existsSync(join(spec.path, '.git'))) return;
  // Left behind by a worktree discarded while its disk was away: a member started in it could not use git.
  if (!spec.own && isListed(ports.git, spec.repo, spec.path) === false) throw new WorktreeError(`${member.name}: ${recordedTexts(run.options).place.stale(plain(spec.path))}`);
  requireOwnFolder(run, member, ports);
}

/** `new`: a member's first worktree, which must not exist. `again`: made again from the member's branch, else from the base. */
export type EnsureMode = 'new' | 'again';

/** Says which ignored files were not copied into a member's folder, or were into one that others could read. */
function warnOfFiles(run: TeamRun, member: string, { copied, skipped }: { copied: string[]; skipped: string[] }, at: { exposed: boolean; windowsDrive: boolean; folder: string }, ports: TeamPorts): void {
  const texts = recordedTexts(run.options).place;
  const where: [folder: string, why: string] = [plain(at.folder), at.windowsDrive ? texts.onWindowsDrive : texts.keepsNoModes];
  const named = (files: string[]): string => files.map(plain).join(', ');
  if (skipped.length) ports.out.show(attention(texts.ignoredSkipped(member, named(skipped), ...where)));
  if (at.exposed && copied.length) ports.out.show(attention(texts.ignoredExposed(member, named(copied), ...where)));
}

/** Drops what git still lists of a worktree whose folder was deleted by hand, so it can be made again. */
function forgetDeleted(run: TeamRun, member: RunMember, spec: WorktreeSpec, ports: TeamPorts): void {
  const why = ownWorktree(run, member.name, spec, ports, ports.git, recordedLang(run.options));
  if (why) throw new WorktreeError(`${member.name}: ${why}`);
  if (!spec.own) {
    // Only this member's entry: `git worktree prune` would drop the user's own worktrees with a missing folder too.
    ports.git(spec.repo, ['worktree', 'unlock', spec.path]); // Fails when it is not locked, which is fine.
    ports.git(spec.repo, ['worktree', 'remove', '--force', spec.path]); // Fails when git has no entry for it, which is fine.
  }
}

/**
 * Makes the member's worktree when it is not there, and says whether it did. Run under the run's
 * lock (ADR 0005, N2), so a sweep is never removing it meanwhile. `again` first drops what git still
 * lists of a folder that was deleted by hand.
 */
export function ensureWorktree(run: TeamRun, member: RunMember, mode: EnsureMode, ports: TeamPorts): 'created' | 'present' {
  const spec = worktreeSpec(run, member, ports);
  if (!spec) return 'present';
  if (mode === 'again' && existsSync(join(spec.path, '.git'))) {
    requireWorktreeStillThere(run, member, ports);
    return 'present';
  }
  // Again, under the lock: the disk may have gone since the command's own check (ADR 0005, section 9.4).
  requireFolder(run, spec.path, ports, member.name);
  // A folder that is there is not ours to delete: `create` refuses it.
  if (mode === 'again' && !existsSync(spec.path)) forgetDeleted(run, member, spec, ports);
  const existingBranch = mode === 'again' && ports.git(spec.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${spec.branch}`]).ok;
  const judged = makingRefusal(run, member, spec, ports);
  if (judged.refusal) throw new WorktreeError(`${member.name}: ${judged.refusal}`);
  warnOnce(ports, judged.warnings);
  const { exposed, windowsDrive } = makeRunFolder(run, member, spec, ports);
  // Asked again now that the whole path is there: someone else may have made a part of it meanwhile.
  const whole = makingRefusal(run, member, spec, ports);
  if (whole.refusal) {
    removeRunFolder(run, ports);
    throw new WorktreeError(`${member.name}: ${whole.refusal}`);
  }
  // An ignored file is often a secret: not where others could read it, unless the user said so.
  const skipIgnored = exposed && run.options.worktrees?.copyIgnored !== true;
  try {
    const options = { lockReason: lockReasonFor(run), cwd: realRoot(run.cwd), existingBranch, skipIgnored };
    const made = spec.own ? spec.own.make(ports.git, options) : create(ports.git, spec, options);
    warnOfFiles(run, member.name, made, { exposed, windowsDrive, folder: dirname(spec.path) }, ports);
  } catch (err) {
    const why = (err as Error).message;
    // The folder made for this worktree does not stay behind with nothing in it (ADR 0005, section 9.10).
    removeRunFolder(run, ports);
    const texts = recordedTexts(run.options).place;
    throw new WorktreeError(mode === 'again' ? texts.notMadeAgain(member.name, why) : texts.notMade(member.name, why));
  }
  return 'created';
}

/**
 * Removes the run's worktrees folder once it is empty; one that still holds something stays. So does a link the
 * user made at it, with the folder it leads to: removing that folder would leave the link broken. Never throws.
 */
export function removeRunFolder(run: TeamRun, ports: TeamPorts): void {
  try {
    const dir = runWorktreesDir(run, ports.env);
    const link = [dir, worktreesDir(run.run, ports.env)].find((at) => lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink());
    if (link !== undefined) {
      ports.out.show(attention(`${run.run}: ${recordedTexts(run.options).place.linkKept(plain(link))}`));
      return;
    }
    rmdirSync(dir);
  } catch (err) {
    // Not there, or not empty (a worktree is kept in it), there is nothing to say.
    if (err instanceof WorktreeError) ports.out.show(attention(`${run.run}: ${err.message}`));
  }
}

/**
 * Removes a worktree a failed plan made, and its branch, by the same clean check as any removal.
 * A worktree that is not clean is kept and told. Never throws: it runs while another error unwinds.
 */
export function undoWorktree(run: TeamRun, member: RunMember, ports: TeamPorts): void {
  const spec = worktreeSpec(run, member, ports);
  if (!spec) return;
  const words = recordedTexts(run.options).sweep;
  const kept = (why: string): void => ports.out.show(attention(words.undoKept(member.name, spec.path, spec.branch, why)));
  if (placeState(run, spec.path, ports).state === 'unavailable') {
    kept(words.undoFolderGone);
    return;
  }
  const why = ownWorktree(run, member.name, spec, ports, ports.git);
  if (why) {
    kept(why);
    return;
  }
  try {
    const result = remove(ports.git, spec);
    if (result.removed) {
      if (result.warning) ports.out.show(attention(`${member.name}: ${result.warning}`));
      // The run's worktrees folder goes with its last worktree, so the run id is free again (ADR 0005, B2).
      removeRunFolder(run, ports);
    } else if ('error' in result) {
      ports.out.show(attention(words.undoKeptFolder(member.name, spec.path, result.error)));
    } else {
      kept(words.undoHoldsWork(result.state.kind));
    }
  } catch (err) {
    ports.out.show(attention(words.undoFailed(member.name, spec.path, (err as Error).message)));
  }
}

/** The members of `run` that are to work in a worktree and whose folder is not made yet: the ones a start or a resume has to make it for. */
export function missingWorktrees(run: TeamRun, members: readonly RunMember[]): RunMember[] {
  return members.filter((m) => m.worktree && run.options.worktrees && !existsSync(join(m.worktree.root, '.git')));
}

/**
 * The `.worktreeinclude` to write for members to get the `.env` their worktrees will miss: git ignores one in the team's
 * folder or at the repository's root, and nothing is there by that name. A `.env` that is a link or a folder is left alone,
 * since rein copies neither. The `.env` is never read, and rein copies nothing by itself.
 */
export function envIncludeToWrite(cwd: string, git: Git): string | undefined {
  const repo = contextRoot(cwd);
  const list = join(repo, '.worktreeinclude');
  // A link that leads nowhere counts too: whoever wrote into it would write where the repository pointed it.
  if (lstatSync(list, { throwIfNoEntry: false })) return undefined;
  const ignoredEnv = (folder: string): boolean => Boolean(lstatSync(join(folder, '.env'), { throwIfNoEntry: false })?.isFile()) && git(folder, ['check-ignore', '--quiet', '--', '.env']).ok;
  return [...new Set([cwd, repo])].some(ignoredEnv) ? list : undefined;
}
