/**
 * A guided context session that does not end rein: the session of `rein context new`, run from the offers of a
 * team's start and resume (ADR 0015, sections 3 and 5). It takes the copies, runs the persona-creator, reviews, and
 * tells the caller how the session ended and what the user kept.
 */
import { withPromptRefresh } from './claude-cli.js';
import { contextNewLaunch, contextNewSession } from './context-new.js';
import type { ContextLayer } from './context.js';
import { reviewPending, reviewSession, takeSnapshot, terminalReviewIo } from './context-review.js';
import { claudeBin, prepare, runSession, type SessionEnd } from './launch.js';
import { menuLanguage } from './interactive.js';
import type { MenuTexts } from './menu-texts.js';
import { DEFAULT_LANG } from './options.js';
import type { PersonaCatalog } from './personas.js';
import { RefusedError } from './args.js';
import { declineSetup, prepareContextFile, type ContextTarget } from './project.js';
import { exportEffort, withSoloHub } from './solo-hub.js';
import { printErr } from './terminal.js';

/** How a guided session ended, and the files the user kept after its review. */
export interface ContextSessionResult {
  end: SessionEnd;
  kept: { layer: ContextLayer; name: string }[];
}

/**
 * The creator session over `targets` with the review after it (ADR 0015, section 4). The review's own errors are told, not
 * thrown: the session already ran.
 */
export async function runReviewed(bin: string, args: string[], env: Record<string, string> | undefined, targets: ContextTarget[], texts: MenuTexts): Promise<ContextSessionResult> {
  const io = terminalReviewIo();
  const snapshot = takeSnapshot(process.cwd(), targets);
  const end = await runSession(bin, args, env ? { env } : {});
  let kept: ContextSessionResult['kept'] = [];
  try {
    kept = await reviewSession(snapshot, io, texts.contextReview);
  } catch (err) {
    printErr(`rein: ${(err as Error).message}`);
  }
  clearDeclineAfter(end, kept, process.cwd(), process.env);
  return { end, kept };
}

/** A session that ended well and kept something takes the "no" back: the user now wants a context here (ADR 0015, decision 2). */
export function clearDeclineAfter(end: SessionEnd, kept: ContextSessionResult['kept'], cwd: string, env: NodeJS.ProcessEnv): void {
  if (!('code' in end) || end.code !== 0 || kept.length === 0) return;
  try {
    declineSetup(cwd, true, env, () => {});
  } catch (err) {
    if (!(err instanceof RefusedError)) throw err;
  }
}

/** The review a closed terminal left, before a new session builds on the files it changed. */
export async function finishPendingReview(personas: ReadonlySet<string>, texts: MenuTexts): Promise<void> {
  await reviewPending(process.cwd(), personas, terminalReviewIo(), texts.contextReview);
}

/** One session for the files of `names` (`all` and personas), in the project's default layer, as `rein context new` runs it. The caller has opened the project. */
export async function guidedContextSession(names: string[], catalog: PersonaCatalog, lang: string | undefined): Promise<ContextSessionResult> {
  const { texts } = menuLanguage(lang);
  const personas = new Set(catalog.keys());
  await finishPendingReview(personas, texts);
  const bin = claudeBin();
  const { options, targets } = contextNewLaunch({ names }, personas, lang ?? DEFAULT_LANG);
  for (const target of targets) for (const line of prepareContextFile(process.cwd(), target)) printErr(line);
  const guard = contextNewSession(targets, personas, bin, texts, options.permission);
  for (const line of guard.notes) printErr(line);
  const args = prepare(catalog, withPromptRefresh(withSoloHub(options), bin), { settings: guard.settings });
  exportEffort(args);
  return runReviewed(bin, args, guard.env, targets, texts);
}
