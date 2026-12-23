import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep, toNamespacedPath } from 'node:path';
import { insideSession } from './connection.js';
import { editorCommand } from './editor-command.js';
import { LocalizedError, RefusedError, unknownPersona, UsageError } from './args.js';
import { type ContextLayer, CONTEXT_SEGMENTS, configPathProblem, contextBase, contextDirs, contextFolder, lineCount, linesLabel, MAX_CONTEXT_LINES, projectKey, projectName, readContextFile, reinPathProblem } from './context.js';
import { checkoutRoot, comparable, contextRoot, findProjectRoot, git, home, onDiskName, physical, projectReinDir, realRoot, reinConfigDir, reinStateDir, repositoryRoot } from './locations.js';
import { copyNewFile, plain, readRegular, writeFileAtomic, writeJsonAtomic, writeNewFile } from './fs-util.js';
import { ALL_COMPLEMENT, builtinPersonaNames, privatePersonaDir } from './personas.js';
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import { listNotes, NOTES_INDEX, notesProblem, writeIndex } from './notes.js';
import { contextCopyMarks, markLabel } from './prompt-copy.js';
import { printErr, printOut, shortPath, shownPath, terminalWidth } from './terminal.js';
import {
  assertReinPath,
  PathRefusal,
  type ConfigProblem,
  ignoreFileOf,
  type IgnoreFile,
  ignoreRule,
  ignoreState,
  inWorkTree,
  isIgnored,
  isLocalRule,
  isStorageMode,
  readStorage,
  keepsOut,
  prepareSelfIgnored,
  isBoardMode,
  isSpecsMode,
  readBoardMode,
  readSpecsMode,
  writeChoice,
  type BoardMode,
  type SpecsMode,
  syncReinIgnore,
  unignoreSpecs,
  specsIgnoreRule,
  trackedSpecs,
  trackedNotes,
  trackedReinFiles,
  REIN_DIR,
  SELF_IGNORED_FOLDERS,
  type SelfIgnored,
  runsDir,
  tracksReinFiles,
  writeReinIgnore,
  writeStorage,
  type IgnoreState,
  type StorageMode,
} from './storage.js';
import { diskOf, judgePlace, machineOf, repoPlace, repoPlaceRefusal, type Machine } from './team/place-rules.js';
import { RunBusyError, runFolderName, withRunLock } from './team/registry.js';
import { realGit } from './team/worktree.js';
import { allProjectsChoice, chosenRunFolder, isChosenFolder, saveAllProjectsChoice, type ChoiceSource, type WorktreesChoice } from './worktrees-choice.js';

/** `projects/<key>/project.json`: the folder whose private context a key holds (ADR 0003, section 2). */
export interface ProjectRecord {
  name?: string;
  /** The project root's real path; gone once another key takes the folder over (`linkProject`). */
  path?: string;
  /** The normalized `origin` URL, to recognize the project after it moves. */
  remote?: string;
  /** The sha256 of every content of each repository context file the user was told about, by its path in the checkout. */
  seenRepo?: Record<string, string[]>;
  /**
   * The sha256 of the text of each context file of every layer as rein last saw it (kept in a review, edited by `rein context edit`),
   * by `<layer>/<name>.md`. The next session compares to notice a change made outside rein: it is detection, not proof.
   */
  seenContext?: Record<string, string>;
  /** `declined`: the user did not want the lead to set the project up (ADR 0003, section 3). */
  setup?: string;
  /**
   * What the user chose, on this machine, to have git track (ADR 0011, section 1). `rein`: the whole
   * `.rein/`, so rein neither writes its `.gitignore` there nor keeps the context and ADRs outside.
   * `specs`: its specs, when `config.json` asks for that too.
   */
  tracking?: { rein?: true; specs?: true };
  /**
   * What the user said yes to about the project's own gateway or credential (ADR 0012, section 6):
   * rein goes on with the user's account until a host, a variable or the Claude Code folder changes.
   */
  connection?: AcceptedConnection[];
  /**
   * What the user said yes to about an account a terminal exports and a team does not use (ADR 0012, section 10): asked
   * again when the folder, the host, the source of the credential or the names change.
   */
  account?: AcceptedAccount[];
  /**
   * What the user said yes to about a profile that a project's `.env` file defines or chooses (ADR 0018, section 3): asked
   * again when the profile or its origin changes.
   */
  profiles?: AcceptedProfile[];
  /** Where the worktrees of this project's new teams go (ADR 0005, section 9). Only the user's configuration says it. */
  worktrees?: WorktreesChoice;
  /** `--copy-ignored` with `repo`; a chosen folder keeps its own in `worktrees` (ADR 0005, section 9.6). */
  worktreesCopyIgnored?: true;
  /** The profile this project's sessions use (`rein profile use`), item 4 of ADR 0018. A name, never a key. */
  profile?: string;
  /**
   * The profile each team of the project uses (ADR 0018, item 8), by team name: the names live here, never in the committed
   * `.rein/teams/*.json`. `byMember` is keyed by persona or by member name; a member's name wins.
   */
  teamProfiles?: Record<string, TeamProfileChoice>;
}

/** What the user chose for the profiles of a team: its default, and the profile of the members named by persona or by name. */
export interface TeamProfileChoice {
  default?: string;
  byMember: Record<string, string>;
}

/** One answer of yes about a profile from a project's file: the profile and its origin, with the file's name; never a key. */
export interface AcceptedProfile {
  profile: string;
  /** `scheme://host:port`, whole. */
  origin: string;
  /** The file's name in the project (`.env.local`) or `REIN_PROFILE`'s file for a choice. */
  file: string;
  via: 'address' | 'choice';
}

/** One answer of yes about an exported account: names, never a value or anything made from one. */
export interface AcceptedAccount {
  /** The real path of the team's Claude Code folder. */
  configDir: string;
  /** The gateway host of that folder; empty when it has none. */
  host: string;
  /** Where its credential comes from. */
  source: string;
  /** The variables that were shown, sorted. */
  names: string[];
}

/** One answer of yes: where it was given (the real path of the Claude Code folder) and what it was about, by host and variable name. */
export interface AcceptedConnection {
  configDir: string;
  /** The hosts the project's files set, sorted. */
  project: string[];
  /** The host the session goes to instead: empty when there is none. */
  yours: string;
  /** The names of the keys the session uses instead (`apiKeyHelper` for a helper), sorted: empty for a claude.ai account. */
  keys: string[];
  /** The variables the project's files set, sorted. */
  variables: string[];
}

export interface ProjectLookup {
  /** The project root's real path. */
  root: string;
  /** The key of this folder's private context. */
  key: string;
  /** Whether that key's record names this root. */
  recorded: boolean;
  /** A project with the same `origin` whose folder is gone: this one, if it moved. */
  moved?: { key: string; path: string };
  /** One line for each `project.json` that was ignored. */
  warnings: string[];
}

/**
 * `host/owner/repo` from any form of a git URL: no scheme, credentials, query or `.git`, the host in
 * lower case, and no port for ssh, so every way to clone a repository gives the same.
 */
