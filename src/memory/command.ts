/**
 * `rein memory` (ADR 0026): asks the user about the preferences that wait (section 2), says how the project's memory is,
 * looks after it now or as by itself, takes one back, and puts rein's files in the repository or takes them out (section 4).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { plain } from '../fs-util.js';
import { git } from '../locations.js';
import { MENU_TEXTS, type MenuTexts } from '../menu-texts.js';
import { factRoot, listFacts, notesProblem } from '../notes.js';
import { lookupProject, notesFolder, projectKeyDir } from '../project.js';
import { badLine, refused } from '../say.js';
import { REIN_DIR } from '../storage.js';
import { factsOf, reviewDir } from './accepted.js';
import { FACTS, filesOfFacts } from './facts.js';
import { startAsked } from './background.js';
import { costByMonth, countUndone, leftDrops, leftFacts, reviewCounts, runReview, setAutoReview, type ReviewOptions } from './auto.js';
import { installMemory, type Left, type MemorySkip, olderScript, setMemoryEverywhere, uninstallMemory } from './install.js';
import { thisMachine, toCheck } from './checks.js';
import { listCandidates } from './inbox.js';
import type { Caller } from '../claude-call.js';
import { insideSession } from '../connection.js';
import { placeOf } from '../copies/place.js';
import { isReviewName, listReviews, undoReview } from './undo.js';
import { isKept, preferencesDir, takeBack } from './preferences.js';

const USAGE = 'Usage: rein memory [status | curate [--auto | --off | --on] [--all-projects] [--profile <name> | --no-env] | undo [<review>] | install [--all-projects] | uninstall [--all-projects]]';

/** What a review needs from who runs the command: the lock, and the account and profile to ask as. */
export interface CuratePorts {
  lock: ReviewOptions['lock'];
  /** `origin` is the address of the profile, when there is one; `close` stops what was started for the call, such as its translator. */
  reviewer: (profile: { name?: string; noEnv?: boolean }) => Promise<{ reviewer: Caller; origin?: string; close?: () => Promise<void> }>;
  /** The session that asks is of a team whose quota limit warns or stops. */
  overQuota?: boolean;
}

interface Context {
  cwd: string;
  env: NodeJS.ProcessEnv;
  now: Date;
}

