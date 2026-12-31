/**
 * Changing where a project's files are and what `.rein/config.json` says: what a switch between `.rein/` and rein's
 * private folder would do, then the copy under the project's lock (ADR 0007, sections 6 and 7; ADR 0011). `project.ts`
 * says who the project is and where its files are; this file imports it, never the other way round.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, rmdirSync, rmSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { isBelow } from './file-place.js';
import { RefusedError } from './errors.js';
import type { Message, Row } from './message.js';
import { takeLock } from './file-lock.js';
import { refused } from './say.js';
import { newlySeen, secretLineOf, secretValues, seenAfter, type Showing } from './git-sight.js';
import { CONTEXT_SEGMENTS, projectName } from './context.js';
import { comparable, git } from './locations.js';
import { copyNewFile, plain, writeFileAtomic } from './fs-util.js';
import { thisMachine } from './memory/checks.js';
import { FACTS, isFactFile, unfitAt, unfitFacts, writeFactIndex } from './memory/facts.js';
import { FACT_INDEX, NOTES_INDEX, notesProblem, writeIndex } from './notes.js';
import {
  assertReinPath,
  PathRefusal,
  ignoreFileOf,
  ignoreRule,
  ignoreState,
  inWorkTree,
  readStorage,
  keepsOut,
  readBoardMode,
  prepareSelfIgnored,
  readSpecsMode,
  writeChoice,
  type BoardMode,
  type SpecsMode,
  syncReinIgnore,
  unignoreSpecs,
  specsIgnoreRule,
  trackedSpecs,
  trackedPersonas,
  keptOutOfGit,
  trackedMemory,
  gitWouldSee,
  editedAttributes,
  trackedResearch,
  trackedReinFiles,
  REIN_DIR,
  SELF_IGNORED_FOLDERS,
  writeReinIgnore,
  writeStorage,
  type StorageMode,
} from './storage.js';
import {
  choseToTrack,
  EN_STORAGE_TEXTS,
  filesBelow,
  filesPlace,
  ignoreReinDir,
  isProject,
  lookupProject,
  originRemote,
  problemText,
  projectKeyDir,
  type ProjectLookup,
  projectPaths,
  projectStorage,
  readRecord,
  recordFile,
  shown,
  specsTracked,
  storageDirs,
  STORED_KINDS,
  type StorageTexts,
  storedFiles,
  writeRecord,
} from './project.js';

export interface StorageMove {
  from: string;
  to: string;
  /** The line of a fact with something personal, to show where the user is asked about it. */
  personal?: number;
}

export interface StorageOptions {
  /**
   * The ids of the project's teams that are running: refused while there is one, except the caller's
   * own, `REIN_TEAM_RUN` (the lead asks from inside its team) (ADR 0007, section 7).
   */
  activeRuns: (root: string) => string[];
  /** How many active members a run has, to ask for a refresh when the caller's own team has some. Left out: none. */
  activeMembers?: (run: string) => number;
  /**
   * `true` writes `.rein/.gitignore`; `false` deletes it (only rein's own) and records that this
   * machine tracks `.rein/`; left out keeps it as it is.
   */
  gitignore?: boolean;
  /**
   * The private context files the user said yes to moving where git sees them, by the paths `StoragePlan.exposed` has
   * them at. Any other such file stays where it is.
   */
  share?: readonly string[];
  env?: NodeJS.ProcessEnv;
  /** How long to wait for another rein switching the same project (default 5 s). */
  lockTimeoutMs?: number;
  /** The words of every line and refusal: the menu's catalog (`textsFor(lang).storage`); left out, English. */
  texts?: StorageTexts;
  /** Git is to see the specs after this change (a setup's `specs`); else what the project and this machine chose. */
  specs?: boolean;
}

export interface StoragePlan {
  /** The mode in use, and the one asked for. */
  from: StorageMode;
  mode: StorageMode;
  /** Where the context and the ADRs are, and where the switch leaves them (`ProjectStorage.filesIn`). */
  place: { from: StorageMode; to: StorageMode };
  moves: StorageMove[];
  /** How many of `moves`, the first ones, are context and ADRs: they go to `place.to`, the rest to `mode`. */
  placed: number;
  /** The folders with files that stay behind, because the caller's own team runs and names them. */
  stays: string[];
  /** The moves of private context and facts that git would see in `.rein/`: each is made only when `share` names its file. */
  exposed: StorageMove[];
  /** A `.gitattributes` of the memory that was changed by hand, on the side the memory leaves: it stays there. */
  attributes?: string;
  /** The facts that stay outside whatever the answer: each holds a key at `line`, or rein cannot read it (`line` 0). */
  held: { from: string; line: number }[];
  /** What `setStorage` is about to do, for a question before it does. */
  lines: string[];
  /** What git was taken to see once it is done, which the lines above go by. */
  showing: Showing;
}


type Step = NonNullable<Message['next']>[number];

/** A change as it is told (ADR 0032): what was done, then each thing that needs a look, as it is found. */
interface Told {
  /** The files moved, and those git sees besides. */
  rows: Row[];
  text: string[];
  next: Step[];
  warnings: Message[];
}

const nothingTold = (): Told => ({ rows: [], text: [], next: [], warnings: [] });
const step = (say: string, ...commands: string[]): Step => ({ say, commands });
const fileRows = (files: readonly string[]): Row[] => files.map((file) => ({ cells: [file] }));
/** The result and what needs a look; with no result, what needs a look alone. */
const messagesOf = (title: string | undefined, { rows, text, next, warnings }: Told): Message[] =>
  title === undefined ? warnings : [{ mark: 'done', title, rows, text, next }, ...warnings];

