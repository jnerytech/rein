import { LocalizedError, MenuCancelled } from '../errors.js';
import { menuLanguage, recordedTexts, toldLang, definedLang, recordedLang } from '../menu-language.js';
import { requireClaude } from '../claude-bin.js';
import { nearCommand } from '../near-command.js';
import type { PersonaCatalog } from '../personas.js';
import { parseTeamArgs, type StartArgs, type TeamArgs } from './args.js';
import { languageFlag } from '../args.js';
import { intro, select } from '../clack.js';
import { openSessionProject } from '../session-project.js';
import { ask, BACK, wordKeyHints } from '../prompts.js';
import { textsFor, type MenuTexts } from '../menu-texts.js';
import { dropGitRepositoryEnv } from '../locations.js';
import { DEFAULT_LANG } from '../options.js';
import { isIgnored } from '../storage.js';
import { checkAutoStart } from './auto-check.js';
import { checkOpencodeRefresh, checkOpencodeResume, prepareOpencodeMember, prepareOpencodeRevival } from './add-opencode.js';
import {
  attachMember,
  finishRemovals,
  naming,
  removeCommand,
  resolveActiveRun,
  resolveResumable,
  resumeHint,
  alreadyStopped,
  isAlreadyStopped,
  runLabels,
  stopSessions,
} from './commands.js';
import { printList } from './status-view.js';
import { isLeadInTmux } from './run-state.js';
import { endLeftoverServers } from './leftovers.js';
import { randomTeamName, takenTeamNames } from './random-name.js';
import type { RunProfile } from '../shared/run-record.js';
import { folderEnv } from './account.js';
import { AmbiguousRunError, findMember, refuseOlder, type TeamRun } from './registry.js';
import { defaultTeamSource, findTeam, RESERVED_TEAM_NAMES, saveTeam, teamFromPersonas, validateTeam, type TeamDef, type TeamSource } from './definition.js';
import { teamCommandHelp, teamHelpText } from './help.js';
import { addsNewMember, describeAdd } from './add.js';
import { addedMessage } from './start-view.js';
import { askNewMemberProfile, clackScreen } from '../profile-menu.js';
import { addMember, resumeTeam, RUN_ENV, runMemberSession, startTeam } from './launch.js';
import { runTeamMenu, type MenuResult } from './menu.js';
import { runLeadSession } from './lead-session.js';
import type { MemberEvent } from './member.js';
import { provideRestart, realPorts } from './ports.js';
import { askInClaude } from './first-answers.js';
import { requireNoQuestionsYet } from './start-checks.js';
import { prepareProgramStart } from './start-opencode.js';
import { showStatus } from './status-command.js';
import { prune } from './prune.js';
import { sweepShown } from './sweep-view.js';
import { printErr, printOut } from '../terminal.js';
import { refreshMembers } from './refresh.js';
import { setQuota, showQuota } from './quota.js';
import { setModelCalls, showModelCalls } from './model-calls.js';
import { setTeam } from './set.js';
import { editTeam } from './edit.js';
import { endLike } from '../launch.js';
import { guidedContextSession } from '../context-session.js';
import type { ProfileSession } from '../profile-session.js';
import { guidedProfile, type ProfileFlags } from './profiles.js';
import { copyStart } from './workspace.js';
import { copyFolder, copyLines, deleteCopies, deleteLines } from './copy.js';
import { textFromInput } from './note-command.js';
import { tell } from './tell.js';
import { atTerminal, dropTypedInput } from '../typed-input.js';
import { offerSetup, offerUpdate, type OfferDeps } from './context-offer.js';
import { refused, usage } from '../say.js';
import { offerPlan, projectCatalog } from '../setup/offer.js';
import { sayHooksOff } from './hooks-check.js';
import { isolatedDef, sayLeftOutServers, teamCatalog } from './repo-only.js';
import { decideAtResume, type IsolationAtResume } from './resume-isolation.js';
import { askRepositoryServers } from '../repo-only.js';
import { restartLead, restartWaits } from './restart.js';

