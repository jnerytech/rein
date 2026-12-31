import { recordedTexts, definedLang, recordedLang } from '../menu-language.js';
import { UsageError } from '../errors.js';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { findProjectRoot } from '../locations.js';
import { claudeBin } from '../launch.js';
import { saidIn } from '../say.js';
import { opensInTmux, printedSource } from './lead-open.js';
import { attention } from '../message.js';
import { textsFor } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import type { PersonaCatalog } from '../personas.js';
import type { ProfileSession } from '../profile-session.js';
import { numberMembers, validateTeam, type TeamDef } from './definition.js';
import { profileFilesOf, sessionOf, startProfiles, type ProfileFlags } from './profiles.js';
import { checkTeamAccount, describeTeamAccount } from './account.js';
import { describeAutoStart } from './auto-check.js';
import { LEAD_PLACE_ENV, stopExitedLead, viewOfMember } from './lead-place.js';
import { accountLabel } from '../shared/run-record.js';
import type { ResumeNote } from './member.js';
import { realPorts, type TeamPorts } from './ports.js';
import { teamReview } from './review.js';
import { hasUncommittedWork } from '../memory/install.js';
import { comment, withPath } from '../terminal.js';
import { startedMessage } from './start-view.js';
import { refuseHooksOff, sayHooksOff } from './hooks-check.js';
import { meterSettings, nodeMissing, quotaNotes, rememberLimit } from './quota.js';
import { BoardTakenError } from './project-board.js';
import { memberCwd, type TeamRun } from './registry.js';
import { requireCanStart } from './start-checks.js';
import { ClaimTakenError, leadExec, leadOpen, describePlan, programShows, runPlan, type Plan, type Step } from './plan.js';
import { catalogTuning, createRun } from './run-factory.js';
import { programMembers, settleProgramStart, type ProgramStart } from './start-opencode.js';
import { textsFor as opencodeTexts } from './opencode/texts.js';
import { catalogWorkspace, missingWorktrees, worktreeBase } from './workspace.js';
import { leadArgs, forwardedEnv, memberArgs, memberCommand, sessionResumeId, takesNewPrompt } from './session-args.js';
import { hubPluginArgs } from './hub.js';
import { started } from '../start-notice.js';
import { ownPersonasOf, sayRepoOnlyTeam, teamCatalog } from './repo-only.js';

export interface StartOptions {
  printCmd?: boolean;
  cwd?: string;
  /** The definition's file when it is a project team (`.rein/teams`), which the repository chose. */
  projectFile?: string;
  /** The language of rein's messages when the definition chooses none for the answers (the menu's). */
  lang?: string;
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
  const texts = recordedTexts(run.options);
  const why = base.reason === 'not-git' ? texts.place.gitRefused : texts.change.noWorktrees[base.reason];
  ports.out.show(attention(withPath(texts.place.shared, run.cwd), withPath(why, run.cwd)));
}

/** Says once that uncommitted work of the main checkout is not in the members' worktrees; rein's own files are none. */
function warnUncommitted(run: TeamRun, ports: TeamPorts): void {
  if (!missingWorktrees(run, run.members).length) return;
  if (hasUncommittedWork(run.cwd, ports.git, ports.env)) ports.out.show(attention(withPath(recordedTexts(run.options).teamStart.uncommitted, run.cwd)));
}

/** The last line before the lead takes this terminal. */
export function sayOpening(run: TeamRun, ports: TeamPorts): void {
  ports.out.info(`\n  ${recordedTexts(run.options).leadTmux.opening}\n`);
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
    lang: recordedLang(run.options),
    network: run.options.network,
    repoOnly: run.options.repoOnly,
    hostId: m.host.id,
    spec: { cwd: memberCwd(run, m), argv: memberCommand(run, m, ports.env), env: forwardedEnv(ports.env), view: viewOfMember(recordedLang(run.options)) },
    // Some other process took a session with this name since createRun checked.
    ifExists: (t) => t.teamErrors.notStarted(run.run),
    shows: () => (m.program !== undefined ? programShows(m) : { bin, args: memberArgs(run, m, catalog, undefined, undefined, ports, { printCmd }), label: `${m.persona} persona + team preamble` }),
  }));
  return {
    steps: [
      { kind: 'claim', run },
      ...worktrees,
      ...sessions,
      { kind: 'say', say: () => {
        ports.out.show(startedMessage(run, ports));
        sayOpening(run, ports);
      } },
      leadStep(run, catalog, bin, undefined, undefined, ports, { printCmd, label: `${run.lead.persona} persona + team`, inTmux: inTmux ? { first: true } : undefined }),
    ],
  };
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
    const texts = recordedTexts(run.options);
    ports.out.show(attention(err instanceof UsageError && err.localized ? saidIn(err, texts) : texts.launch.noTmux));
  }
}

