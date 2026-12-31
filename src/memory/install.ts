/**
 * rein's memory files in a repository (ADR 0026, section 4): the two skills, the script a `claude` opened without rein runs
 * at its start, and its `SessionStart` entry. rein only writes files, never adds or commits them, and writes over nothing
 * that is not a version it wrote. Where `.rein/` is hidden from git nothing shows there either: the skills and the settings
 * file are named in git's own exclude file, and the script stays in rein's private folder. Where git would see them, only
 * `rein memory install` writes them. Nor does it write where `.claude/` is the user's own.
 */
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, rmdirSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { claudeConfigDir } from '../claude-store.js';
import { removeFile, safeRead, shellQuote, writeFileAtomic, writeJsonAtomic } from '../fs-util.js';
import { checkoutRoot, git, type GitResult, home, realRoot, reinConfigDir, runGit, sameFolder } from '../locations.js';
import { lookupProject, projectKeyDir, projectStorage } from '../project.js';
import { withProjectLock } from '../project-storage.js';
import { ignoreFileOf, ignoreState, inWorkTree, REIN_DIR, writeNew } from '../storage.js';
import { version as reinVersion } from '../version.js';

export const SCRIPT_PATH = '.claude/hooks/rein-memory.mjs';
export const SCRIPT_SOURCE = 'repo/rein-memory.mjs';
/** The skills rein writes, and where each is in `mods/rein-memory`. */
export const SKILL_FILES: readonly (readonly [path: string, source: string])[] = [
  ['.claude/skills/remember/SKILL.md', 'skills/remember/SKILL.md'],
  ['.claude/skills/memory-curate/SKILL.md', 'skills/memory-curate/SKILL.md'],
];
/** A skill of 0.57.0 to 0.64.0 whose command is no more: taken out where it is still rein's text. */
const OLD_SKILL = '.claude/skills/memory-review/SKILL.md';
const OLD_SKILL_SOURCE = 'skills/memory-review/SKILL.md';
/** The script's name in the project's private folder, where it stays while `.rein/` is hidden: a merge replaces a file git's exclude file names, with no word. */
export const SCRIPT_NAME = 'rein-memory.mjs';
/** The SHA-256 of every earlier version rein shipped of a file, so it still knows it as its own. A test compares it with every release's tag. */
export const PAST: Record<string, readonly string[]> = {
  // 0.57.0 to 0.59.0.
  [SCRIPT_SOURCE]: ['7faedef37944dee1e8efa176f89b15569e11d467e2f6c998c9d6ed4b072799fe'],
  // 0.57.0 to 0.64.0, then 0.65.0 to 0.66.2.
  'skills/remember/SKILL.md': ['57fb0d1ff55538561258ce7ca725fe711bc5fd59f97738da3ef55f72769593a4', '74e0b694adce9b199a87f3c0fe279abc82ad7dbc6748de91a328118889dba4a4'],
  [OLD_SKILL_SOURCE]: ['a605a7d1dba57eacf1f0194dc48fa02eac68bd7b97d665178ab622daab675f99'],
};
/** In the project's private folder: the SHA-256 of each script the user went on with here. */
export const ACCEPTED_SCRIPTS = 'memory-scripts.json';

const SHARED = '.claude/settings.json';
const LOCAL = '.claude/settings.local.json';
const SHOWN_ARGUMENT = `\${CLAUDE_PROJECT_DIR}/${SCRIPT_PATH}`;
/** With no shell, which on Windows may not be there; without `node`, Claude Code shows an error at each start. */
const plainEntry = (script: string): object => ({ hooks: [{ type: 'command', command: 'node', args: [script] }] });
/** Silent on a machine without `node` (tried with Claude Code 2.1.358). `script` is quoted already. */
const quietEntry = (script: string): object => ({ hooks: [{ type: 'command', command: `command -v node >/dev/null 2>&1 && node ${script} || true` }] });
/** The entry for the script in the project, which goes to whoever clones, or for the one in a private folder of this machine. */
const entryFor = (script: string): object => {
  if (script === SHOWN_ARGUMENT) return quietEntry(`"${script}"`);
  return process.platform === 'win32' ? plainEntry(script) : quietEntry(shellQuote(script));
};
const EXCLUDE_BEGIN = '# >>> rein: its memory in this repository. `rein memory uninstall` takes these lines out';
const EXCLUDE_END = '# <<< rein';
const RECORD = 'memory-install.json';