/** `assertReinPath`, with the refusal in the user's language. */
function inRein(t: StorageTexts, root: string, ...parts: string[]): void {
  try {
    assertReinPath(root, ...parts);
  } catch (err) {
    if (!(err instanceof PathRefusal)) throw err;
    const path = shown(root, err.path);
    const what = err.kind === 'link' ? t.pathLink(path) : t.pathLeaves(path, root, plain(err.real ?? ''));
    throw new RefusedError(`${what} ${t.nothingChanged}`);
  }
}

/** Refuses while a team of the project runs, the caller's own (`REIN_TEAM_RUN`) apart. */
function refuseRunning(root: string, activeRuns: StorageOptions['activeRuns'], env: NodeJS.ProcessEnv, t: StorageTexts): void {
  const running = activeRuns(root).filter((run) => run !== env.REIN_TEAM_RUN);
  if (running.length === 0) return;
  const names = running.join(', ');
  const worded = (x: StorageTexts): string => {
    const stops = running.map((run) => x.stop(run)).join(` ${x.and} `);
    return `${x.running(names, running.length, stops)} ${x.nothingChanged}`;
  };
  throw new RefusedError(worded(t), ({ storage: x }) => worded(x), ({ storage: x }) => ({
    mark: 'failed',
    title: x.runningTitle(names, running.length),
    text: [x.nothingChanged],
    next: [{ say: x.stopFirst, commands: running.slice(0, 3).map((run) => x.stop(run)) }],
  }));
}

/**
 * Runs `fn` holding the project's lock, `projects/<key>/store.lock`: one rein at a time switches the
 * project's files or takes its board.
 */
export function withProjectLock<T>(key: string, env: NodeJS.ProcessEnv, fn: () => T, t: StorageTexts = EN_STORAGE_TEXTS, timeoutMs?: number): T {
  const dir = projectKeyDir(key, env);
  const path = join(dir, 'store.lock');
  mkdirSync(dir, { recursive: true });
  const release = takeLock(path, () => new RefusedError(`${t.locked(path)} ${t.nothingChanged}`), { timeoutMs });
  try {
    return fn();
  } finally {
    release();
  }
}

/** Refused while a team of the project runs, other than the caller's own. */
export const assertNoTeamRuns = (root: string, activeRuns: StorageOptions['activeRuns'], env: NodeJS.ProcessEnv, t: StorageTexts): void => refuseRunning(root, activeRuns, env, t);

/** Refuses a link in the way of anything the switch may read or write, and a file of the repository's own it cannot change. */
function refuseUnsafe(root: string, gitignore: boolean | undefined, t: StorageTexts): void {
  inRein(t, root);
  for (const parts of [['personas'], CONTEXT_SEGMENTS, ['adr'], ['config.json']]) inRein(t, root, ...parts);
  for (const folder of SELF_IGNORED_FOLDERS) inRein(t, root, folder, '.gitignore');
  const config = readStorage(root);
  if (config.problem) throw new RefusedError(`${t.configInvalid(problemText(t, config.problem))} ${t.nothingChanged}`);
  if (gitignore === undefined) return;
  inRein(t, root, '.gitignore');
  if (!gitignore && ignoreFileOf(root) === 'edited') {
    throw new RefusedError(`${t.gitignoreEdited(join(REIN_DIR, '.gitignore'))} ${t.nothingChanged}`);
  }
}

/** What a switch found to do, as it is found. */
type Found = Pick<StoragePlan, 'moves' | 'exposed' | 'held'>;

/** The switch asked for, and the project it is asked of. */
interface Switch {
  root: string;
  key: string;
  mode: StorageMode;
  tracking: boolean;
  opts: StorageOptions;
  env: NodeJS.ProcessEnv;
  t: StorageTexts;
}

/** A file that may be private: it moves where git sees it only when the user said yes to its name. */
function onAYes(found: Found, move: StorageMove, share: StorageOptions['share']): void {
  found.exposed.push(move);
  if (share?.includes(move.from)) found.moves.push(move);
}

/** Adds the context, the ADRs and the personas that go from where `source` keeps them to `to`. */
function placedMoves(found: Found, asked: Switch, source: StorageMode, to: StorageMode): void {
  const { root, key, tracking, opts, env, t } = asked;
  const sources = storageDirs(root, key, source, env);
  const target = storageDirs(root, key, to, env);
  // A persona git tracks is the repository's own: it stays in `.rein/`.
  const theirs = new Set(source === 'repo' ? trackedPersonas(root).map((file) => comparable(join(root, file))) : []);
  for (const kind of STORED_KINDS) {
    for (const file of storedFiles(sources, kind, t)) {
      const move = { from: join(sources[kind], file), to: join(target[kind], file) };
      if (kind === 'personas' && theirs.has(comparable(move.from))) continue;
      // Context and personas kept outside may be private on purpose (`--project`): a commit must not take them along.
      const shows = kind !== 'adr' && to === 'repo' && gitWouldSee(root, move.to, opts.gitignore, tracking);
      if (shows) onAYes(found, move, opts.share);
      else found.moves.push(move);
    }
  }
}

/** What the repository committed in `folder` and rein is not to take out: any note or report, and specs this machine did not choose to track. */
function committed(root: string, folder: (typeof SELF_IGNORED_FOLDERS)[number], env: NodeJS.ProcessEnv, key: string): Set<string> {
  let list: string[] = [];
  if (folder === 'memory') list = trackedMemory(root);
  else if (folder === 'research') list = trackedResearch(root);
  else if (folder === 'specs' && !choseToTrack(env, key, 'specs')) list = trackedSpecs(root);
  return new Set(list.map(comparable));
}

/** Adds the moves of `files`. A fact that git would see stays when it holds a key, and else moves on a yes. */
function addFolderMoves(found: Found, files: readonly string[], source: string, target: string, who: ReturnType<typeof thisMachine> | undefined, share: StorageOptions['share']): void {
  for (const file of files) {
    const move = { from: join(source, file), to: join(target, file) };
    if (!who || !isFactFile(file)) {
      found.moves.push(move);
      continue;
    }
    const unfit = unfitAt(move.from, who);
    if (unfit?.never) found.held.push({ from: move.from, line: unfit.line });
    else onAYes(found, unfit ? { ...move, personal: unfit.line } : move, share);
  }
}

