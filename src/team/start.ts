import { UsageError } from '../errors.js';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { findProjectRoot } from '../locations.js';
import { claudeBin } from '../launch.js';
import { saidIn } from '../say.js';
import { opensInTmux, printedSource } from './lead-open.js';
import { plain } from '../fs-util.js';
import { textsFor } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import type { PersonaCatalog } from '../personas.js';
import type { ProfileSession } from '../profile-session.js';
import { numberMembers, projectTeamNotice, validateTeam, type TeamDef } from './definition.js';
import { profileFilesOf, sessionOf, startProfiles, type ProfileFlags } from './profiles.js';
import { checkTeamAccount, describeTeamAccount } from './account.js';
import { describeAutoStart } from './auto-check.js';
import { stopExitedLead, viewOfMember } from './lead-place.js';
import { accountLabel } from '../shared/run-record.js';
import type { ResumeNote } from './member.js';
import { attachCommands, openMember } from './open-command.js';
import { realPorts, type TeamPorts } from './ports.js';
import { teamReview } from './review.js';
import { hasUncommittedWork } from '../memory/install.js';
import { comment } from '../terminal.js';
import { refuseHooksOff } from './hooks-check.js';
import { limitHint, meterSettings, nodeMissing, quotaNotes, rememberLimit } from './quota.js';
import { boardNote, BoardTakenError } from './project-board.js';
import { activeMembers, memberCwd, type TeamRun } from './registry.js';
import { requireCanStart } from './start-checks.js';
import { ClaimTakenError, leadExec, leadOpen, describePlan, programShows, runPlan, type Plan, type Step } from './plan.js';
import { catalogTuning, createRun } from './run-factory.js';
import { programMembers, settleProgramStart, type ProgramStart } from './start-opencode.js';
import { textsFor as opencodeTexts } from './opencode/texts.js';
import { catalogWorkspace, envIncludeToWrite, missingWorktrees, worktreeBase } from './workspace.js';
import { leadArgs, forwardedEnv, memberArgs, memberCommand, sessionResumeId, takesNewPrompt } from './session-args.js';
import { hubPluginArgs } from './hub.js';
import { sayRepoOnlyTeam, teamCatalog } from './repo-only.js';

export interface StartOptions {
  printCmd?: boolean;
  cwd?: string;
  /** The definition's file when it is a project team (`.rein/teams`), which the repository chose. */
  projectFile?: string;
  /** `--profile`, `--no-env` and `--profiles` (ADR 0018, item 8). */
  profile?: ProfileFlags;
  /** What the checks of its members on opencode settled (`prepareProgramStart`): without it, a team that has one does not start. */
  programs?: ProgramStart;
  /** Whether this command's input and output are a terminal; asked of them when not given. */
  interactive?: boolean;
}

/**
 * Says why a team that would have worktrees has none: every member then changes the files of the folder itself.
 * A folder with no `.git` at all has no worktrees to miss.
 */
function warnNoWorktrees(run: TeamRun, def: TeamDef, catalog: PersonaCatalog, ports: TeamPorts): void {
  const lang = run.options.lang;
  if (run.options.worktrees || def.worktrees === false) return;
  const workspaceOf = catalogWorkspace(catalog);
  if (!run.options.dynamic && !run.members.some((m) => workspaceOf(m.persona, lang) === 'worktree')) return;
  const base = worktreeBase(run.cwd, true, ports.git);
  if (!('reason' in base) || base.reason === 'off') return;
  if (base.reason === 'not-git' && !existsSync(join(findProjectRoot(run.cwd), '.git'))) return;
  const texts = textsFor(lang);
  const why = base.reason === 'not-git' ? texts.place.gitRefused(run.cwd) : texts.change.noWorktrees[base.reason](run.cwd);
  ports.out.warn(`rein: ${why} ${texts.place.shared(run.cwd)}`);
}

/** Says once that uncommitted work of the main checkout is not in the members' worktrees; rein's own files are none. */
function warnUncommitted(run: TeamRun, ports: TeamPorts): void {
  if (!missingWorktrees(run, run.members).length) return;
  if (hasUncommittedWork(run.cwd, ports.git, ports.env)) ports.out.warn(`rein: ${textsFor(run.options.lang).teamStart.uncommitted(run.cwd)}`);
}

