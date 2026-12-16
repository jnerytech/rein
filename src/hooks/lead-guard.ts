/**
 * Claude Code `PreToolUse` hook for a team's lead (ADR 0004): a file edit is allowed only inside
 * the folder in `REIN_LEAD_WRITABLE` (the project's private context) or the one in `REIN_LEAD_MEMORY`
 * (Claude Code's memory of the project). Anything else, a missing path or a missing folder included,
 * exits 2: Claude Code blocks the tool call and shows the model stderr.
 * With `REIN_GUARD_FILES` set it guards a guided context session instead (ADR 0015, section 2): an edit is
 * allowed only in the files of that list, by exact equality of the resolved path.
 * Runs standalone from `dist/hooks/lead-guard.js`, so it imports only node.
 */
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WRITABLE_ENV = 'REIN_LEAD_WRITABLE';
/** A variable of its own, not a list in `WRITABLE_ENV`: no path is ever split on a separator. */
export const MEMORY_ENV = 'REIN_LEAD_MEMORY';

/** One JSON array of absolute paths, the only files a guided context session may edit; read as a whole, never split on a separator. */
export const FILES_ENV = 'REIN_GUARD_FILES';

/**
 * One JSON array of absolute folders, for a new persona whose name is not chosen yet: a file directly in one of them,
 * named like a persona (`name.md`), is allowed. A folder counts only when it is its own resolved path, as a file does.
 */
export const DIRS_ENV = 'REIN_GUARD_DIRS';

/**
 * One JSON array of absolute files that were there before the session began: they are refused, so a new persona never
 * replaces one. A file the session made itself is not in it and stays editable (a title to fix, a slip to correct).
 */
export const KEEP_ENV = 'REIN_GUARD_KEEP';

/** What a persona's file is called: lowercase letters, digits and hyphens (`PERSONA_NAME` in `personas.ts`, which this script cannot import). */
const PERSONA_FILE = /^[a-z0-9][a-z0-9-]*\.md$/;

/** Links followed before giving up, as the kernel does (ELOOP). */
const MAX_LINKS = 40;

/**
 * `path` with symlinks resolved: the realpath of its nearest existing ancestor (the path itself when
 * it exists), with the parts that do not exist yet appended. A link along the way is followed even
 * when its target does not exist yet (a dangling link): writing through it writes at its target.
 */
export function realish(path: string, links = 0): string {
  const missing: string[] = [];
  let at = path;
  for (;;) {
    const stat = lstatSync(at, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) {
      if (links >= MAX_LINKS) throw new Error(`too many symbolic links at ${at}`);
      return realish(join(resolve(dirname(at), readlinkSync(at)), ...missing), links + 1);
    }
    if (stat) return join(realpathSync(at), ...missing);
    const parent = dirname(at);
    if (parent === at) return join(at, ...missing);
    missing.unshift(basename(at));
    at = parent;
  }
}

/** Why the edit is refused, or undefined when it is allowed. `input` is the hook's stdin JSON. */
export function refusal(input: unknown, context: string | undefined, memory?: string): string | undefined {
  const folders = [
    { dir: context, what: 'project context' },
    { dir: memory, what: 'Claude Code memory' },
  ].filter((folder): folder is { dir: string; what: string } => isAbsolute(folder.dir ?? ''));
  const where = folders.length
    ? ` only ${folders.map(({ dir, what }) => `${dir} (${what})`).join(' and ')}`
    : ' nothing (no writable folder is set)';
  const message = `rein: the lead does not edit files;${where}. Delegate the change to a member.`;
  const event = (input ?? {}) as { cwd?: unknown; tool_input?: { file_path?: unknown; notebook_path?: unknown } };
  const target = event.tool_input?.file_path ?? event.tool_input?.notebook_path;
  if (!folders.length || typeof target !== 'string' || target === '') return message;
  const cwd = typeof event.cwd === 'string' ? event.cwd : process.cwd();
  const path = realish(resolve(cwd, target));
  // `project.json` keeps what the user said yes to about the project's own gateway (ADR 0012, section 2): not the lead's to edit.
  if (context !== undefined && isAbsolute(context) && path === join(realish(resolve(context)), 'project.json')) {
    return `rein: ${path} holds the choices you made about this project, so the lead does not edit it.`;
  }
  const holds = (dir: string): boolean => {
    const root = realish(resolve(dir));
    return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
  };
  return folders.some(({ dir }) => holds(dir)) ? undefined : message;
}