/** What moving one self-ignored folder leaves to be said: it stays behind, or a changed `.gitattributes` does. */
function folderMoves(found: Found, asked: Switch, folder: (typeof SELF_IGNORED_FOLDERS)[number], factsShow: boolean, ownRuns: boolean): { stays?: true; attributes?: string } {
  const { root, key, mode, opts, env, t } = asked;
  const inRepo = join(root, REIN_DIR, folder);
  if (!keepsOut(inRepo)) return {};
  const kept = join(projectKeyDir(key, env), folder);
  const [source, target] = mode === 'repo' ? [kept, inRepo] : [inRepo, kept];
  const theirs = source === inRepo ? committed(root, folder, env, key) : new Set<string>();
  if (theirs.has(comparable(`${REIN_DIR}/${folder}`))) return {};
  // The notes' index is written again where they go: both places may have one. So may both have the facts' index, and
  // then the one where the files go stays. git's attributes never move: rein writes them again before a move into
  // `.rein/`, and nowhere else does git read them.
  const gated = folder === 'memory' && factsShow;
  // Where git sees the facts, their index is written again in both places from the facts that are there.
  const notMoved = (file: string): boolean =>
    folder === 'memory' && (file === NOTES_INDEX || file === '.gitattributes' || (file === FACT_INDEX && (gated || existsSync(join(target, file)))));
  const files = filesBelow(source, '', t).filter((file) => file !== '.gitignore' && !notMoved(file) && !theirs.has(comparable(`${REIN_DIR}/${folder}/${file}`)));
  if (files.length === 0) return {};
  // The caller's own team was told where its specs, board, notes and reports are; an archive is read by nobody.
  if (ownRuns && folder !== 'boards') return { stays: true };
  const who = gated && files.some(isFactFile) ? thisMachine(root) : undefined;
  // Said when the memory leaves it behind, so that what was added by hand is not lost from sight.
  const attributes = folder === 'memory' && editedAttributes(source) ? join(source, '.gitattributes') : undefined;
  addFolderMoves(found, files, source, target, who, opts.share);
  return { attributes };
}

/**
 * Specs, board archives and the project board ignore themselves: they follow the mode, whatever git does with `.rein/`.
 * A folder the repository lets through is not rein's to move (ADR 0011, section 2).
 */
function selfIgnoredMoves(found: Found, asked: Switch): Pick<StoragePlan, 'stays' | 'attributes'> {
  const { root, mode, tracking, opts, env } = asked;
  const own = env.REIN_TEAM_RUN;
  const ownRuns = own !== undefined && opts.activeRuns(root).includes(own);
  const stays: string[] = [];
  let attributes: string | undefined;
  // The facts of the memory are the one part of it git may see (ADR 0026, section 1). Asked of the folder itself, so that
  // the `.gitignore` in it, which rein writes again before a move, does not answer.
  const factsShow = mode === 'repo' && gitWouldSee(root, join(root, REIN_DIR, 'memory'), opts.gitignore, tracking);
  for (const folder of SELF_IGNORED_FOLDERS) {
    const left = folderMoves(found, asked, folder, factsShow, ownRuns);
    if (left.stays) stays.push(folder);
    attributes ??= left.attributes;
  }
  return { stays, attributes };
}

/** Refuses when a file is already where one would go, naming them all. */
function refuseTaken(root: string, moves: readonly StorageMove[], t: StorageTexts): void {
  const taken = moves.filter((move) => lstatSync(move.to, { throwIfNoEntry: false }) !== undefined);
  if (taken.length === 0) return;
  const list = taken.map((move) => `  ${shown(root, move.from)}\n  ${shown(root, move.to)}`).join('\n');
  throw new RefusedError(`${t.collisions(taken.length, list)}\n${t.nothingMoved}`);
}

/** Whether git is to see the specs once the project is in `mode`: only in the repository, and only where this machine chose it. */
const tracksSpecs = (root: string, mode: StorageMode, env: NodeJS.ProcessEnv, key: string): boolean =>
  mode === 'repo' && readSpecsMode(root).mode === 'tracked' && inWorkTree(root) && choseToTrack(env, key, 'specs');

/** Takes out of the moves every file git would see that holds a key or a value of `.env`: it stays where it is, and is named. */
function holdSecrets(found: Found, root: string, showing: Showing, values: readonly string[]): void {
  const held = new Map(found.held.map((file) => [file.from, file.line]));
  const fit = (move: StorageMove): boolean => {
    if (held.has(move.from)) return false;
    if (!isBelow(join(root, REIN_DIR), move.to) || !seenAfter(root, move.to, showing)) return true;
    const line = secretLineOf(move.from, values);
    if (line === undefined) return true;
    held.set(move.from, line);
    return false;
  };
  found.moves = found.moves.filter(fit);
  found.exposed = found.exposed.filter(fit);
  found.held = [...held].map(([from, line]) => ({ from, line }));
}

/**
 * Refuses a change that would show git a file of `.rein/` that holds a key or a value of `.env`, naming the file and the
 * line and never the value. `leaving`: the files the same change takes out of `.rein/`.
 */
function refuseShown(root: string, showing: Showing, values: readonly string[], t: StorageTexts, leaving: readonly StorageMove[] = []): void {
  const gone = new Set(leaving.map((move) => move.from));
  const found = newlySeen(root, showing).filter((file) => !gone.has(file)).flatMap((from) => {
    const line = secretLineOf(from, values);
    return line === undefined ? [] : [heldLine(root, { from, line })];
  });
  if (found.length) throw refused(({ storage: x }) => `${x.showsSecret(found.join('\n'))} ${x.nothingChanged}`);
}

