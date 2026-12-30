/**
 * What a plan of a setup would change, and the change itself (ADR 0033, section 4). `previewPlan` reads what is there and
 * writes nothing; the person sees that, and `applyPlan` writes only over what they saw. Each part is written by the
 * function that writes it for the other commands.
 */
import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { markContextSeen, prepareContextFile } from '../context-command.js';
import { RefusedError } from '../errors.js';
import { safeRead, writeFileAtomic } from '../fs-util.js';
import { checkoutRoot } from '../locations.js';
import type { MenuTexts } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import { gitWouldSee, inWorkTree, storageFile, type StorageMode } from '../storage.js';
import { isProject, projectStorage } from '../project.js';
import type { Message } from '../message.js';
import { planStorage, setStorage, type StorageMove } from '../project-storage.js';
import { refused, saidIn } from '../say.js';
import { contextText } from '../shared/context-digest.js';
import { defaultTeamSource, projectTeamDir, saveTeam, type TeamSource, userTeamDir } from '../team/definition.js';
import { applyBring, type BringPreview, previewBring } from './bring.js';
import { contextPath, hashOf, layerOf, MAINTAINER, maintainerPath, type PlannedContext, type PlannedText, type PlanWorld, presentText, savePlan, type SetupPlan } from './plan.js';

type Place = Pick<PlanWorld, 'cwd' | 'env'>;

/** A file of instructions, or the maintainer, that the plan writes. */
export interface PlannedFile {
  /** `all`, a persona of rein's, or `maintainer`, which is the persona itself. */
  name: string;
  isPersona: boolean;
  layer: PlannedContext['layer'];
  path: string;
  text: string;
  /** What is there now, or comes there when the project's files move; undefined when nothing is. */
  before: string | undefined;
  /** It is not what was there when the plan was made. */
  isStale: boolean;
  /** `before` is private today, and git would see it: whoever says yes to `text` has to read all of it. */
  isShared: boolean;
  /** git would see it. */
  isSeen: boolean;
}

/** Everything a plan would change, as the person is to see it. */
export interface Preview {
  plan: SetupPlan;
  root: string;
  storage?: { mode: StorageMode; gitignore: boolean | undefined; moves: readonly StorageMove[]; exposed: readonly StorageMove[]; path: string; isSeen: boolean };
  files: PlannedFile[];
  /** What of the person's own the yes brings into the project. */
  bring?: BringPreview;
  /** `before`: the saved team of that name that it replaces. */
  team?: { source: TeamSource; path: string; before: string | undefined; isSeen: boolean };
}

export interface ApplyPorts {
  activeRuns: (root: string) => string[];
  texts: MenuTexts;
}

/** Where the project's files go, when that is a change: nothing for what the project already has. */
function storageOf({ storage: mode, gitTracked }: SetupPlan, { cwd, env }: Place, { activeRuns, texts }: ApplyPorts) {
  const now = projectStorage(cwd, env);
  // Outside a project everything is private, with nothing to record.
  if (mode === undefined || (mode === 'external' && !isProject(cwd))) return { now };
  if (existsSync(storageFile(now.root)) && now.mode === mode && (gitTracked === undefined || gitTracked === now.tracking)) return { now };
  const gitignore = gitTracked === undefined ? undefined : !gitTracked;
  const { moves, exposed, place } = planStorage(now.root, mode, { activeRuns, env, gitignore, texts: texts.storage });
  return { now, change: { mode, gitignore, moves, exposed }, filesIn: place.to };
}

/** Where the team is saved: where teams go by default, once the project's files are in `filesIn`. */
function teamPlace(name: string, filesIn: StorageMode | undefined, root: string, { cwd, env }: Place): { source: TeamSource; path: string } {
  let source = defaultTeamSource(cwd, env);
  if (filesIn !== undefined) source = filesIn === 'repo' && inWorkTree(root) ? 'project' : 'user';
  return { source, path: join(source === 'project' ? projectTeamDir(cwd) : userTeamDir(env), `${name}.json`) };
}

/** Where the team goes, and the saved one it replaces. Refuses a place rein does not read, and a name the repository's own team has. */
function teamOf(name: string, filesIn: StorageMode | undefined, root: string, world: Place): { source: TeamSource; path: string; before: string | undefined } {
  const { source, path } = teamPlace(name, filesIn, root, world);
  // A start by name takes the repository's first, and the plan's would never run.
  const shadow = join(projectTeamDir(world.cwd), `${name}.json`);
  if (source === 'user' && lstatSync(shadow, { throwIfNoEntry: false })) throw refused((texts) => texts.setup.teamInRepo(name, shadow));
  const before = safeRead(path);
  if ('text' in before) return { source, path, before: before.text };
  if (before.unreadable !== 'missing') throw refused((texts) => texts.setup.notRead(path));
  return { source, path, before: undefined };
}

