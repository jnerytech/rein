/** Where the worktrees of a project's new teams go: the user's choice, kept in the project's record or for all projects (ADR 0005, section 9). */
import { statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { insideSession } from './connection.js';
import { RefusedError } from './errors.js';
import { projectName } from './context.js';
import { contextRoot, home, onDiskName, physical, realRoot, repositoryRoot } from './locations.js';
import { plain } from './fs-util.js';
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import { diskOf, isWindowsDrive, judgePlace, machineOf, repoPlace, repoPlaceRefusal, runFolderName, type Machine } from './place-rules.js';
import { realGit, type Git } from './git-port.js';
import { allProjectsChoice, chosenRunFolder, isChosenFolder, saveAllProjectsChoice, type ChoiceSource, type WorktreesChoice } from './worktrees-choice.js';
import { originRemote, recordFile, readRecord, writeRecord, lookupProject, type StorageTexts, EN_STORAGE_TEXTS, isProject, projectStorage } from './project.js';
import { withProjectLock } from './project-storage.js';
import { refused } from './say.js';

/**
 * The user's choice of where the worktrees of the project of `cwd` go, and whose it is (ADR 0005, section 9.1):
 * this project's, else the one for all projects, else none. A file that cannot be read stops what asks.
 */
export function worktreesChoice(cwd: string, env: NodeJS.ProcessEnv = process.env): { choice?: WorktreesChoice; source: ChoiceSource; copyIgnored?: true } {
  const file = recordFile(env, lookupProject(cwd, env).key);
  const record = readRecord(file);
  const own: unknown = record?.worktrees;
  const all = allProjectsChoice(env);
  if (own !== undefined) {
    if (own !== 'repo' && !isChosenFolder(own)) throw refused((t) => t.teamErrors.notAChoice(file));
    const copy = own === 'repo' ? record!.worktreesCopyIgnored : own.copyIgnored;
    return { choice: own, source: 'project', ...(copy === true ? { copyIgnored: true } : {}) };
  }
  return all ? { choice: all, source: 'all', ...(all.copyIgnored ? { copyIgnored: true } : {}) } : { source: 'default' };
}

/** What the folder of a run with no choice made is asked about. */
export interface DefaultPlaceQuestion {
  run: string;
  cwd: string;
  /** The project's main checkout. */
  repo: string;
  /** The members that would work there. */
  members: readonly string[];
  env: NodeJS.ProcessEnv;
  git: Git;
  texts: MenuTexts['place'];
  machine?: Partial<Machine>;
  claude?: string;
}

/** Why a run with no choice made cannot have its worktrees in the project's `.rein/worktrees`; undefined when it can. */
function insideRefusal({ run, cwd, repo, members, env, git, texts, machine, claude }: DefaultPlaceQuestion): string | undefined {
  // The user asked for no rein files in the project.
  if (projectStorage(cwd, env).mode === 'external') return texts.storedOutside;
  const blocked = repoPlaceRefusal(repo, texts);
  if (blocked) return blocked;
  const folder = physical(join(repoPlace(repo), run));
  const uses = machineOf(machine);
  // There an ignored file such as `.env` would not be copied, and git is slow.
  if (isWindowsDrive(folder, uses.mounts())) return texts.defaultOnDrive(plain(folder));
  const below = relative(onDiskName(repo), onDiskName(cwd));
  const judged = judgePlace({ folder, cwds: members.map((member) => join(folder, member, below)), repo, env, git, claudeFolders: [claude], texts, machine: uses });
  return [...judged.unsafe, ...judged.unfit][0];
}

/**
 * The folder of a run with no choice made (ADR 0005, section 10): in the project's `.rein/worktrees`, or in
 * `~/rein/<project>/worktrees` with `why`. One answer for a start, for `rein team set` and for what rein says of it.
 */
export function defaultRunFolder(question: DefaultPlaceQuestion): { folder: string; why?: string } {
  const why = insideRefusal(question);
  const { run, repo } = question;
  return why === undefined ? { folder: join(repoPlace(repo), run) } : { folder: chosenRunFolder(undefined, 'default', run, repo), why };
}

/** Whose choice it is, and that ignored files are copied to it when the user allowed that. */
const sourceShown = (t: StorageTexts, source: ChoiceSource, copyIgnored?: boolean): string =>
  copyIgnored ? t.worktreesCopies(t.worktreesSources[source]) : t.worktreesSources[source];

/** The folder that holds the runs of this project's teams, and whose choice it is; refuses as `choosePlace` would. */
export function worktreesFolder(cwd: string, env: NodeJS.ProcessEnv = process.env, machine?: Partial<Machine>): { place: string; source: ChoiceSource; copyIgnored?: true } {
  const { choice, source, copyIgnored } = worktreesChoice(cwd, env);
  const root = realRoot(contextRoot(cwd));
  // With no choice, the place a team would really get.
  const unchosen = (): string => defaultRunFolder({ run: 'run', cwd, repo: root, members: ['developer-01'], env, git: realGit(env), texts: MENU_TEXTS.en.place, machine }).folder;
  const runFolder = (): string => (choice === undefined ? unchosen() : chosenRunFolder(choice, source, 'run', root));
  const place = choice === 'repo' ? repoPlace(root) : dirname(runFolder());
  return { place, source, ...(copyIgnored ? { copyIgnored } : {}) };
}

/** Where the worktrees of new teams go, as `rein project store` and, with its own `line`, the menu say it. */
export function worktreesLine(cwd: string, env: NodeJS.ProcessEnv = process.env, t: StorageTexts = EN_STORAGE_TEXTS, line = t.worktreesLine, machine?: Partial<Machine>): string {
  try {
    const { place, source, copyIgnored } = worktreesFolder(cwd, env, machine);
    return line(plain(place), sourceShown(t, source, copyIgnored));
  } catch (err) {
    if (!(err instanceof RefusedError)) throw err;
    return err.message;
  }
}

/** Keeps this project's choice in its record, or removes it. */
function saveProjectWorktrees(cwd: string, env: NodeJS.ProcessEnv, choice: WorktreesChoice | undefined, t: StorageTexts, copyIgnored = false): void {
  const lookup = lookupProject(cwd, env);
  withProjectLock(
    lookup.key,
    env,
    () => {
      if (choice === undefined && readRecord(recordFile(env, lookup.key))?.worktrees === undefined) return;
      const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
      writeRecord(env, lookup.key, { ...own, worktrees: choice, worktreesCopyIgnored: choice === 'repo' && copyIgnored ? true : undefined });
    },
    t,
  );
}

export interface WorktreesRequest {
  /** A folder (absolute or `~/…`), `repo`, or `default`, which removes the choice. */
  value: string;
  allProjects?: boolean;
  copyIgnored?: boolean;
}

export interface WorktreesOptions {
  env?: NodeJS.ProcessEnv;
  texts?: StorageTexts;
  place?: MenuTexts['place'];
  platform?: NodeJS.Platform;
  machine?: Partial<Machine>;
}

/** Why no choice of worktrees can be made at all, here and now; undefined when one can. */
function cannotChoose({ value, allProjects = false }: WorktreesRequest, cwd: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform, t: StorageTexts): string | undefined {
  if (platform === 'win32') return t.worktreesNotOnWindows;
  // The choice says where rein writes: only the user's own terminal makes it.
  if (insideSession(env)) return t.worktreesInSession;
  if (value === 'repo' && allProjects) return t.worktreesRepoOneProject;
  return !allProjects && !isProject(cwd) ? t.notProject(cwd) : undefined;
}

function saveChoice(choice: WorktreesChoice | undefined, { cwd, env, t, allProjects, copyIgnored }: { cwd: string; env: NodeJS.ProcessEnv; t: StorageTexts; allProjects: boolean; copyIgnored: boolean }): void {
  if (allProjects) saveAllProjectsChoice(env, choice === 'repo' ? undefined : choice);
  else saveProjectWorktrees(cwd, env, choice, t, copyIgnored);
}

/** The line that says where the worktrees of `cwd` go, outside a project none. */
function placeShown(cwd: string, env: NodeJS.ProcessEnv, t: StorageTexts, machine: WorktreesOptions['machine']): string[] {
  return isProject(cwd) ? [worktreesLine(cwd, env, t, t.worktreesLine, machine)] : [];
}

/** The folder `value` names, with `~` expanded: it has to be a full path. */
function fullPath(value: string, t: StorageTexts, refuse: (why: string) => never): string {
  const named = value.startsWith('~/') ? join(home(), value.slice(2)) : value;
  return isAbsolute(named) ? named : refuse(t.worktreesNotFull(value));
}

/** What is said after a choice is saved. */
function followUp(allProjects: boolean, cwd: string, env: NodeJS.ProcessEnv, t: StorageTexts): string[] {
  return [
    ...(allProjects && isProject(cwd) && worktreesChoice(cwd, env).source === 'project' ? [t.worktreesOwnWins] : []),
    t.worktreesNextTeam,
  ];
}

/** The folder `dir` as it is kept: with the mount point of its disk, which rein must be able to read and write. */
function folderChoice(dir: string, copyIgnored: boolean, place: MenuTexts['place'], refuse: (why: string) => never): WorktreesChoice {
  const disk = diskOf(dir, (path) => statSync(path).dev);
  if ('unreadable' in disk) return refuse(place.unreadable(plain(dir), disk.unreadable));
  if ('unwritable' in disk) return refuse(place.unwritable(plain(dir)));
  return { dir, mount: disk.mount, ...(copyIgnored ? { copyIgnored: true } : {}) };
}

/**
 * Sets where the worktrees of new teams go (ADR 0005, section 9.2), for the project of `cwd` or for all projects.
 * A folder is checked by the rules of section 9.6 with the folder an example run would have, and kept with its real
 * path and the mount point of its disk. Returns the lines to show; refuses before anything is written.
 */
export function setWorktrees(cwd: string, request: WorktreesRequest, opts: WorktreesOptions = {}): string[] {
  const { env = process.env, texts: t = EN_STORAGE_TEXTS, place = MENU_TEXTS.en.place } = opts;
  const { value, allProjects = false, copyIgnored = false } = request;
  const refuse = (why: string): never => {
    throw new RefusedError(`${why} ${t.nothingChanged}`);
  };
  const impossible = cannotChoose(request, cwd, env, opts.platform ?? process.platform, t);
  if (impossible !== undefined) refuse(impossible);
  const save = (choice: WorktreesChoice | undefined): void => saveChoice(choice, { cwd, env, t, allProjects, copyIgnored });
  if (value === 'default') {
    save(undefined);
    return [...placeShown(cwd, env, t, opts.machine), ...followUp(allProjects, cwd, env, t)];
  }

  const found = repositoryRoot(cwd);
  const repo = found === undefined ? undefined : realRoot(found);
  const root = repo ?? realRoot(cwd);
  if (value === 'repo' && repo === undefined) refuse(t.worktreesRepoNeedsGit);

  const run = `${runFolderName(root)}-team-01`;
  const source = allProjects ? 'all' : 'project';
  const unignored = value === 'repo' ? repoPlaceRefusal(root, place) : undefined;
  if (unignored) refuse(unignored);
  const dir = value === 'repo' ? undefined : physical(resolve(fullPath(value, t, refuse)));
  const runFolder = (choice: WorktreesChoice): string => chosenRunFolder(choice, source, run, root);
  const folder = physical(runFolder(dir === undefined ? 'repo' : { dir, mount: dir }));
  const judged = judgePlace({
    folder,
    cwds: [join(folder, 'developer-01', relative(root, realRoot(cwd)))],
    repo,
    env,
    git: realGit(env),
    claudeFolders: [],
    texts: place,
    machine: machineOf(opts.machine),
  });
  const [why] = [...judged.unsafe, ...judged.unfit];
  if (why !== undefined) refuse(why);
  let choice: WorktreesChoice = 'repo';
  if (dir !== undefined) choice = folderChoice(dir, copyIgnored, place, refuse);
  save(choice);
  return [
    t.worktreesLine(plain(choice === 'repo' ? repoPlace(root) : dirname(runFolder(choice))), sourceShown(t, source, copyIgnored)),
    ...judged.warnings,
    ...(choice === 'repo' ? [t.worktreesRepoWarning] : []),
    ...followUp(allProjects, cwd, env, t),
  ];
}