/**
 * What switching `root`'s files to `mode` would do, or why it cannot: a team is running, a symbolic
 * link is in the way, a destination file exists (all listed). Writes nothing.
 */
export function planStorage(root: string, mode: StorageMode, opts: StorageOptions): StoragePlan {
  const env = opts.env ?? process.env;
  const t = opts.texts ?? EN_STORAGE_TEXTS;
  if (!isProject(root)) throw new RefusedError(`${t.notProject(root)} ${t.nothingChanged}`);
  refuseRunning(root, opts.activeRuns, env, t);
  const { key, mode: from, filesIn, tracking } = projectStorage(root, env, t);
  refuseUnsafe(root, opts.gitignore, t);

  const place = { from: filesIn, to: filesPlace(root, mode, opts.gitignore === undefined ? tracking : !opts.gitignore) };
  const found: Found = { moves: [], exposed: [], held: [] };
  // Into `.rein/` goes all that is kept outside. Out of it, only what rein kept there for this user:
  // in a repository that tracks `.rein/` on its own, the files there are the repository's.
  let source: StorageMode | undefined;
  if (place.to === 'repo') source = 'external';
  else if (place.from === 'repo') source = 'repo';
  const asked: Switch = { root, key, mode, tracking, opts, env, t };
  if (source) placedMoves(found, asked, source, place.to);
  const places = new Set(found.moves);
  const { stays, attributes } = selfIgnoredMoves(found, asked);
  const showing: Showing = { gitignore: opts.gitignore, tracking, specs: opts.specs ?? tracksSpecs(root, mode, env, key) };
  const values = secretValues(root, env);
  holdSecrets(found, root, showing, values);
  const { moves, exposed, held } = found;
  // Counted here: a file that stays is no longer among the moves.
  const placed = moves.filter((move) => places.has(move)).length;
  refuseShown(root, showing, values, t, moves);
  refuseTaken(root, moves, t);
  const lines = moves.length ? [t.toMove(moves.length, t.where[placed ? place.to : mode]), ...moves.map((move) => moveLine(root, move))] : [];
  if (stays.length) lines.push(t.staysWhileRunning(stays.join(', ')));
  lines.push(...privateLines(root, exposed, held, moves, t));
  if (attributes) lines.push(t.attributesStay(shown(root, attributes)));
  return { from, mode, place, moves, placed, stays, exposed, held, attributes, lines, showing };
}

/** Names what stays outside because git would see it where it was to go. */
function privateLines(root: string, exposed: readonly StorageMove[], held: StoragePlan['held'], moves: readonly StorageMove[], t: StorageTexts): string[] {
  const left = exposed.filter((move) => !moves.some((made) => made.from === move.from));
  // Sessions read the facts of one folder, so one left behind loads in none until it is moved.
  const unread = [...held, ...left].some((file) => basename(dirname(file.from)) === FACTS);
  return [
    ...(left.length ? [t.privateStays, ...left.map((move) => `  ${shown(root, move.from)}${personalNote(move, t)}`)] : []),
    ...(held.length ? [t.unfitStays, ...held.map((fact) => heldLine(root, fact))] : []),
    ...(unread ? [t.factsDoNotLoad] : []),
  ];
}

/** A fact that stays, with the line rein would not show git when it could read one. */
function heldLine(root: string, { from, line }: StoragePlan['held'][number]): string {
  const at = line ? `:${line}` : '';
  return `  ${shown(root, from)}${at}`;
}

/** What follows the name of a fact with something personal, wherever the user is told of it. */
export const personalNote = (move: StorageMove, t: StorageTexts): string => (move.personal ? ` ${t.personalAt(move.personal)}` : '');

function moveLine(root: string, move: StorageMove): string {
  return `  ${shown(root, move.from)} -> ${shown(root, move.to)}`;
}

/** Removes `dir` and its parents below one of `stops`, while they are empty, never one of `stops` itself. */
function removeEmptyDirs(dir: string, stops: readonly string[]): void {
  for (let at = dir; !stops.includes(at) && stops.some((stop) => isBelow(stop, at)); at = dirname(at)) {
    try {
      rmdirSync(at);
    } catch {
      return; // Not empty: something else is in it.
    }
  }
}

/** Copies each move without overwriting and reads the copy back; on any failure removes the copies made. */
function copyMoves(root: string, moves: StorageMove[], t: StorageTexts): string[] {
  const made: string[] = [];
  try {
    for (const { from, to } of moves) {
      const rein = join(root, REIN_DIR);
      if (isBelow(rein, to)) inRein(t, root, ...relative(rein, to).split(sep));
      mkdirSync(dirname(to), { recursive: true });
      try {
        copyNewFile(from, to);
      } catch (err) {
        // A copy that stopped halfway is ours to remove; an existing file is someone else's.
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') rmSync(to, { force: true });
        throw err;
      }
      made.push(to);
      if (!readFileSync(from).equals(readFileSync(to))) throw new Error(`the copy ${to} differs from ${from}`);
    }
  } catch (err) {
    removeCopies(made);
    throw err;
  }
  return made;
}

function removeCopies(made: string[]): void {
  for (const copy of [...made].reverse()) rmSync(copy, { force: true });
}

/**
 * Switches where the project's files are kept, and says what it did (ADR 0007, section 7): the
 * files are copied and checked, the choice is written, and only then are the old ones deleted, so
 * a failure never leaves the project without them. Runs under the project's lock.
 */
export function setStorage(root: string, mode: StorageMode, opts: StorageOptions): Message[] {
  const env = opts.env ?? process.env;
  if (!isProject(root)) planStorage(root, mode, opts); // Refuses, naming why.
  const project = lookupProject(root, env);
  return withProjectLock(project.key, env, () => applyStorage(root, mode, opts, project), opts.texts, opts.lockTimeoutMs);
}

