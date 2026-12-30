/** `rein project store`: what it shows of a project's files and teams, and the arguments it takes (ADR 0007, section 6). */
import { readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { Ask } from './project-connection.js';
import { insideSession } from './connection.js';
import { LocalizedError, RefusedError } from './errors.js';
import type { MenuTexts } from './menu-texts.js';
import { plain } from './fs-util.js';
import { reinConfigDir } from './locations.js';
import { attention, type Message, type Row } from './message.js';
import { printOut, showMessage, terminalWidth, unnamed } from './terminal.js';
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
  STORED_KINDS,
  storedFiles,
  filesBelow,
  lookupProject,
  projectKeyDir,
} from './project.js';
import {
  type StorageOptions,
  setStorage,
  planStorage,
  personalNote,
  setBoardMode,
  setSpecsMode,
  setGitignore,
  keptOutsideMessage,
} from './project-storage.js';

/** The names of the teams saved in `dir`, sorted; none when the folder is not there. */
function savedTeamNames(dir: string): string[] {
  try {
    return readdirSync(dir).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -'.json'.length)).sort((a, b) => (a < b ? -1 : 1));
  } catch {
    return [];
  }
}

/** A warning written as a line of its own, without rein's name: what shows a message puts it where it is due. */
const unnamedRein = (line: string): string => line.replace(/^rein: /, '');

type State = ReturnType<typeof storageState>;

/** The settings and what each place holds, a name and its value on each row. */
function statusRows(cwd: string, env: NodeJS.ProcessEnv, state: State, tracked: boolean, t: StorageTexts): Row[] {
  const paths = projectPaths(cwd, env, () => {});
  const reports = filesBelow(paths.research, '', t).filter((file) => file !== '.gitignore');
  const row = (name: string, value: string): Row => ({ cells: [name, value] });
  const rows = [
    row(t.rows.git, t.git[state.ignore]),
    row(t.rows.specs, t.specsRow(tracked, shown(state.root, paths.specs))),
    row(t.rows.board, t.boardRow[readBoardMode(state.root).mode]),
    row(t.rows.research, t.inDir(reports.length, shown(state.root, paths.research))),
  ];
  for (const where of ['project', 'user'] as const) {
    const dir = where === 'project' ? join(state.root, REIN_DIR, 'teams') : join(reinConfigDir(env), 'teams');
    const path = where === 'project' || terminalWidth(process.stdout) !== undefined ? shown(state.root, dir) : dir;
    rows.push(row(where === 'project' ? t.rows.teams : t.rows.ownTeams, t.teamsRow(savedTeamNames(dir), path)));
  }
  for (const mode of ['repo', 'external'] as const) {
    const dirs = storageDirs(state.root, state.key, mode, env);
    const [context, personas, adr] = STORED_KINDS.map((kind) => storedFiles(dirs, kind, t).length);
    // The row of the repository names its place already.
    rows.push(row(t.rows[mode], t.filesRow(context!, adr!, personas!, mode === 'repo' ? undefined : shown(state.root, dirname(dirs.adr)))));
  }
  return rows;
}

/** What needs a look beside the settings. */
function statusWarnings(state: State, tracked: boolean, t: StorageTexts): Message[] {
  const said = state.notes.map((note) => (note === t.keptOutside ? keptOutsideMessage(t) : attention(unnamedRein(note))));
  const asked = readSpecsMode(state.root);
  if (asked.problem) return [...said, attention(unnamedRein(problemText(t, asked.problem)))];
  // Asked for, and not so: say why.
  if (asked.mode !== 'tracked' || tracked) return said;
  if (state.mode !== 'repo' || !inWorkTree(state.root)) return [...said, attention(t.specsNeedRepo)];
  return [...said, { mark: 'attention', title: t.specsNotChosen, next: [{ say: t.chooseSpecs, commands: ['rein project store --specs tracked'] }] }];
}

