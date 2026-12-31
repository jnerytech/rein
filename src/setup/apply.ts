/**
 * What a plan of a setup would change, and the change itself (ADR 0033, section 4). `previewPlan` reads what is there and
 * writes nothing; the person sees that, and `applyPlan` writes only over what they saw. Each part is written by the
 * function that writes it for the other commands.
 */
import { existsSync, lstatSync } from 'node:fs';
import { join, relative } from 'node:path';
import { markContextSeen, prepareContextFile } from '../context-command.js';
import { RefusedError } from '../errors.js';
import { safeRead, writeFileAtomic } from '../fs-util.js';
import { checkoutRoot, runGit } from '../locations.js';
import type { MenuTexts } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import { gitWouldSee, inWorkTree, othersRule, REIN_DIR, storageFile, type StorageMode } from '../storage.js';
import { isProject, projectKeyDir, projectStorage, specsTracked } from '../project.js';
import type { Message } from '../message.js';
import { assertNoTeamRuns, planStorage, setSpecsMode, setStorage, type StorageMove, type StorageOptions, type StoragePlan } from '../project-storage.js';
import { refused, saidIn } from '../say.js';
import { contextText } from '../shared/context-digest.js';
import { defaultTeamSource, projectTeamDir, saveTeam, type TeamSource, userTeamDir } from '../team/definition.js';
import { applyBring, type BringPreview, previewBring } from './bring.js';
import { type CommitPlan, commitPlan } from './commit.js';
import { type Outside, outsideOf } from './outside.js';
import { type Sight, sightOf } from './sight.js';
import { contextPath, hashOf, layerOf, MAINTAINER, maintainerPath, type PlannedContext, type PlannedText, type PlanWorld, presentText, savePlan, type SetupPlan } from './plan.js';

type Place = Pick<PlanWorld, 'cwd' | 'env'>;

/** The most rein reads of a file it copies, to check it. */
const MAX_COPIED_BYTES = 4 * 1024 * 1024;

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
  /** git would see it and does not have it yet, though it is there: all of it is new to the repository. */
  isNewToGit: boolean;
}

/** Where the files of the project are once the plan is applied: in git, in `.rein/` hidden from git, or outside the project. */
export interface FilesPlace {
  outcome: 'git' | 'hidden' | 'private';
  path: string;
}

/** Everything a plan would change, as the person is to see it. */
export interface Preview extends Sight {
  plan: SetupPlan;
  place: FilesPlace;
  /** The files that stay outside the repository: each holds a key or a value of `.env`, at the line named. */
  kept: StoragePlan['held'];
  /** Whether git is to see the specs, when the plan changes that. */
  specs?: boolean;
  /** What of the texts git will see is in one from outside the project. */
  outside: Outside;
  /** The commit a yes may also make. */
  commit?: CommitPlan;
  /** The teams running here that the yes stops first, to change where the files are. */
  stops: string[];
  root: string;
  storage?: { mode: StorageMode; gitignore: boolean | undefined; moves: readonly StorageMove[]; exposed: readonly StorageMove[]; path: string; isSeen: boolean };
  files: PlannedFile[];
  /** What of the person's own the yes brings into the project. */
  bring?: BringPreview;
  /** `before`: the saved team of that name that it replaces. */
  /** `stays`: the saved team of that name in the person's own folder, which stays when this one goes to the repository. */
  team?: { source: TeamSource; path: string; before: string | undefined; isSeen: boolean; stays?: string };
}

export interface ApplyPorts {
  activeRuns: (root: string) => string[];
  texts: MenuTexts;
  /** Stops a team, as `rein team stop` does; where it is not given, a running team stands in the way of the plan. */
  stop?: (run: string) => Promise<void>;
}

/** Whether a project that is in git has files left outside, which a plan that says so again asks about once more. */
function leftOutside(root: string, opts: Omit<StorageOptions, 'activeRuns'>): StoragePlan | undefined {
  try {
    return planStorage(root, 'repo', { ...opts, activeRuns: () => [] });
  } catch (err) {
    // What cannot move is no part of a plan that changes nothing.
    if (err instanceof RefusedError) return undefined;
    throw err;
  }
}

