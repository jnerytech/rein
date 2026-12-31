/**
 * The one board a project's teams can share (ADR 0011, section 4): only one running team uses it at
 * a time, checked and recorded under the project's lock.
 */
import { recordedTexts, recordedLang } from '../menu-language.js';
import { basename, dirname } from 'node:path';
import { RefusedError } from '../errors.js';
import { isSessionAlive, procStartTime } from '../claude-store.js';
import { textsFor } from '../menu-texts.js';
import { lookupProject, projectPaths } from '../project.js';
import { withProjectLock } from '../project-storage.js';
import { isRunActive } from './run-state.js';
import type { TeamPorts } from './ports.js';
import type { TeamRun } from './registry.js';

/** Whether a recorded board is a project's: a run's own is in the run's folder, whose name ends in a number. */
export function isProjectBoard(file: string | undefined): boolean {
  return file !== undefined && basename(file) === 'board.md' && basename(dirname(file)) === 'board';
}

/** This process, as the record of a team it starts or resumes names it. */
export function boardHolder(): { pid: number; start?: string } {
  return { pid: process.pid, start: procStartTime(process.pid) };
}

/** The team other than `run` that uses the board `file`: not stopped, and running or still being started. */
export function boardUser(file: string, run: string, ports: TeamPorts): string | undefined {
  return ports.runs.list().find((other) => {
    const { board, boardHolder: holder } = other.options;
    if (other.run === run || other.stoppedAt || board !== file) return false;
    return (holder !== undefined && isSessionAlive(holder.pid, holder.start)) || isRunActive(other, ports);
  })?.run;
}

/** What to tell a new team that gets a board of its own because another holds the project's. */
export function boardNote(run: TeamRun, ports: TeamPorts): string | undefined {
  // `createRun` has already warned of what is wrong with the project's files.
  const { boardMode, projectBoard } = projectPaths(run.cwd, ports.env, () => {});
  const { board } = run.options;
  if (boardMode !== 'project' || board === undefined || board === projectBoard) return undefined;
  const other = boardUser(projectBoard, run.run, ports);
  return other === undefined ? undefined : textsFor(recordedLang(run.options)).storage.boardTaken(other, board);
}

/** Another team holds the project board that `run` recorded. */
export class BoardTakenError extends RefusedError {
  constructor(other: string, run: TeamRun) {
    super(recordedTexts(run.options).storage.boardHeld(other, run.run));
  }
}

/** Refuses `run` while another team holds the project board it recorded. */
export function refuseTakenBoard(run: TeamRun, ports: TeamPorts): void {
  const file = run.options.board;
  if (file === undefined || !isProjectBoard(file)) return;
  const other = boardUser(file, run.run, ports);
  if (other !== undefined) throw new BoardTakenError(other, run);
}

/** Runs `record`, which marks `run` as using its board: for the project board, only while no other team holds it. */
export function takeBoard(run: TeamRun, ports: TeamPorts, record: () => void): void {
  const file = run.options.board;
  if (file === undefined || !isProjectBoard(file)) return record();
  const { key } = lookupProject(run.cwd, ports.env);
  withProjectLock(
    key,
    ports.env,
    () => {
      refuseTakenBoard(run, ports);
      record();
    },
    recordedTexts(run.options).storage,
  );
}