/** `starting`: said before the members start, so each gets its command; else one with no session gets none. */
export function printMembers(run: TeamRun, ports: TeamPorts = realPorts(), starting = false): void {
  const members = activeMembers(run);
  const nameWidth = Math.max(...members.map((m) => m.name.length));
  const sessionWidth = Math.max(...members.map((m) => m.session.length));
  const { lang } = run.options;
  const { session } = textsFor(lang).launch;
  const command = attachCommands(run, ports);
  for (const m of members) {
    ports.out.info(`   ${m.name.padEnd(nameWidth)}   ${session} ${m.session.padEnd(sessionWidth)}   ${(starting ? command(m.name) : (openMember(m, command, ports, lang) ?? ''))}`.trimEnd());
  }
}

/**
 * What `rein team` does for `run` once its id is chosen: claim it, start each member, tell the
 * person, then turn this terminal into the lead, or open in it the lead that runs in tmux.
 */
export function planStart(run: TeamRun, catalog: PersonaCatalog, ports: TeamPorts = realPorts(), printCmd = false, inTmux = false): Plan {
  const bin = claudeBin(ports.env);
  const worktrees: Step[] = run.members.filter((m) => m.worktree).map((m) => ({ kind: 'create-worktree', run, member: m, mode: 'new' }));
  const sessions: Step[] = run.members.map((m) => ({
    kind: 'start-session',
    member: m,
    lang: run.options.lang,
    network: run.options.network,
    repoOnly: run.options.repoOnly,
    hostId: m.host.id,
    spec: { cwd: memberCwd(run, m), argv: memberCommand(run, m, ports.env), env: forwardedEnv(ports.env), view: viewOfMember(run.options.lang) },
    // Some other process took a session with this name since createRun checked.
    ifExists: (t) => t.teamErrors.notStarted(run.run),
    shows: () => (m.program !== undefined ? programShows(m) : { bin, args: memberArgs(run, m, catalog, undefined, undefined, ports, { printCmd }), label: `${m.persona} persona + team preamble` }),
  }));
  return {
    steps: [
      { kind: 'claim', run },
      ...worktrees,
      ...sessions,
      { kind: 'say', lines: startSummary(run, ports) },
      leadStep(run, catalog, bin, undefined, undefined, ports, { printCmd, label: `${run.lead.persona} persona + team`, inTmux: inTmux ? { first: true } : undefined }),
    ],
  };
}

/** Said of a team that makes worktrees, now or when its lead recruits: what `envIncludeToWrite` found. */
function envMissed(run: TeamRun, ports: TeamPorts): string | undefined {
  const hasWorktrees = run.options.worktrees && (Boolean(run.options.dynamic) || run.members.some((m) => m.worktree));
  return hasWorktrees ? envIncludeToWrite(run.cwd, ports.git) : undefined;
}

function startSummary(run: TeamRun, ports: TeamPorts): string[] {
  const lines: string[] = [];
  const info = { ...ports, out: { ...ports.out, info: (line: string) => lines.push(line) } };
  const t = textsFor(run.options.lang).launch;
  const mode = t.mode(run.options.permission);
  const dynamic = run.options.dynamic;
  if (run.members.length) {
    lines.push(`\n◇  ${t.membersStarted(run.run, run.members.length, mode)}\n`);
    printMembers(run, info, true);
    lines.push(`\n   ${t.openMember}`);
  } else {
    lines.push(`\n◇  ${t.noMembersYet(run.run, mode)}\n`);
  }
  if (dynamic) lines.push(`   ${t.dynamic(dynamic.max)}`);
  if (run.options.worktrees?.dir) lines.push(`   ${t.worktreesFolder(plain(run.options.worktrees.dir))}`);
  const envList = envMissed(run, ports);
  if (envList) lines.push(`   ${t.envNotCopied(plain(envList))}`);
  const note = boardNote(run, ports);
  if (note) lines.push(`   ${note}`);
  const hint = limitHint(run, ports.env);
  if (hint) lines.push(`   ${hint}`);
  lines.push(`   ${t.statusAndStop(run.run)}\n`, `└  ${t.startingLead}\n`);
  return lines;
}

/**
 * A dynamic team's lead may open where no member can run, since it recruits later: said before it opens, and nothing is stopped.
 * A team with members to start or bring back stops at the host's own check instead.
 */
export function warnNoHost(run: TeamRun, ports: TeamPorts): void {
  if (!run.options.dynamic) return;
  try {
    ports.host.check?.();
  } catch (err) {
    // A host that says why, in the user's language, is quoted; anything else is a missing tmux.
    const texts = textsFor(run.options.lang);
    ports.out.warn(`rein: ${err instanceof UsageError && err.localized ? saidIn(err, texts) : texts.launch.noTmux}`);
  }
}