/** Why rein writes nothing at all. */
export type MemorySkip = 'off' | 'installed-before' | 'not-git' | 'user-folder' | 'external' | 'removed-in-git' | 'git-sees';
/** Why one file stays as it is. */
export type LeftWhy = 'changed' | 'link' | 'unreadable' | 'tracked' | 'failed';
export interface Left {
  path: string;
  why: LeftWhy;
}

interface Options {
  env?: NodeJS.ProcessEnv;
  /** `mods/rein-memory` of this rein. */
  source?: string;
}

export const memorySource = (): string => fileURLToPath(new URL('../../mods/rein-memory/', import.meta.url));

/** The SHA-256 of a file's text, the same however git wrote its line ends on this machine. */
export const versionOf = (text: string): string => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');

const read = (file: string): string | undefined => {
  const got = safeRead(file, 1 << 20);
  return 'text' in got ? got.text : undefined;
};

/** Why rein may not touch `path` under `root`: a link on the way, or a file where a folder goes. */
function inTheWay(root: string, path: string): LeftWhy | undefined {
  let at = root;
  const parts = path.split('/');
  for (const [i, part] of parts.entries()) {
    at = join(at, part);
    const stat = lstatSync(at, { throwIfNoEntry: false });
    if (!stat) return undefined;
    if (stat.isSymbolicLink()) return 'link';
    if (i < parts.length - 1 ? !stat.isDirectory() : !stat.isFile()) return 'failed';
  }
  return undefined;
}

type FileState = 'missing' | 'current' | 'old' | LeftWhy;

/** Whether `version` is of a text rein shipped of a file before the one it ships now. */
const isPast = (version: string, name: string): boolean => !!PAST[name]?.includes(version);

/** What is at `path`: nothing, a version rein wrote, or the reason rein leaves it. `name` is the file's among `PAST`. */
function fileState(root: string, path: string, current: string, name: string): FileState {
  const way = inTheWay(root, path);
  if (way) return way;
  const file = join(root, path);
  if (!lstatSync(file, { throwIfNoEntry: false })) return 'missing';
  const text = read(file);
  if (text === undefined) return 'unreadable';
  const version = versionOf(text);
  if (version === versionOf(current)) return 'current';
  return isPast(version, name) ? 'old' : 'changed';
}

/** rein's own text of a file, from `mods/rein-memory`. */
function ownText(source: string, name: string): string {
  const text = read(join(source, name));
  if (text === undefined) throw new Error(`rein's own file is missing: ${join(source, name)}`);
  return text;
}

/** Writes the file unless it is there and not rein's; true when rein's current version is there. */
function place(root: string, path: string, shown: string, current: string, name: string, { written, left, byItself }: Report): boolean {
  const state = fileState(root, path, current, name);
  if (state === 'current') return true;
  // By itself, rein changes nothing that git tracks: that takes `rein memory install`.
  if (byItself && isTracked(root, path)) return false;
  if (state !== 'missing' && state !== 'old') {
    left.push({ path: shown, why: state });
    return false;
  }
  try {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    if (state === 'old') writeFileAtomic(file, current);
    else writeNew(file, current);
    written.push(shown);
    return true;
  } catch {
    left.push({ path: shown, why: 'failed' });
    return false;
  }
}

/** Removes the file when it is a version rein wrote. */
function takeOut(root: string, path: string, shown: string, current: string, name: string, removed: string[], left: Left[]): void {
  const state = fileState(root, path, current, name);
  if (state === 'current' || state === 'old') {
    removeFile(join(root, path));
    removed.push(shown);
  } else if (state !== 'missing') left.push({ path: shown, why: state });
}