/** A rule of another's that keeps from git what the plan asks git to see: said before the yes, since rein edits no such rule. */
function refuseHidden(root: string, { gitTracked, specs }: SetupPlan): void {
  const config = gitTracked === true ? othersRule(root, `${REIN_DIR}/config.json`) : '';
  if (config) throw refused((texts) => texts.storage.ruleHides(config));
  const spec = specs === true ? othersRule(root, `${REIN_DIR}/specs/SP-00-any.md`) : '';
  if (spec) throw refused((texts) => `${texts.storage.specsIgnoredBy(spec)} ${texts.storage.nothingChanged}`);
}

/** Where the project's files go, when that is a change: nothing for what the project already has. */
function storageOf({ storage: mode, gitTracked, specs }: SetupPlan, { cwd, env }: Place, { activeRuns, texts }: ApplyPorts) {
  const now = projectStorage(cwd, env);
  // Outside a project everything is private, with nothing to record.
  if (mode === undefined || (mode === 'external' && !isProject(cwd))) return { now, kept: [] };
  const gitignore = gitTracked === undefined ? undefined : !gitTracked;
  const opts = { env, gitignore, specs, texts: texts.storage };
  if (existsSync(storageFile(now.root)) && now.mode === mode && (gitTracked === undefined || gitTracked === now.tracking)) {
    const left = mode === 'repo' && now.tracking ? leftOutside(now.root, opts) : undefined;
    if (!left?.moves.length && !left?.exposed.length) return { now, kept: left?.held ?? [] };
  }
  const { moves, exposed, held, place, showing } = planStorage(now.root, mode, { ...opts, activeRuns });
  // `showsSpecs`: as the switch takes it, which a choice from before may make true though the specs are hidden today.
  return { now, change: { mode, gitignore, moves, exposed }, filesIn: place.to, kept: held, showsSpecs: showing.specs };
}

