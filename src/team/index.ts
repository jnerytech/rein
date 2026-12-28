import { LocalizedError } from '../errors.js';
import { requireClaude } from '../claude-bin.js';
import { nearCommand } from '../near-command.js';
import type { PersonaCatalog } from '../personas.js';
import { parseTeamArgs, type StartArgs, type TeamArgs } from './args.js';
import { languageFlag } from '../args.js';
import { intro, select } from '../clack.js';
import { openSessionProject } from '../session-project.js';
import { menuLanguage } from '../menu-language.js';
import { ask, BACK, wordKeyHints } from '../prompts.js';
import { textsFor, type MenuTexts } from '../menu-texts.js';
import { dropGitRepositoryEnv } from '../locations.js';
import { DEFAULT_LANG } from '../options.js';
import { isIgnored } from '../storage.js';
import { checkAutoStart } from './auto-check.js';
import { checkOpencodeRefresh, checkOpencodeResume, prepareOpencodeMember, prepareOpencodeRevival } from './add-opencode.js';
import { textsFor as opencodeTexts } from './opencode/texts.js';
import {
  attachMember,
  finishRemovals,
  naming,
  removeCommand,
  resolveActiveRun,
  resolveResumable,
  resumeHint,
  stoppedLines,
  alreadyStoppedLines,
  isAlreadyStopped,
  runLabels,
  stopRun,
} from './commands.js';
import { printList } from './status-view.js';
import { endLeftoverServers } from './leftovers.js';
import { randomTeamName, takenTeamNames } from './random-name.js';
import { AmbiguousRunError, findMember, refuseOlder, type TeamRun } from './registry.js';
import { defaultTeamSource, findTeam, RESERVED_TEAM_NAMES, saveTeam, teamFromPersonas, validateTeam, type TeamDef, type TeamSource } from './definition.js';
import { teamCommandHelp, teamHelpText } from './help.js';
import { addsNewMember, describeAdd, type AddResult } from './add.js';
import { askNewMemberProfile, clackScreen } from '../profile-menu.js';
import { addMember, resumeTeam, RUN_ENV, runMemberSession, startTeam } from './launch.js';
import { runTeamMenu, type MenuResult } from './menu.js';
import { runLeadSession } from './lead-session.js';
import type { MemberEvent } from './member.js';
import { attachCommands, openMember } from './open-command.js';
import { realPorts } from './ports.js';
import { requireNoQuestionsYet } from './start-checks.js';
import { prepareProgramStart } from './start-opencode.js';
import { showStatus } from './status-command.js';
import { prune } from './prune.js';
import { sweepRun } from './sweep.js';
import { printErr, printOut } from '../terminal.js';
import { refreshMembers } from './refresh.js';
import { setQuota, showQuota } from './quota.js';
import { setModelCalls, modelCallsLines } from './model-calls.js';
import { setTeam } from './set.js';
import { editTeam } from './edit.js';
import { timeAgo } from '../session-name.js';
import { endLike } from '../launch.js';
import { guidedContextSession } from '../context-session.js';
import type { ProfileSession } from '../profile-session.js';
import { guidedProfile, type ProfileFlags } from './profiles.js';
import { copyStart } from './workspace.js';
import { copyFolder, copyLines, deleteCopies, deleteLines } from './copy.js';
import { textFromInput } from './note-command.js';
import { tell } from './tell.js';
import { dropTypedInput } from '../context-review.js';
import { offerSetup, offerUpdate, type OfferDeps } from './context-offer.js';
import { refused, usage } from '../say.js';
import { allowRepoOnly, sayLeftOutServers, teamCatalog } from './repo-only.js';
import { askRepositoryServers } from '../repo-only.js';

/** The offers of a guided context session, with the real session behind them. */
const offerDeps = (catalog: PersonaCatalog, lang: string, profileOf: () => ProfileSession | undefined): OfferDeps => ({
  catalog,
  lang,
  session: (names) => guidedContextSession(names, catalog, lang, profileOf),
  drop: dropTypedInput,
});

/** A command of the user's asks about the repository's servers before anything starts (ADR 0028, section 4), by the team's folder. */
async function askAboutServers(repoOnly: boolean | undefined, cwd: string, lang: string | undefined): Promise<void> {
  if (!repoOnly) return;
  const { env, ask, managedMcp } = realPorts();
  await askRepositoryServers(cwd, { env, ask, lang, drop: dropTypedInput }, managedMcp);
}

