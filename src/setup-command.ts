/**
 * `rein setup` (ADR 0033): what a session runs to draft a setup, and, alone in a terminal, the person's yes to it with what
 * the yes starts. The menus of `rein` and `rein team` show a setup that waits through here too.
 */
import type { ActionOf } from './args.js';
import { MenuCancelled } from './errors.js';
import { menuLanguage, type MenuLanguage } from './menu-language.js';
import { DEFAULT_LANG } from './options.js';
import type { PersonaCatalog } from './personas.js';
import type { ProfileFlags } from './profile-session.js';
import { runSetup } from './setup/command.js';
import { canAnswer, offerPlan, projectCatalog } from './setup/offer.js';
import { MAX_PLAN_BYTES, type SetupPlan } from './setup/plan.js';
import { launchCommand } from './solo-command.js';
import { activeRuns } from './team/active-runs.js';
import { findTeam } from './team/definition.js';
import { carryOutChoice } from './team/index.js';
import { textFromInput } from './team/note-command.js';
import { hasTmux } from './team/tmux.js';
import { printErr, showMessage } from './terminal.js';
import { version } from './version.js';

/** Starts what a plan that was applied asks for; false when it asks for nothing. */
async function startPlanned({ team, single, lang = DEFAULT_LANG }: SetupPlan, bin: string, profile: ProfileFlags | undefined): Promise<boolean> {
  // The plan may have written the maintainer.
  const catalog = projectCatalog(process.cwd());
  if (team) {
    const saved = findTeam(team.name);
    const projectFile = saved?.source === 'project' ? saved.path : undefined;
    await carryOutChoice({ kind: 'start', def: team.def, name: team.name, confirmed: true, projectFile, ...(profile ? { profile } : {}) }, catalog, lang);
    return true;
  }
  if (!single) return false;
  const { persona, permission, model, effort } = single;
  await launchCommand({ action: 'launch', printCmd: false, last: false, modeTyped: true, profile, options: { persona, lang, permission, model, effort, session: 'new', passthrough: [] } }, catalog, bin);
  return true;
}

/** Shows the setup that waits in this project, if one does. `go on`: the command does what it was asked for. */
export async function openWaitingSetup(language: MenuLanguage, catalog: PersonaCatalog, bin: string, profile?: ProfileFlags): Promise<'go on' | 'done'> {
  const reviewed = await offerPlan({ cwd: process.cwd(), catalog, texts: language.texts, starts: true });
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

/** `rein setup`: a session's words print to it whole, with exit code 2 for a refusal; alone, in a terminal, it is the person's. */
export async function setupCommand(parsed: ActionOf<'setup'>, catalog: PersonaCatalog, bin: string): Promise<void> {
  const language = menuLanguage(parsed.lang);
  if (!parsed.argv.length && canAnswer()) {
    const reviewed = await offerPlan({ cwd: process.cwd(), catalog, texts: language.texts, starts: true });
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
