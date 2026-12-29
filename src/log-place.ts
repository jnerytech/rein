/**
 * Where a project's logs go (ADR 0035): `logs/` of its `.rein/`, or of its private folder in external mode. rein makes
 * neither for the log: with none there, a run is logged in rein's state folder.
 */
import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { denyRules } from './claude-settings.js';
import { writeJsonAtomic, writeNewFile } from './fs-util.js';
import { contextRoot } from './locations.js';
import { claudeLogOn, debugFiles, logFiles, logOn, ownDir, prepareLogs, stateLogsDir, tidyClaudeLogs } from './log.js';
import { lookupProject, projectKeyDir } from './project.js';
import { readStorage, REIN_DIR } from './storage.js';
import { readUserConfig, userConfigFile } from './worktrees-choice.js';

/** Where the logs of the project of `cwd` go, whether or not its folder is there yet. */
export function projectLogsPlace(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  try {
    const { root, key } = lookupProject(cwd, env);
    return readStorage(root).mode === 'external' ? join(projectKeyDir(key, env), 'logs') : join(root, REIN_DIR, 'logs');
  } catch {
    return undefined;
  }
}

/** The same, once the `.rein/` or private folder it is in is there; a link too, which `prepareLogs` says and writes nothing through. */
export function projectLogsDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const dir = projectLogsPlace(cwd, env);
  return dir !== undefined && lstatSync(dirname(dir), { throwIfNoEntry: false }) ? dir : undefined;
}

/** Where the logs of the project of `cwd` are now, whether each is on and what it takes, for `rein log` and the menu. */
export function logState(cwd: string, env: NodeJS.ProcessEnv = process.env): { dir: string; rein: { on: boolean; bytes: number }; claude: { on: boolean; bytes: number } } {
  const dir = projectLogsDir(cwd, env) ?? stateLogsDir(env);
  const sum = (files: { size: number }[]): number => files.reduce((total, one) => total + one.size, 0);
  return { dir, rein: { on: logOn(env), bytes: sum(logFiles(dir)) }, claude: { on: claudeLogOn(env), bytes: sum(debugFiles(dir)) } };
}

/** Turns one of the logs, or both, on or off for every project, in rein's `config.json`. */
export function setLogSwitch(env: NodeJS.ProcessEnv, on: boolean, which?: 'rein' | 'claude'): void {
  const old = readUserConfig(env);
  writeJsonAtomic(userConfigFile(env), { ...old, ...(which === 'claude' ? {} : { log: on }), ...(which === 'rein' ? {} : { claudeLog: on }) });
}

/** A part of a file name: the letters, digits and hyphens of `word`. */
const namePart = (word: string): string => word.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-+|-+$/g, '').slice(0, 60) || 'session';

/**
 * The file Claude Code is to write its debug log to, for the session `session` of `who` that starts in `cwd`, made first
 * by rein for its owner alone; undefined when rein keeps none, and for no `who`, a session whose person asked claude
 * for a log of their own. The same session of the same day gets the same file, and a resume adds to it. Old ones are
 * removed on the way, also with the log off.
 */
export function claudeDebugFile(cwd: string, env: NodeJS.ProcessEnv, who: string | undefined, session: string | undefined, now: Date = new Date()): string | undefined {
  try {
    const dir = projectLogsDir(cwd, env) ?? stateLogsDir(env);
    tidyClaudeLogs(dir, now.getTime());
    if (who === undefined || !claudeLogOn(env) || prepareLogs(dir) !== undefined) return undefined;
    const folder = join(dir, now.toISOString().slice(0, 10));
    if (!ownDir(folder)) return undefined;
    const file = join(folder, `${namePart(who)}-${namePart(session ?? randomUUID()).slice(0, 8)}.debug.log`);
    try {
      writeNewFile(file, '', 0o600);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || !lstatSync(file).isFile()) return undefined;
    }
    return file;
  } catch {
    // The log is a help, never a condition of the session.
    return undefined;
  }
}

/**
 * What a session's settings say of the logs: no file tool reads or writes a folder of them, the project's, the
 * repository's (external mode may have left some there) or the state's, and what runs in the session is told the
 * project's, so a member in a worktree logs with the rest.
 */
export function logSettings(cwd: string, env: NodeJS.ProcessEnv = process.env): object {
  // Whether or not it is there yet: a first start makes `.rein/` between one session and the next.
  const project = projectLogsPlace(cwd, env);
  const dirs = [...new Set([...(project === undefined ? [] : [project]), join(contextRoot(cwd), REIN_DIR, 'logs'), stateLogsDir(env)])];
  return {
    ...(project === undefined ? {} : { env: { REIN_LOG_DIR: project } }),
    permissions: { deny: dirs.flatMap((dir) => [...denyRules('Read', dir, '/**'), ...denyRules('Edit', dir, '/**')]) },
  };
}
