import { LocalizedError, RefusedError, UsageError } from '../errors.js';
import { requireClaude } from '../claude-bin.js';
import { nearCommand } from '../near-command.js';
import { SOLO_PERSONA_ENV } from '../solo-notes.js';
import type { PersonaCatalog } from '../personas.js';
import { parseTeamArgs, type StartArgs, type TeamArgs } from './args.js';
import { intro, select } from '@clack/prompts';
import { openSessionProject } from '../interactive.js';
import { menuLanguage } from '../menu-language.js';
import { ask, BACK, wordKeyHints } from '../prompts.js';
import { MENU_TEXTS, textsFor, type MenuTexts } from '../menu-texts.js';
import { dropGitRepositoryEnv } from '../locations.js';
import { DEFAULT_LANG } from '../options.js';
import { isIgnored } from '../storage.js';
import { prepareOpencodeMember } from './add-opencode.js';
import { textsFor as opencodeTexts } from './opencode/texts.js';
import {
  attachMember,
  endLeftoverServers,
  findMember,
  finishRemovals,
  printList,
  printStatus,
  removeCommand,
  resolveActiveRun,
  type RunNaming,
  resolveResumable,
  resumeHint,
  stoppedLines,
  alreadyStoppedLines,
  isAlreadyStopped,
  runLabels,
  stopRun,
} from './commands.js';
import { randomTeamName, takenTeamNames } from './random-name.js';
import { AmbiguousRunError, refuseOlder, type TeamRun } from './registry.js';
import { defaultTeamSource, findTeam, RESERVED_TEAM_NAMES, saveTeam, teamFromPersonas, validateTeam, type TeamDef, type TeamSource } from './definition.js';
import { teamHelpText } from './help.js';
import { addsNewMember, describeAdd, type AddResult } from './add.js';
import { askNewMemberProfile, clackScreen } from '../profile-menu.js';
import { addMember, resumeTeam, RUN_ENV, runMemberSession, startTeam } from './launch.js';
import { runTeamMenu, type MenuResult } from './menu.js';
import { runLeadSession } from './lead-session.js';
import { attachLine, type MemberEvent } from './member.js';
import { realPorts } from './ports.js';
import { teamView } from '../mcp/view.js';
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
import { MAX_MAIL_TEXT } from '../shared/mail.js';
import { copyStart } from './workspace.js';
import { copyFolder, copyLines, deleteCopies, deleteLines } from './copy.js';
import { writeNote, type NoteRequest } from './notes.js';
import { HANDOFF } from '../notes.js';
import { tell } from './tell.js';
import { dropTypedInput } from '../context-review.js';
import { offerSetup, offerUpdate, type OfferDeps } from './context-offer.js';

/** The offers of a guided context session, with the real session behind them. */
const offerDeps = (catalog: PersonaCatalog, lang: string, profileOf: () => ProfileSession | undefined): OfferDeps => ({
  catalog,
  lang,
  session: (names) => guidedContextSession(names, catalog, lang, profileOf),
  drop: dropTypedInput,
});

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

/** The team a start asks for: a saved one, else one made of the personas named. */
function namedTeam(args: StartArgs): { def: TeamDef; name: string; projectFile?: string } {
  if (!args.team) return { def: teamFromPersonas(args.members ?? []), name: nameOfNewTeam(args) };
  const saved = findTeam(args.team);
  if (!saved) {
    const word = args.team;
    const command = nearCommand(word, [...RESERVED_TEAM_NAMES].filter((name) => !OF_REIN.has(name)));
    if (command) throw new LocalizedError(`No saved team "${word}".`, (t) => t.mistyped.team(word, command));
    throw new UsageError(`No saved team "${word}". See rein team list.`);
  }
  return { def: saved.def, name: saved.name, projectFile: saved.source === 'project' ? saved.path : undefined };
}

