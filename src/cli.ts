#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { languageFlag, LocalizedError, parseArgs, RefusedError, UsageError } from './args.js';
import { withPromptRefresh } from './claude-cli.js';
import { formatCommand, shouldNameSession } from './command.js';
import { helpText } from './help.js';
import { claudeBin, endLike, launch, prepare, runSession } from './launch.js';
import { exportEffort, withSoloHub } from './solo-hub.js';
import { menuLanguage, MenuCancelled, openSessionProject, runInteractive } from './interactive.js';
import { terminalAsk } from './ask-sync.js';
import { MENU_TEXTS, textsFor, type MenuTexts } from './menu-texts.js';
import { checkSessionProject, describeSessionProject } from './project-connection.js';
import type { LaunchOptions } from './options.js';
import { loadPersonas, personaList, projectPersonaDir, type PersonaCatalog } from './personas.js';
import { reviewPending, reviewSession, takeSnapshot, terminalReviewIo } from './context-review.js';
import { contextNewLaunch, contextNewSession, parseContextNew } from './context-new.js';
import type { ContextTarget } from './project.js';
import { parsePersonaNew, personaNewLaunch, personaNewSession, preparePersonaDir, type PersonaTarget } from './persona-new.js';
import { personaContextLines, prepareContextFile, runContext, runProject } from './project.js';
import { printErr, printOut, terminalWidth } from './terminal.js';
import { latestOrNewSession, timeAgo } from './session-name.js';
import { activeMemberCount, activeRuns } from './team/active-runs.js';
import { runTeam } from './team/index.js';
import { resumeTeam, startTeam } from './team/launch.js';
import { runTeamMenu } from './team/menu.js';



function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  return pkg.version;
}

/** The project's files before a solo session: stops, or asks once. With `printCmd`, asks nothing and returns the comment to show. */
function checkSoloProject(passthrough: string[], texts: MenuTexts, printCmd = false): string | undefined {
  const session = { cwd: process.cwd(), env: process.env, passthrough, texts, ask: terminalAsk(), say: (line: string) => printErr(`rein: ${line}`) };
  if (printCmd) return describeSessionProject(session);
  checkSessionProject(session);
  return undefined;
}

/** The guard of a creator session over the context file or the persona it writes (ADR 0015, section 2), and the lines to tell first. */
function creatorGuard(target: { context?: ContextTarget[]; persona?: PersonaTarget }, catalog: PersonaCatalog, bin: string, texts: MenuTexts, permission: LaunchOptions['permission']) {
  const personas = new Set(catalog.keys());
  const guard = target.context
    ? contextNewSession(target.context, personas, bin, texts, permission)
    : target.persona
      ? personaNewSession(target.persona, personas, bin, texts, permission)
      : undefined;
  for (const line of guard?.notes ?? []) printErr(line);
  return guard;
}

/** Opens the persona-creator session that `context new` and `persona new` prepared. */
async function launchCreator(options: LaunchOptions, catalog: PersonaCatalog, bin: string, lang: string | undefined, target: { context?: ContextTarget[]; persona?: PersonaTarget }): Promise<void> {
  const texts = menuLanguage(lang).texts;
  checkSoloProject(options.passthrough, texts);
  await openSessionProject(process.cwd(), catalog, options.lang);
  const guard = creatorGuard(target, catalog, bin, texts, options.permission);
  const args = prepare(catalog, withPromptRefresh(withSoloHub(options), bin), guard ? { settings: guard.settings } : {});
  exportEffort(args);
  if (target.context) await runReviewed(bin, args, guard?.env, target.context, texts);
  else launch(bin, args, guard ? { env: guard.env } : {});
}

