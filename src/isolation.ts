/**
 * Whether a new session or team starts without the person's own setup (ADR 0036, section 2): it does, unless the person said
 * otherwise for this start or for the project. Decided once, at the start; from then on `options.repoOnly` carries it, and what is
 * resumed goes on as it began.
 */
import { lstatSync } from 'node:fs';
import { readBringList, writeBringList } from './bring.js';
import { insideSession } from './connection.js';
import { ownClaudeFolder } from './repo-only.js';

/** Why a start is not isolated: `--with-my-setup`, the project's settings, a session with nothing of rein's, or a folder whose `.claude/` is the person's own. */
export type WhyNotIsolated = 'typed' | 'project' | 'plain' | 'own-folder';

export interface IsolationAsked {
  cwd: string;
  env: NodeJS.ProcessEnv;
  withMySetup?: boolean;
  /** `rein --plain`: Claude Code as the person has it. The one place that says so. */
  isPlain?: boolean;
}

/** Undefined when the start is isolated. */
export function whyNotIsolated({ cwd, env, withMySetup = false, isPlain = false }: IsolationAsked): WhyNotIsolated | undefined {
  if (withMySetup) return 'typed';
  if (isPlain) return 'plain';
  if (!isProjectIsolated(cwd, env)) return 'project';
  // Not through a link: a repository can hold one that leads there, and it is not for a repository to decide. Such a start is refused.
  const own = ownClaudeFolder(cwd, env);
  return own === undefined || lstatSync(own, { throwIfNoEntry: false })?.isSymbolicLink() ? undefined : 'own-folder';
}

/** What the person chose for the project. A choice that cannot be believed, as one made for another repository in the same place, counts as none. */
export const isProjectIsolated = (cwd: string, env: NodeJS.ProcessEnv): boolean => readBringList(cwd, env).notIsolated !== true;

/** Keeps the person's choice for the project. False when it cannot be kept, and inside a session: it is theirs alone to make. */
export function setProjectIsolated(cwd: string, env: NodeJS.ProcessEnv, isolated: boolean): boolean {
  if (insideSession(env)) return false;
  // JSON leaves an undefined field out.
  return writeBringList(cwd, env, { ...readBringList(cwd, env), notIsolated: isolated ? undefined : true });
}