/** What is said of the team's definition before anything else. */
function warnDefinition(def: TeamDef, catalog: PersonaCatalog, projectFile: string | undefined, ports: TeamPorts): void {
  const texts = textsFor(def.lang ?? DEFAULT_LANG);
  for (const warning of validateTeam(def, new Set(catalog.keys()), texts.problems)) ports.out.warn(`rein: ${warning}`);
  if (!projectFile) return;
  ports.out.warn(`rein: ${projectTeamNotice(projectFile, def)}`);
  // A team file is committed: a profile name never goes there, so one that is there is not used.
  if ('profile' in def) ports.out.warn(`rein: ${texts.profileSession.teamFileProfile(projectFile)}`);
}

/** The members a profile can be for: a gateway profile is Claude Code's. */
const claudeMembers = (def: TeamDef) => numberMembers(def.members).filter((member) => member.program === undefined);

/** `--print-cmd`: what the start would do, with nothing asked, written or started. */
function printStart(def: TeamDef, team: string, catalog: PersonaCatalog, cwd: string, opts: StartOptions, ports: TeamPorts): void {
  const { out } = ports;
  const lang = def.lang ?? DEFAULT_LANG;
  const profiles = startProfiles(team, claudeMembers(def), cwd, opts.profile ?? {}, ports, textsFor(lang), true);
  const others = programMembers(def).map((member) => member.name);
  const programs = others.length > 0 ? settleProgramStart(def, cwd, ports) : undefined;
  const run = createRun(def, team, cwd, { programs, tuningOf: catalogTuning(catalog, ports), workspaceOf: catalogWorkspace(catalog), profiles }, ports);
  const account = describeTeamAccount(ports, { kind: 'new', cwd, lang });
  if (account) out.info(comment(account));
  for (const line of profiles.lines) out.info(comment(line));
  describeAutoStart(def, { team, cwd, profile: opts.profile }, ports);
  if (others.length > 0) out.info(comment(opencodeTexts(lang).notChecked(others.join(', '))));
  sayRepoOnlyTeam(run, catalog, ports);
  // Or the commands would leave the worktrees out with no word of why.
  warnNoWorktrees(run, def, catalog, ports);
  // As the command would do it from a terminal, which is where the printed lines are meant to be run.
  const inTmux = opensInTmux(lang, printedSource(run, ports.env), opts.interactive ?? true, ports);
  for (const line of describePlan(planStart(run, catalog, ports, true, inTmux), ports)) out.info(line);
}

/** What is checked and said of a new team once, before its first session. */
function warnNewTeam(run: TeamRun, def: TeamDef, catalog: PersonaCatalog, ports: TeamPorts): void {
  // Stops here, before any session, when the meter's status line cannot be written (Windows).
  meterSettings(run, 'lead', ports);
  const unmeasured = nodeMissing(run, ports);
  if (unmeasured) ports.out.warn(unmeasured);
  warnNoWorktrees(run, def, catalog, ports);
  warnUncommitted(run, ports);
  sayRepoOnlyTeam(run, catalog, ports);
  // The limits that count, before a session opens: a saved team's file may have set them.
  for (const line of quotaNotes(run)) ports.out.info(line);
  if (run.options.quota) rememberLimit(ports);
  if (run.members.length === 0) warnNoHost(run, ports);
}

/**
 * Makes the run and starts it. When another command claimed the chosen id meanwhile, plans again with the next one, and
 * when one took the project board, with a board of its own.
 */
function startRun(make: (taken: string[]) => TeamRun, def: TeamDef, catalog: PersonaCatalog, { inTmux, programs }: { inTmux: boolean; programs?: ProgramStart }, ports: TeamPorts): void {
  const taken: string[] = [];
  let warned = false;
  for (;;) {
    const run = make(taken);
    // A dynamic team may start with the lead alone; `rein team add` checks then. A new team's worktrees are made later.
    requireCanStart(run, run.members, ports, programs ? ['places', 'program'] : ['places']);
    if (!warned) warnNewTeam(run, def, catalog, ports);
    warned = true;
    // Before the lead takes this terminal.
    teamReview(run, ports);
    try {
      runPlan(planStart(run, catalog, ports, false, inTmux), ports);
      return;
    } catch (err) {
      // Another team took the project board since `createRun` looked: the next one gets its own.
      if (err instanceof BoardTakenError) continue;
      if (!(err instanceof ClaimTakenError)) throw err;
      taken.push(err.run);
    }
  }
}