/** A creator session over context files: after it, rein reviews what changed, and then ends as the session did (ADR 0015, section 4). */
async function runReviewed(bin: string, args: string[], env: Record<string, string> | undefined, targets: ContextTarget[], texts: MenuTexts): Promise<void> {
  const io = terminalReviewIo();
  const snapshot = takeSnapshot(process.cwd(), targets);
  const end = await runSession(bin, args, env ? { env } : {});
  try {
    await reviewSession(snapshot, io, texts.contextReview);
  } catch (err) {
    printErr(`rein: ${(err as Error).message}`);
  }
  endLike(end);
}

/** The review a closed terminal left, before a new session builds on the files it changed. */
async function finishPendingReview(personas: ReadonlySet<string>, texts: MenuTexts): Promise<void> {
  await reviewPending(process.cwd(), personas, terminalReviewIo(), texts.contextReview);
}

function printList(catalog: PersonaCatalog, lang: string, context: ReadonlyMap<string, number>): void {
  if (catalog.size === 0) {
    printOut('No personas found.');
    return;
  }
  const width = terminalWidth();
  const t = textsFor(lang);
  const marks = new Map([...context].map(([name, lines]) => [name, width === undefined ? t.personaContext(lines).trim() : t.personaContextShort(lines)]));
  for (const line of personaList(catalog, lang, marks, width, t.personaDescriptions)) console.log(line);
}

/** For --last: switch to resuming the newest saved session of the persona, if there is one. */
function resumeLast(options: LaunchOptions): void {
  const { latest, nextName } = latestOrNewSession(process.cwd(), options.persona!);
  if (!latest) {
    printErr(`rein: no saved ${options.persona} session in this folder; starting a new one.`);
    // Named here, from the same scan, so the launch does not read the folder again to pick the name.
    if (!options.name && shouldNameSession(options)) options.name = nextName;
    return;
  }
  printErr(`rein: resuming ${latest.name} (${timeAgo(latest.updatedAt)}).`);
  options.session = 'resume';
  options.resumeId = latest.id;
}