export function normalizeRemote(url: string): string {
  let rest = url;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url);
  if (scheme) {
    const [authority = '', ...path] = url.slice(scheme[0].length).replace(/[?#].*$/, '').split('/');
    let host = authority.replace(/^.*@/, '').toLowerCase();
    if (scheme[1]!.includes('ssh')) host = host.replace(/:\d+$/, '');
    rest = [host, ...path].join('/');
  } else {
    // scp-like, `[user@]host:path`: the colon comes before any slash.
    const scp = /^(?:[^/@]*@)?([^/:]+):\/*(.*)$/.exec(url);
    if (scp) rest = `${scp[1]!.toLowerCase()}/${scp[2]}`;
  }
  return rest.replace(/\/+$/, '').replace(/\.git$/, '').replace(/\/+$/, '');
}

function originRemote(root: string): string | undefined {
  const url = git(root, 'remote', 'get-url', 'origin');
  return url ? normalizeRemote(url) : undefined;
}

function projectsDir(env: NodeJS.ProcessEnv): string {
  return join(reinConfigDir(env), 'projects');
}

/** The private folder of a project, `projects/<key>`: its context, its ADRs, its record. */
export function projectKeyDir(key: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(projectsDir(env), key);
}

/** The private folder of the project `cwd` is in. */
export function projectPrivateDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return projectKeyDir(lookupProject(cwd, env).key, env);
}

function recordFile(env: NodeJS.ProcessEnv, key: string): string {
  return join(projectsDir(env), key, 'project.json');
}

/** A `project.json`: undefined when there is none, and an error when it holds something else. */
function readRecord(file: string): ProjectRecord | undefined {
  let data: unknown;
  try {
    data = JSON.parse(readRegular(file).toString('utf8'));
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    if (code) throw err;
  }
  const record = data as ProjectRecord;
  const text = (value: unknown) => value === undefined || typeof value === 'string';
  if (
    !record ||
    typeof record !== 'object' ||
    Array.isArray(record) ||
    !text(record.path) ||
    !text(record.remote) ||
    (record.tracking !== undefined && (typeof record.tracking !== 'object' || record.tracking === null))
  ) {
    throw new RefusedError(`${file}: not a project record; fix or delete it`);
  }
  return record;
}

/** The names in `projects/`: one folder per key. */
function projectKeys(env: NodeJS.ProcessEnv): string[] {
  try {
    return readdirSync(projectsDir(env)).sort();
  } catch {
    return [];
  }
}

/** Every readable record by key; a line in `warnings` for each file left out. */
function readRecords(env: NodeJS.ProcessEnv, warnings: string[] = []): Map<string, ProjectRecord> {
  const records = new Map<string, ProjectRecord>();
  for (const key of projectKeys(env)) {
    try {
      const record = readRecord(recordFile(env, key));
      if (record) records.set(key, record);
    } catch (err) {
      warnings.push(`rein: ignoring ${(err as Error).message}`);
    }
  }
  return records;
}

/** The folder of each project rein knows; a line in `warnings` for each record that cannot be read. */
export function recordedFolders(env: NodeJS.ProcessEnv, warnings: string[] = []): string[] {
  return [...readRecords(env, warnings).values()].flatMap((record) => (record.path ? [record.path] : []));
}

/** Writes the fields that differ, keeping any other the file has. */
function writeRecord(env: NodeJS.ProcessEnv, key: string, fields: ProjectRecord): void {
  const file = recordFile(env, key);
  const old = readRecord(file);
  const record = { ...old, ...fields };
  if (JSON.stringify(record) !== JSON.stringify(old)) writeJsonAtomic(file, record);
}

/**
 * Whether `recorded` names the folder `root`, which is as the disk names it, and `typed` as it was opened: the two
 * differ for a `subst` or mapped drive. Windows writes one folder many ways (`c:\…` and `C:\…`, the capitals typed),
 * and a record keeps the way it was written in. The text decides which records the disk is asked about: one may name
 * a share that is not there, and asking for it waits on the network.
 */
function namesFolder(recorded: string, root: string, typed: string = root): boolean {
  if (recorded === root) return true;
  if (process.platform !== 'win32') return false;
  const here = [root, typed];
  // A short name (`LONGNA~1`) is the other spelling the text does not show, and only on a drive this folder is on.
  const shortName = recorded.includes('~') && /^[A-Za-z]:/.test(recorded) && here.some((path) => comparable(recorded.slice(0, 2)) === comparable(path.slice(0, 2)));
  // Then the disk's own names: a folder that tells capitals apart holds two projects that differ in capitals alone.
  return (shortName || here.some((path) => comparable(recorded) === comparable(path))) && onDiskName(recorded) === root;
}

/**
 * The keys of folders with something in them and no record, which only the key finds: on Windows the key of a folder
 * was taken from the path as it was spelled, so one is looked for under each spelling at hand.
 */
function unrecordedKeys(spellings: readonly string[], env: NodeJS.ProcessEnv): string[] {
  if (process.platform !== 'win32') return [];
  const drives = spellings.flatMap((path) => [path, path.replace(/^[A-Za-z]:/, (drive) => drive.toLowerCase()), path.replace(/^[A-Za-z]:/, (drive) => drive.toUpperCase())]);
  const holds = (key: string): boolean => {
    try {
      return readdirSync(projectKeyDir(key, env)).length > 0;
    } catch {
      return false;
    }
  };
  // A record that cannot be read is a record still: `lookupProject` names it, and nothing is written over it.
  return [...new Set(drives.map((path) => projectKey(path)))].filter((key) => !existsSync(recordFile(env, key)) && holds(key));
}

/**
 * The computed key of `root`, or the next one while that is another folder's: a project that moved
 * away from here kept it, and a second clone must not share its context.
 */
function freeKey(root: string, records: Map<string, ProjectRecord>): string {
  for (let attempt = 1; ; attempt++) {
    const key = projectKey(root, attempt);
    const path = records.get(key)?.path;
    if (path === undefined || path === root) return key;
  }
}

/** The private personas folder of the project of `cwd`, or undefined when the project cannot be looked up: a list must not fail for that. */
export function privatePersonasOf(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  try {
    return privatePersonaDir(lookupProject(cwd, env).key, env);
  } catch {
    return undefined;
  }
}

/**
 * The key of a project folder that is gone: the one recorded for it, else its computed one, never that of a folder
 * above, which `lookupProject` would reach. The text is all there is to compare.
 */
export function goneProjectKey(folder: string, env: NodeJS.ProcessEnv = process.env): string {
  const recorded = [...readRecords(env)].find(([, record]) => record.path !== undefined && comparable(record.path) === comparable(folder));
  return recorded?.[0] ?? projectKey(folder);
}

/** Which key a session in `cwd` uses: the one recorded for its project root, else a new one. Writes nothing. */
export function lookupProject(cwd: string, env: NodeJS.ProcessEnv = process.env): ProjectLookup {
  const typed = realRoot(contextRoot(cwd));
  // One spelling from here on: the disk's, on Windows.
  const root = onDiskName(typed);
  const warnings: string[] = [];
  const records = readRecords(env, warnings);
  const written = (key: string) => statSync(recordFile(env, key)).mtimeMs;
  // Saved under this spelling first, then the one written last.
  const own = [...records]
    .filter(([, record]) => record.path !== undefined && namesFolder(record.path, root, typed))
    .sort(([a, x], [b, y]) => Number(y.path === root) - Number(x.path === root) || written(b) - written(a));
  const keys = [...own.map(([key]) => key), ...unrecordedKeys([root, typed], env)];
  if (keys.length > 1) {
    warnings.push(`rein: this project has saved data under more than one key in ${projectsDir(env)}: ${keys.join(', ')}. rein uses ${keys[0]} and merges nothing; to use another one: rein context link <key>`);
  }
  if (own.length) return { root, key: keys[0]!, recorded: true, warnings };
  const found: ProjectLookup = { root, key: keys[0] ?? freeKey(root, records), recorded: false, warnings };
  const remote = originRemote(root);
  if (!remote) return found;
  const [moved] = [...records]
    .filter(([, record]) => record.remote === remote && record.path !== undefined && !existsSync(record.path))
    .sort(([a], [b]) => written(b) - written(a));
  if (moved) found.moved = { key: moved[0], path: moved[1].path! };
  return found;
}

/**
 * Points the project of `cwd` at the existing `key`, which keeps its context and takes this folder.
 * A key whose own folder still exists is not taken from it. Returns the project root.
 */
export function linkProject(cwd: string, key: string, env: NodeJS.ProcessEnv = process.env): string {
  // Only a name listed there, so never "", "." or a path.
  if (!projectKeys(env).includes(key) || !statSync(join(projectsDir(env), key)).isDirectory()) {
    throw new UsageError(`No project "${key}" in ${projectsDir(env)}.`);
  }
  const typed = realRoot(contextRoot(cwd));
  const root = onDiskName(typed);
  const owner = readRecord(recordFile(env, key))?.path;
  if (owner !== undefined && !namesFolder(owner, root, typed) && existsSync(owner)) {
    throw new UsageError(`${key} belongs to ${owner}, which still exists; run it there, or move that folder first`);
  }
  writeRecord(env, key, { name: projectName(root), path: root, remote: originRemote(root) });
  for (const [other, record] of readRecords(env)) {
    if (other !== key && record.path !== undefined && namesFolder(record.path, root, typed)) writeRecord(env, other, { path: undefined });
  }
  // A folder without a record is given one with no path: it keeps its files, and is no longer taken for this project.
  for (const other of unrecordedKeys([root, typed], env)) writeRecord(env, other, { path: undefined });
  return root;
}

/** Whether the user chose, on this machine, to have git track the `.rein/`, or the specs, of the project under `key`. */
function choseToTrack(env: NodeJS.ProcessEnv, key: string, what: 'rein' | 'specs' = 'rein'): boolean {
  try {
    return readRecord(recordFile(env, key))?.tracking?.[what] === true;
  } catch {
    return false; // A record that cannot be read chose nothing; `lookupProject` has already named it.
  }
}

/**
 * Whether git tracks the specs of the project whose main checkout is `root`: its `config.json` asks
 * for it, this machine chose it, and they are in the repository (ADR 0011, section 3).
 */
export function specsTracked(root: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (readSpecsMode(root).mode !== 'tracked' || readStorage(root).mode !== 'repo' || !inWorkTree(root)) return false;
  return choseToTrack(env, lookupProject(root, env).key, 'specs');
}

/**
 * What git says of `.rein/`, counting the `.gitignore` rein writes before its first file there while
 * this machine has not chosen to track it.
 */
function reinState(root: string, tracking: boolean): IgnoreState {
  const state = ignoreState(root);
  if (state !== 'tracked' || tracking || !inWorkTree(root) || ignoreFileOf(root) !== 'none') return state;
  return tracksReinFiles(root) ? 'ignored-tracked' : 'ignored';
}

/**
 * Where the context and the ADRs go (ADR 0011, section 1). In `repo` mode they are in `.rein/`,
 * unless the repository keeps files of `.rein/` in git and this machine did not choose that: then
 * rein writes nothing of the user's there. A `.rein/` that leads elsewhere through a link gets
 * nothing either.
 */
function filesPlace(root: string, mode: StorageMode, tracking: boolean): StorageMode {
  if (mode !== 'repo') return 'external';
  if ([CONTEXT_SEGMENTS, ['adr']].some((parts) => reinPathProblem(root, ...parts))) return 'external';
  if (tracking || !inWorkTree(root)) return 'repo';
  return reinState(root, false) === 'ignored' ? 'repo' : 'external';
}

/**
 * Writes rein's `.rein/.gitignore` before rein, or a session it starts, writes there, unless this
 * machine chose to track `.rein/` or the project is not in git (ADR 0011, section 1). `root` is the
 * folder that holds the `.rein/`. True when this call wrote the file.
 */
export function ignoreReinDir(root: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return inWorkTree(root) && !choseToTrack(env, lookupProject(root, env).key) && writeReinIgnore(root, specsTracked(root, env));
}

/** Where a project's storage stands on this machine (ADR 0007, section 2; ADR 0011, section 1). */
export interface ProjectStorage {
  /** The project's main checkout, the same from every worktree (a real path): where `.rein/config.json` is. */
  root: string;
  /** The key of the project's private folder. */
  key: string;
  /** The mode: what `.rein/config.json` says, else `repo` in git. */
  mode: StorageMode;
  /** Where the context and the ADRs go: not in `.rein/` while the repository tracks it and this machine did not choose that. */
  filesIn: StorageMode;
  /** This machine chose to have git track `.rein/`. */
  tracking: boolean;
  /** One line for each thing to tell the user: an invalid file, or files kept outside a tracked `.rein/`. */
  notes: string[];
}

/** The words of `rein project store` and the settings screen: the menu's catalog, English when none is given. */
export type StorageTexts = MenuTexts['storage'];
const EN: StorageTexts = MENU_TEXTS.en.storage;

/** What was wrong with `config.json`, in the user's language. */
function problemText(t: StorageTexts, problem: ConfigProblem): string {
  if (problem.kind === 'unreadable') return t.configRead(problem.file, problem.message);
  return { json: t.configJson, object: t.configObject, value: t.configValue, board: t.configBoard, specs: t.configSpecs }[problem.kind](problem.file);
}

/** A path as the user reads it: under the project, from its root; under home, with ~; elsewhere, whole. */
export function shown(root: string, path: string): string {
  if (terminalWidth(process.stdout) !== undefined) return shortPath(path, root);
  return path.startsWith(`${root}${sep}`) ? relative(root, path) : path;
}

/** `assertReinPath`, with the refusal in the user's language. */
function inRein(t: StorageTexts, root: string, ...parts: string[]): void {
  try {
    assertReinPath(root, ...parts);
  } catch (err) {
    if (!(err instanceof PathRefusal)) throw err;
    const path = shown(root, err.path);
    const what = err.kind === 'link' ? t.pathLink(path) : t.pathLeaves(path, root, err.real ?? '');
    throw new RefusedError(`${what} ${t.nothingChanged}`);
  }
}

/** Reads where the project of `cwd` keeps its files. Writes nothing. */
export function projectStorage(cwd: string, env: NodeJS.ProcessEnv = process.env, t: StorageTexts = EN): ProjectStorage {
  const { root, key } = lookupProject(cwd, env);
  const { mode, problem } = readStorage(root);
  const notes: string[] = [];
  if (problem) notes.push(t.ignoringConfig(problemText(t, problem)));
  const board = readBoardMode(root);
  if (board.problem) notes.push(problemText(t, board.problem));
  const tracking = choseToTrack(env, key);
  const filesIn = filesPlace(root, mode, tracking);
  if (mode === 'repo' && filesIn === 'external') notes.push(t.keptOutside);
  if (mode === 'repo') {
    for (const folder of ['specs', 'boards', 'board', 'memory', 'runs']) if (!keepsOut(join(root, REIN_DIR, folder))) notes.push(t.notKeptOut(`${REIN_DIR}/${folder}`));
  }
  return { root, key, mode, filesIn, tracking, notes };
}

/** What `projectPaths` already told this process, so a team's many sessions say it once. */
const told = new Set<string>();

/** Where rein writes a project's files, for the mode in use (ADR 0007, section 4). */
export interface ProjectPaths {
  root: string;
  key: string;
  mode: StorageMode;
  /** The folder the project's context ends up in: `<root>/.rein/personas/en` (layer 3), or private. */
  context: string;
  /** The text of `{{ADR_DIR}}`: where the architect keeps ADRs when the repository has no folder of its own. */
  adr: string;
  /** The folder of the project's short specs: `<root>/.rein/specs`, or private in external mode (ADR 0011, section 2). */
  specs: string;
  /** Where prune keeps the boards of the runs it deletes: `<root>/.rein/boards`, or private in external mode. */
  boards: string;
  /** The folder of the team's notes (ADR 0023): `<root>/.rein/memory`, or private in external mode. */
  memory: string;
  /** The board the project's teams share, when `boardMode` says so: `<root>/.rein/board/board.md`, or private. */
  projectBoard: string;
  boardMode: BoardMode;
  /** In repo mode, the folder of the runs' work folders (`<root>/.rein/runs`); without it, a run's is `<stateDir>/<run>`. */
  runs?: string;
}

/**
 * The paths of the project of `cwd`, as `projectStorage` places them. `warn` gets each of its notes
 * once per process. Writes nothing.
 */
export function projectPaths(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  warn: (line: string) => void = (line) => printErr(line),
): ProjectPaths {
  const { root, key, mode, filesIn, tracking, notes } = projectStorage(cwd, env);
  for (const note of notes) {
    if (!told.has(`${root}\0${note}`)) warn(note);
    told.add(`${root}\0${note}`);
  }
  const keyDir = projectKeyDir(key, env);
  const boardMode = readBoardMode(root).mode;
  if (mode === 'external') {
    const [context, adr, specs, boards] = [contextFolder(keyDir), join(keyDir, 'adr'), join(keyDir, 'specs'), join(keyDir, 'boards')];
    const memory = join(keyDir, 'memory');
    return { root, key, mode, context, adr, specs, boards, memory, boardMode, projectBoard: join(keyDir, 'board', 'board.md') };
  }
  // Specs and boards ignore themselves, so they go into `.rein/` whatever git does with the rest of it,
  // unless the repository put a `.gitignore` there that lets them through.
  const runs = keepsOut(runsDir(root)) ? runsDir(root) : undefined;
  const kept = (folder: SelfIgnored) => (keepsOut(join(root, REIN_DIR, folder)) ? join(root, REIN_DIR, folder) : join(keyDir, folder));
  const specs = kept('specs');
  const shared = { boards: kept('boards'), memory: kept('memory'), boardMode, projectBoard: join(kept('board'), 'board.md') };
  // The repository's own folder wins; else a tracked `.rein/` carries the ADRs to each worktree, and an
  // ignored one would lose them at the next sweep, so they go to the main checkout.
  const own = join('docs', 'adr');
  const hasOwn = existsSync(join(checkoutRoot(cwd), own));
  if (filesIn === 'external') {
    return { root, key, mode, context: contextFolder(keyDir), adr: hasOwn ? own : join(keyDir, 'adr'), specs, ...shared, runs };
  }
  const adr = hasOwn ? own : reinState(root, tracking) === 'tracked' ? join(REIN_DIR, 'adr') : join(root, REIN_DIR, 'adr');
  return { root, key, mode, context: contextFolder(join(root, REIN_DIR)), adr, specs, ...shared, runs };
}

/**
 * The notes folder of a run: the one it started with while that holds notes, as for its specs, since a storage switch
 * moves them; else where the project keeps them now. The record can be written by a member, so only the two places a
 * project has are taken from it.
 */
export function notesFolder(run: { cwd: string; options: { memory?: string } }, env: NodeJS.ProcessEnv = process.env): string {
  const { root, key } = lookupProject(run.cwd, env);
  const places = [join(root, REIN_DIR, 'memory'), join(projectKeyDir(key, env), 'memory')];
  const kept = run.options.memory;
  return kept !== undefined && places.includes(kept) && listNotes(kept).length ? kept : projectPaths(run.cwd, env, () => {}).memory;
}

/** Whether a folder is somewhere rein keeps project files: in a git repository, or under a folder with `.rein/`. */
export function isProject(cwd: string): boolean {
  return repositoryRoot(cwd) !== undefined || existsSync(join(findProjectRoot(cwd), REIN_DIR));
}

/** What the menu and `rein project store` show of a project's files (ADR 0007, section 6). */
export interface StorageState extends ProjectStorage {
  /** What git says of `.rein/`, counting the `.gitignore` rein is about to write (`reinState`). */
  ignore: IgnoreState;
  /** `rein` also while the file is still to be written. */
  ignoreFile: IgnoreFile;
  /** Set when git ignores `.rein/` and rein's own `.gitignore` is not there: `file:line` of the rule, or '' if git does not say. */
  otherRule?: string;
  /** With `otherRule`: the rule is only on this machine (git's exclude file), so the repository's other clones would track `.rein/`. */
  otherLocal?: boolean;
}

/** Where a project's files are kept, and whether git ignores `.rein/`. Writes nothing, and works outside a project too. */
export function storageState(cwd: string, env: NodeJS.ProcessEnv = process.env, t: StorageTexts = EN): StorageState {
  const storage = projectStorage(cwd, env, t);
  const ignore = reinState(storage.root, storage.tracking);
  let ignoreFile = ignoreFileOf(storage.root);
  if (ignoreFile === 'none' && ignore !== 'tracked' && ignoreState(storage.root) === 'tracked') ignoreFile = 'rein';
  if (ignore === 'tracked' || ignoreFile !== 'none') return { ...storage, ignore, ignoreFile };
  const otherRule = ignoreRule(storage.root);
  return { ...storage, ignore, ignoreFile, otherRule, ...(isLocalRule(storage.root, otherRule) ? { otherLocal: true } : {}) };
}

/** Where the project files of a mode are: the context and ADRs the setup and the architect write. */
function storageDirs(root: string, key: string, mode: StorageMode, env: NodeJS.ProcessEnv): Record<'context' | 'adr', string> {
  const base = mode === 'repo' ? join(root, REIN_DIR) : projectKeyDir(key, env);
  return { context: contextFolder(base), adr: join(base, 'adr') };
}

/** Every file below `dir`, as paths relative to it. A symbolic link is refused: rein does not move one. */
export function filesBelow(dir: string, path = '', t: StorageTexts = EN): string[] {
  let entries;
  try {
    entries = readdirSync(join(dir, path), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const rel = join(path, entry.name);
    if (entry.isSymbolicLink()) throw new RefusedError(`${t.link(join(dir, rel))} ${t.nothingChanged}`);
    if (entry.isDirectory()) return filesBelow(dir, rel, t);
    return entry.isFile() ? [rel] : [];
  });
}

/**
 * The files of the project's `kind` that follow the storage mode. The folder of the context files holds personas too,
 * and a persona stays where it is: only a complement (a built-in's name, or `all`) moves (ADR 0017).
 */
function storedFiles(dirs: Record<'context' | 'adr', string>, kind: 'context' | 'adr', t: StorageTexts): string[] {
  const files = filesBelow(dirs[kind], '', t);
  if (kind === 'adr') return files;
  const names = new Set([ALL_COMPLEMENT, ...builtinPersonaNames()]);
  return files.filter((file) => file.endsWith('.md') && names.has(file.slice(0, -3)));
}

export interface StorageMove {
  from: string;
  to: string;
}

export interface StorageOptions {
  /**
   * The ids of the project's teams that are running: refused while there is one, except the caller's
   * own, `REIN_TEAM_RUN` (the lead asks from inside its team) (ADR 0007, section 7).
   */
  activeRuns: (root: string) => string[];
  /** How many active members a run has, to ask for a refresh when the caller's own team has some. Left out: none. */
  activeMembers?: (run: string) => number;
  /**
   * `true` writes `.rein/.gitignore`; `false` deletes it (only rein's own) and records that this
   * machine tracks `.rein/`; left out keeps it as it is.
   */
  gitignore?: boolean;
  env?: NodeJS.ProcessEnv;
  /** How long to wait for another rein switching the same project (default 5 s). */
  lockTimeoutMs?: number;
  /** The words of every line and refusal: the menu's catalog (`textsFor(lang).storage`); left out, English. */
  texts?: StorageTexts;
}

export interface StoragePlan {
  /** The mode in use, and the one asked for. */
  from: StorageMode;
  mode: StorageMode;
  /** Where the context and the ADRs are, and where the switch leaves them (`ProjectStorage.filesIn`). */
  place: { from: StorageMode; to: StorageMode };
  moves: StorageMove[];
  /** How many of `moves`, the first ones, are context and ADRs: they go to `place.to`, the rest to `mode`. */
  placed: number;
  /** The folders with files that stay behind, because the caller's own team runs and names them. */
  stays: string[];
  /** What `setStorage` is about to do, for a question before it does. */
  lines: string[];
}


/** Refuses while a team of the project runs, the caller's own (`REIN_TEAM_RUN`) apart. */
function refuseRunning(root: string, activeRuns: StorageOptions['activeRuns'], env: NodeJS.ProcessEnv, t: StorageTexts): void {
  const running = activeRuns(root).filter((run) => run !== env.REIN_TEAM_RUN);
  if (running.length === 0) return;
  const stops = running.map((run) => t.stop(run)).join(` ${t.and} `);
  throw new RefusedError(`${t.running(running.join(', '), running.length, stops)} ${t.nothingChanged}`);
}

/**
 * Runs `fn` holding the project's lock, `projects/<key>/store.lock`: one rein at a time switches the
 * project's files or takes its board.
 */
export function withProjectLock<T>(key: string, env: NodeJS.ProcessEnv, fn: () => T, t: StorageTexts = EN, timeoutMs?: number): T {
  const lock = { dir: projectKeyDir(key, env), timeoutMs };
  let held = false;
  try {
    return withRunLock(
      'store',
      () => {
        held = true;
        return fn();
      },
      lock,
    );
  } catch (err) {
    // Busy from inside `fn` is another lock, a run's: its own message names it.
    if (err instanceof RunBusyError && !held) throw new RefusedError(`${t.locked(join(lock.dir, 'store.lock'))} ${t.nothingChanged}`);
    throw err;
  }
}

/**
 * What switching `root`'s files to `mode` would do, or why it cannot: a team is running, a symbolic
 * link is in the way, a destination file exists (all listed). Writes nothing.
 */
export function planStorage(root: string, mode: StorageMode, opts: StorageOptions): StoragePlan {
  const env = opts.env ?? process.env;
  const t = opts.texts ?? EN;
  if (!isProject(root)) throw new RefusedError(`${t.notProject(root)} ${t.nothingChanged}`);
  refuseRunning(root, opts.activeRuns, env, t);
  const { key, mode: from, filesIn, tracking } = projectStorage(root, env, t);
  inRein(t, root);
  for (const parts of [CONTEXT_SEGMENTS, ['adr'], ['config.json']]) inRein(t, root, ...parts);
  for (const folder of SELF_IGNORED_FOLDERS) inRein(t, root, folder, '.gitignore');
  const config = readStorage(root);
  if (config.problem) throw new RefusedError(`${t.configInvalid(problemText(t, config.problem))} ${t.nothingChanged}`);
  if (opts.gitignore !== undefined) {
    inRein(t, root, '.gitignore');
    if (!opts.gitignore && ignoreFileOf(root) === 'edited') {
      throw new RefusedError(`${t.gitignoreEdited(join(REIN_DIR, '.gitignore'))} ${t.nothingChanged}`);
    }
  }

  const place = { from: filesIn, to: filesPlace(root, mode, opts.gitignore === undefined ? tracking : !opts.gitignore) };
  // Into `.rein/` goes all that is kept outside. Out of it, only what rein kept there for this user:
  // in a repository that tracks `.rein/` on its own, the files there are the repository's.
  const source = place.to === 'repo' ? 'external' : place.from === 'repo' ? 'repo' : undefined;
  const moves: StorageMove[] = [];
  if (source) {
    const sources = storageDirs(root, key, source, env);
    const target = storageDirs(root, key, place.to, env);
    for (const kind of ['context', 'adr'] as const) {
      for (const file of storedFiles(sources, kind, t)) moves.push({ from: join(sources[kind], file), to: join(target[kind], file) });
    }
  }
  const placed = moves.length;
  // Specs, board archives and the project board ignore themselves: they follow the mode, whatever git
  // does with `.rein/`. A folder the repository lets through is not rein's to move (ADR 0011, section 2).
  const own = env.REIN_TEAM_RUN;
  const ownRuns = own !== undefined && opts.activeRuns(root).includes(own);
  const stays: string[] = [];
  for (const folder of SELF_IGNORED_FOLDERS) {
    const inRepo = join(root, REIN_DIR, folder);
    if (!keepsOut(inRepo)) continue;
    const kept = join(projectKeyDir(key, env), folder);
    const [source, target] = mode === 'repo' ? [kept, inRepo] : [inRepo, kept];
    // Specs the repository committed, and this machine did not choose to track, are not rein's to take out; nor any note it committed.
    const tracked = folder === 'memory' ? trackedNotes : folder === 'specs' && !choseToTrack(env, key, 'specs') ? trackedSpecs : undefined;
    const theirs = tracked && source === inRepo ? new Set(tracked(root).map(comparable)) : undefined;
    // The notes' index is written again where they go: both places may have one.
    const files = theirs?.has(comparable(`${REIN_DIR}/${folder}`))
      ? []
      : filesBelow(source, '', t).filter(
          (file) => file !== '.gitignore' && !(folder === 'memory' && file === NOTES_INDEX) && !theirs?.has(comparable(`${REIN_DIR}/${folder}/${file}`)),
        );
    // The record of the caller's own team names its specs, board and notes; an archive is read by nobody.
    if (ownRuns && folder !== 'boards' && files.length) stays.push(folder);
    else moves.push(...files.map((file) => ({ from: join(source, file), to: join(target, file) })));
  }
  const taken = moves.filter((move) => lstatSync(move.to, { throwIfNoEntry: false }) !== undefined);
  if (taken.length) {
    const list = taken.map((move) => `  ${shown(root, move.from)}\n  ${shown(root, move.to)}`).join('\n');
    throw new RefusedError(`${t.collisions(taken.length, list)}\n${t.nothingMoved}`);
  }
  const lines = moves.length ? [t.toMove(moves.length, t.where[placed ? place.to : mode]), ...moves.map((move) => moveLine(root, move))] : [];
  if (stays.length) lines.push(t.staysWhileRunning(stays.join(', '), mode));
  return { from, mode, place, moves, placed, stays, lines };
}

function moveLine(root: string, move: StorageMove): string {
  return `  ${shown(root, move.from)} -> ${shown(root, move.to)}`;
}

/** Removes `dir` and its parents up to `stop`, while they are empty. */
function removeEmptyDirs(dir: string, stop: string): void {
  for (let at = dir; at !== stop && at.startsWith(`${stop}${sep}`); at = dirname(at)) {
    try {
      rmdirSync(at);
    } catch {
      return; // Not empty: something else is in it.
    }
  }
}

/** Copies each move without overwriting and reads the copy back; on any failure removes the copies made. */
export function copyMoves(root: string, moves: StorageMove[], t: StorageTexts): string[] {
  const made: string[] = [];
  try {
    for (const { from, to } of moves) {
      const inRepo = relative(join(root, REIN_DIR), to);
      if (!inRepo.startsWith('..')) inRein(t, root, ...inRepo.split(sep));
      mkdirSync(dirname(to), { recursive: true });
      try {
        copyNewFile(from, to);
      } catch (err) {
        // A copy that stopped halfway is ours to remove; an existing file is someone else's.
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') rmSync(to, { force: true });
        throw err;
      }
      made.push(to);
      if (!readFileSync(from).equals(readFileSync(to))) throw new Error(`the copy ${to} differs from ${from}`);
    }
  } catch (err) {
    removeCopies(made);
    throw err;
  }
  return made;
}

function removeCopies(made: string[]): void {
  for (const copy of [...made].reverse()) rmSync(copy, { force: true });
}

/**
 * Switches where the project's files are kept, and says what it did (ADR 0007, section 7): the
 * files are copied and checked, the choice is written, and only then are the old ones deleted, so
 * a failure never leaves the project without them. Runs under the project's lock.
 */
export function setStorage(root: string, mode: StorageMode, opts: StorageOptions): string[] {
  const env = opts.env ?? process.env;
  if (!isProject(root)) planStorage(root, mode, opts); // Refuses, naming why.
  const project = lookupProject(root, env);
  return withProjectLock(project.key, env, () => applyStorage(root, mode, opts, project), opts.texts, opts.lockTimeoutMs);
}

type ChoiceOptions = Pick<StorageOptions, 'activeRuns' | 'env' | 'lockTimeoutMs' | 'texts'>;

/** Runs `apply` under the project's lock, once nothing stands in the way of changing `config.json`. */
function changeConfig(root: string, opts: ChoiceOptions, apply: (project: ProjectLookup, env: NodeJS.ProcessEnv, t: StorageTexts) => string[]): string[] {
  const env = opts.env ?? process.env;
  const t = opts.texts ?? EN;
  if (!isProject(root)) throw new RefusedError(`${t.notProject(root)} ${t.nothingChanged}`);
  const project = lookupProject(root, env);
  const checked = () => {
    refuseRunning(root, opts.activeRuns, env, t);
    inRein(t, root);
    inRein(t, root, 'config.json');
    const { problem } = readStorage(root);
    if (problem) throw new RefusedError(`${t.configInvalid(problemText(t, problem))} ${t.nothingChanged}`);
    return apply(project, env, t);
  };
  return withProjectLock(project.key, env, checked, t, opts.lockTimeoutMs);
}

/** Records which board the project's teams get from now on. Refused while another team of the project runs. */
export function setBoardMode(root: string, board: BoardMode, opts: ChoiceOptions): string[] {
  return changeConfig(root, opts, (_project, env, t) => {
    ignoreReinDir(root, env);
    writeChoice(root, { board });
    return [`rein: ${t.boardLine(board)}.`];
  });
}

/**
 * Has git track the project's specs, or not: records the choice in `config.json` and on this machine,
 * and writes the `.gitignore` files to match (ADR 0011, section 3). `tracked` is refused outside the
 * repository mode, and when a rule rein did not write would still hide the specs.
 */
export function setSpecsMode(root: string, specs: SpecsMode, opts: ChoiceOptions): string[] {
  return changeConfig(root, opts, (project, env, t) => {
    inRein(t, root, '.gitignore');
    inRein(t, root, 'specs', '.gitignore');
    const inRepo = readStorage(root).mode === 'repo' && inWorkTree(root);
    const tracked = specs === 'tracked';
    if (tracked && !inRepo) throw new RefusedError(`${t.specsNeedRepo} ${t.nothingChanged}`);
    ignoreReinDir(root, env);
    if (tracked) trackSpecs(root, t);
    else if (inRepo) {
      syncReinIgnore(root, false);
      prepareSelfIgnored(root, 'specs');
    }
    writeChoice(root, { specs });
    recordTracking(env, project, 'specs', tracked);
    const lines = [`rein: ${t.specsLine(tracked, shown(root, projectPaths(root, env, () => {}).specs))}`];
    if (!tracked && inRepo && trackedSpecs(root).length) lines.push(t.specsStillTracked);
    return lines;
  });
}

/** Lets git see `.rein/specs/`, or puts its `.gitignore` files back and names the rule that still hides them. */
function trackSpecs(root: string, t: StorageTexts): void {
  const files = [join(root, REIN_DIR, '.gitignore'), join(root, REIN_DIR, 'specs', '.gitignore')];
  const before = files.map((file) => (existsSync(file) ? readFileSync(file, 'utf8') : undefined));
  syncReinIgnore(root, true);
  unignoreSpecs(root);
  const rule = specsIgnoreRule(root);
  if (!rule) return;
  files.forEach((file, i) => before[i] !== undefined && writeFileAtomic(file, before[i]));
  throw new RefusedError(`${t.specsIgnoredBy(rule)} ${t.nothingChanged}`);
}

/** Writes or deletes `.rein/.gitignore` (ADR 0007, section 3) and says what it did and what git still tracks. */
function applyGitignore(root: string, on: boolean, t: StorageTexts, specs = false): string[] {
  const lines: string[] = [];
  const reinDir = join(root, REIN_DIR);
  const file = join(REIN_DIR, '.gitignore');
  if (on) {
    lines.push(writeReinIgnore(root, specs) ? t.wroteIgnore(file) : t.ignoreExists(file));
    syncReinIgnore(root, specs);
    // Specs this machine tracks on purpose are not to be taken out.
    const tracked = [...trackedReinFiles(root), ...(specs ? [] : trackedSpecs(root))];
    if (tracked.length) {
      lines.push(t.stillTracked, ...tracked.map((name) => `  ${name}`));
      lines.push(t.untrack);
    }
    if (['teams', 'personas'].some((name) => existsSync(join(reinDir, name)))) lines.push(t.teamsPersonasLeave);
    return lines;
  }
  const ours = ignoreFileOf(root) === 'rein';
  if (ours) unlinkSync(join(root, file));
  // Another rule (the user's own .gitignore, a global one) can ignore .rein/ still: say so, not "tracks".
  if (ignoreState(root) === 'tracked') lines.push(ours ? t.deletedIgnore(file) : t.tracksNow);
  else lines.push(ours ? t.deletedStillIgnored(file, ignoreRule(root)) : t.ignoredByOther(ignoreRule(root)));
  return lines;
}

const isNames = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

/** The yes answers kept for the project `cwd` is in; an entry that is not what rein writes is left out. */
export function acceptedConnections(cwd: string, env: NodeJS.ProcessEnv = process.env): AcceptedConnection[] {
  const found = readRecord(recordFile(env, lookupProject(cwd, env).key))?.connection;
  if (!Array.isArray(found)) return [];
  return found.filter(
    (entry): entry is AcceptedConnection =>
      typeof entry === 'object' && entry !== null && typeof entry.configDir === 'string' && typeof entry.yours === 'string' && isNames(entry.keys) && isNames(entry.project) && isNames(entry.variables),
  );
}

/** The yes answers about an exported account kept for the project `cwd` is in. */
export function acceptedAccounts(cwd: string, env: NodeJS.ProcessEnv = process.env): AcceptedAccount[] {
  const found = readRecord(recordFile(env, lookupProject(cwd, env).key))?.account;
  if (!Array.isArray(found)) return [];
  return found.filter(
    (entry): entry is AcceptedAccount =>
      typeof entry === 'object' && entry !== null && typeof entry.configDir === 'string' && typeof entry.host === 'string' && typeof entry.source === 'string' && isNames(entry.names),
  );
}

/** The yes answers about profiles kept for the project `cwd` is in. */
export function acceptedProfiles(cwd: string, env: NodeJS.ProcessEnv = process.env): AcceptedProfile[] {
  const found = readRecord(recordFile(env, lookupProject(cwd, env).key))?.profiles;
  if (!Array.isArray(found)) return [];
  return found.filter(
    (entry): entry is AcceptedProfile =>
      typeof entry === 'object' && entry !== null && typeof entry.profile === 'string' && typeof entry.origin === 'string' && typeof entry.file === 'string' && (entry.via === 'address' || entry.via === 'choice'),
  );
}

/** The profile saved for the project `cwd` is in (`rein profile use`), if any. */
export function savedProfile(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const name = readRecord(recordFile(env, lookupProject(cwd, env).key))?.profile;
  return typeof name === 'string' && name !== '' ? name : undefined;
}

/** Saves the profile this project's sessions use; `undefined` takes it back. */
export function saveProfile(cwd: string, name: string | undefined, env: NodeJS.ProcessEnv = process.env): void {
  const lookup = lookupProject(cwd, env);
  const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
  writeRecord(env, lookup.key, { ...own, profile: name });
}

/** The profiles chosen for the team named `team` in the project `cwd` is in (none: an empty choice). Only well-formed names are kept. */
export function teamProfileChoice(cwd: string, team: string, env: NodeJS.ProcessEnv = process.env): TeamProfileChoice {
  const found = readRecord(recordFile(env, lookupProject(cwd, env).key))?.teamProfiles;
  const entry: unknown = typeof found === 'object' && found !== null && Object.hasOwn(found, team) ? (found as Record<string, unknown>)[team] : undefined;
  const object = typeof entry === 'object' && entry !== null ? (entry as { default?: unknown; byMember?: unknown }) : {};
  const byMember = typeof object.byMember === 'object' && object.byMember !== null ? Object.entries(object.byMember).filter((pair): pair is [string, string] => typeof pair[1] === 'string') : [];
  return { ...(typeof object.default === 'string' ? { default: object.default } : {}), byMember: Object.fromEntries(byMember) };
}

/** Keeps the profiles chosen for the team `team` in this project's private record; an empty choice takes the entry away. Never the team's own file. */
export function saveTeamProfileChoice(cwd: string, team: string, choice: TeamProfileChoice, env: NodeJS.ProcessEnv = process.env): void {
  const lookup = lookupProject(cwd, env);
  const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
  const old = readRecord(recordFile(env, lookup.key))?.teamProfiles;
  const kept: Record<string, TeamProfileChoice> = typeof old === 'object' && old !== null ? { ...old } : {};
  if (choice.default === undefined && Object.keys(choice.byMember).length === 0) delete kept[team];
  else kept[team] = choice;
  writeRecord(env, lookup.key, { ...own, teamProfiles: kept });
}

/** The private `project.json` of the project `cwd` is in: it holds the yes answers, so a session may not edit it. */
export function projectRecordPath(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return recordFile(env, lookupProject(cwd, env).key);
}

/** How many answers a project keeps: a team's members can each have a branch of their own. */
const MAX_ACCEPTED = 20;

/** Keeps a yes answer in the project's record (the newest last). */
export function acceptConnection(cwd: string, entry: AcceptedConnection, env: NodeJS.ProcessEnv = process.env): void {
  const lookup = lookupProject(cwd, env);
  const kept = acceptedConnections(cwd, env).filter((old) => JSON.stringify(old) !== JSON.stringify(entry));
  // A project that seems to have moved keeps no path, or nobody would ask about the move again.
  const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
  writeRecord(env, lookup.key, { ...own, connection: [...kept, entry].slice(-MAX_ACCEPTED) });
}

/** Keeps a yes about an exported account (the newest last); one for the same folder, host and source is replaced. */
export function acceptAccount(cwd: string, entry: AcceptedAccount, env: NodeJS.ProcessEnv = process.env): void {
  const lookup = lookupProject(cwd, env);
  const kept = acceptedAccounts(cwd, env).filter((old) => old.configDir !== entry.configDir || old.host !== entry.host || old.source !== entry.source);
  const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
  writeRecord(env, lookup.key, { ...own, account: [...kept, entry].slice(-MAX_ACCEPTED) });
}

/** Keeps a yes about a profile (the newest last); one for the same profile and origin is replaced, so a new key at the same origin asks nothing. */
export function acceptProfile(cwd: string, entry: AcceptedProfile, env: NodeJS.ProcessEnv = process.env): void {
  const lookup = lookupProject(cwd, env);
  const kept = acceptedProfiles(cwd, env).filter((old) => old.profile !== entry.profile || old.origin !== entry.origin);
  const own = lookup.moved ? {} : { name: projectName(lookup.root), path: lookup.root, remote: originRemote(lookup.root) };
  writeRecord(env, lookup.key, { ...own, profiles: [...kept, entry].slice(-MAX_ACCEPTED) });
}

/** Records under the project's key whether this machine chose to have git track `.rein/`, or the specs. */
function recordTracking(env: NodeJS.ProcessEnv, { root, key, moved }: ProjectLookup, what: 'rein' | 'specs', tracked: boolean): void {
  const old = readRecord(recordFile(env, key))?.tracking;
  if (!tracked && !old?.[what]) return; // Nothing was chosen, so there is nothing to take back.
  // A project that seems to have moved keeps no path, or nobody would ask about the move again.
  const own = moved ? {} : { name: projectName(root), path: root, remote: originRemote(root) };
  const next = { ...old, [what]: tracked ? (true as const) : undefined };
  writeRecord(env, key, { ...own, tracking: next.rein || next.specs ? next : undefined });
}

/**
 * Makes git ignore `.rein/`, or records that this machine tracks it, and nothing else: the stored
 * `storage` choice and the files stay as they are. Refuses a `.gitignore` of the user's, and a link
 * in the way.
 */
export function setGitignore(root: string, on: boolean, opts: Pick<StorageOptions, 'env' | 'lockTimeoutMs' | 'texts'> = {}): string[] {
  const env = opts.env ?? process.env;
  const t = opts.texts ?? EN;
  if (!isProject(root)) throw new RefusedError(`${t.notProject(root)} ${t.nothingChanged}`);
  const project = lookupProject(root, env);
  const apply = () => {
    inRein(t, root);
    inRein(t, root, '.gitignore');
    if (!on && ignoreFileOf(root) === 'edited') {
      throw new RefusedError(`${t.gitignoreEdited(join(REIN_DIR, '.gitignore'))} ${t.nothingChanged}`);
    }
    const lines = applyGitignore(root, on, t, specsTracked(root, env));
    recordTracking(env, project, 'rein', !on);
    if (!on) {
      // What rein kept outside while nothing was chosen stays there until asked for.
      const kept = storageDirs(root, project.key, 'external', env);
      if (filesBelow(kept.context, '', t).length + filesBelow(kept.adr, '', t).length > 0) lines.push(t.stillOutside);
    }
    return lines;
  };
  return withProjectLock(project.key, env, apply, t, opts.lockTimeoutMs);
}

function applyStorage(root: string, mode: StorageMode, opts: StorageOptions, project: ProjectLookup): string[] {
  const env = opts.env ?? process.env;
  const t = opts.texts ?? EN;
  // Checked again under the lock: what it saw may have changed while the lock was waited for.
  const { from, place, moves, placed, stays } = planStorage(root, mode, opts);
  const ignoreBefore = ignoreState(root);
  const changed = place.from !== place.to || moves.length > 0;
  // Asked before anything moves: only the note below depends on it, and it must not fail a switch that worked.
  const own = env.REIN_TEAM_RUN;
  let members = 0;
  if (changed && own) {
    try {
      members = opts.activeMembers?.(own) ?? 0;
    } catch {
      members = 0;
    }
  }
  // Before anything is written in `.rein/`.
  const lines = opts.gitignore === true ? applyGitignore(root, true, t, specsTracked(root, env)) : [];
  if (opts.gitignore === undefined) ignoreReinDir(root, env);
  // As the new mode has it: specs can only be tracked in the repository.
  const tracked = mode === 'repo' && readSpecsMode(root).mode === 'tracked' && inWorkTree(root) && choseToTrack(env, project.key, 'specs');
  // Before a spec or a board gets there, git must already leave the folder out.
  for (const folder of SELF_IGNORED_FOLDERS) {
    const dir = `${join(root, REIN_DIR, folder)}${sep}`;
    if (moves.some((move) => move.to.startsWith(dir)) && !(folder === 'specs' && tracked)) prepareSelfIgnored(root, folder);
  }
  const made = copyMoves(root, moves, t);

  // From here the new mode is the project's, and the old files are only duplicates.
  // Always, even for the mode in use: the file is the answer the team's lead looks for before it asks.
  try {
    writeStorage(root, mode);
  } catch (err) {
    removeCopies(made); // The choice is not written: the old files are still the project's.
    throw err;
  }
  if (opts.gitignore === false) lines.push(...applyGitignore(root, false, t));
  if (opts.gitignore !== undefined) recordTracking(env, project, 'rein', !opts.gitignore);
  if (mode === 'repo') {
    syncReinIgnore(root, tracked);
    if (tracked) unignoreSpecs(root);
  }

  for (const { from: file } of moves) unlinkSync(file);
  const noteFolders = [join(root, REIN_DIR, 'memory'), join(projectKeyDir(project.key, env), 'memory')];
  if (moves.some((move) => noteFolders.includes(dirname(move.to)))) {
    for (const folder of noteFolders) if (!notesProblem(folder)) writeIndex(folder);
  }
  const source = place.to === 'repo' ? 'external' : 'repo';
  const stops = [
    ...Object.values(storageDirs(root, project.key, source, env)),
    ...SELF_IGNORED_FOLDERS.flatMap((folder) => [join(root, REIN_DIR, folder), join(projectKeyDir(project.key, env), folder)]),
  ];
  for (const { from: file } of moves) for (const stop of stops) removeEmptyDirs(dirname(file), stop);

  if (mode === 'external' && moves.some((move) => move.from.startsWith(`${join(root, REIN_DIR, 'specs')}${sep}`)) && trackedSpecs(root).length) {
    lines.push(t.specsStillTracked);
  }
  if (mode === 'repo' && place.to === 'external') lines.push(t.keptOutside);
  if (stays.length) lines.push(t.staysWhileRunning(stays.join(', '), mode));
  if (moves.length) {
    lines.unshift(t.moved(moves.length, t.where[placed ? place.to : mode]), ...moves.map((move) => moveLine(root, move)));
    if (placed && place.to === 'repo' && ignoreState(root) === 'tracked') lines.push(t.reviewBeforeCommit);
    if (placed && place.to === 'external' && ignoreBefore !== 'ignored') lines.push(t.commitRemoval);
  } else if (from === mode) {
    lines.unshift(t.keptAlready(t.where[mode]));
  } else {
    lines.unshift(t.keptNow(t.where[mode]));
  }
  if (members > 0 && own) lines.push(t.refresh(own));
  return lines;
}

/** The names of the teams saved in `dir`, sorted; none when the folder is not there. */
function savedTeamNames(dir: string): string[] {
  try {
    return readdirSync(dir).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -'.json'.length)).sort();
  } catch {
    return [];
  }
}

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
    if (own !== 'repo' && !isChosenFolder(own)) throw new RefusedError(`${file}: "worktrees" is not a choice rein wrote; fix or delete it`);
    const copy = own === 'repo' ? record!.worktreesCopyIgnored : own.copyIgnored;
    return { choice: own, source: 'project', ...(copy === true ? { copyIgnored: true } : {}) };
  }
  return all ? { choice: all, source: 'all', ...(all.copyIgnored ? { copyIgnored: true } : {}) } : { source: 'default' };
}

