/**
 * A guided context session that does not end rein: the session of `rein context new`, run from the offers of a
 * team's start and resume (ADR 0015, sections 3 and 5). It takes the copies, runs the persona-creator, reviews, and
 * tells the caller how the session ended and what the user kept. `openGuided` here is how every guided session opens,
 * from the command line and the menu too.
 */
import { mergeSettings } from './claude-settings.js';
import { logSettings } from './log-place.js';
import { basename, join } from 'node:path';
import { withPromptRefresh } from './claude-cli.js';
import { contextNewLaunch, contextNewSession, maintainerOffer, withNotices, type MaintainerOffer } from './context-new.js';
import type { ContextLayer } from './context.js';
import { reviewPending, reviewSession, takeSnapshot, terminalReviewIo } from './context-review.js';
import { claudeBin, prepare, runSession, type LaunchHooks, type PrepareExtras, type SessionEnd } from './launch.js';
import { menuLanguage } from './menu-language.js';
import type { MenuTexts } from './menu-texts.js';
import { DEFAULT_LANG, type LaunchOptions } from './options.js';
import { complementNames, type PersonaCatalog } from './personas.js';
import { RefusedError } from './errors.js';
import type { PersonaTarget } from './persona-new.js';
import { personaCopyItems, personaCopyLaunch, personaCopySession, personaEnglishPath, type PersonaCopyRequest } from './persona-copy.js';
import { declineSetup, prepareContextFile, type ContextTarget } from './context-command.js';
import { noteOwnPrompt } from './memory/history-record.js';
import { copyItems, englishAt, finishCopies, watchCopies } from './prompt-copy.js';
import { soloHooks, withTranslator, type ProfileSession } from './profile-session.js';
import { saidIn } from './say.js';
import { exportForHub, withSetupSkill, withSoloHub } from './solo-hub.js';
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
export async function runReviewed(bin: string, args: string[], hooks: LaunchHooks | undefined, targets: ContextTarget[], texts: MenuTexts, copies: readonly string[] = [], maintainer?: MaintainerOffer): Promise<ContextSessionResult> {
  const io = terminalReviewIo();
  const snapshot = takeSnapshot(process.cwd(), targets, process.env, { files: maintainer ? [maintainer.path] : [], dirs: [] });
  // A copy is checked and marked after the review, from the English file as the review left it (ADR 0016, section 3).
  const entries = copies.map((copy, i) => ({ english: targets[i]!.path, copy, label: `${targets[i]!.layer}/${basename(targets[i]!.path)}` }));
  const watch = watchCopies(entries.map((entry) => [entry.english, entry.copy] as const));
  const end = await runSession(bin, args, hooks ?? {});
  const written = entries.map((entry) => englishAt(entry.english));
  let kept: ContextSessionResult['kept'] = [];
  try {
    kept = await reviewSession(snapshot, io, texts.contextReview);
  } catch (err) {
    printErr(`rein: ${saidIn(err, texts)}`);
  }
  const keptPaths = new Set(targets.filter((target) => kept.some((item) => item.layer === target.layer && `${item.name}.md` === basename(target.path))).map((target) => target.path));
  try {
    finishCopies(copyItems(entries, watch, written, keptPaths), texts.promptCopy, printErr);
  } catch (err) {
    printErr(`rein: ${saidIn(err, texts)}`);
  }
  clearDeclineAfter(end, kept, process.cwd(), process.env);
  return { end, kept };
}

/**
 * The creator session over a new persona with the review after it: what it wrote in the persona folders is checked
 * and kept or undone like the context files (ADR 0015, section 7). `target.name` chosen: only that file is expected;
 * otherwise any file in the English folder of the place.
 */
export async function runPersonaReviewed(bin: string, args: string[], hooks: LaunchHooks | undefined, target: PersonaTarget, texts: MenuTexts): Promise<SessionEnd> {
  const io = terminalReviewIo();
  const english = join(target.dir, DEFAULT_LANG);
  const snapshot = takeSnapshot(process.cwd(), [], process.env, target.name ? { files: [join(english, `${target.name}.md`)], dirs: [] } : { files: [], dirs: [english] });
  const end = await runSession(bin, args, hooks ?? {});
  try {
    await reviewSession(snapshot, io, texts.contextReview);
  } catch (err) {
    printErr(`rein: ${saidIn(err, texts)}`);
  }
  return end;
}

/** What a guided session opens with. What its openers do differently, each says in its call. */
export interface GuidedOpening {
  bin: string;
  catalog: PersonaCatalog;
  /** With the profile the session runs with. */
  options: LaunchOptions;
  /** The creator's guard; the menu's ordinary session has none. */
  guard: ReturnType<typeof contextNewSession> | undefined;
  /** What a session with no guard gets beside its options. */
  unguarded?: PrepareExtras;
  /** `false` for the menu, whose options already went through `withPromptRefresh`. */
  refreshPrompt: boolean;
  /** The user's own `claude` flags, which the profile's environment is read against; the offer of a team's start has none. */
  userFlags: readonly string[] | undefined;
}

/**
 * Opens a guided session (ADR 0015): tells what its guard has to say, composes what `claude` gets and hands it, with the
 * hooks of the profile and the guard, to `run`, which runs it as its opener needs. A pending review is finished by the
 * opener before anything is written, and the opener closes the profile when the start fails.
 */
