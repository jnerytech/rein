/** `rein project store`: what it shows of a project's files and teams, and the arguments it takes (ADR 0007, section 6). */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Ask } from './project-connection.js';
import { insideSession } from './connection.js';
import { LocalizedError, RefusedError } from './errors.js';
import type { MenuTexts } from './menu-texts.js';
import { reinConfigDir } from './locations.js';
import { printOut, terminalWidth, unnamed } from './terminal.js';
import { inWorkTree, ignoreState, isStorageMode, isBoardMode, isSpecsMode, readBoardMode, readSpecsMode, REIN_DIR, type StorageMode, type BoardMode, type SpecsMode } from './storage.js';
import { installedHere } from './memory/install.js';
import { worktreesLine, type WorktreesOptions, setWorktrees } from './project-worktrees.js';
import {
  specsTracked,
  type StorageTexts,
  EN_STORAGE_TEXTS,
  problemText,
  shown,
  projectStorage,
  projectPaths,
  isProject,
  storageState,
  storageDirs,
  storedFiles,
  filesBelow,
} from './project.js';
import {
  type StorageOptions,
  setStorage,
  planStorage,
  personalNote,
  setBoardMode,
  setSpecsMode,
  setGitignore,
} from './project-storage.js';

/** The names of the teams saved in `dir`, sorted; none when the folder is not there. */
function savedTeamNames(dir: string): string[] {
  try {
    return readdirSync(dir).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -'.json'.length)).sort((a, b) => (a < b ? -1 : 1));
  } catch {
    return [];
  }
}

/** What `rein project store` says with no mode: the mode, git's view of `.rein/`, and the files each mode holds. */
export function storageStatus(cwd: string, env: NodeJS.ProcessEnv = process.env, t: StorageTexts = EN_STORAGE_TEXTS): string[] {
  if (!isProject(cwd)) throw new RefusedError(t.notProject(cwd));
  const state = storageState(cwd, env, t);
  const tracked = specsTracked(state.root, env);
  const paths = projectPaths(cwd, env, () => {});
  const reports = filesBelow(paths.research, '', t).filter((file) => file !== '.gitignore');
  const lines = [...state.notes, t.kept(t.where[state.filesIn]), t.git[state.ignore], t.specsLine(tracked, shown(state.root, paths.specs)), t.boardLine(readBoardMode(state.root).mode)];
  lines.push(t.researchLine(t.inDir(reports.length, shown(state.root, paths.research))));
  const asked = readSpecsMode(state.root);
  if (asked.problem) lines.push(problemText(t, asked.problem));
  // Asked for, and not so: say why.
  else if (asked.mode === 'tracked' && !tracked) lines.push(state.mode === 'repo' && inWorkTree(state.root) ? t.specsNotChosen : t.specsNeedRepo);
  for (const where of ['project', 'user'] as const) {
    const dir = where === 'project' ? join(state.root, REIN_DIR, 'teams') : join(reinConfigDir(env), 'teams');
    lines.push(t.teamsLine(t.teamsWhere[where], where === 'project' || terminalWidth(process.stdout) !== undefined ? shown(state.root, dir) : dir, savedTeamNames(dir)));
  }
  for (const mode of ['external', 'repo'] as const) {
    const dirs = storageDirs(state.root, state.key, mode, env);
    const files = (['context', 'adr'] as const).map((kind) => t.inDir(storedFiles(dirs, kind, t).length, shown(state.root, dirs[kind])));
    lines.push(t.statusLine(mode, files.join(', ')));
  }
  lines.push(worktreesLine(cwd, env, t));
  return lines;
}

/** How to ask at this terminal, with the answers of its language. */
interface Terminal {
  ask: Ask;
  words: Pick<MenuTexts['connection'], 'answerHint' | 'yesAnswers'>;
}

/** The value after `flag`, taken out of `args`; undefined without the flag, and `usage` is thrown for one it cannot take. */
function takeValue<T extends string>(args: string[], flag: string, is: (value: unknown) => value is T, usage: Error): T | undefined {
  const at = args.indexOf(flag);
  if (at < 0) return undefined;
  const [, value] = args.splice(at, 2);
  if (!is(value)) throw usage;
  return value;
}

/** Whether `args` has `flag`, which is taken out of them. */
function takeFlag(args: string[], flag: string): boolean {
  const at = args.indexOf(flag);
  if (at >= 0) args.splice(at, 1);
  return at >= 0;
}

function gitignoreAsked(flags: readonly string[]): boolean | undefined {
  if (flags.includes('--gitignore')) return true;
  return flags.includes('--no-gitignore') ? false : undefined;
}