type ChoiceOptions = Pick<StorageOptions, 'activeRuns' | 'env' | 'lockTimeoutMs' | 'texts'>;

/** Runs `apply` under the project's lock, once nothing stands in the way of changing `config.json`. */
function changeConfig(root: string, opts: ChoiceOptions, apply: (project: ProjectLookup, env: NodeJS.ProcessEnv, t: StorageTexts) => Message[]): Message[] {
  const env = opts.env ?? process.env;
  const t = opts.texts ?? EN_STORAGE_TEXTS;
  if (!isProject(root)) throw new RefusedError(`${t.notProject(root)} ${t.nothingChanged}`);
  const project = lookupProject(root, env);
  const checked = () => {
    refuseRunning(root, opts.activeRuns, env, t);
    inRein(t, root);
    inRein(t, root, 'config.json');
    const { problem } = readStorage(root);
    if (problem) throw new RefusedError(`${t.configInvalid(problemText(t, problem))} ${t.nothingChanged}`);
    return apply(project, env, t);
  };
  return withProjectLock(project.key, env, checked, t, opts.lockTimeoutMs);
}

/** Records which board the project's teams get from now on. Refused while another team of the project runs. */
export function setBoardMode(root: string, board: BoardMode, opts: ChoiceOptions): Message[] {
  return changeConfig(root, opts, (_project, env, t) => {
    const was = readBoardMode(root).mode;
    ignoreReinDir(root, env);
    writeChoice(root, { board });
    const told = nothingTold();
    if (was !== board) told.next.push(step(t.undo, `rein project store --board ${was}`));
    return messagesOf(`${t.boardLine(board)}.`, told);
  });
}

/**
 * Has git track the project's specs, or not: records the choice in `config.json` and on this machine,
 * and writes the `.gitignore` files to match (ADR 0011, section 3). `tracked` is refused outside the
 * repository mode, and when a rule rein did not write would still hide the specs.
 */
export function setSpecsMode(root: string, specs: SpecsMode, opts: ChoiceOptions): Message[] {
  return changeConfig(root, opts, (project, env, t) => {
    inRein(t, root, '.gitignore');
    inRein(t, root, 'specs', '.gitignore');
    const inRepo = readStorage(root).mode === 'repo' && inWorkTree(root);
    const tracked = specs === 'tracked';
    const was = readSpecsMode(root).mode;
    if (tracked && !inRepo) throw new RefusedError(`${t.specsNeedRepo} ${t.nothingChanged}`);
    if (tracked) refuseShown(root, { gitignore: undefined, tracking: choseToTrack(env, project.key), specs: true }, secretValues(root, env), t);
    ignoreReinDir(root, env);
    if (tracked) trackSpecs(root, t);
    else if (inRepo) {
      syncReinIgnore(root, false);
      prepareSelfIgnored(root, 'specs');
    }
    writeChoice(root, { specs });
    recordTracking(env, project, 'specs', tracked);
    const told = nothingTold();
    if (tracked) told.next.push(step(t.reviewAndCommit, 'git status .rein/specs', 'git add .rein/specs', 'git commit'));
    else if (inRepo && trackedSpecs(root).length) stopTrackingSpecs(told, t);
    if (was !== specs) told.next.push(step(t.undo, `rein project store --specs ${was}`));
    return messagesOf(t.specsLine(tracked, shown(root, projectPaths(root, env, () => {}).specs)), told);
  });
}

function stopTrackingSpecs(told: Told, t: StorageTexts): void {
  told.text.push(t.specsStillTracked);
  told.next.push(step(t.stopTracking, 'git rm --cached -r .rein/specs'));
}

/** Lets git see `.rein/specs/`, or puts its `.gitignore` files back and names the rule that still hides them. */
function trackSpecs(root: string, t: StorageTexts): void {
  const files = [join(root, REIN_DIR, '.gitignore'), join(root, REIN_DIR, 'specs', '.gitignore')];
  const before = files.map((file) => (existsSync(file) ? readFileSync(file, 'utf8') : undefined));
  syncReinIgnore(root, true);
  unignoreSpecs(root);
  const rule = specsIgnoreRule(root);
  if (!rule) return;
  files.forEach((file, i) => before[i] !== undefined && writeFileAtomic(file, before[i]));
  throw new RefusedError(`${t.specsIgnoredBy(rule)} ${t.nothingChanged}`);
}

/** Writes `.rein/.gitignore` (ADR 0007, section 3): returns what it did, and tells what git still tracks. */
function hideReinDir(root: string, t: StorageTexts, specs: boolean, told: Told): string {
  const reinDir = join(root, REIN_DIR);
  const file = join(REIN_DIR, '.gitignore');
  const did = writeReinIgnore(root, specs) ? t.wroteIgnore(file) : t.ignoreExists(file);
  syncReinIgnore(root, specs);
  // Specs this machine tracks on purpose are not to be taken out.
  const tracked = [...trackedReinFiles(root), ...(specs ? [] : trackedSpecs(root))];
  if (tracked.length) told.warnings.push({ mark: 'attention', title: t.stillTracked, rows: fileRows(tracked.map(plain)), next: [step(t.untrack, 'git rm -r --cached .rein')] });
  if (['teams', 'personas'].some((name) => existsSync(join(reinDir, name)))) told.text.push(t.teamsPersonasLeave);
  return did;
}

/**
 * Deletes rein's own `.gitignore` of `.rein/`: returns what it did, and tells what git now sees. Undefined when git
 * still ignores it. `moved` are the files that came with this change, told already.
 */
