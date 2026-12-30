import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { byCode } from './by-code.js';
import { isBelow } from './file-place.js';
import { RefusedError } from './errors.js';
import { type ContextLayer, CONTEXT_SEGMENTS, contextDirs, contextFolder, projectKey, projectName } from './context.js';
import { reinPathProblem } from './rein-path.js';
import { checkoutRoot, comparable, contextRoot, findProjectRoot, gitPlace, onDiskName, realRoot, reinConfigDir, repositoryRoot } from './locations.js';
import { plain, readRegular, shellQuote, writeJsonAtomic } from './fs-util.js';
import { ALL_COMPLEMENT, builtinPersonaNames, privatePersonaDir } from './personas.js';
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import { listNotes, NOTE_NAME } from './notes.js';
import { refused, usage } from './say.js';
import { printErr, shortPath, terminalWidth } from './terminal.js';
import {
  type ConfigProblem,
  ignoreFileOf,
  type IgnoreFile,
  ignoreRule,
  ignoreState,
  inWorkTree,
  isLocalRule,
  readStorage,
  keepsOut,
  readBoardMode,
  readSpecsMode,
  type BoardMode,
  REIN_DIR,
  type SelfIgnored,
  runsDir,
  tracksReinFiles,
  writeReinIgnore,
  type IgnoreState,
  type StorageMode,
} from './storage.js';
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
  /** What the user said about translating this project's documents (ADR 0034, section 3): `off`, and where they may go, never a key. */
  translation?: { off?: true; places?: string[] };
  /** The person saw the menu begin on the setup with Claude, and chose another row (ADR 0033, section 1). */
  setupPassed?: true;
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
    const [authority = '', ...path] = url.slice(scheme[0].length).split(/[?#]/, 1)[0]!.split('/');
    let host = authority.replace(/^.*@/, '').toLowerCase();
    if (scheme[1]!.includes('ssh')) host = host.replace(/:\d+$/, '');
    rest = [host, ...path].join('/');
  } else {
    // scp-like, `[user@]host:path`: the colon comes before any slash.
    const scp = /^(?:[^/@]*@)?([^/:]+):(.*)$/s.exec(url);
    if (scp) rest = `${scp[1]!.toLowerCase()}/${scp[2]!.replace(/^\/+/, '')}`;
  }
  return withoutSlashes(withoutSlashes(rest).replace(/\.git$/, ''));
}

/** `path` without the slashes that end it. By hand: a pattern anchored at the end would try every slash of a long URL. */
function withoutSlashes(path: string): string {
  let end = path.length;
  while (path[end - 1] === '/') end--;
  return path.slice(0, end);
}

export function originRemote(root: string): string | undefined {
  const url = gitPlace(root, 'remote', 'get-url', 'origin');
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
    throw refused((t) => t.contextErrors.notRecord(file));
  }
  return record;
}

