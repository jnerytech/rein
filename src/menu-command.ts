/**
 * `rein` with nothing after it: the menu, then the session or the team it chose. Both menus and the team are imported before
 * the first question, so an update of rein while somebody answers mixes no two versions.
 */
import type { ActionOf } from './args.js';
import { requireClaude } from './claude-bin.js';
import { prepareContextFile, refuseContextWrite } from './context-command.js';
import { finishPendingReview, openGuided } from './context-session.js';
import { creatorGuard, runOpened } from './creator-command.js';
import { helpText } from './help.js';
import { runInteractive, type InteractiveResult } from './interactive.js';
import { menuLanguage } from './menu-language.js';
import type { MenuTexts } from './menu-texts.js';
import { preparePersonaDir } from './persona-new.js';
import { complementNames, type PersonaCatalog } from './personas.js';
import { openSessionProject } from './session-project.js';
import { checkSoloProject, sayNewer, soloProfile } from './solo-command.js';
import { soloSession } from './solo-notes.js';
import { carryOutChoice } from './team/index.js';
import { runTeamMenu } from './team/menu.js';
import { printErr, printOut } from './terminal.js';

/** Opens the session the menu of `rein` chose. */
async function openChosen(result: InteractiveResult, parsed: ActionOf<'interactive'>, catalog: PersonaCatalog, bin: string, texts: MenuTexts): Promise<void> {
  const { confirmed, contextNew, contextCopies, personaNew } = result;
  if (!confirmed) return;
  if (contextNew) refuseContextWrite('context new', process.env, true);
  if (personaNew) refuseContextWrite('persona new', process.env, true);
  requireClaude();
  if (contextNew) await finishPendingReview(complementNames(), texts);
  for (const target of contextNew ?? []) for (const line of prepareContextFile(process.cwd(), target)) printErr(line);
  if (personaNew) for (const line of preparePersonaDir(personaNew)) printErr(line);
  const profile = await soloProfile(parsed.profile ?? result.profile, result.options.passthrough, result.options.permission, texts);
  const options = { ...result.options, profile };
  checkSoloProject(options.passthrough, texts);
  const target = { context: contextNew, copies: contextCopies, persona: personaNew };
  if (options.persona) await openSessionProject(process.cwd(), catalog, options.lang, { passthrough: options.passthrough, account: { profile: options.profile?.name }, guided: Boolean(contextNew ?? personaNew) });
  const guard = creatorGuard(target, catalog, bin, texts, options.permission);
  const unguarded = guard ? undefined : soloSession(options.persona, options.lang);
  await openGuided({ bin, catalog, options, guard, unguarded, refreshPrompt: false, userFlags: options.passthrough }, (args, hooks) =>
    runOpened(bin, args, hooks, target, catalog, texts, options.permission),
  );
}

export async function interactiveCommand(parsed: ActionOf<'interactive'>, catalog: PersonaCatalog, bin: string): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    printOut(helpText(menuLanguage(parsed.lang).texts));
    return;
  }
  const language = menuLanguage(parsed.lang);
  if (language.notice) printErr(`rein: ${language.notice}`);
  sayNewer(language.texts);
  let result = await runInteractive(catalog, bin, process.cwd(), { language, profile: parsed.profile });
  while (result.startTeam) {
    const team = await runTeamMenu(catalog, process.cwd(), { back: true, language });
    // Esc on the team menu's first screen: the Start step again, under the same header.
    if (team.kind === 'back') {
      result = await runInteractive(catalog, bin, process.cwd(), { header: false, language, profile: parsed.profile });
      continue;
    }
    await carryOutChoice(team, catalog, language.lang);
    return;
  }
  await openChosen(result, parsed, catalog, bin, language.texts);
}