function showReinDir(root: string, env: NodeJS.ProcessEnv, t: StorageTexts, told: Told, moved: readonly StorageMove[] = []): string | undefined {
  const reinDir = join(root, REIN_DIR);
  const file = join(REIN_DIR, '.gitignore');
  const ours = ignoreFileOf(root) === 'rein';
  keepFoldersOut(root, moved, specsTracked(root, env));
  if (ours) unlinkSync(join(root, file));
  // Another rule (the user's own .gitignore, a global one) can ignore .rein/ still: say so, not "tracks".
  if (ignoreState(root) !== 'tracked') {
    told.warnings.push({ mark: 'attention', title: ours ? t.deletedStillIgnored(file, ignoreRule(root)) : t.ignoredByOther(ignoreRule(root)) });
    return undefined;
  }
  // A fact accepted while git saw none of it may hold what only this machine should.
  const unfit = unfitFacts(join(reinDir, 'memory'), thisMachine(root));
  if (unfit.length) told.warnings.push({ mark: 'attention', title: t.unfitFacts, rows: fileRows(unfit.map((name) => `${REIN_DIR}/memory/${name}`)) });
  // Context written there while git saw none of it goes with the next commit, private or not.
  const came = new Set(moved.map((move) => comparable(move.to)));
  const there = unseenContext(root).filter((name) => !came.has(comparable(join(root, name))));
  told.rows.push(...there.map((name) => ({ cells: [plain(relative(REIN_DIR, name)), ...(moved.length ? [t.wasThere] : [])] })));
  return ours ? t.deletedIgnore(file) : t.tracksNow;
}

/** The context and persona files of `.rein/`, in every language, that git sees and does not track yet. */
function unseenContext(root: string): string[] {
  const listed = git(root, '--literal-pathspecs', 'ls-files', '-z', '--others', '--exclude-standard', '--', `${REIN_DIR}/personas`);
  return listed.split('\0').filter((file) => file.endsWith('.md'));
}

/** Records under the project's key whether this machine chose to have git track `.rein/`, or the specs. */
function recordTracking(env: NodeJS.ProcessEnv, { root, key, moved }: ProjectLookup, what: 'rein' | 'specs', tracked: boolean): void {
  const old = readRecord(recordFile(env, key))?.tracking;
  if (!tracked && !old?.[what]) return; // Nothing was chosen, so there is nothing to take back.
  // A project that seems to have moved keeps no path, or nobody would ask about the move again.
  const own = moved ? {} : { name: projectName(root), path: root, remote: originRemote(root) };
  const next = { ...old, [what]: tracked ? (true as const) : undefined };
  writeRecord(env, key, { ...own, tracking: next.rein || next.specs ? next : undefined });
}

/** What rein kept outside while nothing was chosen stays there until asked for: says what, now that git sees `.rein/`. */
function leftOutside(root: string, key: string, env: NodeJS.ProcessEnv, t: StorageTexts, told: Told): void {
  const kept = storageDirs(root, key, 'external', env);
  const adrs = filesBelow(kept.adr, '', t).length;
  const bring = [step(t.toBringThem, 'rein project store repo')];
  if (ignoreState(root) !== 'tracked') {
    if (filesBelow(kept.context, '', t).length + adrs > 0) told.warnings.push({ mark: 'attention', title: t.stillOutside, next: bring });
    return;
  }
  // git sees `.rein/`: the private context is not to be moved on rein's word.
  if (adrs) told.warnings.push({ mark: 'attention', title: t.adrStillOutside, next: bring });
  const context = (['context', 'personas'] as const).flatMap((kind) => storedFiles(kept, kind, t).map((file) => shown(root, join(kept[kind], file))));
  if (context.length) told.warnings.push({ mark: 'attention', title: t.privateStays, rows: fileRows(context), next: [step(t.toShare, 'rein project store repo')] });
}

/**
 * The flag that takes back what `gitignore` changes of this machine's choice to track `.rein/`; empty when it changes
 * nothing. Not by what git sees: a `.rein/` with no file yet is one rein would ignore.
 */
function wayBack(wasTracking: boolean, gitignore: boolean | undefined): '' | ' --gitignore' | ' --no-gitignore' {
  if (gitignore === undefined || wasTracking !== gitignore) return '';
  return wasTracking ? ' --no-gitignore' : ' --gitignore';
}

/**
 * Makes git ignore `.rein/`, or records that this machine tracks it, and nothing else: the stored
 * `storage` choice and the files stay as they are. Refuses a `.gitignore` of the user's, and a link
 * in the way.
 */
export function setGitignore(root: string, on: boolean, opts: Pick<StorageOptions, 'env' | 'lockTimeoutMs' | 'texts'> = {}): Message[] {
  const env = opts.env ?? process.env;
  const t = opts.texts ?? EN_STORAGE_TEXTS;
  if (!isProject(root)) throw new RefusedError(`${t.notProject(root)} ${t.nothingChanged}`);
  const project = lookupProject(root, env);
  const apply = () => {
    inRein(t, root);
    inRein(t, root, '.gitignore');
    if (!on && ignoreFileOf(root) === 'edited') {
      throw new RefusedError(`${t.gitignoreEdited(join(REIN_DIR, '.gitignore'))} ${t.nothingChanged}`);
    }
    if (!on) refuseShown(root, { gitignore: false, tracking: choseToTrack(env, project.key), specs: specsTracked(root, env) }, secretValues(root, env), t);
    const told = nothingTold();
    const flag = wayBack(choseToTrack(env, project.key), on);
    const title = on ? hideReinDir(root, t, specsTracked(root, env), told) : showReinDir(root, env, t, told);
    if (title !== undefined) {
      if (told.rows.length) {
        told.text.push(t.gitSeesThem);
        told.next.push(step(t.reviewAndCommit, ...COMMIT));
      }
      if (flag) told.next.push(step(t.undo, `rein project store${flag}`));
    }
    recordTracking(env, project, 'rein', !on);
    if (!on) leftOutside(root, project.key, env, t, told);
    return messagesOf(title, told);
  };
  return withProjectLock(project.key, env, apply, t, opts.lockTimeoutMs);
}

