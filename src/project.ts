import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { RefusedError, unknownPersona, UsageError } from './args.js';
import {
  type ContextLayer,
  checkoutRoot,
  contextDirs,
  contextRoot,
  git,
  lineCount,
  linesLabel,
  MAX_CONTEXT_LINES,
  projectKey,
  projectName,
  projectReinDir,
  readContextFile,
  realRoot,
  reinConfigDir,
} from './context.js';
import { writeJsonAtomic } from './fs-util.js';
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import { ignoreState, isStorageMode, readStorage, REIN_DIR, runsDir, type StorageMode } from './storage.js';

/** `projects/<key>/project.json`: the folder whose private context a key holds (ADR 0003, section 2). */
export interface ProjectRecord {
  name?: string;
  /** The project root's real path; gone once another key takes the folder over (`linkProject`). */
  path?: string;
  /** The normalized `origin` URL, to recognize the project after it moves. */
  remote?: string;
  /** The sha256 of every content of each repository context file the user was told about, by its path in the checkout. */
  seenRepo?: Record<string, string[]>;
  /** `declined`: the user did not want the lead to set the project up (ADR 0003, section 3). */
  setup?: string;
  /**
   * `repo`: the user accepted, on this machine, that the repository's `.rein/config.json` asks for
   * `storage: repo` (ADR 0007, section 2). The decision, not the file's bytes: the file may change.
   */
  storageSeen?: StorageMode;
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
    data = JSON.parse(readFileSync(file, 'utf8'));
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
    (record.storageSeen !== undefined && !isStorageMode(record.storageSeen))
  ) {
    throw new Error(`${file}: not a project record; fix or delete it`);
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

/** Writes the fields that differ, keeping any other the file has. */
function writeRecord(env: NodeJS.ProcessEnv, key: string, fields: ProjectRecord): void {
  const file = recordFile(env, key);
  const old = readRecord(file);
  const record = { ...old, ...fields };
  if (JSON.stringify(record) !== JSON.stringify(old)) writeJsonAtomic(file, record);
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

/** Which key a session in `cwd` uses: the one recorded for its project root, else a new one. Writes nothing. */
export function lookupProject(cwd: string, env: NodeJS.ProcessEnv = process.env): ProjectLookup {
  const root = realRoot(contextRoot(cwd));
  const warnings: string[] = [];
  const records = readRecords(env, warnings);
  for (const [key, record] of records) if (record.path === root) return { root, key, recorded: true, warnings };
  const found: ProjectLookup = { root, key: freeKey(root, records), recorded: false, warnings };
  const remote = originRemote(root);
  if (!remote) return found;
  const written = (key: string) => statSync(recordFile(env, key)).mtimeMs;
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
  const root = realRoot(contextRoot(cwd));
  const owner = readRecord(recordFile(env, key))?.path;
  if (owner !== undefined && owner !== root && existsSync(owner)) {
    throw new UsageError(`${key} belongs to ${owner}, which still exists; run it there, or move that folder first`);
  }
  writeRecord(env, key, { name: projectName(root), path: root, remote: originRemote(root) });
  for (const [other, record] of readRecords(env)) {
    if (other !== key && record.path === root) writeRecord(env, other, { path: undefined });
  }
  return root;
}

/** Where a project's storage mode stands on this machine (ADR 0007, section 2). */
export interface ProjectStorage {
  /** The project's main checkout, the same from every worktree (a real path): where `.rein/config.json` is. */
  root: string;
  /** The key of the project's private folder. */
  key: string;
  /** What `.rein/config.json` asks for: `external` when it is missing or invalid. */
  configured: StorageMode;
  /** The mode rein uses: `repo` only when the file asks for it and this machine accepted it (`storageSeen`). */
  mode: StorageMode;
  /** One line for each thing to tell the user: an invalid file, or a `repo` that is not accepted yet. */
  notes: string[];
}

/** Reads the project of `cwd`'s storage mode. Writes nothing. */
export function projectStorage(cwd: string, env: NodeJS.ProcessEnv = process.env): ProjectStorage {
  const { root, key } = lookupProject(cwd, env);
  const { mode: configured, error } = readStorage(root);
  const notes: string[] = [];
  if (error) notes.push(`rein: ignoring ${error}; rein keeps this project's files outside the repository.`);
  let seen: StorageMode | undefined;
  try {
    seen = readRecord(recordFile(env, key))?.storageSeen;
  } catch {
    // A record that cannot be read accepted nothing; `lookupProject` has already named it.
  }
  const accepted = configured === 'repo' && seen === 'repo';
  if (configured === 'repo' && !accepted) {
    notes.push('rein: this repository asks to keep rein files in .rein/ (.rein/config.json). Run rein project store repo to accept.');
  }
  return { root, key, configured, mode: accepted ? 'repo' : 'external', notes };
}

/** What `projectPaths` already told this process, so a team's many sessions say it once. */
const told = new Set<string>();

/** Where rein writes a project's files, for the mode in use (ADR 0007, section 4). */
export interface ProjectPaths {
  root: string;
  key: string;
  mode: StorageMode;
  /** The folder the project's context ends up in: private, or `<root>/.rein/context` (layer 3) in repo mode. */
  context: string;
  /** The text of `{{ADR_DIR}}`: where the architect keeps ADRs when the repository has no folder of its own. */
  adr: string;
  /** In repo mode, the folder of the runs' work folders (`<root>/.rein/runs`); without it, a run's is `<stateDir>/<run>`. */
  runs?: string;
}

/**
 * The paths of the project of `cwd` for the mode in use. Without `.rein/config.json` (or until this
 * machine accepts it) they are the private ones of today. `warn` gets each note of `projectStorage`
 * once per process. Writes nothing.
 */
export function projectPaths(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  warn: (line: string) => void = (line) => console.error(line),
): ProjectPaths {
  const { root, key, mode, notes } = projectStorage(cwd, env);
  for (const note of notes) {
    if (!told.has(`${root}\0${note}`)) warn(note);
    told.add(`${root}\0${note}`);
  }
  const keyDir = projectKeyDir(key, env);
  if (mode === 'external') return { root, key, mode, context: join(keyDir, 'context'), adr: join(keyDir, 'adr') };
  // The repository's own folder wins; else a tracked `.rein/` carries the ADRs to each worktree, and an
  // ignored one would lose them at the next sweep, so they go to the main checkout.
  const own = join('docs', 'adr');
  const adr = existsSync(join(checkoutRoot(cwd), own))
    ? own
    : ignoreState(root) === 'tracked'
      ? join(REIN_DIR, 'adr')
      : join(root, REIN_DIR, 'adr');
  return { root, key, mode, context: join(root, REIN_DIR, 'context'), adr, runs: runsDir(root) };
}

function movedHint(moved: NonNullable<ProjectLookup['moved']>): string {
  return `This looks like the project formerly at ${moved.path}; to keep its context: rein context link ${moved.key}`;
}

/**
 * Where the `name` context file of each layer is for a session in `cwd`, and what to tell the user
 * before using the private one.
 */
function contextFiles(cwd: string, name: string, env: NodeJS.ProcessEnv) {
  const { key, moved, warnings } = lookupProject(cwd, env);
  const dirs = contextDirs(checkoutRoot(cwd), key, env);
  const paths = Object.fromEntries(dirs.map(([layer, dir]) => [layer, join(dir, `${name}.md`)])) as Record<ContextLayer, string>;
  return { paths, notes: moved ? [...warnings, movedHint(moved)] : warnings };
}

/**
 * Opens the user's editor on `path`, chosen and run as git does: through the shell, so it may carry
 * arguments (`code --wait`).
 */
function openEditor(path: string, env: NodeJS.ProcessEnv): void {
  const editor = env.VISUAL || env.EDITOR || 'vi';
  // Ctrl+C reaches the editor too; rein waits for it to end, to clean up.
  const ignore = (): void => {};
  process.on('SIGINT', ignore);
  const { status, error } = spawnSync('sh', ['-c', `${editor} "$@"`, editor, path], { stdio: 'inherit', env });
  process.off('SIGINT', ignore);
  if (error) throw error;
  if (status !== 0) throw new Error(`the editor "${editor}" failed; check VISUAL and EDITOR`);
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
    writeFileSync(path, '', { flag: 'wx' });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
}

/**
 * Removes a new context file that got no text, and the folders made for it (`madeDir` is the first)
 * while they are empty. False when the file has text.
 */
function discardEmpty(path: string, madeDir: string | undefined): boolean {
  if (existsSync(path) && readFileSync(path, 'utf8').trim()) return false;
  rmSync(path, { force: true });
  if (madeDir === undefined) return true;
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    try {
      rmdirSync(dir);
    } catch {
      return true; // Not empty: something else is in it.
    }
    if (resolve(dir) === resolve(madeDir)) return true;
  }
}

function editContext(cwd: string, name: string, layer: ContextLayer, env: NodeJS.ProcessEnv, out: (line: string) => void): void {
  const { paths, notes } = contextFiles(cwd, name, env);
  if (layer === 'project') notes.forEach(out);
  const path = paths[layer];
  const madeDir = mkdirSync(dirname(path), { recursive: true });
  const created = createFile(path);
  out(`rein: editing ${path}`);
  try {
    openEditor(path, env);
  } finally {
    // An edit that wrote nothing leaves nothing, which would otherwise block a later `promote`.
    if (created && discardEmpty(path, madeDir)) out(`rein: nothing written, so ${path} was removed.`);
    else if (layer === 'project') {
      // So the file is still found if the folder moves. A project that seems to have moved is left
      // unrecorded, or no session would ask about it again.
      const project = lookupProject(cwd, env);
      if (!project.moved) recordProject(project, env, out);
    }
  }
}

/** Moves the user's private file of this project into the repository, which must not have one. */
function promoteContext(cwd: string, name: string, env: NodeJS.ProcessEnv, out: (line: string) => void): void {
  const { paths, notes } = contextFiles(cwd, name, env);
  notes.forEach(out);
  const { project: from, repo: to } = paths;
  if (!statSync(from, { throwIfNoEntry: false })?.isFile()) throw new RefusedError(`Nothing to promote: there is no ${from}.`);
  mkdirSync(dirname(to), { recursive: true });
  try {
    // Fails when anything is there, even a broken link. A rename would replace it, and cannot cross filesystems.
    copyFileSync(from, to, constants.COPYFILE_EXCL);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    throw new RefusedError(`${to} already exists: merge ${from} into it by hand. Nothing changed.`);
  }
  unlinkSync(from);
  out(`rein: moved ${from} to ${to}. The repository shares it now: review it before you commit.`);
}

/**
 * Records that the user does not want the lead to set this project up, or takes that back (`undo`).
 * A project that seems to have moved is refused: recording it would end the question about the move.
 */
function declineSetup(cwd: string, undo: boolean, env: NodeJS.ProcessEnv, out: (line: string) => void): void {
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
  const out = [...warnings, `Project: ${key}`, `Root:    ${root}`];
  if (moved) out.push(movedHint(moved));
  out.push('');

  const wanted = (name: string) => (only === undefined ? personas.has(name) : name === only);
  // Counts up to 99 line up.
  const count = (lines: number) => `${lines < 10 ? ' ' : ''}${linesLabel(lines)}`;
  /** Lines of each name's files, in every layer together. */
  const sizes = new Map<string, number>();
  for (const [layer, dir] of contextDirs(checkoutRoot(cwd), key, env)) {
    out.push(`${layer.padEnd(9)}${dir}`);
    const rows: string[] = [];
    for (const name of contextNames(dir, wanted)) {
      const row = (text: string) => rows.push(`         ${`${name}.md`.padEnd(14)} ${text}`);
      try {
        const text = readContextFile(join(dir, `${name}.md`));
        if (text === undefined) continue;
        const lines = lineCount(text);
        sizes.set(name, (sizes.get(name) ?? 0) + lines);
        row(count(lines));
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

/** `rein context …`, from the arguments after "context". */
export function runContext(
  argv: string[],
  personas: ReadonlySet<string>,
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
  out: (line: string) => void = (line) => console.log(line),
): void {
  const [command = 'status', ...args] = argv;
  const known = command === 'edit' ? ['--repo', '--global'] : command === 'decline' ? ['--undo'] : [];
  const flags = args.filter((arg) => known.includes(arg));
  const [argument, ...rest] = args.filter((arg) => !flags.includes(arg));
  // The name of a context file: `all` or a persona's.
  const fileName = (name: string): string => {
    const names = new Set(['all', ...personas]);
    if (!names.has(name)) throw unknownPersona(name, names);
    return name;
  };
  const named = argument !== undefined && !argument.startsWith('-');

  if (!rest.length && command === 'status') {
    if (argument !== undefined && !personas.has(argument)) throw unknownPersona(argument, personas);
    for (const line of contextStatus(cwd, personas, argument, env)) out(line);
    return;
  }
  if (!rest.length && command === 'edit' && named && flags.length <= 1) {
    const layer = flags[0] === '--repo' ? 'repo' : flags[0] === '--global' ? 'global' : 'project';
    editContext(cwd, fileName(argument), layer, env, out);
    return;
  }
  if (!rest.length && command === 'promote' && named) {
    promoteContext(cwd, fileName(argument), env, out);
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
    'Usage: rein context [status [<persona>]] | edit <all|persona> [--repo|--global] | promote <all|persona> | link <key> | decline [--undo]',
  );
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
  const dir = join(projectReinDir(checkout), 'context');
  for (const name of contextNames(dir, (n) => personas.has(n))) {
    let text: string | undefined;
    try {
      text = readContextFile(join(dir, `${name}.md`));
    } catch {
      continue; // The session that would load it says why it does not.
    }
    if (text === undefined) continue;
    const file = `.rein/context/${name}.md`;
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
 * the question stays for a terminal.
 */
export async function openProject(cwd: string, opts: OpenProjectOptions): Promise<void> {
  const { personas, env = process.env, confirm, warn = (line: string) => console.error(line), texts = MENU_TEXTS.en } = opts;
  const project = lookupProject(cwd, env);
  const { root, key, moved, warnings } = project;
  for (const line of warnings) warn(line);
  if (!existsSync(root)) return;
  const announce = (record: string | undefined): void => {
    // A key given here was just written, so its record reads.
    const seen = record === undefined ? undefined : readRecord(recordFile(env, record))?.seenRepo;
    const news = announceRepoContext(checkoutRoot(cwd), personas, seen, warn);
    if (record && Object.keys(news).length) trySave(() => writeRecord(env, record, { seenRepo: { ...seen, ...news } }), warn);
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