/** The offers of a guided context session, with the real session behind them. */
const offerDeps = (catalog: PersonaCatalog, lang: string, profileOf: () => ProfileSession | undefined, chosen: boolean): OfferDeps => ({
  catalog,
  lang,
  said: recordedLang(chosen ? { lang, langChosen: true } : { lang }),
  session: (names) => guidedContextSession(names, catalog, lang, profileOf, chosen),
  drop: dropTypedInput,
});

/** A command of the user's asks about the repository's servers before anything starts (ADR 0028, section 4), by the team's folder. */
async function askAboutServers(repoOnly: boolean | undefined, cwd: string, lang: string | undefined): Promise<void> {
  if (!repoOnly) return;
  const { env, ask, managedMcp } = realPorts();
  await askRepositoryServers(cwd, { env, ask, lang, drop: dropTypedInput }, managedMcp);
}

/**
 * The first-start screen of an isolated team (ADR 0036, section 5), in its folder. True when the person chose their own setup for this
 * start, which a resume does not offer. `onOpencode`: whether this team has a member on it, asked only when the screen shows.
 * `recorded`: the Claude Code folder of a team that comes back, which its members read whatever this terminal's is.
 */
async function choseOwnSetup(repoOnly: boolean | undefined, cwd: string, lang: string | undefined, onOpencode: () => boolean, resume: boolean, recorded?: RunProfile): Promise<boolean> {
  if (!repoOnly) return false;
  const { firstStart } = await import('../bring-screen.js');
  const opencode = async (): Promise<boolean> => onOpencode() || (await import('./opencode-here.js')).hasOpencodeMember(cwd);
  const env = recorded ? folderEnv(process.env, recorded) : process.env;
  return (await firstStart({ cwd, env, texts: textsFor(lang ?? DEFAULT_LANG), resume, opencode })) === 'own';
}

/** What starts after the screen: the team as asked, or, with the person's own setup, not isolated and with all their personas. */
async function afterFirstStart(def: TeamDef, lang: string | undefined, catalog: PersonaCatalog, all: PersonaCatalog): Promise<{ def: TeamDef; catalog: PersonaCatalog }> {
  const own = await choseOwnSetup(def.repoOnly, process.cwd(), lang, () => def.members.some((member) => member.program === 'opencode'), false);
  return own ? { def: { ...def, repoOnly: false }, catalog: all } : { def, catalog };
}

/** The profile of the guided session of a team that starts: the one its lead will have. */
const startingProfile = (team: string, flags: ProfileFlags | undefined, lang: string) => (): ProfileSession | undefined => guidedProfile({ team, cwd: process.cwd(), flags: flags ?? {} }, realPorts(), textsFor(lang));

/** The profile of the guided session of a team that comes back: its lead's. */
const resumingProfile = (run: TeamRun) => (): ProfileSession | undefined => guidedProfile({ run }, realPorts(), recordedTexts(run.options));

/** The personas a team of `def` has: the lead's and each member's. */
const teamPersonas = (def: TeamDef): string[] => ['lead', ...def.members.map((m) => m.persona)];

/** The same for what a dynamic team recruits with. */
function withRecruitOverrides(recorded: TeamDef['dynamic'], args: StartArgs): NonNullable<TeamDef['dynamic']> {
  const dynamic = { ...recorded };
  if (args.max !== undefined) dynamic.max = args.max;
  if (args.allow) dynamic.allow = args.allow;
  if (args.recruitModel) dynamic.model = args.recruitModel;
  if (args.recruitEffort) dynamic.effort = args.recruitEffort;
  if (args.recruitAutocompact) dynamic.autocompact = args.recruitAutocompact;
  return dynamic;
}

/** Applies command-line overrides to a team definition. */
function withOverrides(def: TeamDef, args: StartArgs): TeamDef {
  const next: TeamDef = { ...def, members: def.members.map((m) => ({ ...m })) };
  if (args.lang) next.lang = args.lang;
  if (args.model) next.model = args.model;
  if (args.effort) next.effort = args.effort;
  if (args.tier) next.tier = args.tier;
  if (args.autocompact) next.autocompact = args.autocompact;
  if (args.permission) next.permission = args.permission;
  if (args.noWorktrees) next.worktrees = false;
  if (args.quota) next.quota = args.quota;
  if (args.modelCalls) next.modelCalls = args.modelCalls;
  if (args.dynamic) next.dynamic = withRecruitOverrides(next.dynamic, args);
  return next;
}

