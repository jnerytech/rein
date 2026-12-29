/**
 * Whether what an isolated session loads from its project leads, by a link, into the person's own Claude Code or rein folders (ADR
 * 0036, section 2). A repository can commit such a link, and Claude Code follows one for `settings.json`, skills, agents,
 * commands, `CLAUDE.md` and `AGENTS.md`: the person's setup would come in while rein says that it stays out.
 */
import { type Dirent, lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, parse, resolve, sep } from 'node:path';
import { claudeConfigDir } from './claude-store.js';
import { isUnder, upFrom } from './file-place.js';
import { physical, reinConfigDir, reinStateDir, runGit } from './locations.js';

/** All that Claude Code loads by itself from a folder of a project, as its documentation lists it (2026-12-29, 2.1.358). */
const LOADED = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.mcp.json', '.claude'];
/** The same anywhere in the repository: Claude Code reads those of a folder below once it works there. */
const TRACKED = ['CLAUDE*.md', 'AGENTS*.md', '.mcp.json', '.claude', '.claude/**'].map((name) => `:(top,icase,glob)**/${name}`);
/** More than any project keeps there: past it rein cannot tell, and the start stops. */
const MOST_ENTRIES = 50_000;
/** As many links in a row as Linux follows. */
const MOST_LINKS = 40;
/** What Claude Code loads from the person's folder. */
const OWN_LOADED: ReadonlySet<string> = new Set(['skills', 'agents', 'commands', 'rules', 'plugins', 'output-styles']);
const GIT_TIMEOUT_MS = 5000;

/** What is in the index as a link, by its path from `checkout`. None where git does not answer: the folders themselves are read too. */
function trackedLinks(checkout: string, env: NodeJS.ProcessEnv): string[] {
  const listed = runGit(checkout, ['-c', 'safe.bareRepository=explicit', 'ls-files', '-s', '-z', '--', ...TRACKED], { env: { ...env, GIT_LITERAL_PATHSPECS: '0' }, timeout: GIT_TIMEOUT_MS });
  return listed.ok ? listed.out.split('\0').filter((line) => line.startsWith('120000 ')).map((line) => line.slice(line.indexOf('\t') + 1)) : [];
}

/** The links below `folder`, `depth` levels down, with where each one ends. `names`: the folders at the top that are read below it. */
function endsOf(folder: string, depth: number, names?: ReadonlySet<string>): string[] {
  let inside: Dirent[];
  try {
    inside = readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return inside.flatMap((entry) => {
    const path = join(folder, entry.name);
    const end = entry.isSymbolicLink() ? [physical(path)] : [];
    const goesOn = depth > 1 && (!names || names.has(entry.name)) && !entry.isFile();
    return goesOn ? [...end, ...endsOf(path, depth - 1)] : end;
  });
}

/** Each link that is passed on the way to what `path` leads to, `path` itself too, in a folder with no link in its own path. */
function linksPassed(path: string): string[] {
  const passed: string[] = [];
  let at = parse(path).root;
  let left = path.slice(at.length).split(sep);
  while (left.length > 0 && passed.length < MOST_LINKS) {
    const next = join(at, left.shift() ?? '');
    if (lstatSync(next, { throwIfNoEntry: false })?.isSymbolicLink()) {
      passed.push(next);
      const to = resolve(at, readlinkSync(next));
      at = parse(to).root;
      left = [...to.slice(at.length).split(sep), ...left];
    } else at = next;
  }
  return passed;
}

/** Whether a path with no link in it is the person's own setup, for a project in `root`. */
function ownSetup(root: string, env: NodeJS.ProcessEnv): (real: string) => boolean {
  const home = physical(homedir());
  const claude = [claudeConfigDir(env), join(homedir(), '.claude')];
  const folders = [...claude, join(homedir(), '.claude.json'), reinConfigDir(env), reinStateDir(env)].map((path) => physical(path));
  // Many keep their `settings.json` or skills as links to a folder of their own: what those lead to is their setup too. Not where the
  // project itself holds it, as a folder of dotfiles does, nor a folder so wide that the project or the home folder lies in it.
  const ends = [...claude.flatMap((folder) => endsOf(folder, 3, OWN_LOADED)), ...endsOf(reinConfigDir(env), 5)].filter((end) => !isUnder(root, end) && !isUnder(end, root) && !isUnder(end, home));
  const own = [...new Set([...folders, ...ends])];
  // Also a folder around them. A project that lies in one of them has its own files there.
  return (real) => own.some((folder) => (isUnder(folder, real) && !(isUnder(folder, root) && isUnder(root, real))) || (isUnder(real, folder) && !isUnder(root, real)));
}

/** What stops the start: a link that leads into the person's folders, or a folder with more than rein reads. */
export interface FoundLink {
  path: string;
  why: 'link' | 'many';
}

/** The first link that leads into one of the person's folders, by its path in the project; undefined for none. */
export function linkToOwnSetup(cwd: string, checkout: string, env: NodeJS.ProcessEnv): FoundLink | undefined {
  const root = physical(checkout);
  const isOwn = ownSetup(root, env);
  const leadsToOwn = (path: string, real: string): boolean => isOwn(real) || linksPassed(path).some((link) => isOwn(link));

  const seen = new Set<string>();
  let entries = 0;
  /** `path` as the project has it, or the first below it, that is or holds such a link. */
  const visit = (path: string, isLink: boolean): FoundLink | undefined => {
    let real: string;
    let isFolder: boolean;
    try {
      real = realpathSync(path);
      isFolder = statSync(real).isDirectory();
    } catch {
      // A link to nothing gives nothing.
      return undefined;
    }
    if (isLink && leadsToOwn(path, real)) return { path, why: 'link' };
    if (!isFolder || seen.has(real)) return undefined;
    seen.add(real);
    return within(path);
  };
  const within = (folder: string): FoundLink | undefined => {
    let inside: Dirent[];
    try {
      inside = readdirSync(folder, { withFileTypes: true });
    } catch {
      return undefined;
    }
    entries += inside.length;
    if (entries > MOST_ENTRIES) return { path: folder, why: 'many' };
    for (const entry of inside) {
      // Whole checkouts, which no session loads from here.
      if (entry.name === 'worktrees' && basename(folder) === '.claude') continue;
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const found = visit(join(folder, entry.name), entry.isSymbolicLink());
      if (found !== undefined) return found;
    }
    return undefined;
  };

  const folders = upFrom(cwd).filter((folder) => isUnder(root, physical(folder)));
  const loaded = folders.flatMap((folder) => LOADED.map((name) => join(folder, name)));
  for (const path of [...loaded, ...trackedLinks(checkout, env).map((path) => join(checkout, path))]) {
    const found = visit(path, lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false);
    if (found !== undefined) return found;
  }
  return undefined;
}
