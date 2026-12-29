/**
 * Whether a setting turns off the guard of `.env` in a session, and what rein does about it (ADR 0037, section 3). Claude Code
 * turns off all hooks or none, so rein passes `disableAllHooks: false` only where that starts nothing the repository's own
 * file kept off, and never against the person or their company.
 */
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';
import { denyRules, hooksBlock, managedSettingsFile } from './claude-settings.js';
import { flagValue } from './command.js';
import { readSettingsFile, userSettingsFile } from './connection.js';
import { isUnder } from './file-place.js';
import { safeRead } from './fs-util.js';
import { checkoutRoot, repositoryRoot, runGit } from './locations.js';
import type { MenuTexts } from './menu-texts.js';
import { attention, type Message } from './message.js';
import { projectFiles } from './project-connection.js';
import { repoOnlySession, surelyOwn } from './repo-only.js';

type Json = Record<string, unknown>;

/** Whose setting turns the hooks off, and where it is. */
export interface HooksOff {
  whose: 'person' | 'company' | 'repository' | 'unknown';
  file: string;
}

/** The person typed it, in their own `--settings`. */
export const TYPED_OFF: HooksOff = { whose: 'person', file: '--settings' };

export interface HooksSession {
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** An isolated session: of the settings files only the repository's own are read. */
  repoOnly?: boolean;
  /** What the person typed for claude, for a `--setting-sources` in it. */
  passthrough?: readonly string[];
  managed?: string;
}

/** What one settings file has that Claude Code runs by itself, and stops with the hooks. */
function startsSomething({ hooks, statusLine, fileSuggestion, enabledPlugins }: Json): boolean {
  const holds = (value: unknown): boolean => (typeof value === 'object' && value !== null ? Object.keys(value).length > 0 : value !== undefined);
  const plugins = typeof enabledPlugins === 'object' && enabledPlugins !== null ? Object.values(enabledPlugins) : [];
  return holds(hooks) || statusLine !== undefined || fileSuggestion !== undefined || plugins.some((value) => value !== false);
}

const MOST_ENTRIES = 5000;
const MOST_OF_A_FILE = 256 * 1024;
const FOLDERS = ['skills', 'agents', 'commands'];