interface Report {
  written: string[];
  left: Left[];
  /** A start's install, which nobody asked for. */
  byItself?: boolean;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const isTracked = (root: string, path: string): boolean => git(root, 'ls-files', '--', path) !== '';

/** A settings file as rein can change it: its JSON, with `hooks.SessionStart` a list or not there. */
function readSettings(root: string, path: string): { data: Json; text?: string } | LeftWhy {
  const way = inTheWay(root, path);
  if (way) return way;
  const file = join(root, path);
  if (!lstatSync(file, { throwIfNoEntry: false })) return { data: {} };
  const text = read(file);
  if (text === undefined) return 'unreadable';
  try {
    const data: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!isObject(data) || (data.hooks !== undefined && !isObject(data.hooks))) return 'unreadable';
    const list = (data.hooks as Json | undefined)?.SessionStart;
    return list === undefined || Array.isArray(list) ? { data, text } : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

const sessionStart = (data: Json): unknown[] => ((data.hooks as Json | undefined)?.SessionStart as unknown[] | undefined) ?? [];
const runsScript = (hook: unknown, script = SCRIPT_NAME): boolean => JSON.stringify(hook ?? null).includes(JSON.stringify(script).slice(1, -1));

/** Whether `entry` is one rein writes: for the script in the project, or for one in a private folder under `config`. */
function isOwnEntry(entry: unknown, config: string): boolean {
  const hook = (entry as { hooks?: { command?: unknown; args?: unknown[] }[] } | null)?.hooks?.[0];
  const said = hook?.args?.[0] ?? hook?.command;
  if (typeof said !== 'string') return false;
  // Exactly one project's folder under `config`: a path with `..` in it could end anywhere.
  const project = new RegExp(String.raw`([^/\\]+)[/\\]${RegExp.escape(SCRIPT_NAME)}`).exec(said)?.[1];
  const scripts = [SHOWN_ARGUMENT, ...(project === undefined || project === '..' ? [] : [join(config, 'projects', project, SCRIPT_NAME)])];
  return scripts.flatMap((script) => [entryFor(script), plainEntry(script)]).some((own) => isDeepStrictEqual(own, entry));
}

/** `settings` without the entry rein wrote to run its memory script; undefined when there is none. */
export function withoutMemoryEntry(settings: Record<string, unknown>, env: NodeJS.ProcessEnv): Record<string, unknown> | undefined {
  if (!Array.isArray((settings.hooks as Json | undefined)?.SessionStart)) return undefined;
  const without = withoutOwnEntries(settings, reinConfigDir(env));
  return without === settings ? undefined : without;
}

/** Replaces a file whole and keeps the mode it had, whatever the umask: git shares a repository among a group by it. */
function replaceText(file: string, text: string): void {
  const stat = statSync(file, { throwIfNoEntry: false });
  const mode = stat && stat.mode & 0o777;
  // Given at creation too: a private file is never open to others, and the chmod only gives back what the umask took.
  writeFileAtomic(file, text, mode);
  if (mode !== undefined) chmodSync(file, mode);
}

/** Writes `data` back with the indent and the file mode it had. */
function writeSettings(root: string, path: string, data: Json, before?: string): void {
  const file = join(root, path);
  const indent = /^([ \t]+)"/m.exec(before ?? '')?.[1] ?? '  ';
  replaceText(file, `${JSON.stringify(data, null, indent)}\n`);
}

/** A settings file's `data` without rein's entries, nor what that leaves empty; `data` itself when it has none. */
function withoutOwnEntries(data: Json, config: string): Json {
  const list = sessionStart(data);
  const rest = list.filter((entry) => !isOwnEntry(entry, config));
  if (rest.length === list.length) return data;
  const hooks = { ...(data.hooks as Json), SessionStart: rest };
  if (!rest.length) delete (hooks as Json).SessionStart;
  const without: Json = { ...data, hooks };
  if (!Object.keys(hooks).length) delete without.hooks;
  return without;
}

/** Takes rein's entry out of a settings file, and the file with it when nothing else is in it; false when it has none. */
function removeEntry(root: string, path: string, settings: { data: Json; text?: string }, config: string): boolean {
  const data = withoutOwnEntries(settings.data, config);
  if (data === settings.data) return false;
  if (Object.keys(data).length) writeSettings(root, path, data, settings.text);
  else removeFile(join(root, path));
  return true;
}

/** git's own exclude file of the repository, which every worktree of it reads. */
const excludeFile = (root: string): string => resolve(root, git(root, 'rev-parse', '--git-path', 'info/exclude'));

/** Why rein may not write git's exclude file. */
function excludeProblem(root: string): LeftWhy | undefined {
  const file = excludeFile(root);
  if ([dirname(file), file].some((path) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())) return 'link';
  return existsSync(file) && read(file) === undefined ? 'unreadable' : undefined;
}

/** Puts `paths`, each a file, in git's exclude file under rein's mark, in place of what rein had there; none takes the mark out too. */
function exclude(root: string, paths: readonly string[]): void {
  const file = excludeFile(root);
  const before = existsSync(file) ? (read(file) ?? '') : '';
  const prefix = git(root, 'rev-parse', '--show-prefix');
  const own = new Set([...SKILL_FILES.map(([path]) => path), LOCAL].map((path) => `/${prefix}${path}`));
  const lines = before.split('\n');
  const begin = lines.indexOf(EXCLUDE_BEGIN);
  const end = lines.indexOf(EXCLUDE_END, begin + 1);
  // What someone else wrote between the marks stays.
  const rest = begin < 0 || end < 0 ? lines : [...lines.slice(0, begin), ...lines.slice(begin + 1, end).filter((line) => !own.has(line)), ...lines.slice(end + 1)];
  const kept = rest.join('\n').replace(/(?<!\n)\n*$/, '');
  const block = paths.length ? [EXCLUDE_BEGIN, ...paths.map((path) => `/${prefix}${path}`), EXCLUDE_END].join('\n') : '';
  const after = [kept, block].filter(Boolean).join('\n');
  const text = after ? `${after}\n` : '';
  if (text !== before) replaceText(file, text);
}

/** `exclude`, unless git's file is not rein's to write or the write fails; then why. */
function writeExclude(root: string, paths: readonly string[]): LeftWhy | undefined {
  try {
    const problem = excludeProblem(root);
    if (problem) return problem;
    exclude(root, paths);
    return undefined;
  } catch {
    return 'failed';
  }
}

/** `told`: the version of rein whose start last said that the skills are old. */
interface Installed {
  installed?: boolean;
  off?: boolean;
  told?: string;
}

const readRecord = (folder: string): Installed => {
  try {
    const data: unknown = JSON.parse(read(join(folder, RECORD)) ?? '{}');
    return isObject(data) ? data : {};
  } catch {
    return {};
  }
};
const writeRecord = (folder: string, record: Installed): void => writeFileAtomic(join(folder, RECORD), `${JSON.stringify(record)}\n`);

/** `rein memory install` and `uninstall` with `--all-projects`: whether rein installs in a repository by itself at all. */
export function setMemoryEverywhere(on: boolean, env: NodeJS.ProcessEnv = process.env): void {
  writeRecord(reinConfigDir(env), on ? {} : { off: true });
}

const readList = (file: string): string[] => {
  try {
    const data: unknown = JSON.parse(read(file) ?? '[]');
    return Array.isArray(data) ? data.filter((each): each is string => typeof each === 'string') : [];
  } catch {
    return [];
  }
};

/**
 * The script in the checkout of `cwd`, which a session there runs at each start, when this machine does not know its
 * text (ADR 0026, section 5): no version rein shipped, nor one the user went on with here. `accept` records that yes.
 */
export function unknownScript(cwd: string, { env = process.env, source = memorySource() }: Options = {}): { path: string; accept(): void } | undefined {
  const path = join(checkoutRoot(cwd), SCRIPT_PATH);
  // Nothing runs where there is no file, a link that leads nowhere included.
  if (!existsSync(path)) return undefined;
  // What runs is what the path leads to, a link or not. A text rein cannot read is never known.
  const text = read(realRoot(path));
  const version = text === undefined ? undefined : versionOf(text);
  if (version !== undefined && (version === versionOf(ownText(source, SCRIPT_SOURCE)) || isPast(version, SCRIPT_SOURCE))) return undefined;
  const record = join(projectKeyDir(lookupProject(cwd, env).key, env), ACCEPTED_SCRIPTS);
  const accepted = readList(record);
  if (version !== undefined && accepted.includes(version)) return undefined;
  return {
    path,
    accept: () => {
      if (version !== undefined) writeJsonAtomic(record, [...accepted, version]);
    },
  };
}

/** Whether the script in the project's private folder is exactly one rein shipped earlier: a line end that changed is somebody's change. */
function isScriptPast(own: string): boolean {
  if (inTheWay(own, SCRIPT_NAME)) return false;
  const text = read(join(own, SCRIPT_NAME));
  return text !== undefined && !text.includes('\r') && isPast(versionOf(text), SCRIPT_SOURCE);
}

/** Puts today's script in place of an older one in the project's private folder, where git sees nothing. */
function updateScript(own: string, source: string): void {
  try {
    if (isScriptPast(own)) replaceText(join(own, SCRIPT_NAME), ownText(source, SCRIPT_SOURCE));
  } catch {
    // The older one still runs.
  }
}

/** The script git sees in the checkout of `cwd`, when it is an older version of rein's: only the user changes that one. */
export function olderScript(cwd: string, source = memorySource()): string | undefined {
  const root = checkoutRoot(cwd);
  return fileState(root, SCRIPT_PATH, ownText(source, SCRIPT_SOURCE), SCRIPT_SOURCE) === 'old' ? join(root, SCRIPT_PATH) : undefined;
}

/**
 * The memory skills in the checkout of `cwd` that are not this rein's, by their path: `old` as an earlier rein wrote them,
 * which `rein memory install` writes anew, and `edited` by someone since rein installed them here. None where rein would
 * write none.
 */
export function otherSkills(cwd: string, { env = process.env, source = memorySource() }: Options = {}): { old: string[]; edited: string[] } {
  const root = checkoutRoot(cwd);
  const states = SKILL_FILES.map(([path, from]) => ({ path, state: fileState(root, path, ownText(source, from), from) }));
  const old = states.filter((one) => one.state === 'old').map((one) => one.path);
  // The one rein renamed: `install` takes it out, unless git has it.
  if (fileState(root, OLD_SKILL, '', OLD_SKILL_SOURCE) === 'old' && !isTracked(root, OLD_SKILL)) old.push(OLD_SKILL);
  const changed = states.filter((one) => one.state === 'changed').map((one) => one.path);
  if (!old.length && !changed.length) return { old, edited: [] };
  if (holdsUserSettings(root, env) || projectStorage(cwd, env).mode === 'external') return { old: [], edited: [] };
  // A skill of that name that rein never wrote here is the project's own.
  return { old, edited: installedHere(cwd, env) ? changed : [] };
}

/** Whether a start is to say that the skills are old: once for each version of rein, on this machine. */
export function tellOldSkills(cwd: string, env: NodeJS.ProcessEnv = process.env, version: string = reinVersion()): boolean {
  const own = projectKeyDir(lookupProject(cwd, env).key, env);
  const record = readRecord(own);
  if (record.told === version || !otherSkills(cwd, { env }).old.length) return false;
  writeRecord(own, { ...record, told: version });
  return true;
}

/** Whether `.claude/` under `root` is the user's own, for every project: a home folder under git, or Claude Code's folder. */
const holdsUserSettings = (root: string, env: NodeJS.ProcessEnv): boolean =>
  sameFolder(root, home()) || [claudeConfigDir(env), join(home(), '.claude')].some((folder) => sameFolder(join(root, '.claude'), folder));

/** Why a start has nothing to write in the project whose private folder is `own`: what the records say, without a question to git. */
function nothingToInstall(own: string, env: NodeJS.ProcessEnv): 'off' | 'installed-before' | undefined {
  const record = readRecord(own);
  if (record.off || readRecord(reinConfigDir(env)).off) return 'off';
  try {
    return record.installed && !isScriptPast(own) ? 'installed-before' : undefined;
  } catch {
    return undefined;
  }
}

/** Why a start writes nothing in the repository, past what the records say; an older script in the private folder is brought up to date. */
function skippedByItself(root: string, own: string, hidden: boolean, source: string): MemorySkip | undefined {
  if (readRecord(own).installed) {
    updateScript(own, source);
    return 'installed-before';
  }
  // rein's sessions need none of it, and whoever clones would have a hook nobody asked for.
  if (!hidden) return 'git-sees';
  // A new clone: a colleague may have taken it out.
  const isRemoved = !existsSync(join(root, SCRIPT_PATH)) && runGit(root, ['log', '-1', '--format=%H', '--no-renames', '--diff-filter=D', '--', SCRIPT_PATH], { timeout: 5000 }).out.trim() !== '';
  return isRemoved ? 'removed-in-git' : undefined;
}

/** As rein decides it for `.rein/`: with no `.gitignore` of its own yet, the one it is about to write hides the folder. */
const isHidden = (root: string, tracking: boolean): boolean => ignoreState(root) !== 'tracked' || (!tracking && ignoreFileOf(root) === 'none');

/** Whether a memory skill is missing where only `rein memory install` writes it: a start writes nothing that git would see. */
export function skillsNeedAsking(cwd: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const { root, mode, tracking } = projectStorage(cwd, env);
  if (!inWorkTree(root) || holdsUserSettings(root, env) || mode === 'external' || isHidden(root, tracking)) return false;
  return SKILL_FILES.some(([path]) => !lstatSync(join(root, path), { throwIfNoEntry: false }));
}

/**
 * Writes rein's memory files in the repository of `cwd`. By itself, at a start, once for a project on this machine: what
 * is gone afterwards stays gone, and only the script in the private folder is brought up to date. `asked` is `rein memory install`: it writes whatever the records say, and moves the files
 * where the choice about `.rein/` now puts them.
 */
export function installMemory(
  cwd: string,
  { env = process.env, source = memorySource(), asked = false }: Options & { asked?: boolean } = {},
): { skipped: MemorySkip } | Done {
  // Nearly every start ends here. Whatever would write goes on to every check below.
  const done = asked ? undefined : nothingToInstall(projectKeyDir(lookupProject(cwd, env).key, env), env);
  if (done) return { skipped: done };
  const { root, key, mode, tracking } = projectStorage(cwd, env);
  if (!inWorkTree(root)) return { skipped: 'not-git' };
  if (holdsUserSettings(root, env)) return { skipped: 'user-folder' };
  if (mode === 'external') return { skipped: 'external' };
  const own = projectKeyDir(key, env);
  const hidden = isHidden(root, tracking);
  const skipped = asked ? undefined : skippedByItself(root, own, hidden, source);
  if (skipped) return { skipped };
  // Two sessions may start at once.
  return withProjectLock(key, env, () => write(root, own, hidden, { env, source, asked }));
}

/** What an install did; `tracked` are those of `written` that git tracks, which it shows as changed whatever its exclude file says. */
export interface Done {
  hidden: boolean;
  written: string[];
  tracked?: string[];
  left: Left[];
}

/** Takes out `folder` of the repository when nothing is in it. */
function removeEmptyFolder(root: string, folder: string): void {
  try {
    // A name inside it: the check is then of the folder and of those above it, none a link.
    if (!inTheWay(root, `${folder}/any`)) rmdirSync(join(root, folder));
  } catch {
    // Not empty, or not there.
  }
}

/** The writing itself, under the project's lock. */
function write(root: string, own: string, hidden: boolean, { env, source, asked }: Required<Options> & { asked: boolean }): Done {
  const report: Report = { written: [], left: [], byItself: !asked };
  // Named before any is written, so none ever shows; the call at the end takes out what was not.
  const unhidden = hidden ? writeExclude(root, [...SKILL_FILES.map(([path]) => path), LOCAL]) : undefined;
  if (unhidden) {
    // What cannot be hidden is not written: it would show in the repository.
    report.left.push({ path: excludeFile(root), why: unhidden });
  } else {
    const ours = SKILL_FILES.filter(([path, from]) => place(root, path, path, ownText(source, from), from, report)).map(([path]) => path);
    writeScript(root, own, { env, source, asked, hidden }, report, ours);
    // One of the user's own under that name is theirs, and git's copy is git's.
    if (!isTracked(root, OLD_SKILL)) {
      takeOut(root, OLD_SKILL, OLD_SKILL, '', OLD_SKILL_SOURCE, [], []);
      removeEmptyFolder(root, dirname(OLD_SKILL));
    }
    // Shown, rein has nothing to hide: only a write that failed is worth a word.
    if (writeExclude(root, hidden ? ours : []) === 'failed') report.left.push({ path: excludeFile(root), why: 'failed' });
  }
  writeRecord(own, { installed: true });
  const tracked = report.written.filter((path) => !isAbsolute(path) && isTracked(root, path));
  const { written, left } = report;
  return { hidden, written, left, ...(tracked.length ? { tracked } : {}) };
}

/** rein's script where `hidden` says and the entry that runs it; then the script of the other choice goes. */
function writeScript(root: string, own: string, { env, source, asked, hidden }: Required<Options> & { asked: boolean; hidden: boolean }, report: Report, ours: string[]): void {
  const script = ownText(source, SCRIPT_SOURCE);
  const inPrivate = join(own, SCRIPT_NAME);
  // No entry runs a script that is not rein's.
  const placed = hidden ? place(own, SCRIPT_NAME, inPrivate, script, SCRIPT_SOURCE, report) : place(root, SCRIPT_PATH, SCRIPT_PATH, script, SCRIPT_SOURCE, report);
  if (!placed) return;
  writeEntry(root, reinConfigDir(env), { hidden, move: asked, script: hidden ? inPrivate : SHOWN_ARGUMENT }, report, ours);
  nameForeign(root, reinConfigDir(env), script, report.left);
  // Unless git tracks it or a settings file rein did not change still runs it.
  const other = hidden ? SHOWN_ARGUMENT : inPrivate;
  if (stillRuns(root, other)) return;
  if (!hidden) takeOut(own, SCRIPT_NAME, inPrivate, script, SCRIPT_SOURCE, [], []);
  else if (!isTracked(root, SCRIPT_PATH)) takeOut(root, SCRIPT_PATH, SCRIPT_PATH, script, SCRIPT_SOURCE, [], []);
}

/** Whether an entry in one of the two settings files runs `script`. */
const stillRuns = (root: string, script: string): boolean =>
  [SHARED, LOCAL].some((path) => {
    const settings = readSettings(root, path);
    return typeof settings !== 'string' && sessionStart(settings.data).some((entry) => runsScript(entry, script));
  });

/**
 * Names what an entry that was already there runs and is not rein's, as rein then adds none of its own: an entry rein does
 * not write, or a script of the project that is not a version of rein's.
 */
function nameForeign(root: string, config: string, script: string, left: Left[]): void {
  const name = (path: string, why: LeftWhy): void => {
    if (!left.some((each) => each.path === path)) left.push({ path, why });
  };
  for (const path of [SHARED, LOCAL]) {
    const settings = readSettings(root, path);
    if (typeof settings === 'string') continue;
    for (const entry of sessionStart(settings.data).filter((entry) => runsScript(entry))) {
      if (!isOwnEntry(entry, config)) name(path, 'changed');
      else if (runsScript(entry, SHOWN_ARGUMENT)) {
        const state = fileState(root, SCRIPT_PATH, script, SCRIPT_SOURCE);
        if (state !== 'missing' && state !== 'current' && state !== 'old') name(SCRIPT_PATH, state);
      }
    }
  }
}

/**
 * Whether the settings file `other` goes on running the script. With `move`, after a change of the choice about `.rein/`,
 * rein takes its entry out, unless git tracks the file: that one is someone's to change, not rein's.
 */
function staysIn(root: string, config: string, other: string, move: boolean, ours: string[]): boolean {
  const settings = readSettings(root, other);
  if (typeof settings === 'string' || !sessionStart(settings.data).some((entry) => runsScript(entry))) return false;
  if (move && !isTracked(root, other) && removeEntry(root, other, settings, config)) return false;
  if (other === LOCAL && !isTracked(root, other)) ours.push(other);
  return true;
}

/** Puts the entry in the settings file that goes with `hidden`, unless one of the two already runs the script. */
function writeEntry(root: string, config: string, { hidden, move, script }: { hidden: boolean; move: boolean; script: string }, { written, left }: Report, ours: string[]): void {
  const [target, other] = hidden ? [LOCAL, SHARED] : [SHARED, LOCAL];
  if (staysIn(root, config, other, move, ours)) return;
  const settings = readSettings(root, target);
  if (typeof settings === 'string') {
    left.push({ path: target, why: settings });
    return;
  }
  const list = sessionStart(settings.data);
  const wanted = entryFor(script);
  // rein's own entry with another path, as after the project moved, is rein's to set right.
  const kept = move ? list.filter((entry) => !isOwnEntry(entry, config) || JSON.stringify(entry) === JSON.stringify(wanted)) : list;
  if (!kept.some((entry) => runsScript(entry))) {
    if (target === LOCAL && isTracked(root, target)) {
      left.push({ path: target, why: 'tracked' });
      return;
    }
    try {
      writeSettings(root, target, { ...settings.data, hooks: { ...(settings.data.hooks as Json | undefined), SessionStart: [...kept, wanted] } }, settings.text);
      written.push(target);
    } catch {
      left.push({ path: target, why: 'failed' });
      return;
    }
  }
  if (target === LOCAL && !isTracked(root, target)) ours.push(target);
}

/**
 * Whether rein installed the memory's files in this project on this machine and may move them: after a change of the
 * choice about `.rein/`, they are where the earlier one put them.
 */
export function installedHere(cwd: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const { key, mode } = projectStorage(cwd, env);
  const record = readRecord(projectKeyDir(key, env));
  return mode !== 'external' && record.installed === true && !record.off;
}

/** `rein memory uninstall`: takes out what is rein's in `.claude/`, in git's exclude file and in the private folder, and notes that the project says no. */
export function uninstallMemory(cwd: string, { env = process.env, source = memorySource() }: Options = {}): { removed: string[]; left: Left[] } {
  const { root, key } = projectStorage(cwd, env);
  const own = projectKeyDir(key, env);
  // As the installation: two sessions may be at it.
  return withProjectLock(key, env, () => {
    writeRecord(own, { off: true });
    const removed: string[] = [];
    const left: Left[] = [];
    for (const path of [SHARED, LOCAL]) {
      const settings = readSettings(root, path);
      if (typeof settings === 'string') left.push({ path, why: settings });
      else if (path === LOCAL && sessionStart(settings.data).some((entry) => runsScript(entry)) && isTracked(root, path)) left.push({ path, why: 'tracked' });
      else if (removeEntry(root, path, settings, reinConfigDir(env))) removed.push(path);
    }
    for (const [path, from] of SKILL_FILES) takeOut(root, path, path, ownText(source, from), from, removed, left);
    takeOut(root, OLD_SKILL, OLD_SKILL, '', OLD_SKILL_SOURCE, removed, left);
    const script = ownText(source, SCRIPT_SOURCE);
    takeOut(root, SCRIPT_PATH, SCRIPT_PATH, script, SCRIPT_SOURCE, removed, left);
    takeOut(own, SCRIPT_NAME, join(own, SCRIPT_NAME), script, SCRIPT_SOURCE, removed, left);
    for (const folder of ['.claude/skills/remember', '.claude/skills/memory-curate', dirname(OLD_SKILL), '.claude/skills', '.claude/hooks', '.claude']) {
      removeEmptyFolder(root, folder);
    }
    if (inWorkTree(root)) {
      const why = writeExclude(root, []);
      if (why) left.push({ path: excludeFile(root), why });
    }
    return { removed, left };
  });
}

type Git = (cwd: string, args: readonly string[]) => GitResult;

/** Whether what a settings file has beyond the last commit and the index is rein's entry, and nothing of the user's. */
function onlyOwnEntryAdded(root: string, path: string, config: string): boolean {
  const now = readSettings(root, path);
  if (typeof now === 'string' || now.text === undefined) return false;
  const own = (data: Json): number => sessionStart(data).filter((entry) => isOwnEntry(entry, config)).length;
  /** `name`'s JSON as git has it, `{}` where git has no such file, and undefined when it is not rein's to compare. */
  const kept = (name: string): Json | undefined => {
    const blob = runGit(root, ['cat-file', 'blob', name]);
    if (!blob.ok) return {};
    try {
      const data: unknown = JSON.parse(blob.out);
      return isObject(data) && (data.hooks === undefined || isObject(data.hooks)) ? data : undefined;
    } catch {
      return undefined;
    }
  };
  const committed = kept(`HEAD:${path}`);
  // Staged and then changed back would be in no file, and still not committed.
  const staged = runGit(root, ['cat-file', '-e', `:${path}`]).ok ? kept(`:${path}`) : committed;
  if (!committed || !staged || !own(now.data) || own(now.data) < own(committed)) return false;
  const users = (data: Json): Json => withoutOwnEntries(data, config);
  return [now.data, staged].every((data) => isDeepStrictEqual(users(data), users(committed)));
}

/** Whether `git status` names `path` of the checkout `root` for what rein wrote there alone. */
function isReinsChange(root: string, path: string, env: NodeJS.ProcessEnv, source: string): boolean {
  if (path.startsWith(`${REIN_DIR}/memory/`)) return true;
  if (path === SHARED || path === LOCAL) return onlyOwnEntryAdded(root, path, reinConfigDir(env));
  const from = [...SKILL_FILES, [SCRIPT_PATH, SCRIPT_SOURCE] as const].find(([own]) => own === path)?.[1];
  if (from === undefined) return false;
  const state = fileState(root, path, ownText(source, from), from);
  return state === 'current' || state === 'old';
}

/**
 * Whether the checkout of `cwd` has uncommitted work of the user's. What rein itself writes there is none (ADR 0026,
 * section 1): the memory's files, and the installation's while they are as rein wrote them.
 */
export function hasUncommittedWork(cwd: string, git: Git, env: NodeJS.ProcessEnv = process.env, source: string = memorySource()): boolean {
  const root = git(cwd, ['rev-parse', '--show-toplevel']).out.trim() || cwd;
  const changed = (...more: string[]): string[] => {
    const status = git(root, ['--literal-pathspecs', 'status', '--porcelain', '-z', '--no-renames', ...more]);
    return status.ok ? status.out.split('\0').filter(Boolean).map((line) => line.slice(3)) : [];
  };
  return changed().some((path) => {
    // git names a folder that is all new as a whole.
    const files = path.endsWith('/') ? changed('--untracked-files=all', '--', path) : [path];
    return !files.length || !files.every((file) => isReinsChange(root, file, env, source));
  });
}