/** The profile of the guided session of a team that starts: the one its lead will have. */
const startingProfile = (team: string, flags: ProfileFlags | undefined, lang: string) => (): ProfileSession | undefined => guidedProfile({ team, cwd: process.cwd(), flags: flags ?? {} }, realPorts(), textsFor(lang));

/** The profile of the guided session of a team that comes back: its lead's. */
const resumingProfile = (run: TeamRun) => (): ProfileSession | undefined => guidedProfile({ run }, realPorts(), textsFor(run.options.lang));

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
  if (args.repoOnly) next.repoOnly = true;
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
  const def = withOverrides(asked.def, args);
  catalog = teamCatalog(def, catalog);
  // A team that would not start stops here, before anything is saved or installed; startTeam prints the warnings.
  validateTeam(def, new Set(catalog.keys()), textsFor(def.lang ?? DEFAULT_LANG).problems);
  if (!args.printCmd) {
    requireNoQuestionsYet(def, process.cwd());
    checkAutoStart(def, { team: args.team ?? args.save ?? args.name ?? '', cwd: process.cwd(), profile: args.profile }, realPorts());
    allowRepoOnly(def, { team: args.team ?? '', file: projectFile, typed: args.repoOnly }, process.cwd(), realPorts());
  }
  // Before the team is saved, or anything of it is made: a no leaves nothing behind.
  const programs = args.printCmd ? undefined : await prepareProgramStart(def, { team: args.team ?? '', cwd: process.cwd(), projectFile }, realPorts());
  let name = asked.name === undefined ? nameOfNewTeam(args) : (args.name ?? asked.name);
  if (args.save) {
    const where = sourceAsked(args);
    const path = saveTeam(args.save, def, where);
    const texts = textsFor(def.lang ?? DEFAULT_LANG);
    printErr(`rein: ${texts.teamStart.saved(args.save, path)}`);
    if (args.project && isIgnored(path)) printErr(texts.storage.onlyHere);
    name = args.save;
  }
  if (!args.printCmd) {
    await openSessionProject(process.cwd(), catalog, def.lang ?? DEFAULT_LANG, { repoOnly: def.repoOnly });
    await askAboutServers(def.repoOnly, process.cwd(), def.lang);
    const ended = await offerSetup(teamPersonas(def), { ...offerDeps(catalog, def.lang ?? DEFAULT_LANG, startingProfile(name, args.profile, def.lang ?? DEFAULT_LANG)), repoOnly: def.repoOnly });
    if (ended) return endLike(ended);
  }
  startTeam(def, name, catalog, { printCmd: args.printCmd, projectFile, profile: args.profile, programs });
}