/** Where a saved team goes: the flag, else the project's default. */
function sourceAsked(args: { user?: boolean; project?: boolean }): TeamSource {
  if (args.user) return 'user';
  return args.project ? 'project' : defaultTeamSource();
}

/** The name of a team made of personas with no --name: a random one, said here. One being saved goes by the name it is saved as. */
function nameOfNewTeam({ name, save, lang }: StartArgs): string {
  if (name !== undefined) return name;
  if (save !== undefined) return save;
  const drawn = randomTeamName(takenTeamNames(process.cwd()));
  printErr(menuLanguage(lang).texts.team.namedAtRandom(drawn));
  return drawn;
}

/** The subcommands rein gives itself, which nobody types. */
const OF_REIN = new Set(['member', 'lead-session']);

/** The team a start asks for: a saved one, else one made of the personas named, which has no name yet. */
function namedTeam(args: StartArgs): { def: TeamDef; name?: string; projectFile?: string } {
  if (!args.team) return { def: teamFromPersonas(args.members ?? []) };
  const saved = findTeam(args.team);
  if (!saved) {
    const word = args.team;
    const command = nearCommand(word, [...RESERVED_TEAM_NAMES].filter((name) => !OF_REIN.has(name)));
    if (command) throw new LocalizedError(`No saved team "${word}".`, (t) => t.mistyped.team(word, command));
    throw usage((t) => t.commandErrors.noSavedTeam(word));
  }
  return { def: saved.def, name: saved.name, projectFile: saved.source === 'project' ? saved.path : undefined };
}

async function start(args: StartArgs, catalog: PersonaCatalog): Promise<void> {
  // Before a name is drawn and said. A saved team is looked for first: its name may be a typing mistake.
  if (!args.printCmd && !args.team) requireClaude();
  const asked = namedTeam(args);
  const { projectFile } = asked;
  const def = isolatedDef(withOverrides(asked.def, args), args.withMySetup, process.cwd(), realPorts());
  const all = catalog;
  catalog = teamCatalog(def, catalog, projectFile);
  // A team that would not start stops here, before anything is saved or installed; startTeam prints the warnings.
  validateTeam(def, new Set(catalog.keys()), textsFor(definedLang(def)).problems);
  // What starts now; what is saved keeps what was asked for.
  let starting = def;
  if (!args.printCmd) {
    const ended = await askInClaude(def, process.cwd(), menuLanguage(args.lang ?? def.lang).lang);
    if (ended) return endLike(ended);
    requireNoQuestionsYet(def, process.cwd());
    checkAutoStart(def, { team: args.team ?? args.save ?? args.name ?? '', cwd: process.cwd(), profile: args.profile }, realPorts());
    ({ def: starting, catalog } = await afterFirstStart(def, definedLang(def), catalog, all));
  }
  // Before the team is saved, or anything of it is made: a no leaves nothing behind.
  const programs = args.printCmd ? undefined : await prepareProgramStart(starting, { team: args.team ?? '', cwd: process.cwd(), projectFile }, realPorts());
  let name = asked.name === undefined ? nameOfNewTeam(args) : (args.name ?? asked.name);
  if (args.save) {
    const where = sourceAsked(args);
    const path = saveTeam(args.save, def, where);
    const texts = textsFor(definedLang(def));
    printErr(`rein: ${texts.teamStart.saved(args.save, path)}`);
    if (args.project && isIgnored(path)) printErr(texts.storage.onlyHere);
    name = args.save;
  }
  if (!args.printCmd) {
    await openSessionProject(process.cwd(), catalog, definedLang(def), { repoOnly: starting.repoOnly });
    await askAboutServers(starting.repoOnly, process.cwd(), definedLang(def));
    const ended = await offerSetup(teamPersonas(def), offerDeps(catalog, def.lang ?? DEFAULT_LANG, startingProfile(name, args.profile, definedLang(def)), def.lang !== undefined));
    if (ended) return endLike(ended);
  }
  startTeam(starting, name, catalog, { printCmd: args.printCmd, projectFile, profile: args.profile, programs });
}

