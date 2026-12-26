/**
 * `rein team resume` for a run that began before its project kept its files in `.rein/` (ADR 0007,
 * ADR 0011, ADR 0012 section 13): the run recorded its board and specs outside the project, and
 * resume only repeats what the record says. When the project keeps its files in `.rein/` now, the
 * run is offered the paths a new run would get, and what exists at the old ones is copied (never
 * over a file already there, never deleting the old one), the way `rein project store repo` copies.
 */
import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { textsFor } from '../menu-texts.js';
import { filesBelow, projectPaths, projectStorage, shown, specsTracked } from '../project.js';
import { copyMoves, type StorageMove } from '../project-storage.js';
import { assertReinPath, keepsOut, prepareBoardDir, prepareRunDir, prepareSpecsDir } from '../storage.js';
import { contextRoot } from '../locations.js';
import type { TeamPorts } from './ports.js';
import { isProjectBoard } from './project-board.js';
import { boardPath, type TeamRun } from './registry.js';

export interface Adoption {
  /** What the record says from now on. */
  options: { workDir: string; board: string; specs: string };
  /** The files to copy: the old one exists and the new one does not. */
  moves: StorageMove[];
  /** The files whose new place has one already: they stay as they are. */
  kept: string[];
  /** What to show before asking, from where to where. */
  lines: string[];
  root: string;
}

const exists = (file: string): boolean => lstatSync(file, { throwIfNoEntry: false }) !== undefined;

/**
 * Where `run` would keep its board and specs if it began now, when that is not where its record says
 * and the project keeps its files in `.rein/` (the test the context uses). Writes nothing. Nothing
 * for a project in `external` mode, or one whose repository versions `.rein/` and this machine did not choose that.
 */
export function planAdoption(run: TeamRun, ports: TeamPorts): Adoption | undefined {
  if (projectStorage(run.cwd, ports.env).filesIn !== 'repo') return undefined;
  const paths = projectPaths(run.cwd, ports.env, () => {});
  if (paths.runs === undefined) return undefined;
  const workDir = join(paths.runs, run.run);
  if (!keepsOut(workDir)) return undefined;
  const board = boardPath(run, ports.env);
  const specs = run.options.specs;
  const newBoard = isProjectBoard(board) ? paths.projectBoard : join(workDir, 'board.md');
  if (run.options.workDir === workDir && board === newBoard && (specs === undefined || specs === paths.specs)) return undefined;
  assertReinPath(paths.root, 'runs');
  assertReinPath(paths.root, 'specs');
  assertReinPath(paths.root, 'board');
  const t = textsFor(run.options.lang).storage;
  const show = (file: string) => shown(paths.root, file);
  const candidates: StorageMove[] = [];
  if (board !== newBoard && lstatSync(board, { throwIfNoEntry: false })?.isFile()) candidates.push({ from: board, to: newBoard });
  if (specs !== undefined && specs !== paths.specs) {
    for (const file of filesBelow(specs, '', t)) if (file !== '.gitignore') candidates.push({ from: join(specs, file), to: join(paths.specs, file) });
  }
  const moves = candidates.filter((move) => !exists(move.to));
  const kept = candidates.filter((move) => exists(move.to)).map((move) => show(move.to));
  const lines = [
    ...(board !== newBoard && !candidates.some((move) => move.to === newBoard) ? [`  board: ${show(board)} -> ${show(newBoard)}`] : []),
    ...(specs !== undefined && specs !== paths.specs ? [`  specs: ${show(specs)} -> ${show(paths.specs)}`] : []),
    ...moves.map((move) => `  ${show(move.from)} -> ${show(move.to)}`),
    ...kept.map((file) => t.adoptKept(file)),
  ];
  return { options: { workDir, board: newBoard, specs: paths.specs }, moves, kept, lines, root: paths.root };
}

/**
 * Makes the new folders and copies the files, reading each copy back. A failure removes the copies
 * made and throws, so the caller has written nothing yet.
 */
export function copyAdoption(adoption: Adoption, run: TeamRun, ports: TeamPorts): void {
  const { workDir, board, specs } = adoption.options;
  prepareRunDir(workDir);
  prepareSpecsDir(specs, specsTracked(contextRoot(run.cwd), ports.env));
  if (isProjectBoard(board)) prepareBoardDir(dirname(board));
  copyMoves(adoption.root, adoption.moves, textsFor(run.options.lang).storage);
  if (adoption.moves.length) ports.out.info(textsFor(run.options.lang).storage.adoptDone(adoption.moves.length));
}
