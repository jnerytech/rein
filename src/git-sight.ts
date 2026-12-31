/**
 * What a change would newly show to git, and what of it rein never shows: a file that holds a key, or a value of the
 * project's `.env` (ADR 0033, section 9). Not only never committed by rein: the person's next `git add` would take it.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { insideSession } from './connection.js';
import { envSecretValues } from './egress-secrets.js';
import { isBelow } from './file-place.js';
import { safeRead } from './fs-util.js';
import { heldKey } from './notes.js';
import { holdsEnvValue } from './secret-env.js';
import { gitWouldSee, inWorkTree, keepsOut, keptOutOfGit, othersRule, REIN_DIR, SELF_IGNORED_FOLDERS } from './storage.js';

/** The most rein reads of a file to check it: one it cannot read whole is not shown. */
const MAX_CHECKED_BYTES = 4 * 1024 * 1024;

/**
 * The values of the project's `.env` to look for, read for a person alone: a session is kept from that file (ADR 0037),
 * and a refusal would tell it whether a guess is right.
 */
export const secretValues = (root: string, env: NodeJS.ProcessEnv): string[] => (insideSession(env) ? [] : envSecretValues(root));

/** The line of `text` with a key or one of `values`, 0 for a value that no single line holds; undefined with neither. */
export function secretLine(text: string, values: readonly string[]): number | undefined {
  const key = heldKey(text);
  if (key !== undefined) return key;
  if (!holdsEnvValue(text, values)) return undefined;
  return text.split('\n').findIndex((line) => holdsEnvValue(line, values)) + 1;
}

/** `secretLine` of the file at `path`; 0 for one rein cannot read to tell. */
export function secretLineOf(path: string, values: readonly string[]): number | undefined {
  const read = safeRead(path, MAX_CHECKED_BYTES);
  if ('text' in read) return secretLine(read.text, values);
  return read.unreadable === 'missing' ? undefined : 0;
}

/** The change that may show files: what becomes of `.rein/.gitignore`, this machine's choice, and whether git is to see the specs. */
export interface Showing {
  gitignore: boolean | undefined;
  tracking: boolean;
  specs: boolean;
}

/** Whether git would see the file at `path`, under `.rein/`, once the change is made. */
export function seenAfter(root: string, path: string, { gitignore, tracking, specs }: Showing): boolean {
  if (!inWorkTree(root)) return false;
  const rein = join(root, REIN_DIR);
  const parts = relative(rein, path).split(sep);
  const [top, sub] = parts;
  // The members' worktrees and the runs leave themselves out, and rein's own `.gitignore` goes when `.rein/` is shown.
  if (top === 'worktrees' || top === 'runs' || (parts.length === 1 && top === '.gitignore')) return false;
  if ((SELF_IGNORED_FOLDERS as readonly string[]).includes(top!) && keepsOut(join(rein, top!))) {
    // The folder's own `.gitignore` goes when the specs are shown.
    if (top === 'specs') return specs && !(parts.length === 2 && sub === '.gitignore') && !othersRule(root, path);
    // The reviewed facts are the one other part git sees, where it sees `.rein/` (ADR 0026, section 1), with the files that say so.
    const isReviewed = top === 'memory' && (sub === 'facts' || sub === 'archive' || (parts.length === 2 && ['INDEX.md', '.gitignore', '.gitattributes'].includes(sub!)));
    return isReviewed && gitWouldSee(root, join(rein, top), gitignore, tracking);
  }
  // A folder with a file of its own that leaves all of it out, as the logs have. git names only rein's `*` for it while
  // that one is there, so it is read here.
  const isLeftOut = (folder: string): boolean => existsSync(join(folder, '.gitignore')) && keepsOut(folder);
  if (parts.slice(0, -1).some((_, at) => isLeftOut(join(rein, ...parts.slice(0, at + 1))))) return false;
  return gitWouldSee(root, path, gitignore, tracking);
}

/** The regular files below `dir`; a link is not followed, and git keeps only the path it names. */
function filesUnder(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return entry.isFile() ? [path] : [];
  });
}

/** The files rein writes for the memory when its facts arrive or are first prepared, when git would see them. */
export function memoryToCome(root: string, showing: Showing, arriving: readonly string[]): string[] {
  const memory = join(root, REIN_DIR, 'memory');
  if (!existsSync(memory) && !arriving.some((path) => isBelow(memory, path))) return [];
  const hasFacts = arriving.some((path) => isBelow(join(memory, 'facts'), path) || isBelow(join(memory, 'archive'), path));
  const written = ['.gitignore', '.gitattributes', ...(hasFacts ? ['INDEX.md'] : [])].map((name) => join(memory, name));
  return written.filter((path) => !existsSync(path) && seenAfter(root, path, showing));
}

/** The files already in `.rein/` that git does not see and would after the change. */
export function newlySeen(root: string, showing: Showing): string[] {
  if (!inWorkTree(root)) return [];
  const rein = join(root, REIN_DIR);
  let entries;
  try {
    entries = readdirSync(rein, { withFileTypes: true });
  } catch {
    return [];
  }
  // The worktrees are whole checkouts, so they are not walked at all.
  const files = entries.flatMap((entry) => {
    const path = join(rein, entry.name);
    if (entry.isDirectory()) return entry.name === 'worktrees' || entry.name === 'runs' ? [] : filesUnder(path);
    return entry.isFile() ? [path] : [];
  });
  const hidden = keptOutOfGit(root, files);
  return files.filter((file) => hidden.has(file) && seenAfter(root, file, showing));
}