/** `rein team stop`, and what a setup runs after the person's yes to stop a team (ADR 0033, section 9). */
export async function stopTeam(id: string | undefined): Promise<void> {
  const run = await pickRun(id, 'rein team stop');
  // Twice: a server nobody keeps goes before its worktree is looked at, and a stopped keeper is given time to end its own.
  await endLeftoverServers(run, run.members);
  if (isAlreadyStopped(run)) {
    realPorts().out.show(alreadyStopped(run));
    return;
  }
  const { elsewhere } = stopSessions(run);
  await endLeftoverServers(run, run.members, undefined, { waitMs: LEFTOVER_WAIT_MS });
  // A script learns so that some of it goes on.
  if (elsewhere.length > 0) process.exitCode = 1;
}

/** Asks which of several teams a subcommand means, in the menu's language. */
async function askWhichRun(runs: TeamRun[], hint: (run: TeamRun, texts: MenuTexts) => string): Promise<TeamRun> {
  const { texts } = menuLanguage();
  wordKeyHints(texts);
  const names = runLabels(runs, texts);
  const chosen = await ask(
    select<string>({
      message: texts.launch.whichTeam,
      options: runs.map((r, i) => ({ value: r.run, label: names[i]!, hint: hint(r, texts) })),
    }),
    texts,
  );
  return runs.find((r) => r.run === chosen)!;
}

/** `chooseRun`, refused for a team of an older rein: only the listings and prune take one (ADR 0008). */
async function pickRun(id: string | undefined, command: string, stopped = false): Promise<TeamRun> {
  const run = await chooseRun(id, command, stopped);
  refuseOlder(run);
  return run;
}

/**
 * The team a subcommand acts on: `--run`, else the team of the session it runs in, else the one
 * running in this folder. With several, asks in a terminal and fails elsewhere.
 */
async function chooseRun(id: string | undefined, command: string, stopped: boolean): Promise<TeamRun> {
  try {
    return resolveActiveRun(id || process.env[RUN_ENV] || undefined, false, process.cwd(), naming(command, stopped));
  } catch (err) {
    if (!(err instanceof AmbiguousRunError) || !process.stdin.isTTY || !process.stdout.isTTY) throw err;
    return askWhichRun(err.runs, (r) => r.members.map((m) => m.name).join(', '));
  }
}

/** `chooseResumable`, refused as in `pickRun`, before the project is opened or a question asked. */
async function pickResumable(id: string | undefined): Promise<TeamRun> {
  const run = await chooseResumable(id);
  refuseOlder(run);
  return run;
}

/** The team `rein team resume` brings back; with several candidates, asks in a terminal. */
async function chooseResumable(id: string | undefined): Promise<TeamRun> {
  try {
    return resolveResumable(id, process.env[RUN_ENV] || undefined, process.cwd(), naming('rein team resume'));
  } catch (err) {
    if (!(err instanceof AmbiguousRunError) || !process.stdin.isTTY || !process.stdout.isTTY) throw err;
    return askWhichRun(err.runs, (r, texts) => resumeHint(r, undefined, undefined, texts));
  }
}

/** "Go back to team X" of a lead that is up: this terminal goes to it, or is told where it is. */
function goBack(run: TeamRun): void {
  const ports = realPorts();
  if (isLeadInTmux(run, ports)) process.exitCode = attachMember(run, run.lead.session, ports);
  else ports.out.show(recordedTexts(run.options).leadTmux.inTerminalShown(run.run));
}

/**
 * What the team menu chose, done: the offers of a guided context session first (ADR 0015, sections 3 and 5), then the
 * resume or the start. The menu of `rein team` and the one of `rein` both end here, so they cannot differ.
 */