/** What the plan would change, or `reason` why rein could not apply it now. */
export function previewPlan(plan: SetupPlan, world: PlanWorld, ports: ApplyPorts): Preview | { reason: string } {
  const { cwd } = world;
  try {
    const { now, change, filesIn } = storageOf(plan, world, ports);
    const isSeen = (path: string): boolean => gitWouldSee(checkoutRoot(cwd), path, change?.gitignore, now.tracking);
    const coming = new Map([...(change?.moves ?? []), ...(change?.exposed ?? [])].map(({ from, to }) => [to, from]));
    for (const [to, from] of coming) if (lstatSync(to, { throwIfNoEntry: false })) throw refused((texts) => texts.storage.collisions(1, `  ${from}\n  ${to}`));
    const exposed = new Set(change?.exposed.map(({ to }) => to));
    const fileOf = (name: string, layer: PlannedContext['layer'], path: string, { text, base }: PlannedText): PlannedFile => {
      const from = coming.get(path);
      const before = presentText(from ?? path);
      if (before === null) throw refused((texts) => texts.setup.notRead(from ?? path));
      const isStale = from === undefined && (before === undefined ? null : hashOf(before)) !== base;
      return { name, isPersona: name === MAINTAINER, layer, path, text, before, isStale, isShared: exposed.has(path), isSeen: layer === 'repo' && isSeen(path) };
    };
    const layer = layerOf(world, plan.storage);
    const files = (plan.context ?? []).map((file) => fileOf(file.name, file.layer, contextPath(world, file), file));
    if (plan.maintainer) files.push(fileOf(MAINTAINER, layer, maintainerPath(world, layer), plan.maintainer));
    const preview: Preview = { plan, root: now.root, ...(change ? { storage: { ...change, path: storageFile(now.root), isSeen: change.mode === 'repo' && isSeen(storageFile(now.root)) } } : {}), files };
    // A copy into `.rein/` is judged by where the plan puts the project's files, not by where they are now.
    preview.bring = previewBring(plan.bring, world, change && ((to: string) => change.mode !== 'repo' || !isSeen(to)));
    if (plan.team) {
      const { source, path, before } = teamOf(plan.team.name, filesIn, now.root, world);
      preview.team = { source, path, before, isSeen: source === 'project' && isSeen(path) };
    }
    return preview;
  } catch (err) {
    if (err instanceof RefusedError) return { reason: saidIn(err, ports.texts) };
    throw err;
  }
}

/** The files that are no longer as `previewPlan` read them: what the person said yes to is not what would be replaced. */
export function changedSince(before: Preview, after: Preview): boolean {
  const brought = ({ bring }: Preview): unknown => bring && [bring.isAnswer, bring.leftGuards.map(({ kind, name }) => [kind, name]), bring.variables, bring.entries.map(({ thing: _, ...shown }) => shown)];
  const seen = (preview: Preview): string =>
    JSON.stringify([preview.files.map((file) => [file.path, file.before, file.isSeen]), preview.team, preview.storage?.gitignore, preview.storage?.moves, preview.storage?.exposed, brought(preview)]);
  return seen(before) !== seen(after);
}

/** Raised for a file that changed between the yes and the write. */
class ChangedMeanwhile extends Error {}

function writeText(file: PlannedFile, { cwd, env }: Place): void {
  const { path, layer, before, text, name, isPersona } = file;
  prepareContextFile(cwd, { path, layer, exists: before !== undefined, notes: [] }, env);
  const now = presentText(path);
  if (now !== before) throw new ChangedMeanwhile();
  const mode = lstatSync(path, { throwIfNoEntry: false })?.mode;
  writeFileAtomic(path, text, mode === undefined ? undefined : mode & 0o777);
  const seen = isPersona ? text : contextText(text);
  // Right after each one, so that a stop later does not leave it as a change rein knows nothing of.
  if (seen !== undefined) markContextSeen(cwd, [{ layer, name, lang: isPersona ? DEFAULT_LANG : undefined, text: seen }], env, () => {});
}

export interface Applied {
  /** The paths written, in order. */
  written: string[];
  /** What the change of the storage said. */
  storage: Message[];
  /** What stopped it. What is missing is kept as the draft, unless `isKept` is false. */
  stopped?: { at: string; why: string | undefined; isKept: boolean };
}

/** Writes what `preview` shows, in order; the first failure stops it. `share` are the private files git may see from now on. */
export function applyPlan(preview: Preview, world: PlanWorld, ports: ApplyPorts, share: readonly string[] = []): Applied {
  const { cwd, env } = world;
  const { plan, root, storage, files, team, bring } = preview;
  const left: SetupPlan = structuredClone(plan);
  const done: Applied = { written: [], storage: [] };
  const steps: { at: string; run: () => void }[] = [];
  steps.push({
    at: storageFile(root),
    run: () => {
      if (storage) done.storage = setStorage(root, storage.mode, { activeRuns: ports.activeRuns, env, gitignore: storage.gitignore, share, texts: ports.texts.storage });
      delete left.storage;
      delete left.gitTracked;
    },
  });
  for (const file of files) {
    steps.push({
      at: file.path,
      run: () => {
        writeText(file, world);
        done.written.push(file.path);
        if (file.isPersona) delete left.maintainer;
        else left.context = left.context!.filter((one) => one.name !== file.name);
        if (!left.context?.length) delete left.context;
      },
    });
  }
  if (bring) {
    steps.push({
      at: bring.list,
      run: () => {
        applyBring(bring, world);
        done.written.push(bring.list);
        delete left.bring;
      },
    });
  }
  if (team) {
    steps.push({
      at: team.path,
      run: () => {
        done.written.push(saveTeam(plan.team!.name, plan.team!.def, team.source, cwd, userTeamDir(env), env));
      },
    });
  }
  for (const { at, run } of steps) {
    try {
      run();
    } catch (err) {
      done.stopped = { at, why: err instanceof ChangedMeanwhile ? undefined : saidIn(err, ports.texts), isKept: keep(left, world) };
      return done;
    }
  }
  return done;
}

/** Keeps what is missing in place of the draft; false when the disk refuses that too, and the whole draft stays. */
function keep(left: SetupPlan, world: Place): boolean {
  try {
    return savePlan(left, world);
  } catch {
    return false;
  }
}