/** What is said of the team's definition before anything else. */
function warnDefinition(def: TeamDef, lang: string, catalog: PersonaCatalog, projectFile: string | undefined, ports: TeamPorts): void {
  const texts = textsFor(lang);
  for (const warning of validateTeam(def, new Set(catalog.keys()), texts.problems)) ports.out.show(attention(warning));
  if (!projectFile) return;
  ports.out.show(attention(texts.teamStart.projectTeam(projectFile), texts.teamStart.projectTeamMode(def.permission ?? 'yolo')));
  // A team file is committed: a profile name never goes there, so one that is there is not used.
  if ('profile' in def) ports.out.show(attention(texts.profileSession.teamFileProfile(projectFile)));
}

/** The members a profile can be for: a gateway profile is Claude Code's. */
const claudeMembers = (def: TeamDef) => numberMembers(def.members).filter((member) => member.program === undefined);

/** `--print-cmd`: what the start would do, with nothing asked, written or started. */
function printStart(def: TeamDef, team: string, catalog: PersonaCatalog, cwd: string, opts: StartOptions, ports: TeamPorts): void {
  const { out } = ports;
  const lang = def.lang ?? opts.lang ?? DEFAULT_LANG;
  const said = definedLang(def, opts.lang);
  const profiles = startProfiles(team, claudeMembers(def), cwd, opts.profile ?? {}, ports, textsFor(said), true);
  const others = programMembers(def).map((member) => member.name);
  const programs = others.length > 0 ? settleProgramStart(def, cwd, ports) : undefined;
  const run = createRun(def, team, cwd, { lang, programs, tuningOf: catalogTuning(catalog, ports), workspaceOf: catalogWorkspace(catalog), profiles }, ports);
  const account = describeTeamAccount(ports, { kind: 'new', cwd, lang: said });
  if (account) out.info(comment(account));
  for (const line of profiles.lines) out.info(comment(line));
  describeAutoStart(def, { team, cwd, profile: opts.profile }, ports);
  if (others.length > 0) out.info(comment(opencodeTexts(said).notChecked(others.join(', '))));
  sayRepoOnlyTeam(run, catalog, ports, true);
  sayHooksOff(run, [], ports);
  // Or the commands would leave the worktrees out with no word of why.
  warnNoWorktrees(run, def, catalog, ports);
  // As the command would do it from a terminal, which is where the printed lines are meant to be run.
  const inTmux = opensInTmux(said, printedSource(run, ports.env), opts.interactive ?? true, ports);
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
  sayHooksOff(run, [], ports);
  // The limits that count, before a session opens: a saved team's file may have set them.
  const [limit, ...notes] = quotaNotes(run);
  if (limit !== undefined) ports.out.show({ title: limit, text: notes });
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
      // What the start said of the team's isolation counts as said.
      started();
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
  catalog = teamCatalog(def, catalog, opts.projectFile);
  const lang = def.lang ?? opts.lang ?? DEFAULT_LANG;
  // `lang` is what the sessions get; what is said here follows rein's screens where nobody chose it.
  const said = definedLang(def, opts.lang);
  warnDefinition(def, said, catalog, opts.projectFile, ports);
  if (opts.printCmd) {
    printStart(def, team, catalog, cwd, opts, ports);
    return;
  }

  // Before anything is made: the folder's account, and what the terminal exports that the team will not use (ADR 0012, section 10).
  const { account } = checkTeamAccount(ports, { kind: 'new', cwd, lang: said });

  // The profiles are read and checked once, with the first-use question, before any record or session is made (ADR 0018, item 8).
  const profiles = startProfiles(team, claudeMembers(def), cwd, opts.profile ?? {}, ports, textsFor(said));
  for (const line of profiles.lines) out.show(attention(line));

  // The limit's hooks need hooks on: a setting that turns them off stops the start, before any record is made (ADR 0013).
  refuseHooksOff(def.quota !== undefined, cwd, said, ports.env);
  const inTmux = opensInTmux(said, account.source, opts.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY), ports);

  const tuningOf = catalogTuning(catalog, ports);
  const workspaceOf = catalogWorkspace(catalog);
  const make = (taken: string[]): TeamRun => createRun(def, team, cwd, { lang, programs: opts.programs, ownPersonas: ownPersonasOf(def, catalog), tuningOf, workspaceOf, taken, profiles, account: accountLabel(account), mark: account.mark }, ports);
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
  const translated = session?.translator !== undefined && !printCmd;
  const step = leadExec(run, bin, translated ? [] : build(), ports.env, label, session, translated ? build : undefined);
  // For its hub: a lead in a pane of the person's tmux is left as a tmux session is, and one in a terminal is not.
  const env = { ...step.env, [LEAD_PLACE_ENV]: ports.host.isThisPane?.(ports.env) ? 'pane' : 'terminal' };
  return { ...step, env, otherPrograms };
}

/** Runs the lead, with the team's run id in its environment: in this terminal, or in tmux and opened here. */
export function launchLead(run: TeamRun, catalog: PersonaCatalog, resumeId: string | undefined, note: ResumeNote | undefined, ports: TeamPorts = realPorts(), inTmux = false): void {
  // What is left in tmux of a lead that ended goes, also when the next one runs in the terminal.
  if (!inTmux) stopExitedLead(run.run, ports.host);
  runPlan({ steps: [leadStep(run, catalog, claudeBin(ports.env), resumeId, note, ports, { inTmux: inTmux ? {} : undefined })] }, ports);
}