export async function carryOutChoice(result: MenuResult, catalog: PersonaCatalog, lang: string): Promise<void> {
  // As in `runTeam`: the menu of `rein` starts teams through here too.
  dropGitRepositoryEnv();
  if (result.kind === 'goBack') {
    goBack(result.run);
  } else if (result.kind === 'resume') {
    const isolation = decideAtResume(result.run, false, catalog, realPorts());
    const { run } = isolation;
    await choseOwnSetup(run.options.repoOnly, run.cwd, recordedLang(run.options), () => run.members.some((member) => member.program !== undefined), true, run.options.profile);
    await openSessionProject(run.cwd, catalog, recordedLang(run.options), { repoOnly: run.options.repoOnly });
    await askAboutServers(run.options.repoOnly, run.cwd, recordedLang(run.options));
    if (result.context) {
      const ended = await offerUpdate(run, offerDeps(catalog, run.options.lang, resumingProfile(run), run.options.langChosen === true));
      if (ended) return endLike(ended);
    }
    const programs = await checkOpencodeResume(run, catalog, realPorts());
    await dropKeysBeforeNotice(isolation);
    resumeTeam(run, catalog, { programs, isolation, ...(result.tier ? { change: { tier: result.tier } } : {}) });
  } else if (result.kind === 'start' && result.confirmed) {
    const all = catalog;
    const asked = isolatedDef(result.def, undefined, process.cwd(), realPorts());
    catalog = teamCatalog(asked, catalog, result.projectFile);
    const left = await askInClaude(asked, process.cwd(), asked.lang ?? lang);
    if (left) return endLike(left);
    requireNoQuestionsYet(asked, process.cwd());
    checkAutoStart(asked, { team: result.name, cwd: process.cwd(), profile: result.profile }, realPorts());
    const after = await afterFirstStart(asked, definedLang(asked, lang), catalog, all);
    const { def } = after;
    catalog = after.catalog;
    const programs = await prepareProgramStart(def, { team: result.name, cwd: process.cwd(), projectFile: result.projectFile }, realPorts());
    await openSessionProject(process.cwd(), catalog, definedLang(asked, lang), { repoOnly: def.repoOnly });
    await askAboutServers(def.repoOnly, process.cwd(), definedLang(asked, lang));
    const ended = await offerSetup(teamPersonas(asked), offerDeps(catalog, asked.lang ?? lang, startingProfile(result.name, result.profile, definedLang(asked, lang)), asked.lang !== undefined));
    if (ended) return endLike(ended);
    startTeam(def, result.name, catalog, { lang, projectFile: result.projectFile, profile: result.profile, programs });
  }
}

// A lead a command opens can ask to be opened again, which starts sessions (ADR 0033, section 5).
provideRestart({ restart: restartLead, waits: restartWaits });

/** How long a stopped member on another program has to end its own server. */
const LEFTOVER_WAIT_MS = 10_000;

/** What a member's session is told happened to it, if anything. */
function memberEvent(args: ArgsOf<'member'>): MemberEvent | undefined {
  if (args.refreshed) return { refreshed: true };
  return args.revived ? { removedAt: args.removedAt } : undefined;
}

type ArgsOf<K extends TeamArgs['kind']> = Extract<TeamArgs, { kind: K }>;

/** `rein team` with no command: the menu in a terminal, the help elsewhere. */
async function showMenu(args: ArgsOf<'menu'>, catalog: PersonaCatalog): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    printOut(teamHelpText(true, menuLanguage(args.lang).texts));
    return;
  }
  const language = menuLanguage(args.lang);
  if (language.notice) printErr(`rein: ${language.notice}`);
  intro('rein team');
  await carryOutChoice(await runTeamMenu(catalog, process.cwd(), { language }), catalog, language.lang);
}

/** Before the notice of a conversion that waits for Enter: a key typed earlier would answer it. */
async function dropKeysBeforeNotice(isolation: IsolationAtResume): Promise<void> {
  if (isolation.converts && atTerminal()) await dropTypedInput();
}

