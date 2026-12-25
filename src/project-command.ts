/** `rein project store`: what it shows of a project's files and teams, and the arguments it takes (ADR 0007, section 6). */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Ask } from './project-connection.js';
import { insideSession } from './connection.js';
import { LocalizedError, RefusedError } from './errors.js';
import { plain } from './fs-util.js';
import type { MenuTexts } from './menu-texts.js';
import { reinConfigDir } from './locations.js';
import { printOut, terminalWidth } from './terminal.js';
import { inWorkTree, ignoreState, isStorageMode, isBoardMode, isSpecsMode, readBoardMode, readSpecsMode, REIN_DIR } from './storage.js';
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
  type StorageOptions,
  setStorage,
  planStorage,
  personalNote,
  setBoardMode,
  setSpecsMode,
  setGitignore,
} from './project.js';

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

/** `rein project …`, from the arguments after "project". */
export function runProject(
  argv: string[],
  opts: Pick<StorageOptions, 'activeRuns' | 'activeMembers' | 'texts'> & Pick<WorktreesOptions, 'place' | 'platform' | 'machine'> & {
    /** How to ask at this terminal, with the answers of its language; left out with nobody to ask. */
    terminal?: { ask: Ask; words: Pick<MenuTexts['connection'], 'answerHint' | 'yesAnswers'> };
  },
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
  out: (line: string) => void = (line) => printOut(line),
): void {
  const t = opts.texts ?? EN_STORAGE_TEXTS;
  const usage = new LocalizedError(t.usage, (texts) => texts.storage.usage);
  const [command, ...args] = argv;
  if (command !== 'store') throw usage;
  const rest = [...args];
  /** The value after `flag`, taken out of the arguments; undefined without the flag. */
  const valueOf = <T extends string>(flag: string, is: (value: unknown) => value is T): T | undefined => {
    const at = rest.indexOf(flag);
    if (at < 0) return undefined;
    const [, value] = rest.splice(at, 2);
    if (!is(value)) throw usage;
    return value;
  };
  const flag = (name: string): boolean => {
    const at = rest.indexOf(name);
    if (at >= 0) rest.splice(at, 1);
    return at >= 0;
  };
  const worktrees = valueOf('--worktrees', (value): value is string => typeof value === 'string' && value !== '' && !value.startsWith('-'));
  const allProjects = flag('--all-projects');
  const copyIgnored = flag('--copy-ignored');
  if (worktrees !== undefined) {
    // On its own: it moves no file. `--copy-ignored` is about a folder.
    if (rest.length || (copyIgnored && worktrees === 'default')) throw usage;
    const request = { value: worktrees, allProjects, copyIgnored };
    for (const line of setWorktrees(cwd, request, { env, texts: t, place: opts.place, platform: opts.platform, machine: opts.machine })) out(line);
    return;
  }
  if (allProjects || copyIgnored) throw usage;
  const specs = valueOf('--specs', isSpecsMode);
  const board = valueOf('--board', isBoardMode);
  const flags = rest.filter((arg) => arg.startsWith('-'));
  const modes = rest.filter((arg) => !arg.startsWith('-'));
  let gitignore: boolean | undefined;
  if (flags.includes('--gitignore')) gitignore = true;
  else if (flags.includes('--no-gitignore')) gitignore = false;
  if (flags.some((flag) => flag !== '--gitignore' && flag !== '--no-gitignore') || flags.length > 1 || modes.length > 1) throw usage;
  const [mode] = modes;
  if (mode === undefined && gitignore === undefined && specs === undefined && board === undefined) {
    for (const line of storageStatus(cwd, env, t)) out(line);
    return;
  }
  if (mode !== undefined && !isStorageMode(mode)) throw usage;
  if (!isProject(cwd)) throw new RefusedError(`${t.notProject(cwd)} ${t.nothingChanged}`);
  const { root } = projectStorage(cwd, env, t);
  // Before anything moves: the two cannot both be had.
  if (mode === 'external' && specs === 'tracked') throw new RefusedError(`${t.specsNeedRepo} ${t.nothingChanged}`);
  const seen = ignoreState(root);
  if (mode !== undefined) {
    const switching = { ...opts, gitignore, env };
    // Private context that git would see moves only on a person's yes to its names, never one from inside a session.
    const terminal = insideSession(env) ? undefined : opts.terminal;
    const exposed = terminal ? planStorage(root, mode, switching).exposed : [];
    const files = exposed.map((move) => `  ${plain(shown(root, move.from))} -> ${plain(shown(root, move.to))}${personalNote(move, t)}`).join('\n');
    const yes = exposed.length > 0 && terminal?.ask(t.shareContext(files), terminal.words.answerHint, terminal.words.yesAnswers);
    const share = yes ? exposed.map((move) => move.from) : [];
    for (const line of setStorage(root, mode, { ...switching, share })) out(line);
  } else if (gitignore !== undefined) {
    for (const line of setGitignore(root, gitignore, { env, texts: t })) out(line);
  }
  if (ignoreState(root) !== seen && installedHere(root, env)) out(t.memoryMoves);
  if (specs !== undefined) for (const line of setSpecsMode(root, specs, { ...opts, env })) out(line);
  if (board !== undefined) for (const line of setBoardMode(root, board, { ...opts, env })) out(line);
}
