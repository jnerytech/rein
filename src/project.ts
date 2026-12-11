import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { unknownPersona, UsageError } from './args.js';
import {
  checkoutRoot,
  contextDirs,
  contextRoot,
  git,
  lineCount,
  linesLabel,
  MAX_CONTEXT_LINES,
  projectKey,
  projectName,
  readContextFile,
  realRoot,
  reinConfigDir,
} from './context.js';
import { writeJsonAtomic } from './fs-util.js';
import { PERSONA_NAME } from './personas.js';

/** `projects/<key>/project.json`: the folder whose private context a key holds (ADR 0003, section 2). */
export interface ProjectRecord {
  name?: string;
  /** The project root's real path; gone once another key takes the folder over (`linkProject`). */
  path?: string;
  /** The normalized `origin` URL, to recognize the project after it moves. */
  remote?: string;
  /** The sha256 of each repository context file the user was told about, by its path in the checkout. */
  seenRepo?: Record<string, string>;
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
  if (!record || typeof record !== 'object' || Array.isArray(record) || !text(record.path) || !text(record.remote)) {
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

/** What `rein context status` shows: the key, each layer's files and the lines each persona gets. */
function contextStatus(cwd: string, personas: ReadonlySet<string>, only: string | undefined, env: NodeJS.ProcessEnv): string[] {
  const { root, key, moved, warnings } = lookupProject(cwd, env);
  const out = [...warnings, `Project: ${key}`, `Root:    ${root}`];
  if (moved) out.push(`This looks like the project formerly at ${moved.path}; to keep its context: rein context link ${moved.key}`);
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
  const [command = 'status', argument, ...rest] = argv;
  if (!rest.length && command === 'status') {
    if (argument !== undefined && !personas.has(argument)) throw unknownPersona(argument, personas);
    for (const line of contextStatus(cwd, personas, argument, env)) out(line);
    return;
  }
  if (!rest.length && command === 'link' && argument !== undefined) {
    const root = linkProject(cwd, argument, env);
    out(`rein: ${root} now uses the private context of ${argument}.`);
    return;
  }
  throw new UsageError('Usage: rein context [status [<persona>]] | rein context link <key>');
}

/**
 * Tells of each repository context file that is new or changed since the user was last told (ADR
 * 0003, section 6), and returns the hashes of those, to record.
 */
function announceRepoContext(
  checkout: string,
  seen: Record<string, string> | undefined,
  warn: (line: string) => void,
): Record<string, string> {
  const news: Record<string, string> = {};
  const dir = join(checkout, '.rein', 'context');
  for (const name of contextNames(dir, (n) => PERSONA_NAME.test(n))) {
    let text: string | undefined;
    try {
      text = readContextFile(join(dir, `${name}.md`));
    } catch {
      continue; // The session that would load it says why it does not.
    }
    if (text === undefined) continue;
    const file = `.rein/context/${name}.md`;
    const hash = createHash('sha256').update(text).digest('hex');
    if (seen?.[file] === hash) continue;
    news[file] = hash;
    const sessions = name === 'all' ? 'every session' : `every ${name} session`;
    warn(`rein: the repository adds project context ${file} (${linesLabel(lineCount(text))}). It applies to ${sessions} here. Review it before you continue.`);
  }
  return news;
}

export interface OpenProjectOptions {
  env?: NodeJS.ProcessEnv;
  /** Asks a yes/no question; left out when nobody can answer. */
  confirm?: (question: string) => Promise<boolean>;
  warn?: (line: string) => void;
}

/**
 * Records the project of `cwd` as a session opens in it, and tells of new repository context. A
 * project that seems to have moved is asked about once; with nobody to ask, nothing is recorded, so
 * the question stays for a terminal.
 */
export async function openProject(cwd: string, opts: OpenProjectOptions = {}): Promise<void> {
  const { env = process.env, confirm, warn = (line: string) => console.error(line) } = opts;
  const { root, key, recorded, moved, warnings } = lookupProject(cwd, env);
  for (const line of warnings) warn(line);
  if (!existsSync(root)) return;
  // A record that cannot be written must not keep the session from opening.
  const save = (write: () => void): boolean => {
    try {
      write();
      return true;
    } catch (err) {
      warn(`rein: could not record this project: ${(err as Error).message}`);
      return false;
    }
  };
  const announce = (record: string | undefined): void => {
    // A key given here was just written, so its record reads.
    const seen = record === undefined ? undefined : readRecord(recordFile(env, record))?.seenRepo;
    const news = announceRepoContext(checkoutRoot(cwd), seen, warn);
    if (record && Object.keys(news).length) save(() => writeRecord(env, record, { seenRepo: { ...seen, ...news } }));
  };
  if (moved) {
    if (!confirm) {
      warn(`rein: this looks like the project formerly at ${moved.path}; to keep its context, run: rein context link ${moved.key}`);
      announce(undefined);
      return;
    }
    if (await confirm(`Is this the project formerly at ${moved.path}?`)) {
      announce(save(() => linkProject(root, moved.key, env)) ? moved.key : undefined);
      return;
    }
  }
  const saved = save(() => writeRecord(env, key, { name: projectName(root), path: root, remote: originRemote(root) }));
  if (!recorded && !git(root, 'rev-parse', '--git-dir')) {
    warn(`rein: ${root} is not in git, so a move is not noticed: after moving it, run: rein context link ${key}`);
  }
  announce(saved ? key : undefined);
}