/** What `rein project store` says with no mode: the mode, git's view of `.rein/`, and the files each place holds. */
export function storageStatus(cwd: string, env: NodeJS.ProcessEnv = process.env, t: StorageTexts = EN_STORAGE_TEXTS): Message[] {
  if (!isProject(cwd)) throw new RefusedError(t.notProject(cwd));
  const state = storageState(cwd, env, t);
  const tracked = specsTracked(state.root, env);
  const other = state.filesIn === 'repo' ? 'external' : 'repo';
  const status: Message = {
    title: t.kept(t.where[state.filesIn]),
    rows: statusRows(cwd, env, state, tracked, t),
    text: [worktreesLine(cwd, env, t)],
    next: [{ say: t.toSwitch, commands: [`rein project store ${other}`] }],
  };
  return [status, ...statusWarnings(state, tracked, t)];
}

/** Where the command says things: a line, or a message in parts (ADR 0032). */
type Out = (said: string | Message) => void;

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
  out: Out,
): void {
  // Private context that git would see moves only on a person's yes to its names, never one from inside a session.
  const asked = insideSession(switching.env) ? undefined : terminal;
  const exposed = asked ? planStorage(root, mode, switching).exposed : [];
  // All of them go from the private folder to the same place in `.rein/`, so each is named once, by that place.
  const files = exposed.map((move) => `  ${plain(relative(join(root, REIN_DIR), move.to))}${personalNote(move, t)}`).join('\n');
  const own = shown(root, projectKeyDir(lookupProject(root, switching.env).key, switching.env));
  const yes = exposed.length > 0 && asked?.ask(t.shareContext(files, own), asked.words.answerHint, asked.words.yesAnswers);
  const share = yes ? exposed.map((move) => move.from) : [];
  for (const message of setStorage(root, mode, { ...switching, share })) out(message);
}

/**
 * Where rein installed the memory, what to do when git starts or stops seeing `.rein/`. Not done here: it writes files
 * in `.claude/`, which go to whoever clones where git sees them.
 */
function memoryNotice(root: string, env: NodeJS.ProcessEnv, before: ReturnType<typeof ignoreState>, t: StorageTexts): Message | undefined {
  const now = ignoreState(root);
  if (now === before || !installedHere(root, env)) return undefined;
  const way = now === 'tracked' ? 'seen' : 'hidden';
  return { mark: 'attention', title: t.memoryMoves[way], next: [{ say: t.memoryInstall[way], commands: ['rein memory install'] }] };
}

/** `rein project store` with something to change. */
function changeStore(
  { mode, gitignore, specs, board }: { mode?: StorageMode; gitignore?: boolean; specs?: SpecsMode; board?: BoardMode },
  opts: ProjectOptions,
  cwd: string,
  env: NodeJS.ProcessEnv,
  t: StorageTexts,
  out: Out,
): void {
  if (!isProject(cwd)) throw new RefusedError(`${t.notProject(cwd)} ${t.nothingChanged}`);
  const { root } = projectStorage(cwd, env, t);
  // Before anything moves: the two cannot both be had.
  if (mode === 'external' && specs === 'tracked') throw new RefusedError(`${t.specsNeedRepo} ${t.nothingChanged}`);
  const seen = ignoreState(root);
  if (mode !== undefined) switchMode(root, mode, { ...opts, gitignore, env }, opts.terminal, t, out);
  else if (gitignore !== undefined) {
    for (const message of setGitignore(root, gitignore, { env, texts: t })) out(message);
  }
  const notice = memoryNotice(root, env, seen, t);
  if (notice) out(notice);
  if (specs !== undefined) for (const message of setSpecsMode(root, specs, { ...opts, env })) out(message);
  if (board !== undefined) for (const message of setBoardMode(root, board, { ...opts, env })) out(message);
}

/** `rein project …`, from the arguments after "project". */
export function runProject(
  argv: string[],
  opts: ProjectOptions,
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
  out: Out = (said) => (typeof said === 'string' ? printOut(unnamed(said)) : showMessage(said, env)),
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
    for (const message of storageStatus(cwd, env, t)) out(message);
    return;
  }
  if (mode !== undefined && !isStorageMode(mode)) throw usage;
  changeStore({ mode, gitignore, specs, board }, opts, cwd, env, t, out);
}
