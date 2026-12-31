/** `rein context` and `rein persona`, and the persona-creator sessions that write context files and personas (ADR 0015). */
import type { ActionOf } from './args.js';
import { terminalAsk } from './ask-sync.js';
import { requireClaude } from './claude-bin.js';
import { prepareContextFile, refuseContextWrite, runContext, type ContextTarget } from './context-command.js';
import { contextNewLaunch, contextNewSession, maintainerOffer, parseContextNew } from './context-new.js';
import { reviewPending, terminalReviewIo } from './context-review.js';
import { finishPendingReview, openGuided, runPersonaCopy, runPersonaReviewed, runReviewed } from './context-session.js';
import { endLike, launch, type LaunchHooks } from './launch.js';
import { menuLanguage, recordedLang } from './menu-language.js';
import type { MenuTexts } from './menu-texts.js';
import type { LaunchOptions } from './options.js';
import { parsePersonaCopy } from './persona-copy.js';
import { parsePersonaNew, personaNewLaunch, personaNewSession, preparePersonaDir, type PersonaTarget } from './persona-new.js';
import { builtinPersonaNames, complementNames, type PersonaCatalog } from './personas.js';
import type { ProfileFlags } from './profile-session.js';
import { badLine } from './say.js';
import { openSessionProject } from './session-project.js';
import { checkSoloProject, soloProfile } from './solo-command.js';
import { printErr, printOut } from './terminal.js';

/** The guard of a creator session over the context file or the persona it writes (ADR 0015, section 2), and the lines to tell first. */
export function creatorGuard(target: { context?: ContextTarget[]; persona?: PersonaTarget; copies?: string[] }, catalog: PersonaCatalog, bin: string, texts: MenuTexts, permission: LaunchOptions['permission']) {
  const personas = complementNames();
  if (target.context) return contextNewSession(target.context, personas, bin, texts, { permission, copies: target.copies, maintainer: maintainerOffer(process.cwd(), catalog, permission) });
  return target.persona ? personaNewSession(target.persona, personas, bin, texts, permission) : undefined;
}

/** Runs a session the command line or the menu opened: with the review after one that writes, else until `claude` ends rein. */
export async function runOpened(bin: string, args: string[], hooks: LaunchHooks, target: { context?: ContextTarget[]; persona?: PersonaTarget; copies?: string[] }, catalog: PersonaCatalog, texts: MenuTexts, permission: LaunchOptions['permission']): Promise<void> {
  if (target.context) endLike((await runReviewed(bin, args, hooks, target.context, texts, target.copies, maintainerOffer(process.cwd(), catalog, permission))).end);
  else if (target.persona) endLike(await runPersonaReviewed(bin, args, hooks, target.persona, texts));
  else launch(bin, args, hooks);
}

/** Opens the persona-creator session that `context new` and `persona new` prepared. */
async function launchCreator(options: LaunchOptions, catalog: PersonaCatalog, bin: string, lang: string | undefined, target: { context?: ContextTarget[]; persona?: PersonaTarget; copies?: string[] }, flags?: ProfileFlags): Promise<void> {
  const texts = menuLanguage(lang).texts;
  const profile = await soloProfile(flags, options.passthrough, options.permission, texts);
  options = { ...options, profile };
  checkSoloProject(options.passthrough, texts);
  await openSessionProject(process.cwd(), catalog, recordedLang(options), { passthrough: options.passthrough, guided: true });
  const guard = creatorGuard(target, catalog, bin, texts, options.permission);
  await openGuided({ bin, catalog, options, guard, refreshPrompt: true, userFlags: options.passthrough }, (args, hooks) =>
    runOpened(bin, args, hooks, target, catalog, texts, options.permission),
  );
}

export async function contextCommand(parsed: ActionOf<'context'>, catalog: PersonaCatalog, bin: string): Promise<void> {
  if (parsed.argv[0] === 'review') {
    const texts = menuLanguage(parsed.lang).texts;
    if (parsed.argv.length > 1) throw badLine('Usage: rein context review');
    if (!(await reviewPending(process.cwd(), complementNames(), terminalReviewIo(), texts.contextReview))) printOut(texts.contextReview.nothingPending);
    return;
  }
  if (parsed.argv[0] === 'new') {
    refuseContextWrite('context new', process.env, Boolean(process.stdin.isTTY && process.stdout.isTTY));
    // Before the file and its folders are made.
    requireClaude();
    await finishPendingReview(complementNames(), menuLanguage(parsed.lang).texts);
    const request = parseContextNew(parsed.argv.slice(1), complementNames());
    const { options, targets, copies } = contextNewLaunch(request, new Set(catalog.keys()), parsed.lang ?? (process.env.REIN_LANG || undefined), process.cwd(), process.env, maintainerOffer(process.cwd(), catalog, request.permission));
    for (const target of targets) for (const line of prepareContextFile(process.cwd(), target, process.env, menuLanguage(parsed.lang).texts)) printErr(line);
    await launchCreator(options, catalog, bin, parsed.lang, { context: targets, copies }, parsed.profile);
    return;
  }
  const ask = terminalAsk();
  const { texts } = menuLanguage(parsed.lang);
  const { contextEdit } = texts;
  // Any line answers: the question only waits for the person.
  const done =
    ask &&
    (() => {
      ask(contextEdit.finished, 'Enter', []);
    });
  runContext(parsed.argv, complementNames(), process.cwd(), process.env, undefined, Boolean(process.stdin.isTTY && process.stdout.isTTY), { done, texts });
}

export async function personaCommand(parsed: ActionOf<'persona'>, catalog: PersonaCatalog, bin: string): Promise<void> {
  if (parsed.argv[0] === 'copy' || parsed.argv[0] === 'new') refuseContextWrite(`persona ${parsed.argv[0]}`, process.env, Boolean(process.stdin.isTTY && process.stdout.isTTY));
  if (parsed.argv[0] === 'copy') {
    const texts = menuLanguage(parsed.lang).texts;
    const request = parsePersonaCopy(parsed.argv.slice(1), new Set(builtinPersonaNames()), texts);
    endLike(
      await runPersonaCopy(request, catalog, parsed.lang ?? (process.env.REIN_LANG || undefined), async (passthrough) => {
        const profile = await soloProfile(parsed.profile, passthrough, 'yolo', texts);
        checkSoloProject(passthrough, texts);
        return profile;
      }),
    );
    return;
  }
  if (parsed.argv[0] !== 'new') throw badLine('Usage: rein persona new [<name>] [--global|--project|--repo] [--mode <mode>|--safe]\n       rein persona copy <persona>... [--lang <lang>] [--mode <mode>|--safe]');
  const request = parsePersonaNew(parsed.argv.slice(1));
  requireClaude();
  const { options, target } = personaNewLaunch(request, new Set(catalog.keys()), parsed.lang ?? (process.env.REIN_LANG || undefined), process.cwd(), process.env, maintainerOffer(process.cwd(), catalog, request.permission));
  for (const line of preparePersonaDir(target, process.env, menuLanguage(parsed.lang).texts)) printErr(line);
  await launchCreator(options, catalog, bin, parsed.lang, { persona: target }, parsed.profile);
}