/** How many members of the caller's own run are to be asked to refresh. It must not fail a switch that worked. */
function membersToTell(opts: StorageOptions, own: string | undefined): number {
  if (!own) return 0;
  try {
    return opts.activeMembers?.(own) ?? 0;
  } catch {
    return 0;
  }
}

/** Has git leave out what must be left out before a file gets to `.rein/`, and says whether it is to see the specs. */
function prepareRein(root: string, mode: StorageMode, moves: readonly StorageMove[], opts: StorageOptions, key: string, t: StorageTexts, told: Told): boolean {
  const env = opts.env ?? process.env;
  // Before anything is written in `.rein/`.
  if (opts.gitignore === true) told.text.push(hideReinDir(root, t, specsTracked(root, env), told));
  if (opts.gitignore === undefined) ignoreReinDir(root, env);
  // As the new mode has it: specs can only be tracked in the repository.
  const tracked = tracksSpecs(root, mode, env, key);
  keepFoldersOut(root, moves, tracked);
  return tracked;
}

/**
 * Before a spec or a board gets there, git must already leave the folder out. So must one that is there without its
 * `.gitignore`: what rein keeps out of git stays out whatever becomes of `.rein/`.
 */
function keepFoldersOut(root: string, moves: readonly StorageMove[], specsSeen: boolean): void {
  for (const folder of SELF_IGNORED_FOLDERS) {
    const dir = join(root, REIN_DIR, folder);
    const isThere = lstatSync(dir, { throwIfNoEntry: false })?.isDirectory();
    if ((isThere || moves.some((move) => isBelow(dir, move.to))) && !(folder === 'specs' && specsSeen)) prepareSelfIgnored(root, folder);
  }
}

/** Writes the indexes of both memory folders again when notes or facts went from one to the other. */
function writeIndexes(root: string, moves: readonly StorageMove[], key: string, env: NodeJS.ProcessEnv): void {
  const noteFolders = [join(root, REIN_DIR, 'memory'), join(projectKeyDir(key, env), 'memory')];
  const usable = () => noteFolders.filter((folder) => !notesProblem(folder));
  if (moves.some((move) => noteFolders.includes(dirname(move.to)))) usable().forEach((folder) => writeIndex(folder));
  if (moves.some((move) => noteFolders.includes(dirname(dirname(move.to))))) {
    const who = thisMachine(root);
    usable().forEach((folder) => writeFactIndex(folder, who));
  }
}

/** Deletes what was copied, writes the indexes again where notes and facts went, and removes the folders left empty. */
function dropOld(root: string, moves: readonly StorageMove[], to: StorageMode, key: string, env: NodeJS.ProcessEnv): void {
  for (const { from: file } of moves) unlinkSync(file);
  writeIndexes(root, moves, key, env);
  const source = to === 'repo' ? 'external' : 'repo';
  const stops = [
    ...Object.values(storageDirs(root, key, source, env)),
    ...SELF_IGNORED_FOLDERS.flatMap((folder) => [join(root, REIN_DIR, folder), join(projectKeyDir(key, env), folder)]),
  ];
  for (const { from: file } of moves) removeEmptyDirs(dirname(file), stops);
}

/** Looks at what is to be committed, then commits it. */
const COMMIT = ['git status .rein', 'git add .rein', 'git commit'] as const;

/** The files moved, each once, under the two folders they went between; those git does not see in a list of their own. */
function movedRows(root: string, own: string, moves: readonly StorageMove[], unseen: ReadonlySet<string>, told: Told, t: StorageTexts): void {
  const rein = join(root, REIN_DIR);
  const into = (move: StorageMove): boolean => isBelow(rein, move.to);
  const isMixed = moves.some(into) && !moves.every(into);
  const row = (move: StorageMove): Row => {
    const file = plain(relative(into(move) ? rein : own, move.to));
    return { cells: isMixed ? [file, t.went[into(move) ? 'repo' : 'external']] : [file] };
  };
  told.rows.unshift(...moves.filter((move) => !unseen.has(move.to)).map(row));
  if (unseen.size) told.warnings.push({ title: t.movedOutOfGit, rows: moves.filter((move) => unseen.has(move.to)).map(row) });
  const folders = [shown(root, own), `${REIN_DIR}/`] as const;
  // Before what git now sees, which the `.gitignore` change left first.
  told.text.unshift(...(moves.some(into) ? [t.fromTo(...folders)] : []), ...(moves.every(into) ? [] : [t.fromTo(folders[1], folders[0])]));
}

/** What stays outside because git would see it where it was to go, told apart from what moved. */
function stayingPrivate(root: string, { exposed, held, moves }: StoragePlan, t: StorageTexts, told: Told): void {
  const left = exposed.filter((move) => !moves.some((made) => made.from === move.from));
  if (left.length) {
    const rows = left.map((move) => ({ cells: [shown(root, move.from), ...(move.personal ? [t.personalAt(move.personal)] : [])] }));
    told.warnings.push({ mark: 'attention', title: t.privateStays, rows, next: [step(t.toShare, 'rein project store repo')] });
  }
  if (held.length) told.warnings.push({ mark: 'attention', title: t.unfitStays, rows: fileRows(held.map((fact) => heldLine(root, fact).trim())) });
  // Sessions read the facts of one folder, so one left behind loads in none until it is moved.
  if ([...held, ...left].some((file) => basename(dirname(file.from)) === FACTS)) {
    told.warnings.push({ mark: 'attention', title: t.factsDoNotLoad, next: [step(t.toSeeFacts, 'rein memory status')] });
  }
}

/** What the switch leaves to see once it is done. */
interface After {
  /** Whether git sees `.rein/`. */
  isSeen: boolean;
  /** The files moved into `.rein/` that git does not see all the same. */
  unseen: ReadonlySet<string>;
  /** How many files that were in `.rein/` already git sees now, listed before the moves. */
  already: number;
  /** The flag that takes back the choice about `.gitignore`, or ''. */
  flag: ReturnType<typeof wayBack>;
}