export function openGuided<T>(opening: GuidedOpening, run: (args: string[], hooks: LaunchHooks) => T): T {
  const { bin, catalog, options, guard, unguarded, refreshPrompt, userFlags } = opening;
  for (const line of guard?.notes ?? []) printErr(line);
  const opened = withSoloHub(withNotices(options, guard));
  // A creator session's last argument is rein's own prompt; the menu's ordinary session has the person's words, if any.
  const prompt = guard ? opened.passthrough.at(-1) : undefined;
  if (prompt !== undefined) noteOwnPrompt(prompt, process.cwd());
  const session = guard ? opened : withSetupSkill(opened);
  const logs = logSettings(process.cwd());
  const extras = guard ? { settings: mergeSettings(guard.settings, logs) } : { ...unguarded, solo: mergeSettings(unguarded?.solo, logs) };
  // With no guard it is the menu's ordinary session, told apart by its persona as `rein --<persona>` is.
  const debugLog = { who: guard ? 'guided' : (options.persona ?? 'session'), session: options.sessionId ?? options.resumeId };
  // The flags of the person's own: rein's plugin and skill are not theirs to hear of.
  const args = prepare(catalog, refreshPrompt ? withPromptRefresh(session, bin) : session, { ...extras, debugLog, typed: [...(userFlags ?? [])] });
  exportForHub(args, options.lang);
  return run(args, soloHooks(options.profile, guard?.env, userFlags));
}

/** A session that ended well and kept something takes the "no" back: the user now wants a context here (ADR 0015, decision 2). */
export function clearDeclineAfter(end: SessionEnd, kept: ContextSessionResult['kept'], cwd: string, env: NodeJS.ProcessEnv): void {
  if (!('code' in end) || end.code !== 0 || kept.length === 0) return;
  try {
    declineSetup(cwd, true, env, () => {});
  } catch (err) {
    // Taking the no back is a courtesy: whatever goes wrong with the record must not cost the user the session's result.
    if (!(err instanceof RefusedError)) printErr(`rein: could not take the setup decline back: ${(err as Error).message}`);
  }
}

/**
 * The persona-creator's session that writes the reading copy of built-in personas (`rein persona copy`): the guard lists
 * only the copy paths, and each copy is checked and marked at the end. The English files are rein's own and are not reviewed.
 */
export async function runPersonaCopy(request: PersonaCopyRequest, catalog: PersonaCatalog, lang: string | undefined, check: (passthrough: string[]) => ProfileSession | undefined | Promise<ProfileSession | undefined> = () => undefined): Promise<SessionEnd> {
  const { texts } = menuLanguage(lang);
  const personas = new Set(catalog.keys());
  const bin = claudeBin();
  const { options, paths } = personaCopyLaunch(request, texts, lang ?? DEFAULT_LANG, personas);
  // The project's own gateway or credential stops the start or is asked about, as for every session (ADR 0012, section 6).
  const profile = await withTranslator(await check(options.passthrough), process.env, texts);
  let end: SessionEnd;
  let before: ReturnType<typeof watchCopies>;
  try {
    const guard = personaCopySession(paths, complementNames(), bin, texts, options.permission);
    end = await openGuided({ bin, catalog, options: { ...options, profile }, guard, refreshPrompt: true, userFlags: options.passthrough }, (args, hooks) => {
      before = watchCopies(request.names.map((name, i) => [personaEnglishPath(name), paths[i]!] as const));
      return runSession(bin, args, hooks);
    });
  } finally {
    // Stopped by `runSession` once claude ends; this covers a start that failed before it.
    await profile?.close?.();
  }
  const items = personaCopyItems(request.names, paths).filter((item, i) => englishAt(item.path) !== undefined && englishAt(item.path) !== before.before[i]!.copy);
  try {
    finishCopies(items, texts.promptCopy, printErr);
  } catch (err) {
    printErr(`rein: ${saidIn(err, texts)}`);
  }
  return end;
}

/** The review a closed terminal left, before a new session builds on the files it changed. */
export async function finishPendingReview(personas: ReadonlySet<string>, texts: MenuTexts): Promise<void> {
  await reviewPending(process.cwd(), personas, terminalReviewIo(), texts.contextReview);
}

/**
 * One session for the files of `names` (`all` and personas), in the project's default layer, as `rein context new` runs it. The caller has opened the project.
 * `profileOf` gives the `.env` profile the session runs with (ADR 0018), asked once the session really starts; without one the session is as it was.
 */
export async function guidedContextSession(names: string[], catalog: PersonaCatalog, lang: string | undefined, profileOf: () => ProfileSession | undefined | Promise<ProfileSession | undefined> = () => undefined, chosen = false): Promise<ContextSessionResult> {
  // `en` that nobody chose is not a language rein was told.
  const { texts } = menuLanguage(chosen || lang !== DEFAULT_LANG ? lang : undefined);
  const personas = complementNames();
  await finishPendingReview(personas, texts);
  const bin = claudeBin();
  // The project's gateway or credential stops the start or is asked about here, before anything is written (ADR 0018).
  const profile = await withTranslator(await profileOf(), process.env, texts);
  try {
    const maintainer = maintainerOffer(process.cwd(), catalog);
    const { options, targets, copies } = contextNewLaunch({ names }, new Set(catalog.keys()), chosen ? lang : undefined, process.cwd(), process.env, maintainer);
    for (const target of targets) for (const line of prepareContextFile(process.cwd(), target, process.env, texts)) printErr(line);
    const guard = contextNewSession(targets, personas, bin, texts, { permission: options.permission, copies, maintainer });
    // `runSession` stops the translator as soon as claude ends, before the review; this covers a start that failed before it.
    return await openGuided({ bin, catalog, options: { ...options, profile }, guard, refreshPrompt: true, userFlags: undefined }, (args, hooks) =>
      runReviewed(bin, args, hooks, targets, texts, copies, maintainer),
    );
  } finally {
    await profile?.close?.();
  }
}
