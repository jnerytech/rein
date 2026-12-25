import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { isBelow } from './file-place.js';
import { RefusedError, UsageError } from './errors.js';
import { type ContextLayer, CONTEXT_SEGMENTS, contextDirs, contextFolder, projectKey, projectName, reinPathProblem } from './context.js';
import { checkoutRoot, comparable, contextRoot, findProjectRoot, git, onDiskName, realRoot, reinConfigDir, reinStateDir, repositoryRoot } from './locations.js';
import { copyNewFile, plain, readRegular, writeFileAtomic, writeJsonAtomic } from './fs-util.js';
import { ALL_COMPLEMENT, builtinPersonaNames, privatePersonaDir } from './personas.js';
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import { thisMachine } from './memory/checks.js';
import { FACTS, isFactFile, unfitAt, unfitFacts, writeFactIndex } from './memory/facts.js';
import { FACT_INDEX, listNotes, NOTES_INDEX, notesProblem, writeIndex } from './notes.js';
import { printErr, shortPath, terminalWidth } from './terminal.js';
import {
  assertReinPath,
  PathRefusal,
  type ConfigProblem,
  ignoreFileOf,
  type IgnoreFile,
  ignoreRule,
  ignoreState,
  inWorkTree,
  isLocalRule,
  readStorage,
  keepsOut,
  prepareSelfIgnored,
  readBoardMode,
  readSpecsMode,
  writeChoice,
  type BoardMode,
  type SpecsMode,
  syncReinIgnore,
  unignoreSpecs,
  specsIgnoreRule,
  trackedSpecs,
  trackedMemory,
  gitWouldSee,
  editedAttributes,
  trackedResearch,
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
import { RunBusyError, withRunLock } from './team/registry.js';
import type { WorktreesChoice } from './worktrees-choice.js';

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

export function originRemote(root: string): string | undefined {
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

export function recordFile(env: NodeJS.ProcessEnv, key: string): string {
  return join(projectsDir(env), key, 'project.json');
}

/** A `project.json`: undefined when there is none, and an error when it holds something else. */
export function readRecord(file: string): ProjectRecord | undefined {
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
export function readRecords(env: NodeJS.ProcessEnv, warnings: string[] = []): Map<string, ProjectRecord> {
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
export function writeRecord(env: NodeJS.ProcessEnv, key: string, fields: ProjectRecord): void {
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
export const EN_STORAGE_TEXTS: StorageTexts = MENU_TEXTS.en.storage;

/** What was wrong with `config.json`, in the user's language. */
export function problemText(t: StorageTexts, problem: ConfigProblem): string {
  if (problem.kind === 'unreadable') return t.configRead(problem.file, problem.message);
  return { json: t.configJson, object: t.configObject, value: t.configValue, board: t.configBoard, specs: t.configSpecs }[problem.kind](problem.file);
}

/**
 * A path as the user reads it: under the project, from its root; under home, with ~; elsewhere, whole. For the eye only:
 * a folder received from somebody may name a file with the codes a terminal obeys.
 */
export function shown(root: string, path: string): string {
  if (terminalWidth(process.stdout) !== undefined) return plain(shortPath(path, root));
  return plain(isBelow(root, path) ? relative(root, path) : path);
}

/** `assertReinPath`, with the refusal in the user's language. */
function inRein(t: StorageTexts, root: string, ...parts: string[]): void {
  try {
    assertReinPath(root, ...parts);
  } catch (err) {
    if (!(err instanceof PathRefusal)) throw err;
    const path = shown(root, err.path);
    const what = err.kind === 'link' ? t.pathLink(path) : t.pathLeaves(path, root, plain(err.real ?? ''));
    throw new RefusedError(`${what} ${t.nothingChanged}`);
  }
}

/** Reads where the project of `cwd` keeps its files. Writes nothing. */
export function projectStorage(cwd: string, env: NodeJS.ProcessEnv = process.env, t: StorageTexts = EN_STORAGE_TEXTS): ProjectStorage {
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
    for (const folder of ['specs', 'boards', 'board', 'memory', 'research', 'runs']) if (!keepsOut(join(root, REIN_DIR, folder))) notes.push(t.notKeptOut(`${REIN_DIR}/${folder}`));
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
  /** The folder of the researcher's reports: `<root>/.rein/research`, or private in external mode (ADR 0011, section 2). */
  research: string;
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
    const [memory, research] = [join(keyDir, 'memory'), join(keyDir, 'research')];
    return { root, key, mode, context, adr, specs, boards, memory, research, boardMode, projectBoard: join(keyDir, 'board', 'board.md') };
  }
  // Specs and boards ignore themselves, so they go into `.rein/` whatever git does with the rest of it,
  // unless the repository put a `.gitignore` there that lets them through.
  const runs = keepsOut(runsDir(root)) ? runsDir(root) : undefined;
  const kept = (folder: SelfIgnored) => (keepsOut(join(root, REIN_DIR, folder)) ? join(root, REIN_DIR, folder) : join(keyDir, folder));
  const specs = kept('specs');
  const shared = { boards: kept('boards'), memory: kept('memory'), research: kept('research'), boardMode, projectBoard: join(kept('board'), 'board.md') };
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
export function storageState(cwd: string, env: NodeJS.ProcessEnv = process.env, t: StorageTexts = EN_STORAGE_TEXTS): StorageState {
  const storage = projectStorage(cwd, env, t);
  const ignore = reinState(storage.root, storage.tracking);
  let ignoreFile = ignoreFileOf(storage.root);
  if (ignoreFile === 'none' && ignore !== 'tracked' && ignoreState(storage.root) === 'tracked') ignoreFile = 'rein';
  if (ignore === 'tracked' || ignoreFile !== 'none') return { ...storage, ignore, ignoreFile };
  const otherRule = ignoreRule(storage.root);
  return { ...storage, ignore, ignoreFile, otherRule, ...(isLocalRule(storage.root, otherRule) ? { otherLocal: true } : {}) };
}

/** Where the project files of a mode are: the context and ADRs the setup and the architect write. */
export function storageDirs(root: string, key: string, mode: StorageMode, env: NodeJS.ProcessEnv): Record<'context' | 'adr', string> {
  const base = mode === 'repo' ? join(root, REIN_DIR) : projectKeyDir(key, env);
  return { context: contextFolder(base), adr: join(base, 'adr') };
}

/** Every file below `dir`, as paths relative to it. A symbolic link is refused: rein does not move one. */
export function filesBelow(dir: string, path = '', t: StorageTexts = EN_STORAGE_TEXTS): string[] {
  let entries;
  try {
    entries = readdirSync(join(dir, path), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const rel = join(path, entry.name);
    if (entry.isSymbolicLink()) throw new RefusedError(`${t.link(plain(join(dir, rel)))} ${t.nothingChanged}`);
    if (entry.isDirectory()) return filesBelow(dir, rel, t);
    return entry.isFile() ? [rel] : [];
  });
}

/**
 * The files of the project's `kind` that follow the storage mode. The folder of the context files holds personas too,
 * and a persona stays where it is: only a complement (a built-in's name, or `all`) moves (ADR 0017).
 */
export function storedFiles(dirs: Record<'context' | 'adr', string>, kind: 'context' | 'adr', t: StorageTexts): string[] {
  const files = filesBelow(dirs[kind], '', t);
  if (kind === 'adr') return files;
  const names = new Set([ALL_COMPLEMENT, ...builtinPersonaNames()]);
  return files.filter((file) => file.endsWith('.md') && names.has(file.slice(0, -3)));
}

export interface StorageMove {
  from: string;
  to: string;
  /** The line of a fact with something personal, to show where the user is asked about it. */
  personal?: number;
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
  /**
   * The private context files the user said yes to moving where git sees them, by the paths `StoragePlan.exposed` has
   * them at. Any other such file stays where it is.
   */
  share?: readonly string[];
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
  /** The moves of private context and facts that git would see in `.rein/`: each is made only when `share` names its file. */
  exposed: StorageMove[];
  /** A `.gitattributes` of the memory that was changed by hand, on the side the memory leaves: it stays there. */
  attributes?: string;
  /** The facts that stay outside whatever the answer: each holds a key at `line`, or rein cannot read it (`line` 0). */
  held: { from: string; line: number }[];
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
export function withProjectLock<T>(key: string, env: NodeJS.ProcessEnv, fn: () => T, t: StorageTexts = EN_STORAGE_TEXTS, timeoutMs?: number): T {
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
  const t = opts.texts ?? EN_STORAGE_TEXTS;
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
  const exposed: StorageMove[] = [];
  const held: StoragePlan['held'] = [];
  /** A file that may be private: it moves where git sees it only when the user said yes to its name. */
  const onAYes = (move: StorageMove): void => {
    exposed.push(move);
    if (opts.share?.includes(move.from)) moves.push(move);
  };
  if (source) {
    const sources = storageDirs(root, key, source, env);
    const target = storageDirs(root, key, place.to, env);
    for (const kind of ['context', 'adr'] as const) {
      for (const file of storedFiles(sources, kind, t)) {
        const move = { from: join(sources[kind], file), to: join(target[kind], file) };
        // Context kept outside may be private on purpose (`rein context edit --project`): a commit must not take it along.
        const shows = kind === 'context' && place.to === 'repo' && gitWouldSee(root, move.to, opts.gitignore, tracking);
        if (shows) onAYes(move);
        else moves.push(move);
      }
    }
  }
  const placed = moves.length;
  // Specs, board archives and the project board ignore themselves: they follow the mode, whatever git
  // does with `.rein/`. A folder the repository lets through is not rein's to move (ADR 0011, section 2).
  const own = env.REIN_TEAM_RUN;
  const ownRuns = own !== undefined && opts.activeRuns(root).includes(own);
  const stays: string[] = [];
  let attributes: string | undefined;
  // The facts of the memory are the one part of it git may see (ADR 0026, section 1). Asked of the folder itself, so that
  // the `.gitignore` in it, which rein writes again before a move, does not answer.
  const factsShow = mode === 'repo' && gitWouldSee(root, join(root, REIN_DIR, 'memory'), opts.gitignore, tracking);
  for (const folder of SELF_IGNORED_FOLDERS) {
    const inRepo = join(root, REIN_DIR, folder);
    if (!keepsOut(inRepo)) continue;
    const kept = join(projectKeyDir(key, env), folder);
    const [source, target] = mode === 'repo' ? [kept, inRepo] : [inRepo, kept];
    // Specs the repository committed, and this machine did not choose to track, are not rein's to take out; nor any note or report it committed.
    const tracked = folder === 'memory' ? trackedMemory : folder === 'research' ? trackedResearch : folder === 'specs' && !choseToTrack(env, key, 'specs') ? trackedSpecs : undefined;
    const theirs = tracked && source === inRepo ? new Set(tracked(root).map(comparable)) : undefined;
    // The notes' index is written again where they go: both places may have one. So may both have the facts' index, and
    // then the one where the files go stays. git's attributes never move: rein writes them again before a move into
    // `.rein/`, and nowhere else does git read them.
    const gated = folder === 'memory' && factsShow;
    // Where git sees the facts, their index is written again in both places from the facts that are there.
    const notMoved = (file: string): boolean =>
      folder === 'memory' && (file === NOTES_INDEX || file === '.gitattributes' || (file === FACT_INDEX && (gated || existsSync(join(target, file)))));
    const files = theirs?.has(comparable(`${REIN_DIR}/${folder}`))
      ? []
      : filesBelow(source, '', t).filter(
          (file) => file !== '.gitignore' && !notMoved(file) && !theirs?.has(comparable(`${REIN_DIR}/${folder}/${file}`)),
        );
    // The caller's own team was told where its specs, board, notes and reports are; an archive is read by nobody.
    if (ownRuns && folder !== 'boards' && files.length) {
      stays.push(folder);
      continue;
    }
    // Said when the memory leaves it behind, so that what was added by hand is not lost from sight.
    if (folder === 'memory' && files.length && editedAttributes(source)) attributes = join(source, '.gitattributes');
    const who = gated && files.some(isFactFile) ? thisMachine(root) : undefined;
    for (const file of files) {
      const move = { from: join(source, file), to: join(target, file) };
      if (!who || !isFactFile(file)) moves.push(move);
      else {
        const unfit = unfitAt(move.from, who);
        if (unfit?.never) held.push({ from: move.from, line: unfit.line });
        else onAYes(unfit ? { ...move, personal: unfit.line } : move);
      }
    }
  }
  const taken = moves.filter((move) => lstatSync(move.to, { throwIfNoEntry: false }) !== undefined);
  if (taken.length) {
    const list = taken.map((move) => `  ${shown(root, move.from)}\n  ${shown(root, move.to)}`).join('\n');
    throw new RefusedError(`${t.collisions(taken.length, list)}\n${t.nothingMoved}`);
  }
  const lines = moves.length ? [t.toMove(moves.length, t.where[placed ? place.to : mode]), ...moves.map((move) => moveLine(root, move))] : [];
  if (stays.length) lines.push(t.staysWhileRunning(stays.join(', '), mode));
  lines.push(...privateLines(root, exposed, held, moves, t));
  if (attributes) lines.push(t.attributesStay(shown(root, attributes)));
  return { from, mode, place, moves, placed, stays, exposed, held, attributes, lines };
}

/** Names what stays outside because git would see it where it was to go. */
function privateLines(root: string, exposed: readonly StorageMove[], held: StoragePlan['held'], moves: readonly StorageMove[], t: StorageTexts): string[] {
  const left = exposed.filter((move) => !moves.some((made) => made.from === move.from));
  // Sessions read the facts of one folder, so one left behind loads in none until it is moved.
  const unread = held.length > 0 || left.some((move) => basename(dirname(move.from)) === FACTS);
  return [
    ...(left.length ? [t.privateStays, ...left.map((move) => `  ${shown(root, move.from)}${personalNote(move, t)}`)] : []),
    ...(held.length ? [t.unfitStays, ...held.map(({ from, line }) => `  ${shown(root, from)}${line ? `:${line}` : ''}`)] : []),
    ...(unread ? [t.factsDoNotLoad] : []),
  ];
}

/** What follows the name of a fact with something personal, wherever the user is told of it. */
export const personalNote = (move: StorageMove, t: StorageTexts): string => (move.personal ? ` ${t.personalAt(move.personal)}` : '');

function moveLine(root: string, move: StorageMove): string {
  return `  ${shown(root, move.from)} -> ${shown(root, move.to)}`;
}

/** Removes `dir` and its parents up to `stop`, while they are empty. */
function removeEmptyDirs(dir: string, stop: string): void {
  for (let at = dir; isBelow(stop, at); at = dirname(at)) {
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
      const rein = join(root, REIN_DIR);
      if (isBelow(rein, to)) inRein(t, root, ...relative(rein, to).split(sep));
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
  const t = opts.texts ?? EN_STORAGE_TEXTS;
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
      lines.push(t.stillTracked, ...tracked.map((name) => `  ${plain(name)}`));
      lines.push(t.untrack);
    }
    if (['teams', 'personas'].some((name) => existsSync(join(reinDir, name)))) lines.push(t.teamsPersonasLeave);
    return lines;
  }
  const ours = ignoreFileOf(root) === 'rein';
  if (ours) unlinkSync(join(root, file));
  // Another rule (the user's own .gitignore, a global one) can ignore .rein/ still: say so, not "tracks".
  if (ignoreState(root) === 'tracked') {
    lines.push(ours ? t.deletedIgnore(file) : t.tracksNow);
    // A fact accepted while git saw none of it may hold what only this machine should.
    const unfit = unfitFacts(join(reinDir, 'memory'), thisMachine(root));
    if (unfit.length) lines.push(t.unfitFacts, ...unfit.map((name) => `  ${REIN_DIR}/memory/${name}`));
    // Context written there while git saw none of it goes with the next commit, private or not.
    const context = unseenContext(root);
    if (context.length) lines.push(t.contextNowSeen, ...context.map((file) => `  ${shown(root, join(root, file))}`));
  } else lines.push(ours ? t.deletedStillIgnored(file, ignoreRule(root)) : t.ignoredByOther(ignoreRule(root)));
  return lines;
}

/** The context and persona files of `.rein/`, in every language, that git sees and does not track yet. */
function unseenContext(root: string): string[] {
  const listed = git(root, '--literal-pathspecs', 'ls-files', '-z', '--others', '--exclude-standard', '--', `${REIN_DIR}/personas`);
  return listed.split('\0').filter((file) => file.endsWith('.md'));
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
  const t = opts.texts ?? EN_STORAGE_TEXTS;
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
      const adrs = filesBelow(kept.adr, '', t).length;
      if (ignoreState(root) !== 'tracked') {
        if (filesBelow(kept.context, '', t).length + adrs > 0) lines.push(t.stillOutside);
      } else {
        // git sees `.rein/`: the private context is not to be moved on rein's word.
        if (adrs) lines.push(t.adrStillOutside);
        const context = storedFiles(kept, 'context', t);
        if (context.length) lines.push(t.privateStays, ...context.map((file) => `  ${shown(root, join(kept.context, file))}`));
      }
    }
    return lines;
  };
  return withProjectLock(project.key, env, apply, t, opts.lockTimeoutMs);
}

function applyStorage(root: string, mode: StorageMode, opts: StorageOptions, project: ProjectLookup): string[] {
  const env = opts.env ?? process.env;
  const t = opts.texts ?? EN_STORAGE_TEXTS;
  // Checked again under the lock: what it saw may have changed while the lock was waited for.
  const { from, place, moves, placed, stays, exposed, held, attributes } = planStorage(root, mode, opts);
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
    const dir = join(root, REIN_DIR, folder);
    if (moves.some((move) => isBelow(dir, move.to)) && !(folder === 'specs' && tracked)) prepareSelfIgnored(root, folder);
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
  if (moves.some((move) => noteFolders.includes(dirname(dirname(move.to))))) {
    const who = thisMachine(root);
    for (const folder of noteFolders) if (!notesProblem(folder)) writeFactIndex(folder, who);
  }
  const source = place.to === 'repo' ? 'external' : 'repo';
  const stops = [
    ...Object.values(storageDirs(root, project.key, source, env)),
    ...SELF_IGNORED_FOLDERS.flatMap((folder) => [join(root, REIN_DIR, folder), join(projectKeyDir(project.key, env), folder)]),
  ];
  for (const { from: file } of moves) for (const stop of stops) removeEmptyDirs(dirname(file), stop);

  if (mode === 'external' && moves.some((move) => isBelow(join(root, REIN_DIR, 'specs'), move.from)) && trackedSpecs(root).length) {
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
  lines.push(...privateLines(root, exposed, held, moves, t));
  if (attributes) lines.push(t.attributesStay(shown(root, attributes)));
  if (members > 0 && own) lines.push(t.refresh(own));
  return lines;
}

export function movedHint(moved: NonNullable<ProjectLookup['moved']>): string {
  return `This looks like the project formerly at ${plain(moved.path)}; to keep its context: rein context link ${moved.key}`;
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