async function resumeCommand(args: ArgsOf<'resume'>): Promise<void> {
  const recorded = await pickResumable(args.run);
  let catalog = projectCatalog(recorded.cwd);
  if (!args.printCmd) {
    const waiting = await offerPlan({ cwd: recorded.cwd, catalog, texts: recordedTexts(recorded.options), keepTexts: toldLang(recorded.options), starts: false });
    if (waiting.kind === 'cancel') throw new MenuCancelled();
    if (waiting.kind === 'stopped') return endLike({ code: 1 });
    // The plan may have written a persona.
    if (waiting.kind === 'applied') catalog = projectCatalog(recorded.cwd);
  }
  const isolation = decideAtResume(recorded, args.withMySetup === true, catalog, realPorts());
  const { run } = isolation;
  if (!args.printCmd) {
    await choseOwnSetup(run.options.repoOnly, run.cwd, recordedLang(run.options), () => run.members.some((member) => member.program !== undefined), true, run.options.profile);
    await openSessionProject(run.cwd, catalog, recordedLang(run.options), { repoOnly: run.options.repoOnly });
    await askAboutServers(run.options.repoOnly, run.cwd, recordedLang(run.options));
  }
  if (args.context) {
    const ended = await offerUpdate(run, offerDeps(catalog, run.options.lang, resumingProfile(run), run.options.langChosen === true));
    if (ended) return endLike(ended);
  }
  const programs = await checkOpencodeResume(run, catalog, realPorts(), { printCmd: args.printCmd });
  if (!args.printCmd) await dropKeysBeforeNotice(isolation);
  resumeTeam(run, catalog, { isolation, printCmd: args.printCmd, programs, change: { tier: args.tier, worktrees: args.worktrees } });
}

/** `rein team attach`: with no name, the lead. */
async function attachCommand(args: ArgsOf<'attach'>): Promise<void> {
  const run = await pickRun(args.run, ['rein team attach', args.member].filter(Boolean).join(' '));
  process.exitCode = attachMember(run, args.member ?? run.lead.session, realPorts(), Boolean(process.stdin.isTTY && process.stdout.isTTY));
}

async function sweepCommand(args: ArgsOf<'sweep'>): Promise<void> {
  const run = await pickRun(args.run, 'rein team sweep', true);
  const members = args.members.map((name) => findMember(run, name).name);
  sweepShown(run, members.length ? members : undefined, realPorts());
}

async function addCommand(args: ArgsOf<'add'>): Promise<void> {
  const run = await pickRun(args.run, `rein team add ${args.target}`);
  const catalog = projectCatalog(run.cwd);
  const opts = { fresh: args.fresh, name: args.name, autocompact: args.autocompact, profile: args.profile, program: args.program };
  // In a terminal, a new member of a team with a profile is asked which profile it uses, starting on the team's (ADR 0018, item 11).
  if (!args.printCmd && !opts.program && opts.profile === undefined && process.stdin.isTTY && process.stdout.isTTY && addsNewMember(run, args.target, opts, catalog, realPorts())) {
    const texts = menuLanguage().texts;
    const picked = await askNewMemberProfile({ cwd: process.cwd(), env: process.env, texts, screen: clackScreen(texts) }, run.options.gateway, args.target);
    if (picked === BACK) return;
    if (picked !== undefined) opts.profile = picked;
  }
  if (args.printCmd) {
    for (const line of describeAdd(run, args.target, opts, catalog)) printOut(line);
    return;
  }
  await askAboutServers(run.options.repoOnly, run.cwd, recordedLang(run.options));
  const prepared = opts.program
    ? await prepareOpencodeMember(run, args.target, { ...opts, program: opts.program }, catalog, realPorts())
    : await prepareOpencodeRevival(run, args.target, opts, catalog, realPorts());
  const added = addMember(run, args.target, { ...opts, ...prepared }, catalog);
  realPorts().out.show(addedMessage(run, added, realPorts()));
  sayLeftOutServers(run, added.member, realPorts());
  sayHooksOff(run, [added.member], realPorts());
}

