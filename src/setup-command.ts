/**
 * `rein setup` (ADR 0033): what a session runs to draft a setup, and, alone in a terminal, the person's yes to it with what
 * the yes starts. The menus of `rein` and `rein team` show a setup that waits through here too.
 */
import { logSettings } from './log-place.js';
import { randomUUID } from 'node:crypto';
import type { ActionOf } from './args.js';
import { requireClaude } from './claude-bin.js';
import { creatorModeFlags } from './context-new.js';
import { MenuCancelled } from './errors.js';
import { languageName } from './lang.js';
import { endLike, prepare, runSession } from './launch.js';
import { noteOwnPrompt } from './memory/history-record.js';
import { menuLanguage, type MenuLanguage, recordedLang } from './menu-language.js';
import { terminalAsk } from './ask-sync.js';
import { claudeConfigDir } from './claude-store.js';
import type { MenuTexts } from './menu-texts.js';
import { DEFAULT_LANG, type LaunchOptions } from './options.js';
import { dropTypedInput } from './typed-input.js';
import type { PersonaCatalog } from './personas.js';
import { soloHooks, type ProfileFlags } from './profile-session.js';
import { runSetup, SETUP_SESSION_ENV } from './setup/command.js';
import { canAnswer, offerPlan, projectCatalog } from './setup/offer.js';
import { MAX_PLAN_BYTES, type SetupPlan } from './setup/plan.js';
import { askRepositoryServers } from './repo-only.js';
import { checkSoloProject, isolate, launchCommand, noteRepoOnly, soloProfile } from './solo-command.js';
import { exportForHub, withSoloHub } from './solo-hub.js';
import { activeRuns } from './team/active-runs.js';
import { findTeam } from './team/definition.js';
import { carryOutChoice, stopTeam } from './team/index.js';
import { textFromInput } from './team/note-command.js';
import { setupSkillArgs } from './team/hub.js';
import { hasTmux } from './team/tmux.js';
import { printErr, showMessage } from './terminal.js';
import { version } from './version.js';

/** Starts what a plan that was applied asks for; false when it asks for nothing. */
async function startPlanned({ team, single, lang: planned }: SetupPlan, bin: string, profile: ProfileFlags | undefined): Promise<boolean> {
  const lang = planned ?? DEFAULT_LANG;
  // The plan may have written the maintainer.
  const catalog = projectCatalog(process.cwd());
  if (team) {
    const saved = findTeam(team.name);
    const projectFile = saved?.source === 'project' ? saved.path : undefined;
    await carryOutChoice({ kind: 'start', def: { ...team.def, repoOnly: undefined }, name: team.name, confirmed: true, projectFile, ...(profile ? { profile } : {}) }, catalog, lang);
    return true;
  }
  if (!single) return false;
  const { persona, permission, model, effort } = single;
  // A language in the plan is one chosen for the answers; a team's is in its definition.
  const chosen = planned === undefined ? {} : { langChosen: true as const };
  await launchCommand({ action: 'launch', printCmd: false, last: false, modeTyped: true, profile, options: { persona, lang, ...chosen, permission, model, effort, session: 'new', passthrough: [] } }, catalog, bin);
  return true;
}

/** Shows the setup that waits in this project, if one does. `go on`: the command does what it was asked for. */
export async function openWaitingSetup(language: MenuLanguage, catalog: PersonaCatalog, bin: string, profile?: ProfileFlags): Promise<'go on' | 'done'> {
  const reviewed = await offerPlan({ cwd: process.cwd(), catalog, texts: language.texts, keepTexts: language.given !== undefined, starts: true, stop: stopTeam });
  return (await finish(reviewed, bin, profile)) ? 'done' : 'go on';
}

/** Does what the answer asks for; false when the command that showed the setup goes on. */
async function finish(reviewed: Awaited<ReturnType<typeof offerPlan>>, bin: string, profile?: ProfileFlags): Promise<boolean> {
  if (reviewed.kind === 'cancel') throw new MenuCancelled();
  if (reviewed.kind === 'stopped') {
    process.exitCode = 1;
    return true;
  }
  return reviewed.kind === 'applied' && startPlanned(reviewed.plan, bin, profile);
}