async function main(): Promise<void> {
  const bin = claudeBin();
  const catalog = loadPersonas(undefined, undefined, projectPersonaDir());
  // Before the arguments are read: to the parser a refused persona is an unknown one, and this says why.
  for (const warning of catalog.refused ?? []) printErr(`rein: ${warning}`);
  const parsed = parseArgs(process.argv.slice(2), new Set(catalog.keys()));

  switch (parsed.action) {
    case 'help':
      printOut(helpText());
      return;
    case 'version':
      console.log(version());
      return;
    case 'list':
      printList(catalog, parsed.lang, personaContextLines(process.cwd(), new Set(catalog.keys())));
      return;
    case 'team':
      await runTeam(parsed.argv, catalog, parsed.lang);
      return;
    case 'context':
      if (parsed.argv[0] === 'review') {
        const texts = menuLanguage(parsed.lang).texts;
        if (parsed.argv.length > 1) throw new UsageError('Usage: rein context review');
        if (!(await reviewPending(process.cwd(), new Set(catalog.keys()), terminalReviewIo(), texts.contextReview))) printOut(texts.contextReview.nothingPending);
        return;
      }
      if (parsed.argv[0] === 'new') {
        await finishPendingReview(new Set(catalog.keys()), menuLanguage(parsed.lang).texts);
        const { options, targets } = contextNewLaunch(parseContextNew(parsed.argv.slice(1), new Set(catalog.keys())), new Set(catalog.keys()), parsed.lang ?? (process.env.REIN_LANG || undefined));
        for (const target of targets) for (const line of prepareContextFile(process.cwd(), target)) printErr(line);
        await launchCreator(options, catalog, bin, parsed.lang, { context: targets });
        return;
      }
      runContext(parsed.argv, new Set(catalog.keys()));
      return;
    case 'persona': {
      if (parsed.argv[0] !== 'new') throw new UsageError('Usage: rein persona new [<name>] [--project|--user] [--mode <mode>|--safe]');
      const { options, target } = personaNewLaunch(parsePersonaNew(parsed.argv.slice(1)), new Set(catalog.keys()), parsed.lang ?? (process.env.REIN_LANG || undefined));
      for (const line of preparePersonaDir(target)) printErr(line);
      await launchCreator(options, catalog, bin, parsed.lang, { persona: target });
      return;
    }
    case 'project':
      runProject(parsed.argv, { activeRuns, activeMembers: activeMemberCount, texts: menuLanguage(parsed.lang).texts.storage });
      return;
    case 'interactive': {
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        printOut(helpText());
        return;
      }
      const language = menuLanguage(parsed.lang);
      if (language.notice) printErr(`rein: ${language.notice}`);
      let result = await runInteractive(catalog, bin, process.cwd(), { language });
      while (result.startTeam) {
        const team = await runTeamMenu(catalog, process.cwd(), { back: true, language });
        // Esc on the team menu's first screen: the Start step again, under the same header.
        if (team.kind === 'back') {
          result = await runInteractive(catalog, bin, process.cwd(), { header: false, language });
          continue;
        }
        if (team.kind === 'resume') {
          await openSessionProject(team.run.cwd, catalog, team.run.options.lang);
          resumeTeam(team.run, catalog);
        } else if (team.confirmed) {
          await openSessionProject(process.cwd(), catalog, team.def.lang ?? language.lang);
          startTeam(team.def, team.name, catalog, { projectFile: team.projectFile });
        }
        return;
      }
      const { options, confirmed, contextNew, personaNew } = result;
      if (!confirmed) return;
      if (contextNew) await finishPendingReview(new Set(catalog.keys()), language.texts);
      for (const target of contextNew ?? []) for (const line of prepareContextFile(process.cwd(), target)) printErr(line);
      if (personaNew) for (const line of preparePersonaDir(personaNew)) printErr(line);
      checkSoloProject(options.passthrough, language.texts);
      if (options.persona) await openSessionProject(process.cwd(), catalog, options.lang);
      const guard = creatorGuard({ context: contextNew, persona: personaNew }, catalog, bin, language.texts, options.permission);
      const args = prepare(catalog, withSoloHub(options), guard ? { settings: guard.settings } : {});
      exportEffort(args);
      if (contextNew) await runReviewed(bin, args, guard?.env, contextNew, language.texts);
      else launch(bin, args, guard ? { env: guard.env } : {});
      return;
    }
    case 'launch': {
      if (parsed.last) resumeLast(parsed.options);
      const texts = menuLanguage(languageFlag(process.argv.slice(2))).texts;
      // A project's own gateway or credential stops the start, or is asked about once (ADR 0012, section 6); --print-cmd only says so.
      const note = checkSoloProject(parsed.options.passthrough, texts, parsed.printCmd);
      if (note) console.log(`# ${note}`);
      // Only a session with a persona has project context; --print-cmd records nothing about the project.
      if (parsed.options.persona && !parsed.printCmd) await openSessionProject(process.cwd(), catalog, parsed.options.lang);
      const args = prepare(catalog, withPromptRefresh(withSoloHub(parsed.options), bin));
      if (parsed.printCmd) console.log(formatCommand(bin, args));
      else {
        exportEffort(args);
        launch(bin, args);
      }
      return;
    }
  }
}

main().catch((err: unknown) => {
  if (err instanceof MenuCancelled) process.exit(130);
  if (err instanceof UsageError) {
    const texts = err instanceof LocalizedError ? menuLanguage(languageFlag(process.argv.slice(2))).texts : MENU_TEXTS.en;
    const message = err instanceof LocalizedError ? err.localized(texts) : err.message;
    const help = err instanceof RefusedError ? '' : `\n${texts.problems.usageHint}`;
    printErr(`rein: ${message}${help}`);
    process.exit(2);
  }
  if (err instanceof Error) printErr(`rein: ${err.message}`);
  else console.error(err);
  process.exit(1);
});