/** The names in `projects/`: one folder per key. */
export function projectKeys(env: NodeJS.ProcessEnv): string[] {
  try {
    return readdirSync(projectsDir(env)).toSorted(byCode);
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
    warnings.push(`rein: this project has saved data under more than one key in ${projectsDir(env)}: ${keys.map(shellQuote).join(', ')}. rein uses ${keys[0]} and merges nothing; to use another one: rein context link <key>`);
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
    throw usage((t) => t.contextErrors.noProject(plain(key), plain(projectsDir(env))));
  }
  const typed = realRoot(contextRoot(cwd));
  const root = onDiskName(typed);
  const owner = readRecord(recordFile(env, key))?.path;
  if (owner !== undefined && !namesFolder(owner, root, typed) && existsSync(owner)) {
    throw usage((t) => t.contextErrors.projectTaken(plain(key), plain(owner)));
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
export function choseToTrack(env: NodeJS.ProcessEnv, key: string, what: 'rein' | 'specs' = 'rein'): boolean {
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
export function filesPlace(root: string, mode: StorageMode, tracking: boolean): StorageMode {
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
  return askReinIgnore(root, env)();
}

/**
 * `ignoreReinDir` in two, for a caller that asks git before it takes the project's lock: this asks, and what it returns
 * writes, reading again what this machine chose to track.
 */
export function askReinIgnore(root: string, env: NodeJS.ProcessEnv): () => boolean {
  if (!inWorkTree(root)) return () => false;
  const { key } = lookupProject(root, env);
  const specs = specsTracked(root, env);
  return () => !choseToTrack(env, key) && writeReinIgnore(root, specs);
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
  // In a work tree whose files this machine does not track, they are here only because git ignores `.rein/`: not asked again.
  const inRein = () => ((tracking || !inWorkTree(root)) && reinState(root, tracking) === 'tracked' ? join(REIN_DIR, 'adr') : join(root, REIN_DIR, 'adr'));
  const adr = hasOwn ? own : inRein();
  return { root, key, mode, context: contextFolder(join(root, REIN_DIR)), adr, specs, ...shared, runs };
}

/** The two folders the notes of a project can be in: in its `.rein/`, and in its private folder. */
function notesPlaces(cwd: string, env: NodeJS.ProcessEnv): string[] {
  const { root, key } = lookupProject(cwd, env);
  return [join(root, REIN_DIR, 'memory'), join(projectKeyDir(key, env), 'memory')];
}

/**
 * Whether `folder` (`''` for the notes' own) has a file with the name of a fact, not of a session's note or an index, wherever the
 * project of `cwd` may keep its notes. It asks git nothing, so a start with nothing to do ends here; what it finds is only a reason to go on
 * to `notesFolder` and `notesProblem`, which say whether rein may use the folder.
 */
export function mayHaveNotes(cwd: string, env: NodeJS.ProcessEnv, folder: string): boolean {
  return notesPlaces(cwd, env).some((place) => {
    try {
      return readdirSync(join(place, folder)).some((name) => name.endsWith('.md') && NOTE_NAME.test(name.slice(0, -3)) && !name.includes('_'));
    } catch (err) {
      // A folder that is not there has none; one that cannot be read is for the checks to tell.
      return (err as NodeJS.ErrnoException).code !== 'ENOENT';
    }
  });
}

/**
 * The notes folder of a run: the one it started with while that holds notes, as for its specs, since a storage switch
 * moves them; else where the project keeps them now. The record can be written by a member, so only the two places a
 * project has are taken from it.
 */
export function notesFolder(run: { cwd: string; options: { memory?: string } }, env: NodeJS.ProcessEnv = process.env): string {
  const places = notesPlaces(run.cwd, env);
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

/** The kinds of the project's files that follow the storage mode by name, in the order they move. */
export const STORED_KINDS = ['context', 'personas', 'adr'] as const;
export type StoredKind = (typeof STORED_KINDS)[number];

/** Where the project files of a mode are: the context, ADRs and personas the setup, the architect and the person write. */
export function storageDirs(root: string, key: string, mode: StorageMode, env: NodeJS.ProcessEnv): Record<StoredKind, string> {
  const base = mode === 'repo' ? join(root, REIN_DIR) : projectKeyDir(key, env);
  return { context: contextFolder(base), adr: join(base, 'adr'), personas: join(base, 'personas') };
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
 * The files of the project's `kind` that follow the storage mode. One folder holds context and personas: the name says
 * which a file is, a complement (a built-in's name, or `all`) being context and any other a persona (ADR 0017). A
 * persona is `<lang>/<name>.md`, in any language.
 */
export function storedFiles(dirs: Record<StoredKind, string>, kind: StoredKind, t: StorageTexts): string[] {
  const files = filesBelow(dirs[kind], '', t);
  if (kind === 'adr') return files;
  const names = new Set([ALL_COMPLEMENT, ...builtinPersonaNames()]);
  const isComplement = (file: string): boolean => names.has(basename(file).slice(0, -3));
  const md = files.filter((file) => file.endsWith('.md'));
  if (kind === 'context') return md.filter((file) => dirname(file) === '.' && isComplement(file));
  return md.filter((file) => dirname(dirname(file)) === '.' && dirname(file) !== '.' && !isComplement(file));
}

export function movedHint(moved: NonNullable<ProjectLookup['moved']>, texts: MenuTexts = MENU_TEXTS.en): string {
  return texts.contextErrors.movedProject(plain(moved.path), shellQuote(moved.key));
}

/**
 * Where the `name` context file of each layer is for a session in `cwd`, and what to tell the user
 * before using the private one.
 */
export function contextFiles(cwd: string, name: string, env: NodeJS.ProcessEnv, texts?: MenuTexts) {
  const { key, moved, warnings } = lookupProject(cwd, env);
  const dirs = contextDirs(checkoutRoot(cwd), key, env);
  const paths = Object.fromEntries(dirs.map(([layer, dir]) => [layer, join(dir, `${name}.md`)])) as Record<ContextLayer, string>;
  return { paths, notes: moved ? [...warnings, movedHint(moved, texts)] : warnings };
}