/** Whether a file or folder of those can have hooks: a plugin, a link rein does not follow, a text with `hooks` in its header, or one it cannot read. */
function mayHaveHooks(path: string): boolean {
  if (path.split(/[\\/]/).includes('.claude-plugin')) return true;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) return true;
  if (!stat?.isFile() || !path.toLowerCase().endsWith('.md')) return false;
  const read = safeRead(path, MOST_OF_A_FILE);
  if (!('text' in read)) return true;
  const [first, ...lines] = read.text.replace(/^\uFEFF/, '').split('\n').map((line) => line.trim());
  const end = lines.indexOf('---');
  // A header that does not end is read to the end of the file.
  return first === '---' && lines.slice(0, end === -1 ? undefined : end).some((line) => /^["']?hooks["']? *:/.test(line));
}

/** What is below the folders of skills, agents and commands of `folder`; undefined when one cannot be read. */
function filesOf(folder: string): string[] | undefined {
  try {
    return FOLDERS.map((name) => join(folder, '.claude', name))
      .filter((place) => existsSync(place))
      .flatMap((place) => readdirSync(place, { withFileTypes: true, recursive: true }).map((entry) => join(entry.parentPath, entry.name)));
  } catch {
    return undefined;
  }
}

/** The same in every folder of the checkout, by what git has: Claude Code loads those below the session's folder when it works there. */
function trackedFiles(checkout: string, env: NodeJS.ProcessEnv): string[] {
  const listed = runGit(checkout, ['ls-files', '-z', '--', ...FOLDERS.flatMap((name) => [`:(top,glob)**/.claude/${name}`, `:(top,glob)**/.claude/${name}/**`])], { env });
  return listed.ok ? listed.out.split('\0').filter(Boolean).map((path) => join(checkout, path)) : [];
}

/** `folder` and the folders above it, up to `top`. */
const upTo = (folder: string, top: string): string[] => (folder === top || !isUnder(top, folder) ? [folder] : [folder, ...upTo(dirname(folder), top)]);

/** Whether a skill, an agent or a command that a session in `cwd` can load may have hooks of its own. */
function filesMayHaveHooks(cwd: string, env: NodeJS.ProcessEnv): boolean {
  const checkout = checkoutRoot(cwd);
  const found = upTo(cwd, checkout).map(filesOf);
  if (found.includes(undefined)) return true;
  const all = [...new Set([...found.flatMap((files) => files!), ...trackedFiles(checkout, env)])];
  return all.length > MOST_ENTRIES || all.some(mayHaveHooks);
}

/** A settings file of the project. */
interface ProjectSettings {
  path: string;
  local: boolean;
  settings: Json;
}

/** The project's files that the session reads, those of its own folder first. */
const readProject = (cwd: string, reads: { project: boolean; local: boolean }): ProjectSettings[] =>
  projectFiles(cwd).flatMap(({ path, local }) => {
    const isRead = local ? reads.local : reads.project;
    const settings = isRead ? readSettingsFile(path) : undefined;
    return settings ? [{ path, local, settings }] : [];
  });

/** Whose a `settings.local.json` is. Git is asked, so only where the answer matters. */
function ownerOf(path: string, { cwd, env }: HooksSession): HooksOff['whose'] {
  const checkout = checkoutRoot(cwd);
  const root = isUnder(checkout, path) ? checkout : (repositoryRoot(cwd) ?? checkout);
  if (surelyOwn(root, path, env)) return 'person';
  const listed = runGit(dirname(path), ['ls-files', '-z', '--', basename(path)], { env });
  return listed.ok && listed.out !== '' ? 'repository' : 'unknown';
}

/** Which file turns the hooks off by what the session reads, and whose it is; undefined with none. */
function turnedOff(session: HooksSession, files: readonly ProjectSettings[], readsUser: boolean): HooksOff | undefined {
  const user = userSettingsFile(session.env);
  const byPerson = readSettingsFile(user)?.disableAllHooks === true;
  // The local file of the nearest folder stands over the person's and the repository's.
  const local = files.find((file) => file.local && typeof file.settings.disableAllHooks === 'boolean');
  if (local?.settings.disableAllHooks === false) return undefined;
  const theirs = local ?? files.find(({ settings }) => settings.disableAllHooks === true);
  // An isolated session does not read the person's file: it counts there only against turning on what the repository turned off.
  if (byPerson && (theirs || readsUser)) return { whose: 'person', file: user };
  return theirs && { whose: theirs.local ? ownerOf(theirs.path, session) : 'repository', file: theirs.path };
}

/**
 * What leaves a session without rein's guard; undefined where rein passes `disableAllHooks: false`. It does so also where nothing turns
 * hooks off at the start: Claude Code takes a `true` written in the repository's file while a session runs at once (tried with 2.1.358).
 * A file of the project's that is not JSON throws, as at any start.
 */
export function hooksOff(session: HooksSession): HooksOff | undefined {
  const { cwd, env, repoOnly = false, passthrough = [], managed = managedSettingsFile() } = session;
  // A company's file is read by its own rules, and nothing of rein's wins over it.
  const company = managed === undefined ? undefined : hooksBlock('', undefined, managed, true);
  if (company) return { whose: 'company', file: company.file };
  const sources = flagValue(passthrough, '--setting-sources')?.split(',').map((source) => source.trim());
  const reads = (source: string): boolean => sources?.includes(source) ?? true;
  const files = readProject(cwd, { project: reads('project'), local: !repoOnly && reads('local') });
  const off = turnedOff(session, files, !repoOnly && reads('user'));
  if (off?.whose !== 'repository') return off;
  // A guard of the person's keeps the hooks on in an isolated session, whatever that starts (ADR 0036, section 4).
  if (repoOnly && repoOnlySession(cwd, env).settings.disableAllHooks === false) return undefined;
  const starts = files.some(({ path, local, settings }) => startsSomething(settings) && !(local && ownerOf(path, session) === 'person'));
  return starts || filesMayHaveHooks(cwd, env) ? off : undefined;
}

/** The same for a message alone: a file that is not JSON is told by the start of a session, and stops nothing here. */
export function hooksOffToSay(session: HooksSession): HooksOff | undefined {
  try {
    return hooksOff(session);
  } catch {
    return undefined;
  }
}

/** The files of passwords that a rule can name: one for `.env.*` would close `.env.example` too, and no rule makes an exception. */
const ENV_FILES = ['.env', '.env.local', '.env.*.local', '.env.development', '.env.production', '.env.staging', '.env.test'];

/**
 * The deny rules that take part of the guard's place where it is off: Claude Code's file tools, `cat`, `grep` and the like are
 * refused those files, below the session's checkout and the main one. Not beside the guard: they refuse `ls -la .env` and a new file
 * of such a name too, and say no way out. No `Edit` rule: a `Read` one stops the edit as well, and lets `cp .env.example .env` pass
 * (tried with 2.1.358). A name that git tracks is left out, as the guard leaves it.
 */
export function envDenyRules(cwd: string, env: NodeJS.ProcessEnv): string[] {
  const checkout = checkoutRoot(cwd);
  const roots = [...new Set([checkout, repositoryRoot(cwd) ?? checkout])];
  const listed = runGit(checkout, ['ls-files', '-z', '--', ':(top,glob)**/.env', ':(top,glob)**/.env.*'], { env });
  const tracked = new Set(listed.ok ? listed.out.split('\0').map((path) => posix.basename(path)) : []);
  const names = ENV_FILES.filter((name) => !tracked.has(name));
  return roots.flatMap((root) => names.flatMap((name) => denyRules('Read', root, `/**/${name}`)));
}

/** What a start says where the guard is off: what is lost, what still holds and what to do. `who` names a member it is about. */
export const hooksOffMessage = ({ whose, file }: HooksOff, t: MenuTexts['secret'], who?: string): Message => attention(t.unguarded(file, who), t.stillHolds, t.unguardedWhy[whose]);
