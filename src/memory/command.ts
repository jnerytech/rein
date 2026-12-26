/**
 * `rein memory` (ADR 0026): asks the user about the preferences that wait (section 2), says how the project's memory is,
 * runs a review now or as by itself, takes one back, and puts rein's files in the repository or takes them out (section 4).
 */
import { join } from 'node:path';
import { RefusedError, UsageError } from '../errors.js';
import { plain } from '../fs-util.js';
import { git } from '../locations.js';
import { MENU_TEXTS } from '../menu-texts.js';
import { factRoot, listFacts, NOTES_PROBLEMS, notesProblem, UNSOURCED } from '../notes.js';
import { lookupProject, notesFolder, projectKeyDir } from '../project.js';
import { REIN_DIR } from '../storage.js';
import { factsOf } from './accepted.js';
import { FACTS, filesOfFacts } from './facts.js';
import { countUndone, reviewCounts, runReview, setAutoReview, type ReviewOptions } from './auto.js';
import { installMemory, type Left, type MemorySkip, setMemoryEverywhere, uninstallMemory } from './install.js';
import { thisMachine, toCheck } from './checks.js';
import { listCandidates } from './inbox.js';
import type { Reviewer } from './review.js';
import { listReviews, undoReview } from './undo.js';

const USAGE = 'Usage: rein memory [status | review [--auto | --off | --on] [--all-projects] [--profile <name> | --no-env] | undo [<review>] | install [--all-projects] | uninstall [--all-projects]]';

