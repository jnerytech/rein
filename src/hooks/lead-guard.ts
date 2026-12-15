/**
 * Claude Code `PreToolUse` hook for a team's lead (ADR 0004): a file edit is allowed only inside
 * the folder in `REIN_LEAD_WRITABLE` (the project's private context) or the one in `REIN_LEAD_MEMORY`
 * (Claude Code's memory of the project). Anything else, a missing path or a missing folder included,
 * exits 2: Claude Code blocks the tool call and shows the model stderr.
 * Runs standalone from `dist/hooks/lead-guard.js`, so it imports only node.
 */
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WRITABLE_ENV = 'REIN_LEAD_WRITABLE';
/** A variable of its own, not a list in `WRITABLE_ENV`: no path is ever split on a separator. */
export const MEMORY_ENV = 'REIN_LEAD_MEMORY';

/** Links followed before giving up, as the kernel does (ELOOP). */
const MAX_LINKS = 40;

/**
 * `path` with symlinks resolved: the realpath of its nearest existing ancestor (the path itself when
 * it exists), with the parts that do not exist yet appended. A link along the way is followed even
 * when its target does not exist yet (a dangling link): writing through it writes at its target.
 */
function realish(path: string, links = 0): string {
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
    why = refusal(input, process.env[WRITABLE_ENV], process.env[MEMORY_ENV]);
  } catch (err) {
    why = `rein: the lead guard could not check this edit (${err instanceof Error ? err.message : String(err)}), so it is blocked. Delegate the change to a member.`;
  }
  if (why) {
    process.stderr.write(`${why}\n`);
    process.exit(2);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