/**
 * What the skill allows ends at the person's next message, so a change they type would have the next save ask. It keeps a
 * draft and no more. With `=`: apart, the flag would take the prompt too.
 */
const SAVES_DRAFT = '--allowedTools=Bash(rein setup save:*)';

/** The setup's session is as any of the project, with the person's guards (ADR 0036, section 6); not the plain one it would seem with no persona. */
async function isolateSetup(options: LaunchOptions, texts: MenuTexts): Promise<void> {
  isolate(options, { isPlain: false }, texts);
  // Each time: the session before may have changed the project's settings.
  checkSoloProject([], texts, false, options.repoOnly);
  if (options.repoOnly) await askRepositoryServers(process.cwd(), { env: process.env, ask: terminalAsk(), lang: recordedLang(options), drop: dropTypedInput });
  noteRepoOnly(options, options.session === 'resume' ? { id: options.resumeId!, dir: claudeConfigDir() } : undefined, texts);
}

/**
 * The setup with Claude, in this terminal (ADR 0033, section 1): a session with the skill running, and its draft shown as
 * soon as it ends. "Change it" opens the same conversation again.
 */
export async function openSetupSession(language: MenuLanguage, catalog: PersonaCatalog, bin: string, flags?: ProfileFlags): Promise<void> {
  requireClaude();
  const { texts, lang } = language;
  const id = randomUUID();
  const permission = 'default';
  // With no language chosen, the session answers in the one the person writes in.
  const first = language.given ? `/rein:setup Answer in ${languageName(lang)}.` : '/rein:setup';
  for (let isAgain = false; ; isAgain = true) {
    const profile = await soloProfile(flags, [], permission, texts);
    const prompt = isAgain ? 'The person read the plan in rein and wants to change it. Ask what to change, then draft and save it again.' : first;
    noteOwnPrompt(prompt, process.cwd());
    const options: LaunchOptions = { lang, permission, session: isAgain ? 'resume' : 'new', ...(isAgain ? { resumeId: id } : { sessionId: id }), profile, passthrough: [...setupSkillArgs(), ...creatorModeFlags(permission), SAVES_DRAFT, prompt] };
    await isolateSetup(options, texts);
    const args = prepare(catalog, withSoloHub(options), { solo: logSettings(process.cwd()), debugLog: { who: 'setup', session: id }, typed: [] });
    exportForHub(args, lang);
    const hooks = soloHooks(profile);
    const end = await runSession(bin, args, { ...hooks, env: { ...hooks.env, [SETUP_SESSION_ENV]: '1' } });
    if ('signal' in end || end.code !== 0) return endLike(end);
    const reviewed = await offerPlan({ cwd: process.cwd(), catalog, texts, keepTexts: language.given !== undefined, starts: true, stop: stopTeam, changes: true });
    if (reviewed.kind === 'change') continue;
    if (reviewed.kind === 'none') showMessage({ title: texts.setup.noDraft });
    await finish(reviewed, bin, flags);
    return;
  }
}

/** `rein setup`: a session's words print to it whole, with exit code 2 for a refusal; alone, in a terminal, it is the person's. */
export async function setupCommand(parsed: ActionOf<'setup'>, catalog: PersonaCatalog, bin: string): Promise<void> {
  const language = menuLanguage(parsed.lang);
  if (!parsed.argv.length && canAnswer()) {
    const reviewed = await offerPlan({ cwd: process.cwd(), catalog, texts: language.texts, keepTexts: language.given !== undefined, starts: true, stop: stopTeam });
    if (reviewed.kind === 'none') showMessage({ title: language.texts.setup.waits });
    await finish(reviewed, bin);
    return;
  }
  const done = await runSetup(
    parsed.argv,
    { cwd: process.cwd(), env: process.env, catalog },
    {
      version: version(),
      lang: language.lang,
      runningTeams: activeRuns,
      hasTmux,
      input: () => textFromInput('rein setup save', process.stdin, MAX_PLAN_BYTES),
      // Whole: a session reads it, and a line broken for a terminal is not the text of the file.
      out: (text) => process.stdout.write(text.endsWith('\n') ? text : `${text}\n`),
      err: printErr,
    },
  );
  if (!done) process.exitCode = 2;
}