/** Where the files are once the plan is applied, and the folder that is. */
function placeOf({ root, key, filesIn, tracking }: ReturnType<typeof projectStorage>, to: StorageMode | undefined, gitignore: boolean | undefined, env: NodeJS.ProcessEnv): FilesPlace {
  if ((to ?? filesIn) !== 'repo') return { outcome: 'private', path: projectKeyDir(key, env) };
  // A rule of the person's own may keep it from git whatever rein's files say.
  const isTracked = (gitignore === undefined ? tracking : !gitignore) && gitWouldSee(root, storageFile(root), gitignore, tracking);
  return { outcome: isTracked ? 'git' : 'hidden', path: join(root, REIN_DIR) };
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

/** What `sightOf` reads of a preview. */
function sightInput(preview: Preview, shows: { tracking: boolean; specs: boolean }, { env }: Place, isConfigChanged: boolean) {
  const { root, storage, files, team, plan } = preview;
  const saved = team ? [{ path: team.path, text: JSON.stringify(plan.team!.def, null, 2), isSeen: team.isSeen }] : [];
  const config = storage?.isSeen || isConfigChanged ? [{ path: storageFile(root), text: '', isSeen: true }] : [];
  return { root, env, showing: { gitignore: storage?.gitignore, ...shows }, written: [...config, ...files, ...saved], moves: storage?.moves ?? [], copies: sharedCopies(preview), offered: storage?.exposed ?? [] };
}

const isTracked = (cwd: string, path: string): boolean => runGit(checkoutRoot(cwd), ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', relative(checkoutRoot(cwd), path)]).ok;

/** The files of instructions the plan writes, each beside what is there now, or comes there when the project's files move. */
function plannedFiles(plan: SetupPlan, world: PlanWorld, change: ReturnType<typeof storageOf>['change'], isSeen: (path: string) => boolean): PlannedFile[] {
  const coming = new Map([...(change?.moves ?? []), ...(change?.exposed ?? [])].map(({ from, to }) => [to, from]));
  for (const [to, from] of coming) if (lstatSync(to, { throwIfNoEntry: false })) throw refused((texts) => texts.storage.collisions(1, `  ${from}\n  ${to}`));
  const exposed = new Set(change?.exposed.map(({ to }) => to));
  const fileOf = (name: string, layer: PlannedContext['layer'], path: string, { text, base }: PlannedText): PlannedFile => {
    const from = coming.get(path);
    const before = presentText(from ?? path);
    if (before === null) throw refused((texts) => texts.setup.notRead(from ?? path));
    const isStale = from === undefined && (before === undefined ? null : hashOf(before)) !== base;
    const isShared = exposed.has(path);
    const seen = layer === 'repo' && isSeen(path);
    const isNewToGit = seen && !isShared && before !== undefined && !isTracked(world.cwd, path);
    return { name, isPersona: name === MAINTAINER, layer, path, text, before, isStale, isShared, isSeen: seen, isNewToGit };
  };
  const layer = layerOf(world, plan.storage);
  const files = (plan.context ?? []).map((file) => fileOf(file.name, file.layer, contextPath(world, file), file));
  if (plan.maintainer) files.push(fileOf(MAINTAINER, layer, maintainerPath(world, layer), plan.maintainer));
  return files;
}

/** The team the plan saves, and the one of the person's own of that name that stays. */
function teamPreview(name: string, filesIn: StorageMode | undefined, root: string, world: PlanWorld, isSeen: (path: string) => boolean): NonNullable<Preview['team']> {
  const { source, path, before } = teamOf(name, filesIn, root, world);
  const own = join(userTeamDir(world.env), `${name}.json`);
  const stays = source === 'project' && existsSync(own) ? { stays: own } : {};
  return { source, path, before, isSeen: source === 'project' && isSeen(path), ...stays };
}

/** The copies the plan brings for everyone, as the files of the repository they become, each with the text that goes into it. */
function sharedCopies({ bring }: Preview): { path: string; text: string; isAddedTo?: true }[] {
  const textOf = (path: string): string => {
    const read = safeRead(path, MAX_COPIED_BYTES);
    return 'text' in read ? read.text : '';
  };
  return (bring?.entries ?? []).flatMap(({ kind, for: who, to, thing, text, files }) => {
    if (who !== 'everyone' || to === undefined) return [];
    if (kind === 'skill' || kind === 'account-skill') return (files ?? []).map(({ path }) => ({ path: join(to, path), text: textOf(join(thing.from, path)) }));
    // A server is one entry of a file of theirs, and a CLAUDE.md goes after what is there.
    if (kind === 'server') return [{ path: to, text: text ?? '' }];
    if (kind !== 'claude-md') return [{ path: to, text: textOf(thing.from) }];
    return [{ path: to, text: `${textOf(to)}\n${textOf(thing.from)}`, isAddedTo: true }];
  });
}

/**
 * The commit of the files the screen names. Those the plan would write as git has them already are not counted. A file of
 * the person's that git does not have, and that a copy is only added to, stays out: what is in it was never shown.
 */
function commitOf(preview: Preview, world: PlanWorld): CommitPlan | undefined {
  const added = (preview.bring?.entries ?? []).flatMap(({ kind, for: who, to }) => (who === 'everyone' && to !== undefined && (kind === 'server' || kind === 'claude-md') ? [to] : []));
  const written = new Set(preview.files.map((file) => file.path));
  const theirs = added.filter((path) => !written.has(path) && lstatSync(path, { throwIfNoEntry: false }) !== undefined && !isTracked(world.cwd, path));
  const same = new Set(preview.files.filter((file) => file.before === file.text && !added.includes(file.path) && isTracked(world.cwd, file.path)).map((file) => file.path));
  return commitPlan(world, preview.seen.filter((path) => !same.has(path)), theirs);
}

/** The teams running here that the yes can stop, and the ports as they are once it has: none of them stands in the way of what is shown. */
function teamsToStop({ cwd, env }: Place, ports: ApplyPorts): { running: string[]; quiet: ApplyPorts } {
  const running = ports.stop ? ports.activeRuns(projectStorage(cwd, env).root) : [];
  return { running, quiet: running.length ? { ...ports, activeRuns: () => [] } : ports };
}

/** What the plan would change, or `reason` why rein could not apply it now. */
export function previewPlan(plan: SetupPlan, world: PlanWorld, ports: ApplyPorts): Preview | { reason: string } {
  const { cwd } = world;
  try {
    const { running, quiet } = teamsToStop(world, ports);
    const { now, change, filesIn, kept, showsSpecs } = storageOf(plan, world, quiet);
    if (inWorkTree(now.root)) refuseHidden(now.root, plan);
    const tracked = specsTracked(now.root, world.env);
    const specs = plan.specs === tracked ? undefined : plan.specs;
    // A change of the specs alone stops at a running team as one of the storage does.
    if (specs !== undefined && !change) assertNoTeamRuns(now.root, quiet.activeRuns, world.env, ports.texts.storage);
    const isSeen = (path: string): boolean => gitWouldSee(checkoutRoot(cwd), path, change?.gitignore, now.tracking);
    const files = plannedFiles(plan, world, change, isSeen);
    const preview: Preview = {
      plan,
      root: now.root,
      ...(change ? { storage: { ...change, path: storageFile(now.root), isSeen: change.mode === 'repo' && isSeen(storageFile(now.root)) } } : {}),
      files,
      place: placeOf(now, filesIn, change?.gitignore, world.env),
      kept,
      ...(specs === undefined ? {} : { specs }),
      seen: [],
      personal: [],
      stops: change !== undefined || specs !== undefined ? running : [],
      outside: outsideOf(world, files.filter((file) => file.isSeen).map((file) => ({ name: `${file.name}.md`, text: file.text }))),
    };
    // A copy into `.rein/` is judged by where the plan puts the project's files, not by where they are now.
    preview.bring = previewBring(plan.bring, world, change && ((to: string) => change.mode !== 'repo' || !isSeen(to)));
    if (plan.team) preview.team = teamPreview(plan.team.name, filesIn, now.root, world, isSeen);
    // A change of the specs writes `config.json`, which git may see as it sees the files.
    const isConfigChanged = specs !== undefined && isSeen(storageFile(now.root));
    Object.assign(preview, sightOf(sightInput(preview, { tracking: now.tracking, specs: specs ?? showsSpecs ?? tracked }, world, isConfigChanged)));
    preview.commit = commitOf(preview, world);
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
    JSON.stringify([preview.files.map((file) => [file.path, file.before, file.isSeen, file.isNewToGit]), preview.team, preview.storage?.gitignore, preview.storage?.moves, preview.storage?.exposed, preview.place, preview.specs, preview.seen, preview.kept, preview.personal, preview.outside, preview.commit, brought(preview)]);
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
  const forgetStorage = (): void => {
    delete left.storage;
    delete left.gitTracked;
    delete left.specs;
  };
  steps.push({
    at: storageFile(root),
    run: () => {
      if (storage) done.storage = setStorage(root, storage.mode, { activeRuns: ports.activeRuns, env, gitignore: storage.gitignore, share, specs: plan.specs, texts: ports.texts.storage });
      // The specs go only with `git: yes`: until they are written, a draft that is kept has all three.
      if (preview.specs === undefined) forgetStorage();
    },
  });
  if (preview.specs !== undefined) {
    steps.push({
      at: storageFile(root),
      run: () => {
        done.storage.push(...setSpecsMode(root, preview.specs ? 'tracked' : 'ignored', { activeRuns: ports.activeRuns, env, texts: ports.texts.storage }));
        forgetStorage();
      },
    });
  }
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