async function start(args: StartArgs, catalog: PersonaCatalog): Promise<void> {
  // Before a name is drawn and said. A saved team is looked for first: its name may be a typing mistake.
  if (!args.printCmd && !args.team) requireClaude();
  let { def, name, projectFile } = namedTeam(args);
  if (args.team && args.name) name = args.name;
  def = withOverrides(def, args);
  if (args.save) {
    // Never save a team that would not start; startTeam prints the warnings.
    validateTeam(def, new Set(catalog.keys()));
    const where = sourceAsked(args);
    const path = saveTeam(args.save, def, where);
    printErr(`rein: saved team ${args.save} to ${path}`);
    if (args.project && isIgnored(path)) printErr(MENU_TEXTS.en.storage.onlyHere);
    name = args.save;
  }
  if (!args.printCmd) {
    await openSessionProject(process.cwd(), catalog, def.lang ?? DEFAULT_LANG);
    const ended = await offerSetup(teamPersonas(def), offerDeps(catalog, def.lang ?? DEFAULT_LANG, startingProfile(name, args.profile, def.lang ?? DEFAULT_LANG)));
    if (ended) return endLike(ended);
  }
  startTeam(def, name, catalog, { printCmd: args.printCmd, projectFile, profile: args.profile });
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

/** How a command words a run name that matches no run, or several, in the menu's language. */
const naming = (command: string, stopped = false): RunNaming => ({ command, texts: menuLanguage().texts.runName, stopped });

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
    await openSessionProject(result.run.cwd, catalog, result.run.options.lang);
    if (result.context) {
      const ended = await offerUpdate(result.run, offerDeps(catalog, result.run.options.lang, resumingProfile(result.run)));
      if (ended) return endLike(ended);
    }
    resumeTeam(result.run, catalog, result.tier ? { change: { tier: result.tier } } : {});
  } else if (result.kind === 'start' && result.confirmed) {
    await openSessionProject(process.cwd(), catalog, result.def.lang ?? lang);
    const ended = await offerSetup(teamPersonas(result.def), offerDeps(catalog, result.def.lang ?? lang, startingProfile(result.name, result.profile, result.def.lang ?? lang)));
    if (ended) return endLike(ended);
    startTeam(result.def, result.name, catalog, { projectFile: result.projectFile, profile: result.profile });
  }
}

/** How long a stopped member on another program has to end its own server. */
const LEFTOVER_WAIT_MS = 10_000;

/** What is piped to `rein team tell` or `rein note`; reading stops soon after the most a message or a note holds. */
async function textFromInput(command: string, input: NodeJS.ReadStream = process.stdin): Promise<string> {
  if (input.isTTY) throw new UsageError(`There is no text: write it to a file and run ${command} < <file>.`);
  input.setEncoding('utf8');
  let text = '';
  for await (const chunk of input) {
    text += chunk as string;
    if (text.length > MAX_MAIL_TEXT) break;
  }
  return text;
}

/** The lines that say where a note with a subject came from and how to check it, right after its description. */
const NOTE_HEADER = /^(source|type|paths|check_file|check_text):(.*)$/;

/** `rein note [<subject>]`: writes a note of the project from standard input, as a session of a team or a single one. */
export async function runNote(argv: readonly string[]): Promise<void> {
  dropGitRepositoryEnv();
  const [subject, ...extra] = argv;
  // Never an argument, as for `rein team tell`: the description and the text come from a file.
  if (subject?.startsWith('-') || extra.length) throw new UsageError('Usage: rein note [<subject>] < <file>. The first line of the file is the description; an empty file deletes the note.');
  // Said before the text is read, so that nobody writes one for nothing.
  if (!process.env[RUN_ENV] && !process.env[SOLO_PERSONA_ENV]) {
    throw new RefusedError('rein note works in a session of a team, or in one rein started with a persona. This is neither, and nothing was written.');
  }
  const input = await textFromInput('rein note [<subject>]');
  // Reading stopped there: what is left would be cut off.
  if (input.length > MAX_MAIL_TEXT) throw new UsageError('That text is too long for a note. Nothing was written: make it shorter.');
  const [description = '', ...body] = input.replaceAll(/\r\n?/g, '\n').split('\n');
  const origin: Pick<NoteRequest, 'source' | 'type' | 'paths' | 'check_file' | 'check_text'> = {};
  // A session's own note and the handoff have no origin: such a line is text there.
  while (subject && subject !== HANDOFF) {
    const [, key, value = ''] = NOTE_HEADER.exec(body[0] ?? '') ?? [];
    if (!key) break;
    origin[key as keyof typeof origin] = value.trim();
    body.shift();
  }
  const text = body.join('\n').trim();
  // An empty file deletes the note; one with a first line alone is more likely a mistake than a wish to delete.
  if (!text && input.trim()) throw new UsageError('There is no text after the first line, which is the description. An empty file deletes the note.');
  printOut(writeNote({ description: description.trim(), text, ...(subject ? { subject } : {}), ...origin }));
}

