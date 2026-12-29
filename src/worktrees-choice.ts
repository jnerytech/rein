/**
 * The user's choice of where the worktrees of new teams go (ADR 0005, sections 9.1 and 9.2). It is kept only in the
 * user's configuration: in a project's `project.json` and, for all projects, in rein's `config.json`. A repository
 * cannot make it, and there is no environment variable for it.
 */
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { writeJsonAtomic } from './fs-util.js';
import { home, reinConfigDir } from './locations.js';
import { runFolderName } from './place-rules.js';
import { refused } from './say.js';

/** A folder the user chose: its real path and the mount point of its disk, found when it was chosen. */
export interface ChosenFolder {
  dir: string;
  mount: string;
  /** The user allowed ignored files to be copied there although it cannot protect them (section 9.6). */
  copyIgnored?: true;
}

/** `repo`: in the project's `.rein/worktrees`, for one project only. */
export type WorktreesChoice = 'repo' | ChosenFolder;

/** Whose choice is in effect. */
export type ChoiceSource = 'project' | 'all' | 'default';

export function isChosenFolder(value: unknown): value is ChosenFolder {
  const folder = value as ChosenFolder | null;
  return (
    typeof folder === 'object' &&
    folder !== null &&
    typeof folder.dir === 'string' &&
    isAbsolute(folder.dir) &&
    typeof folder.mount === 'string' &&
    isAbsolute(folder.mount) &&
    (folder.copyIgnored === undefined || folder.copyIgnored === true)
  );
}

/** The file of the choice for all projects. */
export function userConfigFile(env: NodeJS.ProcessEnv): string {
  return join(reinConfigDir(env), 'config.json');
}

/** `config.json`: empty when there is none. One that cannot be read stops the start, rather than a fall back to the default. */
export function readUserConfig(env: NodeJS.ProcessEnv): { worktrees?: unknown; log?: unknown; claudeLog?: unknown; setupPlugin?: unknown; secrets?: unknown } {
  const file = userConfigFile(env);
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw refused((t) => t.teamErrors.choiceUnreadable(file, (err as Error).message));
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw refused((t) => t.teamErrors.notSettings(file));
  return data;
}

export function allProjectsChoice(env: NodeJS.ProcessEnv): ChosenFolder | undefined {
  const { worktrees } = readUserConfig(env);
  if (worktrees === undefined || isChosenFolder(worktrees)) return worktrees;
  throw refused((t) => t.teamErrors.notAFolder(userConfigFile(env)));
}

/** Keeps the choice for all projects, or removes it, leaving what else the file has. */
export function saveAllProjectsChoice(env: NodeJS.ProcessEnv, choice: ChosenFolder | undefined): void {
  const old = readUserConfig(env);
  if (choice === undefined && old.worktrees === undefined) return;
  writeJsonAtomic(userConfigFile(env), { ...old, worktrees: choice });
}

/**
 * The folder of the worktrees of `run`, in the chosen place; with no choice, the one in `~/rein/<project>/worktrees`, where
 * `defaultRunFolder` sends what cannot be inside its project
 * (sections 9.1 and 10); `repo` is the project's main checkout.
 */
export function chosenRunFolder(choice: WorktreesChoice | undefined, source: ChoiceSource, run: string, repo: string): string {
  if (choice === 'repo') return join(repo, '.rein', 'worktrees', run);
  // A folder for one project holds its runs. One for all projects has a folder for each, named as its run ids are; so has
  // ~/rein, where a run with no choice goes when it cannot be inside its project.
  if (choice && source !== 'all') return join(choice.dir, run);
  return join(choice?.dir ?? join(home(), 'rein'), runFolderName(repo), 'worktrees', run);
}