/** What a review needs from who runs the command: the lock, and the account and profile to ask as. */
export interface ReviewPorts {
  lock: ReviewOptions['lock'];
  /** `close` stops what was started for the call, such as a profile's translator. */
  reviewer: (profile: { name?: string; noEnv?: boolean }) => Promise<{ reviewer: Reviewer; close?: () => Promise<void> }>;
  /** A yes to a line with something personal; undefined with nobody to ask. */
  ask?: (question: string) => boolean;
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
function leftOutside(folder: string, key: string, env: NodeJS.ProcessEnv): string[] {
  const kept = join(projectKeyDir(key, env), 'memory');
  const count = folder === kept ? 0 : filesOfFacts(join(kept, FACTS)).length;
  if (!count) return [];
  const [load, them] = count === 1 ? ['does not load', 'it where it is'] : ['do not load', 'them where they are'];
  return [
    `${counted(count, 'fact')} left outside the repository, in ${join(kept, FACTS)}, ${load} here. rein project store repo, in a terminal, moves what can go: a fact with a key never does. rein project store external reads ${them}.`,
  ];
}

function status({ cwd, env, now }: Context): string {
  const folder = notesFolder({ cwd, options: {} }, env);
  const problem = notesProblem(folder);
  if (problem) throw new RefusedError(`rein reads no note in ${folder}: ${NOTES_PROBLEMS[problem]}.`);
  const { key } = lookupProject(cwd, env);
  // The notes with a subject from before there were reviews are facts until a review takes them as candidates.
  const facts = [...filesOfFacts(join(folder, FACTS)).map((fact) => fact.note), ...listFacts(folder)];
  const candidates = listCandidates(folder).length;
  const { reviews, known, undone, waiting } = reviewCounts(key, env);
  const outside = leftOutside(folder, key, env);
  if (!facts.length && !candidates && !reviews) return [`No note with a subject in ${folder}.`, ...outside].join('\n');
  const stale = toCheck(facts, factRoot(folder, cwd), now);
  const unchecked = facts.filter((fact) => !fact.check).length;
  const lines = facts.flatMap((fact) => {
    const why = stale.get(fact.name);
    return why ? [`- ${fact.name} (source: ${fact.source ?? UNSOURCED}): ${why}`] : [];
  });
  const count = `${counted(facts.length, 'note')} with a subject in ${folder}: ${stale.size} to check, ${unchecked} with no check.`;
  const held = factsOf(folder, key, env).waiting.map((one) => (one.why === 'key' ? `${one.name} (holds what looks like a key)` : one.name));
  const more = [
    ...(candidates ? [`${counted(candidates, 'candidate')} in the inbox, ${waiting} left for you.`] : []),
    ...(held.length ? [`Not loaded until you accept them: ${held.join(', ')}.`] : []),
    ...(reviews ? [`Reviews: ${reviews}; already known: ${known}; undone: ${undone}.`] : []),
    ...outside,
  ];
  return [count, ...lines, ...more].join('\n');
}

function undo(named: string | undefined, { cwd, env }: Context): string {
  const { root, key } = lookupProject(cwd, env);
  const folder = notesFolder({ cwd, options: {} }, env);
  const problem = notesProblem(folder);
  if (problem) throw new RefusedError(`rein writes no note in ${folder}: ${NOTES_PROBLEMS[problem]}.`);
  const done = undoReview(folder, key, thisMachine(root), named, env);
  if (!done) {
    const ids = listReviews(key, env).filter((review) => !review.undone && review.changes.length).map((review) => review.id);
    throw new RefusedError(ids.length ? `No review ${named} to take back. There are: ${ids.join(', ')}.` : 'No review to take back.');
  }
  const kept = done.left.length ? ` Changed since, so they stay: ${done.left.join(', ')}.` : '';
  if (done.restored.length === 0) return `Nothing of review ${done.id} was taken back.${kept}`;
  countUndone(key, env);
  return `Review ${done.id} taken back: ${counted(done.restored.length, 'file')} restored.${kept}`;
}

/** Why `rein memory install` writes nothing; the other reasons are only those of an installation by itself. */
const NOT_INSTALLED: Partial<Record<MemorySkip, string>> = {
  'not-git': 'this folder is in no git repository',
  'user-folder': "the .claude folder here is your own, for every project",
  external: "this project keeps rein's files outside the repository",
};

const leftLines = (left: readonly Left[]): string[] => left.map(({ path, why }) => `- ${plain(path)}: ${MENU_TEXTS.en.memory.install.why[why]}.`);

function install({ cwd, env }: Context): string {
  const done = installMemory(cwd, { env, asked: true });
  if ('skipped' in done) throw new RefusedError(`rein installs nothing here: ${NOT_INSTALLED[done.skipped]}.`);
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
  if (flags.length > 1 || flags[0] !== '--all-projects') throw new UsageError(USAGE);
  const on = command === 'install';
  setMemoryEverywhere(on, context.env);
  return on
    ? 'rein installs its memory by itself again, at the first start in a project.'
    : 'rein installs its memory in no repository by itself. Those that have it keep it: run `rein memory uninstall` in each.';
}

async function review(flags: readonly string[], context: Context, ports: ReviewPorts): Promise<string> {
  const { cwd, env, now } = context;
  const everywhere = flags.includes('--all-projects');
  const noEnv = flags.includes('--no-env');
  const at = flags.indexOf('--profile');
  const name = at < 0 ? undefined : flags[at + 1];
  if (at >= 0 && (!name || name.startsWith('-'))) throw new UsageError(USAGE);
  const rest = flags.filter((flag, i) => flag !== '--all-projects' && flag !== '--no-env' && (at < 0 || (i !== at && i !== at + 1)));
  const [flag, ...extra] = rest;
  if (extra.length || (flag !== undefined && !['--auto', '--off', '--on'].includes(flag)) || (everywhere && flag !== '--off' && flag !== '--on')) throw new UsageError(USAGE);
  if (flag === '--off' || flag === '--on') {
    setAutoReview(flag === '--on', cwd, env, everywhere);
    return `The memory review that runs by itself is ${flag === '--on' ? 'on' : 'off'} ${everywhere ? 'in every project' : 'in this project'}.`;
  }
  const auto = flag === '--auto';
  let close: (() => Promise<void>) | undefined;
  try {
    const { ask } = ports;
    const result = await runReview({
      cwd, env, now, auto,
      lock: ports.lock,
      // Started only when there is something to send, after the run has said that it is due.
      reviewer: async () => {
        const started = await ports.reviewer({ ...(name ? { name } : {}), ...(noEnv ? { noEnv } : {}) });
        close = started.close;
        return started.reviewer;
      },
      ...(!auto && ask ? { allowPersonal: (id: string, line: number, what: string) => ask(`${id}: line ${line} holds ${what}. Use it anyway?`) } : {}),
    });
    if (!result.ran) return `No memory review: ${result.why}.`;
    const left = auto ? [] : (result.plan?.left ?? []).map((one) => `- ${one.id}: ${one.why}`);
    return [result.line, ...left].join('\n');
  } finally {
    await close?.();
  }
}

/** What `rein memory <argv>`, run in `cwd`, prints. */
export function runMemory(argv: readonly string[], cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): string {
  const [command, ...rest] = argv;
  if (command === 'status' && !rest.length) return status({ cwd, env, now });
  if (command === 'undo' && rest.length <= 1 && !rest[0]?.startsWith('-')) return undo(rest[0], { cwd, env, now });
  if (command === 'install' || command === 'uninstall') return inRepository(command, rest, { cwd, env, now });
  throw new UsageError(USAGE);
}

/** `rein memory review`, which waits for the call to the model. */
export function runMemoryReview(argv: readonly string[], ports: ReviewPorts, cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): Promise<string> {
  return review(argv, { cwd, env, now }, ports);
}