/** What a member's session is told happened to it, if anything. */
function memberEvent(args: ArgsOf<'member'>): MemberEvent | undefined {
  if (args.refreshed) return { refreshed: true };
  return args.revived ? { removedAt: args.removedAt } : undefined;
}

type ArgsOf<K extends TeamArgs['kind']> = Extract<TeamArgs, { kind: K }>;

/** `rein team` with no command: the menu in a terminal, the help elsewhere. */
async function showMenu(args: ArgsOf<'menu'>, catalog: PersonaCatalog): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    printOut(teamHelpText());
    return;
  }
  const language = menuLanguage(args.lang);
  if (language.notice) printErr(`rein: ${language.notice}`);
  intro('rein team');
  await carryOutChoice(await runTeamMenu(catalog, process.cwd(), { language }), catalog, language.lang);
}

function showStatus(args: ArgsOf<'status'>): void {
  const id = args.run ?? (process.env[RUN_ENV] || undefined);
  let runs: TeamRun[];
  try {
    runs = [resolveActiveRun(id, true, process.cwd(), naming('rein team status'))];
  } catch (err) {
    if (!(err instanceof AmbiguousRunError)) throw err;
    runs = err.runs;
  }
  if (args.json) {
    const ports = realPorts();
    // Not printOut, which wraps to the terminal's width: a line broken inside a string is no longer JSON.
    console.log(JSON.stringify({ teams: runs.map((run) => teamView(run, ports)) }, null, 2));
    return;
  }
  runs.forEach((run, i) => {
    if (i) printOut('');
    printStatus(run);
  });
}

/** What `rein team add` did, before the line that says how to open the member. */
function sayAdded(run: TeamRun, { member, revived, removedAt, resumes }: AddResult): void {
  if (!revived) {
    printOut(`Added ${member.name} (${member.persona}) to team ${run.run}.`);
    const how = member.program === undefined ? `message it with SendMessage; it will introduce itself to ${run.lead.session}` : opencodeTexts(run.options.lang).added(run.lead.session, member.name);
    printOut(`  session: ${member.session}  (${how})`);
  } else {
    const since = removedAt ? ` (removed ${timeAgo(new Date(removedAt))})` : '';
    const how = resumes ? `resuming its conversation${since}` : 'as a new session (it had never saved a conversation)';
    printOut(`Brought back ${member.name} (${member.persona}) to team ${run.run}, ${how}.`);
    const next = resumes ? `it will tell ${run.lead.session} it is back` : `it will introduce itself to ${run.lead.session}`;
    printOut(`  session: ${member.session}  (${next})`);
  }
}

async function resumeCommand(args: ArgsOf<'resume'>, catalog: PersonaCatalog): Promise<void> {
  const run = await pickResumable(args.run);
  if (!args.printCmd) await openSessionProject(run.cwd, catalog, run.options.lang);
  if (args.context) {
    const ended = await offerUpdate(run, offerDeps(catalog, run.options.lang, resumingProfile(run)));
    if (ended) return endLike(ended);
  }
  resumeTeam(run, catalog, { printCmd: args.printCmd, change: { tier: args.tier, worktrees: args.worktrees } });
}

async function sweepCommand(args: ArgsOf<'sweep'>): Promise<void> {
  const run = await pickRun(args.run, 'rein team sweep', true);
  const members = args.members.map((name) => findMember(run, name).name);
  const entries = sweepRun(run.run, realPorts(), { members: members.length ? members : undefined });
  if (!entries.length) printOut(`Team ${run.run} has no worktrees to sweep.`);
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
  const prepared = opts.program ? await prepareOpencodeMember(run, args.target, { ...opts, program: opts.program }, catalog, realPorts()) : undefined;
  const added = addMember(run, args.target, { ...opts, ...prepared }, catalog);
  sayAdded(run, added);
  printOut(`  open it: ${attachLine(added.member, realPorts().host)}`);
}

async function copyCommand(args: ArgsOf<'copy'>): Promise<void> {
  const run = await pickRun(args.run, 'rein team copy', true);
  const own = process.env[RUN_ENV];
  if (args.delete && own && run.run !== own) throw new RefusedError(`A session of a team deletes the copies of its own team, ${own}. Nothing was deleted.`);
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
      printOut(teamHelpText());
      return;
    case 'menu':
      await showMenu(args, catalog);
      return;
    case 'start':
      await start(args, catalog);
      return;
    case 'list':
      printList(new Set(catalog.keys()));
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
      refreshMembers(run, args.members, { all: args.all, force: args.force }, catalog);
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
      await prune(args);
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