const counted = (count: number, one: string, many: string = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/**
 * A line on the facts that `rein project store` left outside the repository (ADR 0026, section 1): sessions read one
 * folder, so they load nowhere while it is another, and this is where the user still sees them.
 */
function leftOutside(folder: string, key: string, env: NodeJS.ProcessEnv, texts: MenuTexts['memory']['status']): string[] {
  const kept = join(projectKeyDir(key, env), 'memory');
  const count = folder === kept ? 0 : filesOfFacts(join(kept, FACTS)).length;
  return count ? [texts.outside(count, join(kept, FACTS))] : [];
}

function status({ cwd, env, now }: Context, t: MenuTexts['memory']['status']): string {
  const folder = notesFolder({ cwd, options: {} }, env);
  const problem = notesProblem(folder);
  if (problem) throw refused((t) => t.contextErrors.noteRead(folder, t.contextErrors.notesProblem[problem]));
  const { key } = lookupProject(cwd, env);
  // The notes with a subject from before there were reviews are facts until a review takes them as candidates.
  const facts = [...filesOfFacts(join(folder, FACTS)).map((fact) => fact.note), ...listFacts(folder)];
  const candidates = listCandidates(folder).length;
  const { reviews, known, undone } = reviewCounts(key, env);
  const costs = costByMonth(key, env).slice(0, 3);
  const waiting = leftFacts(folder, key, env).length;
  const drops = leftDrops(folder, key, env).length;
  const outside = leftOutside(folder, key, env, t);
  if (!facts.length && !candidates && !reviews) return [t.none(folder), ...outside].join('\n');
  const stale = toCheck(facts, factRoot(folder, cwd), now, t.why);
  const unchecked = facts.filter((fact) => !fact.check).length;
  const lines = facts.flatMap((fact) => {
    const why = stale.get(fact.name);
    return why ? [t.line(fact.name, fact.source ?? t.unsourced, why)] : [];
  });
  const count = t.count(facts.length, folder, stale.size, unchecked);
  const held = factsOf(folder, key, env).waiting.map((one) => (one.why === 'key' ? t.holdsKey(one.name) : one.name));
  const more = [
    ...(candidates ? [t.candidates(candidates, waiting)] : []),
    ...(drops ? [t.drops(drops)] : []),
    ...(held.length ? [t.notLoaded(held.join(', '))] : []),
    ...(reviews ? [t.reviews(reviews, known, undone)] : []),
    ...(costs.length ? [t.cost(costs)] : []),
    ...outside,
  ];
  return [count, ...lines, ...more].join('\n');
}

/** Takes back a yes to a preference, which is the person's: from a session it would change what they decided. */
function undoPreference(name: string, key: string, env: NodeJS.ProcessEnv): string {
  if (insideSession(env)) throw refused((t) => t.commandErrors.preferenceBySession(name));
  const { before } = takeBack(preferencesDir(key, env), name);
  return `The preference ${name} is taken back, and waits for your answer again: rein memory.${before ? ' The one it replaced loads again.' : ''}`;
}

function undo(named: string | undefined, { cwd, env }: Context): string {
  const { root, key } = lookupProject(cwd, env);
  const folder = notesFolder({ cwd, options: {} }, env);
  const problem = notesProblem(folder);
  if (problem) throw refused((t) => t.contextErrors.noteWrite(folder, t.contextErrors.notesProblem[problem]));
  if (named !== undefined && !isReviewName(named) && isKept(preferencesDir(key, env), named)) return undoPreference(named, key, env);
  const done = undoReview(folder, key, thisMachine(root), named, env);
  if (!done) {
    const ids = listReviews(key, env).filter((review) => !review.undone && review.changes.length).map((review) => review.id);
    throw refused((t) => (ids.length ? t.contextErrors.noReviewNamed(String(named), ids.join(', ')) : t.contextErrors.noReview));
  }
  const kept = done.left.length ? ` Changed since, so they stay: ${done.left.join(', ')}.` : '';
  if (done.restored.length === 0) return `Nothing of review ${done.id} was taken back.${kept}`;
  if (!done.person) countUndone(key, env);
  return `Review ${done.id} taken back: ${counted(done.restored.length, 'file')} restored.${kept}`;
}

/** Why `rein memory install` writes nothing; the other reasons are only those of an installation by itself. */
const leftLines = (left: readonly Left[]): string[] => left.map(({ path, why }) => `- ${plain(path)}: ${MENU_TEXTS.en.memory.install.why[why]}.`);

function install({ cwd, env }: Context): string {
  const done = installMemory(cwd, { env, asked: true });
  if ('skipped' in done) throw refused((t) => t.contextErrors.notInstalled((t.contextErrors.memorySkip as Partial<Record<MemorySkip, string>>)[done.skipped] ?? done.skipped));
  const { hidden, written, left } = done;
  let wrote = left.length ? 'rein wrote nothing.' : "rein's memory is in this repository already.";
  if (written.length) wrote = `rein wrote ${written.join(', ')}. ${hidden ? 'git does not see them.' : 'Nothing is committed.'}`;
  return [wrote, ...(left.length ? ['Left as they are:', ...leftLines(left)] : [])].join('\n');
}

function uninstall({ cwd, env }: Context): string {
  const { removed, left } = uninstallMemory(cwd, { env });
  const { root } = lookupProject(cwd, env);
  const facts = `${REIN_DIR}/memory`;
  return [
    removed.length ? `rein removed ${removed.join(', ')}.` : "There was nothing of rein's to remove.",
    ...(left.length ? ['Left as they are:', ...leftLines(left)] : []),
    'rein does not install it here again by itself; `rein memory install` does.',
    // Never run by rein: it changes what the user commits.
    ...(git(root, 'ls-files', '--', facts) ? [`The facts stay on the disk, and git tracks some: to take them out of git, run git rm -r --cached ${facts}.`] : []),
  ].join('\n');
}

/** `rein memory install` and `uninstall`, for this project or, with `--all-projects`, whether rein installs by itself at all. */
function inRepository(command: 'install' | 'uninstall', flags: readonly string[], context: Context): string {
  if (!flags.length) return command === 'install' ? install(context) : uninstall(context);
  if (flags.length > 1 || flags[0] !== '--all-projects') throw badLine(USAGE);
  const on = command === 'install';
  setMemoryEverywhere(on, context.env);
  return on
    ? 'rein installs its memory by itself again, at the first start in a project.'
    : 'rein installs its memory in no repository by itself. Those that have it keep it: run `rein memory uninstall` in each.';
}

function switchAuto(on: boolean, everywhere: boolean, { cwd, env }: Context): string {
  // It would undo a person's `--off`, and says yes to a cost.
  if (on && insideSession(env)) throw refused((t) => t.commandErrors.curateOnBySession);
  setAutoReview(on, cwd, env, everywhere);
  const said = `rein ${on ? 'looks' : 'does not look'} after the memory by itself ${everywhere ? 'in every project' : 'in this project'}`;
  return on ? `${said}, on any account.` : `${said}.`;
}

async function curate(flags: readonly string[], context: Context, ports: CuratePorts): Promise<string> {
  const { cwd, env, now } = context;
  const everywhere = flags.includes('--all-projects');
  const noEnv = flags.includes('--no-env');
  const at = flags.indexOf('--profile');
  const name = at < 0 ? undefined : flags[at + 1];
  if (at >= 0 && (!name || name.startsWith('-'))) throw badLine(USAGE);
  const rest = flags.filter((flag, i) => flag !== '--all-projects' && flag !== '--no-env' && (at < 0 || (i !== at && i !== at + 1)));
  const [flag, ...extra] = rest;
  if (extra.length || (flag !== undefined && !['--auto', '--off', '--on', '--start'].includes(flag)) || (everywhere && flag !== '--off' && flag !== '--on')) throw badLine(USAGE);
  if (flag === '--off' || flag === '--on') {
    return switchAuto(flag === '--on', everywhere, context);
  }
  // Of the panel's `/curate` alone, so the usage does not name it.
  if (flag === '--start') {
    const running = (): boolean => {
      const dir = reviewDir(lookupProject(cwd, env).key, env);
      mkdirSync(dir, { recursive: true });
      try {
        ports.lock(join(dir, 'review.lock'))();
        return false;
      } catch {
        return true;
      }
    };
    return startAsked(cwd, env, { profile: name, overQuota: ports.overQuota === true, running }, now);
  }
  const auto = flag === '--auto';
  let close: (() => Promise<void>) | undefined;
  let origin: string | undefined;
  try {
    const result = await runReview({
      cwd, env, now, auto,
      lock: ports.lock,
      // Started only when there is something to send, after the run has said that it is due.
      reviewer: async () => {
        const started = await ports.reviewer({ ...(name ? { name } : {}), ...(noEnv ? { noEnv } : {}) });
        ({ close, origin } = started);
        return started.reviewer;
      },
      fixedPrice: (reviewer) => placeOf(reviewer, origin).kind === 'account',
      ...(ports.overQuota ? { overQuota: true } : {}),
    });
    if (!result.ran) return `Nothing was done: ${result.why}.`;
    const left = auto ? [] : (result.plan?.left ?? []).map((one) => `- ${one.id}: ${one.why}`);
    return [result.line, ...left].join('\n');
  } finally {
    await close?.();
  }
}

/** What `rein memory <argv>`, run in `cwd`, prints. */
export function runMemory(argv: readonly string[], cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env, now: Date = new Date(), texts: MenuTexts = MENU_TEXTS.en): string {
  const [command, ...rest] = argv;
  if (command === 'status' && !rest.length) {
    const older = olderScript(cwd);
    return [status({ cwd, env, now }, texts.memory.status), ...(older ? [texts.memory.script.older(plain(older))] : [])].join('\n');
  }
  if (command === 'undo' && rest.length <= 1 && !rest[0]?.startsWith('-')) return undo(rest[0], { cwd, env, now });
  if (command === 'install' || command === 'uninstall') return inRepository(command, rest, { cwd, env, now });
  throw badLine(USAGE);
}

/** `rein memory curate`, which waits for the call to the model. */
export function runMemoryCurate(argv: readonly string[], ports: CuratePorts, cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): Promise<string> {
  return curate(argv, { cwd, env, now }, ports);
}