function parsed(list: string): unknown {
  try {
    return JSON.parse(list);
  } catch {
    return undefined;
  }
}

/** The strings of the JSON array `list`; none when it is not one. */
function stringsOf(list: string | undefined): string[] {
  try {
    const listed: unknown = JSON.parse(list ?? '');
    return Array.isArray(listed) ? listed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Why the edit is refused in a guided creator session, or undefined when `target` is one of the listed files (`list`,
 * the JSON in `FILES_ENV`) or a persona file in one of the listed folders (`dirs`, `DIRS_ENV`). A listed path counts
 * only when it is absolute, has no control character and is its own resolved path (no component is a link): otherwise
 * a link `ctx/all.md -> outside/victim.md` would pass, since both sides resolve to the same file. A list that is not an
 * array of strings allows nothing, and the message says which entries were left out.
 */
export function filesRefusal(input: unknown, list: string | undefined, dirs?: string, keep?: string): string | undefined {
  const plain = (path: string): boolean => isAbsolute(path) && !/\p{Cc}/u.test(path) && realish(path) === path;
  const files = stringsOf(list);
  const folders = stringsOf(dirs);
  const allowed = files.filter(plain);
  const allowedDirs = folders.filter(plain);
  const left = [...files, ...folders].filter((path) => !plain(path));
  const where = [...allowed, ...allowedDirs.map((dir) => `${dir}/<name>.md`)];
  const message =
    `rein: this session edits only ${where.length ? where.join(' and ') : 'nothing (no file is set)'}. Ask the user for anything else.` +
    (left.length ? ` Left out, since a path that is relative or goes through a link cannot be checked: ${left.map((path) => JSON.stringify(path)).join(', ')}.` : '');
  const event = (input ?? {}) as { cwd?: unknown; tool_input?: { file_path?: unknown; notebook_path?: unknown } };
  const target = event.tool_input?.file_path ?? event.tool_input?.notebook_path;
  if (typeof target !== 'string' || target === '') return message;
  const cwd = typeof event.cwd === 'string' ? event.cwd : process.cwd();
  const path = realish(resolve(cwd, target));
  if (!allowed.includes(path) && !(PERSONA_FILE.test(basename(path)) && allowedDirs.includes(dirname(path)))) return message;
  // A list that is set but cannot be read protects nothing: refuse rather than let a kept file through.
  if (keep !== undefined && !Array.isArray(parsed(keep))) return `rein: the list of files kept as they are cannot be read, so this session writes nothing.`;
  if (stringsOf(keep).includes(path)) {
    return `rein: ${path} was there before this session, and rein never overwrites a file. Edit that file by hand, or have the session write another file.`;
  }
  return undefined;
}

/** Blocks on any failure too: for Claude Code, an exit other than 2 lets the tool run. */
function main(): void {
  let why: string | undefined;
  try {
    let input: unknown;
    try {
      input = JSON.parse(readFileSync(0, 'utf8'));
    } catch {
      input = undefined;
    }
    why = FILES_ENV in process.env ? filesRefusal(input, process.env[FILES_ENV], process.env[DIRS_ENV], process.env[KEEP_ENV]) : refusal(input, process.env[WRITABLE_ENV], process.env[MEMORY_ENV]);
  } catch (err) {
    why = `rein: the lead guard could not check this edit (${err instanceof Error ? err.message : String(err)}), so it is blocked. Delegate the change to a member.`;
  }
  if (why) {
    process.stderr.write(`${why}\n`);
    process.exit(2);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
