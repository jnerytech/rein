/**
 * The run a name on the command line means. A run is `<folder>-<team>-NN`, but the name the user
 * knows is the team's: every command that takes a run takes that too, when it points at one run.
 */
import { UsageError } from '../errors.js';
import type { MenuTexts } from '../menu-texts.js';
import { sameProject, type TeamRun } from './registry.js';

export type RunNameTexts = MenuTexts['runName'];

/** The number a run id ends with (`01` of `imgx-team-01`), or ''. */
const numberOf = (run: TeamRun): string => /-(\d+)$/.exec(run.run)?.[1] ?? '';

/** Whether `name` is this run's team, or its team with the run's number (`web-shop-ui-01`). */
const calledBy = (run: TeamRun, name: string): 'team' | 'numbered' | undefined => {
  if (run.team === name) return 'team';
  return numberOf(run) && `${run.team}-${numberOf(run)}` === name ? 'numbered' : undefined;
};

/**
 * The id of the run `name` means, in this order: a run of exactly that name; the team of that name
 * among this folder's runs; the team with its number, among this folder's runs. Several runs, or
 * only a run of another folder, are refused with the runs and the command for each: a short name of
 * one folder never takes a run of another. Nothing found: the name unchanged when nothing looks
 * like it, so the caller says what it says today; else a refusal with what it may have meant.
 *
 * `command` is what the user ran, without the run (`rein team stop`); `isSaved` says whether a
 * saved team has that name. A team started twice leaves its stopped run beside the live one, so
 * the runs the command can act on (`candidate`) are looked at first, and the others only when none
 * of them fits: a stopped run is still found, to be told it is stopped.
 */
export function resolveRunName(
  name: string,
  runs: readonly TeamRun[],
  cwd: string,
  command: string,
  texts: RunNameTexts,
  isSaved: (team: string) => boolean = () => false,
  candidate: (run: TeamRun) => boolean = () => true,
): string {
  if (!name) return name;
  if (runs.some((r) => r.run === name)) return name;
  const here = runs.filter((r) => sameProject(r.cwd, cwd));
  const refuse = (found: readonly TeamRun[], why: string): never => {
    const lines = found.map((r) => `  ${command} --run ${r.run}  (${r.cwd})`);
    throw new RunNameError(`${why}\n${lines.join('\n')}`);
  };
  for (const kind of ['team', 'numbered'] as const) {
    const named = here.filter((r) => calledBy(r, name) === kind);
    const found = named.some(candidate) ? named.filter(candidate) : named;
    if (found.length === 1) return found[0]!.run;
    if (found.length > 1) return refuse(found, texts.several(name));
  }
  const elsewhere = runs.filter((r) => !here.includes(r) && calledBy(r, name));
  if (elsewhere.length) return refuse(elsewhere, texts.elsewhere(name));
  const similar = runs.filter((r) => r.run.includes(name));
  if (!similar.length && !isSaved(name)) return name;
  const lines = [texts.none(name)];
  if (similar.length) lines.push(texts.didYouMean(similar.map((r) => r.run)));
  if (isSaved(name)) lines.push(texts.savedNotRunning(name));
  throw new RunNameError(lines.join('\n'));
}

/** A name that points at no run, or at several. */
export class RunNameError extends UsageError {}