type ProjectOptions = Pick<StorageOptions, 'activeRuns' | 'activeMembers' | 'texts'> & Pick<WorktreesOptions, 'place' | 'platform' | 'machine'> & {
  /** How to ask at this terminal, with the answers of its language; left out with nobody to ask. */
  terminal?: Terminal;
};

/** Moves the stored context to `mode`, asking first about private context that git would then see. */
function switchMode(
  root: string,
  mode: StorageMode,
  switching: Parameters<typeof setStorage>[2] & { env: NodeJS.ProcessEnv },
  terminal: Terminal | undefined,
  t: StorageTexts,
  out: (line: string) => void,
): void {
  // Private context that git would see moves only on a person's yes to its names, never one from inside a session.
  const asked = insideSession(switching.env) ? undefined : terminal;
  const exposed = asked ? planStorage(root, mode, switching).exposed : [];
  const files = exposed.map((move) => `  ${shown(root, move.from)} -> ${shown(root, move.to)}${personalNote(move, t)}`).join('\n');
  const yes = exposed.length > 0 && asked?.ask(t.shareContext(files), asked.words.answerHint, asked.words.yesAnswers);
  const share = yes ? exposed.map((move) => move.from) : [];
  for (const line of setStorage(root, mode, { ...switching, share })) out(line);
}

/** `rein project store` with something to change. */
function changeStore(
  { mode, gitignore, specs, board }: { mode?: StorageMode; gitignore?: boolean; specs?: SpecsMode; board?: BoardMode },
  opts: ProjectOptions,
  cwd: string,
  env: NodeJS.ProcessEnv,
  t: StorageTexts,
  out: (line: string) => void,
): void {
  if (!isProject(cwd)) throw new RefusedError(`${t.notProject(cwd)} ${t.nothingChanged}`);
  const { root } = projectStorage(cwd, env, t);
  // Before anything moves: the two cannot both be had.
  if (mode === 'external' && specs === 'tracked') throw new RefusedError(`${t.specsNeedRepo} ${t.nothingChanged}`);
  const seen = ignoreState(root);
  if (mode !== undefined) switchMode(root, mode, { ...opts, gitignore, env }, opts.terminal, t, out);
  else if (gitignore !== undefined) {
    for (const line of setGitignore(root, gitignore, { env, texts: t })) out(line);
  }
  if (ignoreState(root) !== seen && installedHere(root, env)) out(t.memoryMoves);
  if (specs !== undefined) for (const line of setSpecsMode(root, specs, { ...opts, env })) out(line);
  if (board !== undefined) for (const line of setBoardMode(root, board, { ...opts, env })) out(line);
}

/** `rein project …`, from the arguments after "project". */
export function runProject(
  argv: string[],
  opts: ProjectOptions,
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
  out: (line: string) => void = (line) => printOut(unnamed(line)),
): void {
  const t = opts.texts ?? EN_STORAGE_TEXTS;
  const usage = new LocalizedError(t.usage, (texts) => texts.storage.usage);
  const [command, ...args] = argv;
  if (command !== 'store') throw usage;
  const rest = [...args];
  const worktrees = takeValue(rest, '--worktrees', (value): value is string => typeof value === 'string' && value !== '' && !value.startsWith('-'), usage);
  const allProjects = takeFlag(rest, '--all-projects');
  const copyIgnored = takeFlag(rest, '--copy-ignored');
  if (worktrees !== undefined) {
    // On its own: it moves no file. `--copy-ignored` is about a folder.
    if (rest.length || (copyIgnored && worktrees === 'default')) throw usage;
    const request = { value: worktrees, allProjects, copyIgnored };
    for (const line of setWorktrees(cwd, request, { env, texts: t, place: opts.place, platform: opts.platform, machine: opts.machine })) out(line);
    return;
  }
  if (allProjects || copyIgnored) throw usage;
  const specs = takeValue(rest, '--specs', isSpecsMode, usage);
  const board = takeValue(rest, '--board', isBoardMode, usage);
  const flags = rest.filter((arg) => arg.startsWith('-'));
  const modes = rest.filter((arg) => !arg.startsWith('-'));
  const gitignore = gitignoreAsked(flags);
  if (flags.some((flag) => flag !== '--gitignore' && flag !== '--no-gitignore') || flags.length > 1 || modes.length > 1) throw usage;
  const [mode] = modes;
  if (mode === undefined && gitignore === undefined && specs === undefined && board === undefined) {
    for (const line of storageStatus(cwd, env, t)) out(line);
    return;
  }
  if (mode !== undefined && !isStorageMode(mode)) throw usage;
  changeStore({ mode, gitignore, specs, board }, opts, cwd, env, t, out);
}