/** Whose choice it is, and that ignored files are copied to it when the user allowed that. */
const sourceShown = (t: StorageTexts, source: ChoiceSource, copyIgnored?: boolean): string =>
  copyIgnored ? t.worktreesCopies(t.worktreesSources[source]) : t.worktreesSources[source];

/** Where the worktrees of new teams go, as `rein project store` and, with its own `line`, the menu say it. */
export function worktreesLine(cwd: string, env: NodeJS.ProcessEnv = process.env, t: StorageTexts = EN, line = t.worktreesLine): string {
  try {
    const { choice, source, copyIgnored } = worktreesChoice(cwd, env);
    const root = realRoot(contextRoot(cwd));
    const place = choice === 'repo' ? repoPlace(root) : dirname(chosenRunFolder(choice, source, 'run', root));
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

/**
 * Sets where the worktrees of new teams go (ADR 0005, section 9.2), for the project of `cwd` or for all projects.
 * A folder is checked by the rules of section 9.6 with the folder an example run would have, and kept with its real
 * path and the mount point of its disk. Returns the lines to show; refuses before anything is written.
 */
export function setWorktrees(cwd: string, request: WorktreesRequest, opts: WorktreesOptions = {}): string[] {
  const { env = process.env, texts: t = EN, place = MENU_TEXTS.en.place } = opts;
  const { value, allProjects = false, copyIgnored = false } = request;
  const refuse = (why: string): never => {
    throw new RefusedError(`${why} ${t.nothingChanged}`);
  };
  if ((opts.platform ?? process.platform) === 'win32') refuse(t.worktreesNotOnWindows);
  // The choice says where rein writes: only the user's own terminal makes it.
  if (insideSession(env)) refuse(t.worktreesInSession);
  if (value === 'repo' && allProjects) refuse(t.worktreesRepoOneProject);
  if (!allProjects && !isProject(cwd)) refuse(t.notProject(cwd));
  const save = (choice: WorktreesChoice | undefined): void => {
    if (allProjects) saveAllProjectsChoice(env, choice === 'repo' ? undefined : choice);
    else saveProjectWorktrees(cwd, env, choice, t, copyIgnored);
  };
  const after = (): string[] => [
    ...(allProjects && isProject(cwd) && worktreesChoice(cwd, env).source === 'project' ? [t.worktreesOwnWins] : []),
    t.worktreesNextTeam,
  ];
  if (value === 'default') {
    save(undefined);
    return [...(isProject(cwd) ? [worktreesLine(cwd, env, t)] : []), ...after()];
  }

  const found = repositoryRoot(cwd);
  const repo = found === undefined ? undefined : realRoot(found);
  const root = repo ?? realRoot(cwd);
  if (value === 'repo' && repo === undefined) refuse(t.worktreesRepoNeedsGit);
  const named = value.startsWith('~/') ? join(home(), value.slice(2)) : value;
  if (value !== 'repo' && !isAbsolute(named)) refuse(t.worktreesNotFull(value));

  const run = `${runFolderName(root)}-team-01`;
  const source = allProjects ? 'all' : 'project';
  if (value === 'repo') {
    const why = repoPlaceRefusal(root, place);
    if (why) refuse(why);
  }
  const dir = value === 'repo' ? undefined : physical(resolve(named));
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
  if (dir !== undefined) {
    const disk = diskOf(dir, (path) => statSync(path).dev);
    if ('unreadable' in disk) refuse(place.unreadable(plain(dir), disk.unreadable));
    else if ('unwritable' in disk) refuse(place.unwritable(plain(dir)));
    else choice = { dir, mount: disk.mount, ...(copyIgnored ? { copyIgnored: true } : {}) };
  }
  save(choice);
  return [
    t.worktreesLine(plain(choice === 'repo' ? repoPlace(root) : dirname(runFolder(choice))), sourceShown(t, source, copyIgnored)),
    ...judged.warnings,
    ...(choice === 'repo' ? [t.worktreesRepoWarning] : []),
    ...after(),
  ];
}

/** What `rein project store` says with no mode: the mode, git's view of `.rein/`, and the files each mode holds. */
export function storageStatus(cwd: string, env: NodeJS.ProcessEnv = process.env, t: StorageTexts = EN): string[] {
  if (!isProject(cwd)) throw new RefusedError(t.notProject(cwd));
  const state = storageState(cwd, env, t);
  const tracked = specsTracked(state.root, env);
  const specs = shown(state.root, projectPaths(cwd, env, () => {}).specs);
  const lines = [...state.notes, t.kept(t.where[state.filesIn]), t.git[state.ignore], t.specsLine(tracked, specs), t.boardLine(readBoardMode(state.root).mode)];
  const asked = readSpecsMode(state.root);
  if (asked.problem) lines.push(problemText(t, asked.problem));
  // Asked for, and not so: say why.
  else if (asked.mode === 'tracked' && !tracked) lines.push(state.mode === 'repo' && inWorkTree(state.root) ? t.specsNotChosen : t.specsNeedRepo);
  for (const where of ['project', 'user'] as const) {
    const dir = where === 'project' ? join(state.root, REIN_DIR, 'teams') : join(reinConfigDir(env), 'teams');
    lines.push(t.teamsLine(t.teamsWhere[where], where === 'project' || terminalWidth(process.stdout) !== undefined ? shown(state.root, dir) : dir, savedTeamNames(dir)));
  }
  for (const mode of ['external', 'repo'] as const) {
    const dirs = storageDirs(state.root, state.key, mode, env);
    const files = (['context', 'adr'] as const).map((kind) => t.inDir(storedFiles(dirs, kind, t).length, shown(state.root, dirs[kind])));
    lines.push(t.statusLine(mode, files.join(', ')));
  }
  lines.push(worktreesLine(cwd, env, t));
  return lines;
}

function movedHint(moved: NonNullable<ProjectLookup['moved']>): string {
  return `This looks like the project formerly at ${moved.path}; to keep its context: rein context link ${moved.key}`;
}

/**
 * Where the `name` context file of each layer is for a session in `cwd`, and what to tell the user
 * before using the private one.
 */
export function contextFiles(cwd: string, name: string, env: NodeJS.ProcessEnv) {
  const { key, moved, warnings } = lookupProject(cwd, env);
  const dirs = contextDirs(checkoutRoot(cwd), key, env);
  const paths = Object.fromEntries(dirs.map(([layer, dir]) => [layer, join(dir, `${name}.md`)])) as Record<ContextLayer, string>;
  return { paths, notes: moved ? [...warnings, movedHint(moved)] : warnings };
}

/** Opens the user's editor on `path`, chosen as git does, so it may carry arguments (`code --wait`). */
function openEditor(path: string, env: NodeJS.ProcessEnv): void {
  const editor = editorCommand(path, env);
  // Ctrl+C reaches the editor too; rein waits for it to end, to clean up.
  const ignore = (): void => {};
  process.on('SIGINT', ignore);
  const { status, error } = spawnSync(editor.command, editor.args, { stdio: 'inherit', env: editor.env, windowsVerbatimArguments: editor.windowsVerbatimArguments });
  process.off('SIGINT', ignore);
  if (error) throw error;
  if (status !== 0) throw new RefusedError(`the editor "${editor.name}" failed; check VISUAL and EDITOR`);
}

/** Writes a project record, or says why not: that must not keep the user from what they came to do. */
function trySave(write: () => void, warn: (line: string) => void): boolean {
  try {
    write();
    return true;
  } catch (err) {
    warn(`rein: could not record this project: ${(err as Error).message}`);
    return false;
  }
}

/** Records the folder of a project under its key. */
function recordProject({ root, key, recorded }: ProjectLookup, env: NodeJS.ProcessEnv, warn: (line: string) => void): boolean {
  const saved = trySave(() => writeRecord(env, key, { name: projectName(root), path: root, remote: originRemote(root) }), warn);
  if (!recorded && !git(root, 'rev-parse', '--git-dir')) {
    warn(`rein: ${root} is not in git, so a move is not noticed: after moving it, run: rein context link ${key}`);
  }
  return saved;
}

/** Creates `path` empty; false when something is already there. */
function createFile(path: string): boolean {
  try {
    writeNewFile(path, '');
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
}

/** Whether the context file has text: spaces and line breaks are none. */
const hasText = (path: string): boolean => existsSync(path) && readFileSync(path, 'utf8').trim() !== '';

/** Waits until the person says, in the terminal, that they are done in the editor. */
export type EditorDone = () => void;

/**
 * Removes a new context file that got no text, with the `.gitignore` written for it (`ignore`), and
 * the folders made for it (`madeDir` is the first) while they are empty. False when the file has text.
 */
function discardEmpty(path: string, madeDir: string | undefined, ignore?: string): boolean {
  if (hasText(path)) return false;
  rmSync(path, { force: true });
  if (ignore !== undefined) rmSync(ignore, { force: true });
  if (madeDir === undefined) return true;
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    try {
      rmdirSync(dir);
    } catch {
      return true; // Not empty: something else is in it.
    }
    // On Windows `mkdirSync` gives the folder it made in the `\\?\` form.
    if (toNamespacedPath(resolve(dir)) === toNamespacedPath(resolve(madeDir))) return true;
  }
}

/** Where a context file goes without a flag: the repository's `.rein/personas/en/` for a project that keeps its files there, else this project's private folder. */
export function defaultContextLayer(cwd: string, env: NodeJS.ProcessEnv): ContextLayer {
  return projectStorage(cwd, env).mode === 'repo' ? 'repo' : 'project';
}

/** Records the text of a file the user has just edited by hand as seen; false when there is none to record. */
function markEdited(cwd: string, layer: ContextLayer, name: string, path: string, env: NodeJS.ProcessEnv, warn: (line: string) => void): boolean {
  try {
    const text = readContextFile(path);
    if (text === undefined) return false;
    markContextSeen(cwd, [{ layer, name, text }], env, warn);
    return true;
  } catch {
    return false; // A file that cannot be used is not recorded; the next session says why.
  }
}

/**
 * Refuses a write through a symbolic link on the way to a context file: in the repository's `.rein/`, where git commits
 * links, and in the user's layers, where any session of the user can write one. A link above the layer's root is the
 * user's own choice.
 */
function assertNoLinkAt(path: string, layer: ContextLayer): void {
  if (layer === 'repo') {
    assertReinPath(repoRootOf(path), ...CONTEXT_SEGMENTS, basename(path));
    return;
  }
  const base = contextBase(path);
  const problem = base === undefined ? undefined : configPathProblem(base, ...CONTEXT_SEGMENTS, basename(path));
  if (problem) throw new RefusedError(`${problem.path} is a symbolic link, and rein does not write through one. Nothing changed.`);
}

function editContext(cwd: string, name: string, chosen: ContextLayer | undefined, env: NodeJS.ProcessEnv, out: (line: string) => void, done?: EditorDone): void {
  const { paths, notes } = contextFiles(cwd, name, env);
  const layer = chosen ?? defaultContextLayer(cwd, env);
  // The default moved to the repository's folder: a private file at the old place is still read, so say where it is.
  if (chosen === undefined && layer === 'repo' && statSync(paths.project, { throwIfNoEntry: false })?.isFile()) {
    out(`rein: you also have a private file for this project, ${paths.project}: edit it with --project.`);
  }
  if (layer === 'project') notes.forEach(out);
  const path = paths[layer];
  assertNoLinkAt(path, layer);
  const madeDir = mkdirSync(dirname(path), { recursive: true });
  const created = createFile(path);
  const root = repoRootOf(path);
  const ignore = layer === 'repo' && ignoreReinDir(root, env) ? join(root, REIN_DIR, '.gitignore') : undefined;
  out(`rein: editing ${shownPath(path, checkoutRoot(cwd), process.stderr)}`);
  // Set while the editor may still have the file open: rein removes nothing then.
  let open = false;
  try {
    openEditor(path, env);
    // Notepad, or `code` without `--wait`, can hand the terminal back with the file still open. So the person says when
    // they are done, before rein reads what is there: on Windows always, elsewhere before a new empty file is removed.
    if (process.platform === 'win32' || (created && !hasText(path))) {
      open = true;
      if (done) {
        done();
        open = false;
      }
    }
  } finally {
    // An edit that wrote nothing leaves nothing, which would otherwise block a later `promote`.
    if (created && !open && discardEmpty(path, madeDir, ignore)) out(`rein: nothing written, so ${path} was removed.`);
    else if (layer === 'repo' && isIgnored(path)) out(EN.onlyHere);
    else if (layer === 'project') {
      // So the file is still found if the folder moves. A project that seems to have moved is left
      // unrecorded, or no session would ask about it again.
      const project = lookupProject(cwd, env);
      if (!project.moved) recordProject(project, env, out);
    }
    // This text came from the user's own hand: it is not a change made outside rein.
    markEdited(cwd, layer, name, path, env, out);
  }
}

/** The file `rein context new` has Claude write. */
export interface ContextTarget {
  path: string;
  layer: ContextLayer;
  /** Whether the file is there already: Claude reads it and proposes changes. */
  exists: boolean;
  /** What to tell the user before the session opens. */
  notes: string[];
}

/** Refuses a path with a control character: it goes into a prompt and the terminal, where a newline in a folder name could carry text of its own. */
export function assertPlainPath(path: string): void {
  if (/\p{Cc}/u.test(path)) throw new RefusedError(`${JSON.stringify(path)} has a control character; rename the folder`);
}

/**
 * Where the `name` context file goes for `layer`, the same place `rein context edit` resolves; without a layer, the repository's
 * `.rein/personas/en/` for a project that keeps its files there, else the private folder of this project. Writes nothing.
 */
export function contextTarget(cwd: string, name: string, layer: ContextLayer | undefined, env: NodeJS.ProcessEnv = process.env): ContextTarget {
  const chosen = layer ?? defaultContextLayer(cwd, env);
  const { paths, notes } = contextFiles(cwd, name, env);
  const path = paths[chosen];
  // The path goes into a prompt and the terminal: a control character (a newline in a folder name) could carry text of its own.
  assertPlainPath(path);
  return { path, layer: chosen, exists: statSync(path, { throwIfNoEntry: false })?.isFile() === true, notes: chosen === 'project' ? notes : [] };
}

/** Makes the target's folder ready, and git ignores `.rein/` until the user chooses; returns the lines to tell. */
export function prepareContextFile(cwd: string, target: ContextTarget, env: NodeJS.ProcessEnv = process.env): string[] {
  const { path, layer } = target;
  const out = [...target.notes];
  assertNoLinkAt(path, layer);
  mkdirSync(dirname(path), { recursive: true });
  if (layer === 'repo') ignoreReinDir(repoRootOf(path), env);
  if (layer === 'project') {
    const project = lookupProject(cwd, env);
    if (!project.moved) recordProject(project, env, (line) => out.push(line));
  }
  out.push(`rein: ${path} (${layer} layer${target.exists ? ', exists' : ''})`);
  if (layer === 'repo' && isIgnored(path)) out.push('rein: git ignores .rein/, so this stays on this machine until you have git track it.');
  return out;
}

/** The lines of each persona's own complement, summed over the user's, the project's private and the repository's layers as a session reads them, for the persona lists. */
export function personaContextLines(cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv = process.env): Map<string, number> {
  const lines = new Map<string, number>();
  try {
    const { key } = lookupProject(cwd, env);
    for (const [, dir] of contextDirs(checkoutRoot(cwd), key, env)) {
      for (const name of personas) {
        try {
          const text = readContextFile(join(dir, `${name}.md`));
          if (text !== undefined) lines.set(name, (lines.get(name) ?? 0) + lineCount(text));
        } catch {
          // A file that cannot be used is not instructions; `rein context status` says why.
        }
      }
    }
  } catch {
    // A list must not fail for a project it cannot read.
  }
  return lines;
}

/**
 * Moves the user's private file of this project into the repository, which must not have one. With
 * `replace` it goes to the main checkout's `.rein/personas/en/` and takes the place of the file there, and
 * its content counts as seen: the user approved that text before it came here (ADR 0007, section 5).
 */
function promoteContext(cwd: string, name: string, replace: boolean, env: NodeJS.ProcessEnv, out: (line: string) => void): void {
  const { paths, notes } = contextFiles(cwd, name, env);
  notes.forEach(out);
  const { project: from } = paths;
  if (!statSync(from, { throwIfNoEntry: false })?.isFile()) throw new RefusedError(`Nothing to promote: there is no ${from}.`);
  if (replace) {
    replaceContext(cwd, name, from, env, out);
    return;
  }
  const to = paths.repo;
  assertReinPath(repoRootOf(to), ...CONTEXT_SEGMENTS, basename(to));
  ignoreReinDir(repoRootOf(to), env);
  mkdirSync(dirname(to), { recursive: true });
  try {
    // Fails when anything is there, even a broken link. A rename would replace it, and cannot cross filesystems.
    copyNewFile(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    throw new RefusedError(`${to} already exists: merge ${from} into it by hand. Nothing changed.`);
  }
  unlinkSync(from);
  markEdited(cwd, 'repo', name, to, env, out);
  sayMoved(`rein: moved ${from} to ${to}.`, to, out);
}

/** After a file went into the repository's `.rein/`: what that means for git. */
function sayMoved(moved: string, to: string, out: (line: string) => void): void {
  if (!isIgnored(to)) out(`${moved} The repository shares it now: review it before you commit.`);
  else {
    out(moved);
    out(EN.onlyHere);
  }
}

/** The project's root, from the path of a context file of its repository (`<root>/.rein/personas/en/<name>.md`). */
function repoRootOf(path: string): string {
  return dirname(contextBase(path)!);
}

/** The file of a persona's context in the repository, as the record of seen files names it: `.rein/personas/en/<name>.md`. */
function repoContextFile(name: string): string {
  return [REIN_DIR, ...CONTEXT_SEGMENTS, `${name}.md`].join('/');
}

function replaceContext(cwd: string, name: string, from: string, env: NodeJS.ProcessEnv, out: (line: string) => void): void {
  const project = lookupProject(cwd, env);
  const file = repoContextFile(name);
  const to = join(project.root, file);
  assertReinPath(project.root, ...CONTEXT_SEGMENTS, `${name}.md`);
  ignoreReinDir(project.root, env);
  mkdirSync(dirname(to), { recursive: true });
  // Through a temporary file and a rename, so a reader sees the old text or the new, never half.
  // The file keeps the mode of the one it comes from (a private 0600 text stays private), as the copy before it did.
  writeFileAtomic(to, readFileSync(from), statSync(from).mode & 0o777);
  const text = readContextFile(to);
  if (text !== undefined) markContextSeen(cwd, [{ layer: 'repo', name, text }], env, out);
  unlinkSync(from);
  sayMoved(`rein: moved ${from} to ${to}, replacing the file there.`, to, out);
}

/**
 * Records that the user does not want the lead to set this project up, or takes that back (`undo`).
 * A project that seems to have moved is refused: recording it would end the question about the move.
 */
export function declineSetup(cwd: string, undo: boolean, env: NodeJS.ProcessEnv, out: (line: string) => void): void {
  const { root, key, moved, warnings } = lookupProject(cwd, env);
  warnings.forEach(out);
  if (moved) throw new RefusedError(`${movedHint(moved)}. Nothing changed.`);
  if (!undo) {
    writeRecord(env, key, { name: projectName(root), path: root, remote: originRemote(root), setup: 'declined' });
    out(`rein: a team's lead will not offer to set up ${root}. Take it back with: rein context decline --undo`);
  } else if (readRecord(recordFile(env, key))?.setup === 'declined') {
    writeRecord(env, key, { setup: undefined });
    out(`rein: a team's lead offers to set up ${root} again, while it has no project context.`);
  } else {
    out(`rein: the setup of ${root} was not declined; nothing changed.`);
  }
}

/** The project's root when the git question of the offer is worth asking: a work tree where this machine did not choose to track `.rein/` (ADR 0015, section 3). */
export function gitQuestionRoot(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const { root, tracking } = projectStorage(cwd, env);
  return inWorkTree(root) && !tracking ? root : undefined;
}

/** The context files in `dir` that some session would load: `all.md` first, then one per persona. */
function contextNames(dir: string, isPersona: (name: string) => boolean): string[] {
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return [];
  }
  const names = files.filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  return [...(names.includes('all') ? ['all'] : []), ...names.filter((n) => n !== 'all' && isPersona(n)).sort()];
}

/** Whether there is something in the context file, usable or not. */
function hasContent(path: string): boolean {
  try {
    return readContextFile(path) !== undefined;
  } catch {
    return true;
  }
}

/** Whether `dir` holds context that some session here would take. */
function isUsed(dir: string, personas: ReadonlySet<string>): boolean {
  return contextNames(dir, (n) => personas.has(n)).some((name) => hasContent(join(dir, `${name}.md`)));
}

/** What the lead of a team needs to set a project up (ADR 0003, section 3). */
export interface ProjectSetup {
  /** The private context folder of the project, where the lead writes. */
  context: string;
  /** The user's folder for every project, while it does not exist: then the lead suggests creating it. */
  global?: string;
}

/**
 * The setup a team in `cwd` should be offered, or undefined: the project has context already, private
 * or in the repository, the user declined, or it seems to have moved and its context is under another
 * key until it is linked. Writes nothing.
 */
export function pendingSetup(cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv = process.env): ProjectSetup | undefined {
  const { key, moved } = lookupProject(cwd, env);
  if (moved || readRecords(env).get(key)?.setup === 'declined') return undefined;
  const dirs = Object.fromEntries(contextDirs(checkoutRoot(cwd), key, env)) as Record<ContextLayer, string>;
  if (isUsed(dirs.project, personas) || isUsed(dirs.repo, personas)) return undefined;
  return {
    context: `${dirs.project}${sep}`,
    global: existsSync(dirs.global) ? undefined : `${dirs.global}${sep}`,
  };
}

/**
 * The folder of the user's context for this project, when sessions here already take some context
 * (from any layer); undefined while they take none, or while the project looks moved (a file written
 * under the new key would be left behind).
 */
export function contextInUse(cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const { key, moved } = lookupProject(cwd, env);
  if (moved) return undefined;
  const dirs = contextDirs(checkoutRoot(cwd), key, env);
  if (!dirs.some(([, dir]) => isUsed(dir, personas))) return undefined;
  return `${dirs.find(([layer]) => layer === 'project')![1]}${sep}`;
}

/** What `rein context status` shows: the key, each layer's files and the lines each persona gets. */
function contextStatus(cwd: string, personas: ReadonlySet<string>, only: string | undefined, env: NodeJS.ProcessEnv): string[] {
  const { root, key, moved, warnings } = lookupProject(cwd, env);
  const out = [...warnings, `Project: ${key}`, `Root:    ${shownPath(root)}`];
  if (moved) out.push(movedHint(moved));
  out.push('');

  const wanted = (name: string) => (only === undefined ? personas.has(name) : name === only);
  // Counts up to 99 line up.
  const count = (lines: number) => `${lines < 10 ? ' ' : ''}${linesLabel(lines)}`;
  /** Lines of each name's files, in every layer together. */
  const sizes = new Map<string, number>();
  for (const [layer, dir] of contextDirs(checkoutRoot(cwd), key, env)) {
    out.push(`${layer.padEnd(9)}${shownPath(dir, root)}`);
    const rows: string[] = [];
    for (const name of contextNames(dir, wanted)) {
      const row = (text: string) => rows.push(`         ${`${name}.md`.padEnd(14)} ${text}`);
      try {
        const text = readContextFile(join(dir, `${name}.md`));
        if (text === undefined) continue;
        const lines = lineCount(text);
        sizes.set(name, (sizes.get(name) ?? 0) + lines);
        const marks = contextCopyMarks(cwd, name, env).filter((mark) => mark.layer === layer);
        row([count(lines), ...marks.map((mark) => markLabel(mark, MENU_TEXTS.en.promptCopy))].join('  '));
      } catch (err) {
        row(`skipped: ${(err as Error).message}`);
      }
    }
    out.push(...(rows.length ? rows : ['         (no files)']));
  }

  const shared = sizes.get('all') ?? 0;
  const row = (name: string, lines: number) => {
    const over = lines > MAX_CONTEXT_LINES ? `  (over ${MAX_CONTEXT_LINES}: consider trimming it)` : '';
    return `  ${name.padEnd(18)} ${count(lines)}${over}`;
  };
  out.push('', 'Composed context per persona:');
  const own = only === undefined ? [...sizes.keys()].filter((name) => name !== 'all').sort() : [only];
  for (const name of own) out.push(row(name, shared + (sizes.get(name) ?? 0)));
  if (only === undefined) out.push(row('any other persona', shared));
  return out;
}

/**
 * Refuses a command that writes context, or changes which context is read, inside a Claude Code session and with no
 * terminal (ADR 0015, section 1): what every later session reads is the user's to approve, in a terminal of their own.
 * A session keeps `CLAUDECODE` in the `!` shortcut too, so the user runs these from another terminal.
 */
export function refuseContextWrite(command: string, env: NodeJS.ProcessEnv, terminal: boolean): void {
  if (insideSession(env)) {
    throw new RefusedError(`rein ${command} changes what later sessions read, so it does not run inside a Claude Code session. Run it in a terminal of your own. Nothing changed.`);
  }
  if (!terminal) {
    throw new RefusedError(`rein ${command} needs a terminal, to ask you before anything changes. Run it in one. Nothing changed.`);
  }
}

/**
 * `rein context …`, from the arguments after "context". `terminal` is whether stdin and stdout are terminals, false unless the
 * caller says so; the real command passes it. `done` asks the person after `edit`; without it, a new file is never removed
 * when the editor may still be open.
 */
export function runContext(
  argv: string[],
  personas: ReadonlySet<string>,
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
  out: (line: string) => void = (line) => printOut(line),
  terminal = false,
  done?: EditorDone,
): void {
  const [command = 'status', ...args] = argv;
  const known = command === 'edit' ? ['--repo', '--global', '--project'] : command === 'decline' ? ['--undo'] : command === 'promote' ? ['--replace'] : [];
  const flags = args.filter((arg) => known.includes(arg));
  const [argument, ...rest] = args.filter((arg) => !flags.includes(arg));
  // The name of a context file: `all` or a persona's.
  const fileName = (name: string): string => {
    const names = new Set(['all', ...personas]);
    if (!names.has(name)) throw unknownPersona(name, names);
    return name;
  };
  const named = argument !== undefined && !argument.startsWith('-');
  if (command === 'edit' || command === 'promote' || command === 'link' || command === 'decline') refuseContextWrite(`context ${command}`, env, terminal);

  if (!rest.length && command === 'status') {
    if (argument !== undefined && !personas.has(argument)) throw unknownPersona(argument, personas);
    for (const line of contextStatus(cwd, personas, argument, env)) out(line);
    return;
  }
  if (!rest.length && command === 'edit' && named && flags.length <= 1) {
    const layer = flags[0] === '--repo' ? 'repo' : flags[0] === '--global' ? 'global' : flags[0] === '--project' ? 'project' : undefined;
    editContext(cwd, fileName(argument), layer, env, out, done);
    return;
  }
  if (!rest.length && command === 'promote' && named && flags.length <= 1) {
    promoteContext(cwd, fileName(argument), flags.length === 1, env, out);
    return;
  }
  if (command === 'decline' && argument === undefined && flags.length <= 1) {
    declineSetup(cwd, flags.length === 1, env, out);
    return;
  }
  if (!rest.length && command === 'link' && argument !== undefined) {
    const root = linkProject(cwd, argument, env);
    out(`rein: ${root} now uses the private context of ${argument}.`);
    return;
  }
  throw new UsageError(
    'Usage: rein context [status [<persona>]] | new [<all|persona>...] [--repo|--project|--global] | review | edit <all|persona> [--repo|--project|--global] | promote <all|persona> [--replace] | link <key> | decline [--undo]',
  );
}

/** `rein project …`, from the arguments after "project". */
export function runProject(
  argv: string[],
  opts: Pick<StorageOptions, 'activeRuns' | 'activeMembers' | 'texts'> & Pick<WorktreesOptions, 'place' | 'platform' | 'machine'>,
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
  out: (line: string) => void = (line) => printOut(line),
): void {
  const t = opts.texts ?? EN;
  const usage = new LocalizedError(t.usage, (texts) => texts.storage.usage);
  const [command, ...args] = argv;
  if (command !== 'store') throw usage;
  const rest = [...args];
  /** The value after `flag`, taken out of the arguments; undefined without the flag. */
  const valueOf = <T extends string>(flag: string, is: (value: unknown) => value is T): T | undefined => {
    const at = rest.indexOf(flag);
    if (at < 0) return undefined;
    const [, value] = rest.splice(at, 2);
    if (!is(value)) throw usage;
    return value;
  };
  const flag = (name: string): boolean => {
    const at = rest.indexOf(name);
    if (at >= 0) rest.splice(at, 1);
    return at >= 0;
  };
  const worktrees = valueOf('--worktrees', (value): value is string => typeof value === 'string' && value !== '' && !value.startsWith('-'));
  const allProjects = flag('--all-projects');
  const copyIgnored = flag('--copy-ignored');
  if (worktrees !== undefined) {
    // On its own: it moves no file. `--copy-ignored` is about a folder.
    if (rest.length || (copyIgnored && worktrees === 'default')) throw usage;
    const request = { value: worktrees, allProjects, copyIgnored };
    for (const line of setWorktrees(cwd, request, { env, texts: t, place: opts.place, platform: opts.platform, machine: opts.machine })) out(line);
    return;
  }
  if (allProjects || copyIgnored) throw usage;
  const specs = valueOf('--specs', isSpecsMode);
  const board = valueOf('--board', isBoardMode);
  const flags = rest.filter((arg) => arg.startsWith('-'));
  const modes = rest.filter((arg) => !arg.startsWith('-'));
  const gitignore = flags.includes('--gitignore') ? true : flags.includes('--no-gitignore') ? false : undefined;
  if (flags.some((flag) => flag !== '--gitignore' && flag !== '--no-gitignore') || flags.length > 1 || modes.length > 1) throw usage;
  const [mode] = modes;
  if (mode === undefined && gitignore === undefined && specs === undefined && board === undefined) {
    for (const line of storageStatus(cwd, env, t)) out(line);
    return;
  }
  if (mode !== undefined && !isStorageMode(mode)) throw usage;
  if (!isProject(cwd)) throw new RefusedError(`${t.notProject(cwd)} ${t.nothingChanged}`);
  const { root } = projectStorage(cwd, env, t);
  // Before anything moves: the two cannot both be had.
  if (mode === 'external' && specs === 'tracked') throw new RefusedError(`${t.specsNeedRepo} ${t.nothingChanged}`);
  if (mode !== undefined) {
    for (const line of setStorage(root, mode, { ...opts, gitignore, env })) out(line);
  } else if (gitignore !== undefined) {
    for (const line of setGitignore(root, gitignore, { env, texts: t })) out(line);
  }
  if (specs !== undefined) for (const line of setSpecsMode(root, specs, { ...opts, env })) out(line);
  if (board !== undefined) for (const line of setBoardMode(root, board, { ...opts, env })) out(line);
}

/** The folder of the copies a guided session keeps until its review is done (ADR 0015, section 4). */
export function contextPrevDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(projectPrivateDir(cwd, env), 'context-prev');
}

const textHash = (text: string): string => createHash('sha256').update(text).digest('hex');

/**
 * Records the text of these context files as seen: the hash for the detection of a change made outside rein, and, for
 * the repository layer, the hash the notice of new repository context knows (`seenRepo`). A project that seems to have
 * moved records nothing.
 */
export function markContextSeen(cwd: string, files: readonly { layer: ContextLayer; name: string; text: string }[], env: NodeJS.ProcessEnv, warn: (line: string) => void): void {
  const project = lookupProject(cwd, env);
  if (project.moved || !files.length) return;
  const record = readRecord(recordFile(env, project.key));
  const seenContext = { ...record?.seenContext };
  let seenRepo = record?.seenRepo;
  for (const { layer, name, text } of files) {
    const hash = textHash(text);
    seenContext[`${layer}/${name}.md`] = hash;
    if (layer === 'repo') {
      const file = repoContextFile(name);
      const known = [seenRepo?.[file] ?? []].flat();
      if (!known.includes(hash)) seenRepo = { ...seenRepo, [file]: [...known, hash] };
    }
  }
  trySave(() => writeRecord(env, project.key, { name: projectName(project.root), path: project.root, remote: originRemote(project.root), seenContext, ...(seenRepo ? { seenRepo } : {}) }), warn);
}

/**
 * Tells of a context file of any layer that is not as rein last saw it, whoever wrote it (ADR 0015, step 7). The first
 * time there is nothing recorded: the files are taken as they are, in one line, so a user with hand-written context hears of
 * it once. After that a file that differs is "changed outside rein", one never seen is "not reviewed", each said once.
 * `told` holds the files the notice of new repository context has just announced: they are recorded and not said twice.
 */
export function announceContextChanges(cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv, texts: MenuTexts['contextReview']['announce'], warn: (line: string) => void, told: ReadonlySet<string> = new Set()): void {
  const project = lookupProject(cwd, env);
  if (project.moved) return;
  const now: Record<string, string> = {};
  for (const [layer, dir] of contextDirs(checkoutRoot(cwd), project.key, env)) {
    for (const name of contextNames(dir, (n) => personas.has(n))) {
      try {
        const text = readContextFile(join(dir, `${name}.md`));
        if (text !== undefined) now[`${layer}/${name}.md`] = textHash(text);
      } catch {
        // A file that cannot be used is not instructions; `rein context status` says why.
      }
    }
  }
  const keys = Object.keys(now);
  if (!keys.length) return;
  const record = readRecord(recordFile(env, project.key));
  const seen = record?.seenContext;
  // The repository's files also count as seen for every content the notice of new repository context knows.
  const known = (key: string): boolean => seen?.[key] === now[key] || [record?.seenRepo?.[repoContextFile(basename(key, '.md'))] ?? []].flat().includes(now[key]!);
  const changed = seen ? keys.filter((key) => seen[key] !== undefined && !known(key)) : [];
  const fresh = seen ? keys.filter((key) => seen[key] === undefined && !known(key)) : [];
  if (seen && !changed.length && !fresh.length && keys.every(known)) return;
  const say = (list: string[], line: (files: string) => string): void => {
    const files = list.filter((key) => !told.has(key));
    if (files.length) warn(line(files.join(', ')));
  };
  if (!seen) say(keys.filter((key) => !known(key)), texts.baseline);
  say(changed, texts.changed);
  say(fresh, texts.notReviewed);
  trySave(() => writeRecord(env, project.key, { name: projectName(project.root), path: project.root, remote: originRemote(project.root), seenContext: { ...seen, ...now } }), warn);
}

/**
 * Tells of each repository context file with a content the user was never told about (ADR 0003,
 * section 6), and returns every hash seen of those files, to record: worktrees with different
 * content must not take turns being news.
 */
function announceRepoContext(
  checkout: string,
  personas: ReadonlySet<string>,
  seen: ProjectRecord['seenRepo'],
  warn: (line: string) => void,
): Record<string, string[]> {
  const news: Record<string, string[]> = {};
  const dir = contextFolder(projectReinDir(checkout));
  for (const name of contextNames(dir, (n) => personas.has(n))) {
    let text: string | undefined;
    try {
      text = readContextFile(join(dir, `${name}.md`));
    } catch {
      continue; // The session that would load it says why it does not.
    }
    if (text === undefined) continue;
    const file = repoContextFile(name);
    const hash = createHash('sha256').update(text).digest('hex');
    // A single hash is how rein 0.21 and 0.22 recorded it.
    const known = [seen?.[file] ?? []].flat();
    if (known.includes(hash)) continue;
    news[file] = [...known, hash];
    const sessions = name === 'all' ? 'every session' : `every ${name} session`;
    warn(`rein: the repository adds project context ${file} (${linesLabel(lineCount(text))}). It applies to ${sessions} here. Review it before you continue.`);
  }
  return news;
}

export interface OpenProjectOptions {
  /** The names in the persona catalog: the repository files a session would load. */
  personas: ReadonlySet<string>;
  env?: NodeJS.ProcessEnv;
  /** Asks a yes/no question; left out when nobody can answer. */
  confirm?: (question: string) => Promise<boolean>;
  warn?: (line: string) => void;
  /** How the question about a moved project is worded; English when left out. */
  texts?: MenuTexts;
}

/**
 * Records the project of `cwd` as a session opens in it, and tells of new repository context. A
 * project that seems to have moved is asked about once; with nobody to ask, nothing is recorded, so
 * the question stays for a terminal. In `repo` mode the session is given paths under `.rein/`, so
 * git is made to ignore it first (`ignoreReinDir`).
 */
export async function openProject(cwd: string, opts: OpenProjectOptions): Promise<void> {
  const { personas, env = process.env, confirm, warn = (line: string) => printErr(line), texts = MENU_TEXTS.en } = opts;
  const project = lookupProject(cwd, env);
  const { root, key, moved, warnings } = project;
  for (const line of warnings) warn(line);
  if (!existsSync(root)) return;
  const announce = (record: string | undefined): void => {
    // After the question about a move: the key may now be one that chose to track `.rein/`.
    try {
      const { mode, root: main } = projectStorage(cwd, env, texts.storage);
      if (mode === 'repo') ignoreReinDir(main, env);
    } catch (err) {
      warn(`rein: ${(err as Error).message}`);
    }
    // A key given here was just written, so its record reads.
    const seen = record === undefined ? undefined : readRecord(recordFile(env, record))?.seenRepo;
    const news = announceRepoContext(checkoutRoot(cwd), personas, seen, warn);
    if (record && Object.keys(news).length) trySave(() => writeRecord(env, record, { seenRepo: { ...seen, ...news } }), warn);
    // After the notice of new repository files: a file of any layer that changed outside rein.
    try {
      announceContextChanges(cwd, personas, env, texts.contextReview.announce, warn, new Set(Object.keys(news).map((file) => `repo/${basename(file)}`)));
    } catch (err) {
      warn(`rein: ${(err as Error).message}`);
    }
  };
  if (moved) {
    if (!confirm) {
      warn(`rein: ${texts.launch.movedNotice(moved.path, `rein context link ${moved.key}`)}`);
      announce(undefined);
      return;
    }
    if (await confirm(texts.launch.movedProject(moved.path))) {
      announce(trySave(() => linkProject(root, moved.key, env), warn) ? moved.key : undefined);
      return;
    }
  }
  announce(recordProject(project, env, warn) ? key : undefined);
}