/** The line that offers to take back a switch: exact where the mode changed or nothing moved. */
function backStep({ from, mode, moves }: StoragePlan, flag: After['flag'], isCommit: boolean, t: StorageTexts): Step | undefined {
  const was = from === mode ? '' : ` ${from}`;
  if (!was && !flag) return undefined;
  const command = `rein project store${was}${flag}`;
  // The flag alone changes what git sees; the files that came stay where they are.
  if (!was && moves.length) return step(flag === ' --gitignore' ? t.hideAgain : t.showAgain, command);
  return step(isCommit ? t.undoBeforeCommit : t.undo, command);
}

/** What is left for git and the person to do once the files are where `plan` put them. */
function afterSwitch(root: string, plan: StoragePlan, { isSeen, unseen, already, flag }: After, told: Told, t: StorageTexts): void {
  const { mode, moves } = plan;
  const rein = join(root, REIN_DIR);
  const came = moves.some((move) => isBelow(rein, move.to) && !unseen.has(move.to));
  // Only what git had leaves a removal to commit.
  const inGit = new Set(trackedReinFiles(root).map((file) => comparable(join(root, file))));
  const left = moves.some((move) => !isBelow(rein, move.to) && inGit.has(comparable(move.from)));
  const taken = isSeen && (came || already > 0);
  const isCommit = taken || left;
  // Beside files that went out, "them" would take those in too.
  if (taken) told.text.push(already > 0 && moves.some((move) => !isBelow(rein, move.to)) ? t.gitSeesThere : t.gitSeesThem);
  if (left) told.text.push(t.commitRemoval);
  if (isCommit) told.next.push(step(t.reviewAndCommit, ...COMMIT));
  if (mode === 'external' && moves.some((move) => isBelow(join(rein, 'specs'), move.from)) && trackedSpecs(root).length) stopTrackingSpecs(told, t);
  const back = backStep(plan, flag, isCommit, t);
  if (back) told.next.push(back);
}

/** The repository keeps `.rein/` in git and this machine did not choose that: what to do about it. */
export const keptOutsideMessage = (t: StorageTexts): Message => ({
  mark: 'attention',
  title: t.keptOutsideTitle,
  next: [step(t.workInIt, 'rein project store --no-gitignore'), step(t.thenShare, 'rein project store repo')],
});

/** What a switch that is done says, with what the `.gitignore` it wrote or deleted left in `told`. */
function switched(root: string, plan: StoragePlan, own: string, flag: After['flag'], told: Told, t: StorageTexts): Message[] {
  const { from, mode, place, moves, placed, stays, attributes } = plan;
  const isSeen = inWorkTree(root) && ignoreState(root) === 'tracked';
  // Specs, boards and notes leave themselves out of git, wherever `.rein/` stands.
  const unseen = isSeen ? keptOutOfGit(root, moves.map((move) => move.to).filter((to) => isBelow(join(root, REIN_DIR), to))) : new Set<string>();
  const already = told.rows.length;
  if (moves.length) movedRows(root, own, moves, unseen, told, t);
  if (mode === 'repo' && place.to === 'external') told.warnings.push(keptOutsideMessage(t));
  afterSwitch(root, plan, { isSeen, unseen, already, flag }, told, t);
  if (stays.length) told.warnings.push({ mark: 'attention', title: t.staysWhileRunning(stays.join(', ')), next: [step(t.afterItStops, `rein project store ${mode}`)] });
  stayingPrivate(root, plan, t, told);
  if (attributes) told.warnings.push({ mark: 'attention', title: t.attributesStay(shown(root, attributes)) });
  if (moves.length) return messagesOf(t.moved(moves.length, t.where[placed ? place.to : mode]), told);
  return messagesOf(from === mode ? t.keptAlready(t.where[mode]) : t.keptNow(t.where[mode]), told);
}

function applyStorage(root: string, mode: StorageMode, opts: StorageOptions, project: ProjectLookup): Message[] {
  const env = opts.env ?? process.env;
  const t = opts.texts ?? EN_STORAGE_TEXTS;
  // Checked again under the lock: what it saw may have changed while the lock was waited for.
  const plan = planStorage(root, mode, opts);
  const { place, moves } = plan;
  const flag = wayBack(choseToTrack(env, project.key), opts.gitignore);
  const changed = place.from !== place.to || moves.length > 0;
  // Asked before anything moves: only the note at the end depends on it.
  const own = env.REIN_TEAM_RUN;
  const members = changed ? membersToTell(opts, own) : 0;
  const told = nothingTold();
  const tracked = prepareRein(root, mode, moves, opts, project.key, t, told);
  const made = copyMoves(root, moves, t);

  // From here the new mode is the project's, and the old files are only duplicates.
  // Always, even for the mode in use: the file is the answer the team's lead looks for before it asks.
  try {
    writeStorage(root, mode);
  } catch (err) {
    removeCopies(made); // The choice is not written: the old files are still the project's.
    throw err;
  }
  if (opts.gitignore === false) {
    const did = showReinDir(root, env, t, told, moves);
    if (did !== undefined) told.text.push(did);
  }
  if (opts.gitignore !== undefined) recordTracking(env, project, 'rein', !opts.gitignore);
  if (mode === 'repo') {
    syncReinIgnore(root, tracked);
    if (tracked) unignoreSpecs(root);
  }

  dropOld(root, moves, place.to, project.key, env);
  const said = switched(root, plan, projectKeyDir(project.key, env), flag, told, t);
  if (members > 0 && own) said.push({ mark: 'attention', title: t.refresh(own), next: [step(t.updateThem, 'rein team refresh --all')] });
  return said;
}