/**
 * Starts members in the background, then the lead (`leadStep`). A member session taken meanwhile undoes the whole start
 * (see `runPlan`).
 */
export function startTeam(def: TeamDef, team: string, catalog: PersonaCatalog, opts: StartOptions = {}, ports: TeamPorts = realPorts()): void {
  const { out } = ports;
  const cwd = opts.cwd ?? process.cwd();
  // With `--repo-only` a team has rein's and the repository's personas (ADR 0028, section 5).
  catalog = teamCatalog(def, catalog);
  warnDefinition(def, catalog, opts.projectFile, ports);
  if (opts.printCmd) {
    printStart(def, team, catalog, cwd, opts, ports);
    return;
  }

  const lang = def.lang ?? DEFAULT_LANG;
  // Before anything is made: the folder's account, and what the terminal exports that the team will not use (ADR 0012, section 10).
  const { account } = checkTeamAccount(ports, { kind: 'new', cwd, lang });

  // The profiles are read and checked once, with the first-use question, before any record or session is made (ADR 0018, item 8).
  const profiles = startProfiles(team, claudeMembers(def), cwd, opts.profile ?? {}, ports, textsFor(lang));
  for (const line of profiles.lines) out.warn(`rein: ${line}`);

  // The limit's hooks need hooks on: a setting that turns them off stops the start, before any record is made (ADR 0013).
  refuseHooksOff(def.quota !== undefined, cwd, lang, ports.env);
  const inTmux = opensInTmux(lang, account.source, opts.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY), ports);

  const tuningOf = catalogTuning(catalog, ports);
  const workspaceOf = catalogWorkspace(catalog);
  const make = (taken: string[]): TeamRun => createRun(def, team, cwd, { programs: opts.programs, tuningOf, workspaceOf, taken, profiles, account: accountLabel(account), mark: account.mark }, ports);
  startRun(make, def, catalog, { inTmux, programs: opts.programs }, ports);
}

/** How the lead's step is made: `inTmux` puts it in tmux, `first` for a run that never had a lead. */
export interface LeadStepOptions {
  printCmd?: boolean;
  label?: string;
  inTmux?: { first?: boolean };
}

/**
 * The step that runs the lead: in this terminal, or, with `inTmux`, in tmux (ADR 0027). There its own process makes
 * the arguments, and here they are made only for --print-cmd to show.
 *
 * With an `openai` profile the arguments are not built here: the translator starts just before `claude`, inside the
 * process that runs it, and `leadArgs` runs once with its session (ADR 0019, section 2). `--print-cmd` builds them as
 * always, with no translator.
 */
export function leadStep(run: TeamRun, catalog: PersonaCatalog, bin: string, resumeId: string | undefined, note: ResumeNote | undefined, ports: TeamPorts, how: LeadStepOptions = {}): Step {
  const { printCmd = false, label, inTmux } = how;
  const files = profileFilesOf(run, ports.env);
  // Read here also for a lead in tmux: what is wrong with its profile is said in the user's terminal.
  const session = sessionOf(run, run.lead, files, ports.env, printCmd);
  const build = (live?: ProfileSession): string[] => leadArgs(run, catalog, resumeId, note, ports, { printCmd, files, session: live });
  if (inTmux) return leadOpen(run, ports.env, { ...inTmux, note }, printCmd ? () => ({ bin, args: build(), label }) : undefined);
  // Without the hub nobody delivers what a member on another program writes, and it cannot be told.
  const otherPrograms = hubPluginArgs().length > 0 && takesNewPrompt(resumeId ?? sessionResumeId(run, run.lead, ports), ports);
  if (session?.translator && !printCmd) return { ...leadExec(run, bin, [], ports.env, label, session, build), otherPrograms };
  return { ...leadExec(run, bin, build(), ports.env, label, session), otherPrograms };
}

/** Runs the lead, with the team's run id in its environment: in this terminal, or in tmux and opened here. */
export function launchLead(run: TeamRun, catalog: PersonaCatalog, resumeId: string | undefined, note: ResumeNote | undefined, ports: TeamPorts = realPorts(), inTmux = false): void {
  // What is left in tmux of a lead that ended goes, also when the next one runs in the terminal.
  if (!inTmux) stopExitedLead(run.run, ports.host);
  runPlan({ steps: [leadStep(run, catalog, claudeBin(ports.env), resumeId, note, ports, { inTmux: inTmux ? {} : undefined })] }, ports);
}
