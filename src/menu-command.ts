/**
 * `rein` with nothing after it: the menu, then the session or the team it chose. Both menus and the team are imported before
 * the first question, so an update of rein while somebody answers mixes no two versions.
 */
import { waitingTexts } from './setup/offer.js';
import { offerPlugin } from './setup/plugin.js';
import type { ActionOf } from './args.js';
import { terminalAsk } from './ask-sync.js';
import { claudeConfigDir, continuedConversation } from './claude-store.js';
import { requireClaude } from './claude-bin.js';
import { prepareContextFile, refuseContextWrite } from './context-command.js';
import { dropTypedInput } from './typed-input.js';
import { finishPendingReview, openGuided } from './context-session.js';
import { creatorGuard, runOpened } from './creator-command.js';
import { helpText } from './help.js';
import { runInteractive, type InteractiveResult } from './interactive.js';
import { menuLanguage, recordedLang } from './menu-language.js';
import type { MenuTexts } from './menu-texts.js';
import type { LaunchOptions } from './options.js';
import { preparePersonaDir } from './persona-new.js';
import { complementNames, type PersonaCatalog } from './personas.js';
import { readCommand } from './read-command.js';
import { openSessionProject } from './session-project.js';
import { askRepositoryServers, isolatedPersonas } from './repo-only.js';
import { checkSoloProject, choseOwnSetup, isolate, keepRepoOnly, noteRepoOnly, resumeById, sayNewer, soloProfile } from './solo-command.js';
import { openSetupSession, openWaitingSetup } from './setup-command.js';
import { soloSession } from './solo-notes.js';
import { carryOutChoice } from './team/index.js';
import { runTeamMenu } from './team/menu.js';
import { printErr, printOut } from './terminal.js';

/**
 * Whether the session the menu opens is isolated (ADR 0036): a new one by the project, a saved one as it began. Gives the
 * conversation it goes on with, and the personas such a session has.
 */
function keptRepoOnly(options: LaunchOptions, catalog: PersonaCatalog, listed: string, isCreator: boolean, texts: MenuTexts): { resumed?: { id?: string; dir: string }; personas: PersonaCatalog } {
  if (options.session === 'new') {
    // A session that writes instructions reads the person's settings and none of the repository's (ADR 0017).
    if (!isCreator) isolate(options, { isPlain: options.persona === undefined }, texts);
    return { personas: options.repoOnly ? isolatedPersonas(catalog, options.persona) : catalog };
  }
  if (options.session === 'continue') {
    // The one claude would continue, in the folder the profile gave it, asked for by its id from here on.
    const id = continuedConversation(claudeConfigDir(), process.cwd(), false);
    if (id !== undefined) resumeById(options, id, options.passthrough);
    listed = claudeConfigDir();
  }
  const resumed = { id: options.resumeId, dir: listed };
  return { resumed, personas: keepRepoOnly(options, resumed, texts) ? isolatedPersonas(catalog, options.persona) : catalog };
}

/** Opens the session the menu of `rein` chose. */
async function openChosen(result: InteractiveResult, parsed: ActionOf<'interactive'>, catalog: PersonaCatalog, bin: string, texts: MenuTexts): Promise<void> {
  const { confirmed, contextNew, contextCopies, personaNew } = result;
  if (!confirmed) return;
  if (contextNew) refuseContextWrite('context new', process.env, true);
  if (personaNew) refuseContextWrite('persona new', process.env, true);
  requireClaude();
  if (contextNew) await finishPendingReview(complementNames(), texts);
  for (const target of contextNew ?? []) for (const line of prepareContextFile(process.cwd(), target, process.env, texts)) printErr(line);
  if (personaNew) for (const line of preparePersonaDir(personaNew, process.env, texts)) printErr(line);
  // The folder the menu listed the saved sessions from.
  const listed = claudeConfigDir();
  const profile = await soloProfile(parsed.profile ?? result.profile, result.options.passthrough, result.options.permission, texts);
  const options = { ...result.options, profile };
  const kept = keptRepoOnly(options, catalog, listed, Boolean(contextNew ?? personaNew), texts);
  const { resumed } = kept;
  const opencode = async (): Promise<boolean> => (await import('./team/opencode-here.js')).hasOpencodeMember(process.cwd());
  const personas = (await choseOwnSetup(options, resumed !== undefined, opencode)) ? catalog : kept.personas;
  const { repoOnly } = options;
  checkSoloProject(options.passthrough, texts, false, repoOnly);
  const target = { context: contextNew, copies: contextCopies, persona: personaNew };
  if (options.persona) await openSessionProject(process.cwd(), personas, recordedLang(options), { passthrough: options.passthrough, account: { profile: options.profile?.name }, guided: Boolean(contextNew ?? personaNew), repoOnly });
  if (repoOnly) await askRepositoryServers(process.cwd(), { env: process.env, ask: terminalAsk(), lang: recordedLang(options), drop: dropTypedInput });
  noteRepoOnly(options, resumed, texts);
  const guard = creatorGuard(target, personas, bin, texts, options.permission);
  const unguarded = guard ? undefined : soloSession(options.persona, options.lang, undefined, undefined, options.passthrough);
  await openGuided({ bin, catalog: personas, options, guard, unguarded, refreshPrompt: false, userFlags: options.passthrough }, (args, hooks) =>
    runOpened(bin, args, hooks, target, personas, texts, options.permission),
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
  await offerPlugin(process.env, language.given === undefined ? waitingTexts(process.cwd(), catalog, language.texts) : language.texts);
  const waiting = await openWaitingSetup(language, catalog, bin, parsed.profile);
  if (waiting !== 'go on') return;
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
  if (result.goBack) {
    await carryOutChoice(result.goBack, catalog, language.lang);
    return;
  }
  if (result.setup) {
    await openSetupSession(language, catalog, bin, parsed.profile);
    return;
  }
  if (result.read) {
    await readCommand(language);
    return;
  }
  await openChosen(result, parsed, catalog, bin, language.texts);
}