async function copyCommand(args: ArgsOf<'copy'>): Promise<void> {
  const run = await pickRun(args.run, 'rein team copy', true);
  const own = process.env[RUN_ENV];
  if (args.delete && own && run.run !== own) throw refused((t) => t.commandErrors.deleteOwnCopies(own));
  const folder = copyStart(process.cwd(), realPorts());
  if (args.delete) {
    const done = deleteCopies(folder, run.run, args);
    for (const line of deleteLines(done, run.run)) printOut(line);
    if (done.found.length && !done.deleted.length) process.exitCode = 1;
    return;
  }
  const copies = copyFolder(folder, run.run, new Date());
  for (const line of copyLines(copies)) printOut(line);
  if (copies.some((copy) => copy.failed)) process.exitCode = 1;
}

async function callsCommand(args: ArgsOf<'calls'>): Promise<void> {
  const run = await pickRun(args.run, 'rein team calls');
  const ports = realPorts();
  if (args.limit === undefined) showModelCalls(run, ports);
  else setModelCalls(run, args.limit, ports);
}

/** Entry point for `rein team ...`. */
export async function runTeam(argv: string[], catalog: PersonaCatalog, lang?: string): Promise<void> {
  const args = parseTeamArgs(argv, process.env, lang);
  // Claude, and a tmux server rein starts, inherit this environment: with the GIT_DIR a git hook or `git rebase -x` leaves,
  // every member's git would work on that one repository, whatever its worktree.
  dropGitRepositoryEnv();
  if (args.kind !== 'help' && !(args.kind === 'resume' && args.printCmd)) finishRemovals();
  switch (args.kind) {
    case 'help':
      // `rein team --help --pt` names the language after the word.
      printOut(teamCommandHelp(args.command, menuLanguage(languageFlag(argv) ?? lang).texts));
      return;
    case 'menu':
      await showMenu(args, catalog);
      return;
    case 'start':
      await start(args, catalog);
      return;
    case 'list':
      printList(new Set(catalog.keys()), process.cwd(), realPorts(), menuLanguage(lang).texts);
      return;
    case 'status':
      showStatus(args);
      return;
    case 'stop':
      await stopTeam(args.run);
      return;
    case 'resume':
      await resumeCommand(args);
      return;
    case 'refresh': {
      const run = await pickRun(args.run, 'rein team refresh');
      await askAboutServers(run.options.repoOnly, run.cwd, recordedLang(run.options));
      // The team's project personas, wherever this was typed (ADR 0007).
      catalog = projectCatalog(run.cwd);
      const programs = await checkOpencodeRefresh(run, args.members, { all: args.all, force: args.force }, realPorts());
      refreshMembers(run, args.members, { all: args.all, force: args.force, programs }, catalog);
      return;
    }
    case 'edit':
      printOut(editTeam(args, catalog, menuLanguage(lang).texts));
      return;
    case 'quota': {
      const run = await pickRun(args.run, 'rein team quota');
      if (Object.keys(args.change).length === 0) showQuota(run, realPorts());
      else setQuota(run, args.change, realPorts());
      return;
    }
    case 'calls':
      await callsCommand(args);
      return;
    case 'set': {
      const run = await pickRun(args.run, 'rein team set');
      setTeam(run, args, catalog);
      return;
    }
    case 'remove': {
      const run = await pickRun(args.run, `rein team remove ${args.member}`);
      const member = findMember(run, args.member);
      await endLeftoverServers(run, [member]);
      removeCommand(run, args.member, args.discard);
      await endLeftoverServers(run, [member], undefined, { waitMs: LEFTOVER_WAIT_MS });
      return;
    }
    case 'sweep':
      await sweepCommand(args);
      return;
    case 'attach':
      await attachCommand(args);
      return;
    case 'add':
      await addCommand(args);
      return;
    case 'prune':
      await prune(args, { texts: menuLanguage(lang).texts });
      return;
    case 'tell': {
      const told = tell(args.to, await textFromInput('rein team tell <member|lead>'), realPorts());
      printOut(told.line);
      if (!told.isOnItsWay) process.exitCode = 1;
      return;
    }
    case 'copy':
      await copyCommand(args);
      return;
    case 'lead-session':
      runLeadSession(args.run, catalog, args);
      return;
    case 'member': {
      await runMemberSession(args.run, args.member, catalog, memberEvent(args), undefined, args.files);
      return;
    }
  }
}