/** `rein team stop`. */
async function stop(id: string | undefined): Promise<void> {
  const run = await pickRun(id, 'rein team stop');
  // Twice: a server nobody keeps goes before its worktree is looked at, and a stopped keeper is given time to end its own.
  await endLeftoverServers(run, run.members);
  if (isAlreadyStopped(run)) {
    for (const line of alreadyStoppedLines(run)) printOut(line);
    return;
  }
  const stopped = stopRun(run);
  await endLeftoverServers(run, run.members, undefined, { waitMs: LEFTOVER_WAIT_MS });
  for (const line of stoppedLines(run, stopped)) printOut(line);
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

/**
 * What the team menu chose, done: the offers of a guided context session first (ADR 0015, sections 3 and 5), then the
 * resume or the start. The menu of `rein team` and the one of `rein` both end here, so they cannot differ.
 */
export async function carryOutChoice(result: MenuResult, catalog: PersonaCatalog, lang: string): Promise<void> {
  // As in `runTeam`: the menu of `rein` starts teams through here too.
  dropGitRepositoryEnv();
  if (result.kind === 'resume') {
    await openSessionProject(result.run.cwd, catalog, result.run.options.lang, { repoOnly: result.run.options.repoOnly });
    await askAboutServers(result.run.options.repoOnly, result.run.cwd, result.run.options.lang);
    if (result.context) {
      const ended = await offerUpdate(result.run, offerDeps(catalog, result.run.options.lang, resumingProfile(result.run)));
      if (ended) return endLike(ended);
    }
    const programs = await checkOpencodeResume(result.run, catalog, realPorts());
    resumeTeam(result.run, catalog, { programs, ...(result.tier ? { change: { tier: result.tier } } : {}) });
  } else if (result.kind === 'start' && result.confirmed) {
    catalog = teamCatalog(result.def, catalog);
    requireNoQuestionsYet(result.def, process.cwd());
    checkAutoStart(result.def, { team: result.name, cwd: process.cwd(), profile: result.profile }, realPorts());
    allowRepoOnly(result.def, { team: result.name, file: result.projectFile, typed: result.repoOnlyChosen }, process.cwd(), realPorts());
    const programs = await prepareProgramStart(result.def, { team: result.name, cwd: process.cwd(), projectFile: result.projectFile }, realPorts());
    await openSessionProject(process.cwd(), catalog, result.def.lang ?? lang, { repoOnly: result.def.repoOnly });
    await askAboutServers(result.def.repoOnly, process.cwd(), result.def.lang ?? lang);
    const ended = await offerSetup(teamPersonas(result.def), { ...offerDeps(catalog, result.def.lang ?? lang, startingProfile(result.name, result.profile, result.def.lang ?? lang)), repoOnly: result.def.repoOnly });
    if (ended) return endLike(ended);
    startTeam(result.def, result.name, catalog, { projectFile: result.projectFile, profile: result.profile, programs });
  }
}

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

/** What `rein team add` did, before the line that says how to open the member. */
function sayAdded(run: TeamRun, { member, revived, removedAt, resumes }: AddResult): void {
  const texts = textsFor(run.options.lang);
  const t = texts.addMember;
  if (!revived) {
    printOut(t.added(member.name, member.persona, run.run));
    const how = member.program === undefined ? t.messageIt(run.lead.session) : opencodeTexts(run.options.lang).added(run.lead.session, member.name);
    printOut(t.session(member.session, how));
  } else {
    const since = removedAt ? t.removedAgo(timeAgo(new Date(removedAt), new Date(), texts.ago)) : '';
    printOut(t.broughtBack(member.name, member.persona, run.run, resumes ? t.resuming(since) : t.asNew));
    // Nothing is sent to one on another program that has its conversation: it waits.
    let next = resumes ? t.saysBack(run.lead.session) : t.introduces(run.lead.session);
    if (resumes && member.program !== undefined) next = t.waits;
    printOut(t.session(member.session, next));
  }
}

async function resumeCommand(args: ArgsOf<'resume'>, catalog: PersonaCatalog): Promise<void> {
  const run = await pickResumable(args.run);
  if (!args.printCmd) {
    await openSessionProject(run.cwd, catalog, run.options.lang, { repoOnly: run.options.repoOnly });
    await askAboutServers(run.options.repoOnly, run.cwd, run.options.lang);
  }
  if (args.context) {
    const ended = await offerUpdate(run, offerDeps(catalog, run.options.lang, resumingProfile(run)));
    if (ended) return endLike(ended);
  }
  const programs = await checkOpencodeResume(run, catalog, realPorts(), { printCmd: args.printCmd });
  resumeTeam(run, catalog, { printCmd: args.printCmd, programs, change: { tier: args.tier, worktrees: args.worktrees } });
}

async function sweepCommand(args: ArgsOf<'sweep'>): Promise<void> {
  const run = await pickRun(args.run, 'rein team sweep', true);
  const members = args.members.map((name) => findMember(run, name).name);
  const entries = sweepRun(run.run, realPorts(), { members: members.length ? members : undefined });
  if (!entries.length) printOut(textsFor(run.options.lang).sweep.nothing(run.run));
}

async function addCommand(args: ArgsOf<'add'>, catalog: PersonaCatalog): Promise<void> {
  const run = await pickRun(args.run, `rein team add ${args.target}`);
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
  await askAboutServers(run.options.repoOnly, run.cwd, run.options.lang);
  const prepared = opts.program
    ? await prepareOpencodeMember(run, args.target, { ...opts, program: opts.program }, catalog, realPorts())
    : await prepareOpencodeRevival(run, args.target, opts, catalog, realPorts());
  const added = addMember(run, args.target, { ...opts, ...prepared }, catalog);
  sayAdded(run, added);
  sayLeftOutServers(run, added.member, realPorts());
  const opened = openMember(added.member, attachCommands(run, realPorts()), realPorts(), run.options.lang);
  if (opened !== undefined) printOut(textsFor(run.options.lang).addMember.openIt(opened));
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
  if (args.limit === undefined) for (const line of modelCallsLines(run, ports)) printOut(line);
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
      await stop(args.run);
      return;
    case 'resume':
      await resumeCommand(args, catalog);
      return;
    case 'refresh': {
      const run = await pickRun(args.run, 'rein team refresh');
      await askAboutServers(run.options.repoOnly, run.cwd, run.options.lang);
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
      process.exitCode = attachMember(await pickRun(args.run, `rein team attach ${args.member}`), args.member);
      return;
    case 'add':
      await addCommand(args, catalog);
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
