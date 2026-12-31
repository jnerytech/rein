import { recordedTexts, recordedLang } from '../menu-language.js';
import { type Accepted, checkTeamAccount, describeTeamAccount } from './account.js';
import { sayAutoResume } from './auto-check.js';
import { checkConnection } from './connection-check.js';
import { catalogTuning, type TuningOf } from './run-factory.js';
import { noRestarts, restartForTier, retune, setMessage, switchWorktrees, type Retuned, type SetDone, type TeamChange } from './set.js';
import { existsSync, readdirSync } from 'node:fs';
import { textsFor, type AccountSource } from '../menu-texts.js';
import { attention } from '../message.js';
import { quotedFolder } from '../command.js';
import { claudeBin } from '../launch.js';
import type { PersonaCatalog } from '../personas.js';
import { projectPaths } from '../project.js';
import { localDate } from '../session-name.js';
import { boardHolder, isProjectBoard, refuseTakenBoard } from './project-board.js';
import { isDown, isLeadInTmux, memberState, shownState } from './run-state.js';
import type { SessionHost } from './host.js';
import type { ResumeNote } from './member.js';
import { attachCommands } from './open-command.js';
import { memberHost, realPorts, type TeamPorts } from './ports.js';
import { hubPluginArgs } from './hub.js';
import { started } from '../start-notice.js';
import { textsFor as opencodeTexts } from './opencode/texts.js';
import { activeMembers, memberCwd, refuseOlder, type RunMember, type TeamRun } from './registry.js';
import { accountLabel } from '../shared/run-record.js';
import { cleanState } from '../shared/quota.js';
import { refuseHooksOff, sayHooksOff } from './hooks-check.js';
import { meterSettings, nodeMissing, quotaOf } from './quota.js';
import { teamReview } from './review.js';
import { leadExec, leadOpen, describePlan, programShows, runPlan, type Plan, type Step } from './plan.js';
import { isLeadThere, leadSessionId, viewOfMember } from './lead-place.js';
import { leadArgs, forwardedEnv, memberArgs, memberCommand, sessionResumeId, warnIfStalePrompt } from './session-args.js';
import { checkTeamProfiles, profileFilesOf, profileNames, sessionOf, withHosts } from './profiles.js';
import { leadWay, printedSource } from './lead-open.js';
import { launchLead, leadStep, sayOpening, warnNoHost } from './start.js';
import { isInRow, resumedMessage, type Resumed } from './start-view.js';
import { requireCanStart } from './start-checks.js';
import { sayStillGone, saySwept, sweepRun } from './sweep.js';
import { requirePlaces, runWorktreesDir, startRefusal } from './workspace.js';
import { refused, usage } from '../say.js';
import { comment } from '../terminal.js';
import { catalogFor, sayRepoOnlyTeam } from './repo-only.js';
import type { IsolationAtResume } from './resume-isolation.js';

/** What `rein team resume` does with a member: leave it, start it, or kill its dead pane and start it. */
export type MemberAction = 'keep' | 'start' | 'restart';

export interface ResumePlan {
  /** `alive`: the lead is open in another terminal, so it is not opened again. */
  lead: { action: 'open' | 'alive'; state?: string };
  members: { member: RunMember; state: string; action: MemberAction }[];
}

export interface SessionStates {
  member: (member: RunMember) => string;
  lead: (session: string) => string | undefined;
}

function liveStates(run: TeamRun, ports: TeamPorts): SessionStates {
  return {
    member: (m) => memberState(m, ports),
    // A lead in tmux is up whatever account folder this command reads (ADR 0027, section 4).
    lead: (session) => ports.claude.liveState(session) ?? (isLeadInTmux(run, ports) ? 'running' : undefined),
  };
}

/**
 * Decides what to bring back. A member that is up, or still starting (its pane is alive), is kept so
 * that two processes never share a session; a stopped one is started; an exited one is restarted.
 */
export function planResume(run: TeamRun, states?: SessionStates, ports: TeamPorts = realPorts()): ResumePlan {
  const { member: stateOf, lead } = states ?? liveStates(run, ports);
  const leadState = lead(run.lead.session);
  return {
    lead: leadState ? { action: 'alive', state: leadState } : { action: 'open' },
    members: activeMembers(run).map((member) => {
      const state = stateOf(member);
      let action: MemberAction = 'keep';
      if (isDown(state)) action = state === 'exited' ? 'restart' : 'start';
      return { member, state, action };
    }),
  };
}

export function checkPersonas(run: TeamRun, catalog: PersonaCatalog): void {
  for (const persona of [run.lead.persona, ...activeMembers(run).map((m) => m.persona)]) {
    if (!catalog.has(persona)) {
      throw usage((t) => t.teamErrors.teamPersonaGone(run.run, persona, [...catalog.keys()].join(', ')));
    }
  }
}

export interface ResumeOptions {
  printCmd?: boolean;
  now?: Date;
  /** Whether this terminal can host the lead (default: stdin and stdout are TTYs). */
  interactive?: boolean;
  /** `--tier` and `--worktrees`: what `rein team set` changes, made before the members start and written after the last question. */
  change?: TeamChange;
  /**
   * What the command's checks found for the members on another program that are down: each with why it stays down, or
   * with undefined when it may start. One that is not here stays down (`checkOpencodeResume`).
   */
  programs?: ReadonlyMap<string, string | undefined>;
  /** What the command decided of the team's isolation (`decideAtResume`): `run` is as it left it, and the record gets it here. */
  isolation?: IsolationAtResume;
}

export interface PaneProbe {
  hasSession: (name: string) => boolean;
  isPaneDead: (name: string) => boolean;
}

/** `PaneProbe` over a session host: a pane is dead unless its command runs. */
function hostPanes(host: SessionHost): PaneProbe {
  return {
    hasSession: (id) => host.probe(id) !== 'absent',
    isPaneDead: (id) => host.probe(id) !== 'running',
  };
}

function livePanes(host: SessionHost, ports: TeamPorts): PaneProbe & { live: (session: string) => boolean } {
  return { ...hostPanes(host), live: (session) => ports.claude.liveState(session) !== undefined };
}

/**
 * Checked again right before killing an exited member's session: another `rein team resume` may
 * have restarted it since the plan was made, and its live pane must not be killed.
 */
export function stillExited(hostId: string, probe?: PaneProbe, host?: SessionHost): boolean {
  const panes = probe ?? hostPanes(host ?? realPorts().host);
  return !panes.hasSession(hostId) || panes.isPaneDead(hostId);
}

/** Whether a member's session is up: Claude reports it live, or its pane is running. */
export function alreadyUp(
  member: RunMember,
  probe?: PaneProbe & { live: (session: string) => boolean },
  ports?: TeamPorts,
): boolean {
  const p = ports ?? realPorts();
  const panes = probe ?? livePanes(memberHost(member, p), p);
  return panes.live(member.session) || !stillExited(member.host.id, panes);
}

/**
 * The steps that bring back the members `decision` says are down: the run is marked resumed, an
 * exited member's session ends (only if still exited by then: another resume may have restarted
 * it) and each starts again. A member another rein brought up meanwhile is reported, not an error.
 */
export function planResumeSteps(
  run: TeamRun,
  decision: ResumePlan,
  catalog: PersonaCatalog,
  resumedAt: string,
  resumeIds: Map<string, string | undefined>,
  ports: TeamPorts = realPorts(),
  { printCmd = false, automatic = false }: { printCmd?: boolean; automatic?: boolean } = {},
): Plan {
  const before = { stoppedAt: run.stoppedAt, resumedAt: run.resumedAt };
  const steps: Step[] = [
    {
      kind: 'update-run',
      run: run.run,
      // A line of `--print-cmd`, which is in English.
      describe: `team run ${run.run} resumed at ${localDate(resumedAt, 'en')}`,
      change: (latest) => {
        // Only the user undoes a stop (ADR 0013). The automatic resume leaves the record as it is, and its plan ends at the first start.
        if (automatic && latest.stoppedAt) return;
        latest.stoppedAt = null;
        latest.resumedAt = resumedAt;
        latest.options.specs = run.options.specs;
        latest.options.board = run.options.board;
        if (isProjectBoard(run.options.board)) latest.options.boardHolder = boardHolder();
      },
      takes: run,
    },
  ];
  const bin = claudeBin(ports.env);
  for (const { member, state, action } of decision.members) {
    if (action === 'keep') continue;
    const hostId = member.host.id;
    const id = resumeIds.get(member.name);
    if (action === 'restart') steps.push({ kind: 'stop-session', member, hostId, run: run.run, lang: recordedLang(run.options), onlyIfExited: true });
    // A worktree that is gone (deleted by hand, or removed with the member) is made again from the member's branch.
    if (member.worktree) steps.push({ kind: 'create-worktree', run, member, mode: 'again' });
    const how = id ? `resuming session ${id}` : 'as a new session';
    steps.push({
      kind: 'start-session',
      member,
      lang: recordedLang(run.options),
      network: run.options.network,
      repoOnly: run.options.repoOnly,
      hostId,
      // The member process makes the same resume-or-new choice itself (sessionResumeId).
      spec: { cwd: memberCwd(run, member), argv: memberCommand(run, member, ports.env), env: forwardedEnv(ports.env), view: viewOfMember(recordedLang(run.options)) },
      note: `${member.name}: ${action} (${state}), ${how}`,
      shows: () =>
        member.program !== undefined
          ? programShows(member)
          : { bin, args: memberArgs(run, member, catalog, id, undefined, ports, { printCmd }), label: `${member.persona} persona + team preamble` },
    });
  }
  const plan: Plan = { steps, endedByStop: run.run, goesOnWithout: true };
  // The automatic resume asks nothing, and the lead is there for the members it brought back.
  if (automatic) return plan;
  const change = (latest: TeamRun): boolean => {
    if (latest.resumedAt !== resumedAt) return false;
    // A stop that came after this resume keeps its own time.
    if (!latest.stoppedAt) Object.assign(latest, before);
    return true;
  };
  return { ...plan, takeBack: { run: run.run, lang: recordedLang(run.options), change } };
}

/** Whether a specs folder holds anything but the `.gitignore` rein puts there. */
function holdsSpecs(dir: string): boolean {
  try {
    return readdirSync(dir).some((name) => name !== '.gitignore');
  } catch {
    return false;
  }
}

/**
 * The run, pointing at the project's specs folder and board as they are now when the ones it recorded
 * hold nothing: a storage switch moves them (ADR 0011, section 2). A run's own board stays.
 */
function followMoves(run: TeamRun, ports: TeamPorts): TeamRun {
  const { specs, board } = run.options;
  const movedSpecs = specs !== undefined && !holdsSpecs(specs);
  const movedBoard = isProjectBoard(board) && !existsSync(board!);
  if (!movedSpecs && !movedBoard) return run;
  const paths = projectPaths(run.cwd, ports.env, (line) => ports.out.warn(line));
  const options = { ...run.options, ...(movedSpecs ? { specs: paths.specs } : {}), ...(movedBoard ? { board: paths.projectBoard } : {}) };
  return { ...run, options };
}

/** What the resume's questions leave: the run as the plan takes it, and what the record is to get after the last of them. */
interface Asked {
  run: TeamRun;
  /** Where the account of the team's folder comes from. */
  source: AccountSource;
  /** The terminal's proxies and certificates, when they changed. */
  network?: Record<string, string>;
  /** The profiles whose address changed. */
  moved: ReturnType<typeof checkTeamProfiles>;
  /** The folder's account, when the record is to take it, and the name the hub gives it. */
  accepted?: Accepted & { label: string };
}

/** The first stage: the folder's account and the profiles, and what a session needs of them. With `printCmd`, nothing is asked. */
function askResume(given: TeamRun, printCmd: boolean, ports: TeamPorts): Asked {
  // Before anything else: the folder, its account, and the question about what the terminal exports (ADR 0012, section 10).
  const about = { cwd: given.cwd, lang: recordedLang(given.options), run: given, leadRuns: () => isLeadInTmux(given, ports) };
  let run = given;
  let source: AccountSource;
  let network: Record<string, string> | undefined;
  let accepted: Accepted | undefined;
  let label: string | undefined;
  sayAutoResume(given, printCmd, ports);
  if (printCmd) {
    const account = describeTeamAccount(ports, { kind: 'resume', ...about });
    if (account) ports.out.info(comment(account));
    source = printedSource(run, ports.env);
  } else {
    const account = checkTeamAccount(ports, { kind: 'resume', ...about });
    run = account.run!;
    network = account.network;
    source = account.account.source;
    accepted = account.accepted;
    label = accountLabel(account.account);
  }
  run = followMoves(run, ports);
  // The profiles of the team are read again: an address that changed is asked about, and written with the other changes after the last question (ADR 0018, item 8).
  const moved = checkTeamProfiles(run, profileNames(run), ports, printCmd);
  run = withHosts(run, moved);
  if (!printCmd) {
    refuseHooksOff(quotaOf(run) !== undefined, run.cwd, recordedLang(run.options), ports.env, run.options.profile?.dir, undefined, run.options.repoOnly);
    // The meter's status line too: on Windows it cannot name a path with a quote (team/quota.ts).
    meterSettings(run, 'lead', ports);
    const unmeasured = nodeMissing(run, ports);
    if (unmeasured) ports.out.warn(unmeasured);
  }
  return { run, source, network, moved, accepted: accepted && { ...accepted, label: label! } };
}

/** What a resume has decided before anything is written or started. */
interface Resume extends Asked {
  decision: ResumePlan;
  /** The members to bring back. */
  revive: ResumePlan['members'];
  /** The conversation each of them resumes, and the lead's. */
  resumeIds: Map<string, string | undefined>;
  leadId: string | undefined;
  resumedAt: string;
  plan: Plan;
  change?: TeamChange;
  retuned?: Retuned;
  tuningOf: TuningOf;
}

/** `run` as the change asked for leaves it: the plan and the commands use it, and the record gets it after the questions. */
function changedRun(run: TeamRun, change: TeamChange | undefined, catalog: PersonaCatalog, tuningOf: TuningOf, ports: TeamPorts): { run: TeamRun; retuned?: Retuned } {
  if (!change || (change.tier === undefined && change.worktrees === undefined)) return { run };
  const next = structuredClone(run);
  if (change.worktrees !== undefined) switchWorktrees(next, change.worktrees, ports);
  return { run: next, retuned: change.tier !== undefined ? retune(next, change.tier, catalog, tuningOf) : undefined };
}

/** The decision without the members that could not start in their worktree: each is said, and the others resume. */
function withoutRefused(run: TeamRun, planned: ResumePlan, printCmd: boolean, ports: TeamPorts): ResumePlan {
  const refusals = new Map(planned.members.flatMap(({ member, action }) => {
    const why = action === 'keep' ? undefined : startRefusal(run, member, ports);
    return why ? [[member.name, why] as const] : [];
  }));
  for (const why of refusals.values()) {
    if (printCmd) ports.out.info(comment(why));
    else ports.out.show(attention(why));
  }
  return { ...planned, members: planned.members.filter(({ member }) => !refusals.has(member.name)) };
}

/**
 * The decision without the members on another program that may not start (ADR 0021, step 2a): each is said, with why.
 * `checked`: what the command's checks found.
 */
function withoutOtherPrograms(run: TeamRun, planned: ResumePlan, printCmd: boolean, checked: ResumeOptions['programs'], ports: TeamPorts): ResumePlan {
  const down = planned.members.filter((p) => p.member.program !== undefined && p.action !== 'keep');
  const cleared = (name: string): boolean => checked?.has(name) === true && checked.get(name) === undefined;
  const leftDown = down.filter((p) => !cleared(p.member.name));
  const t = opencodeTexts(recordedLang(run.options));
  const notes = leftDown.map(({ member: { name } }) => {
    const why = checked?.get(name);
    return why === undefined ? t.leftDown(name) : t.staysDown(name, why);
  });
  const starting = down.filter((p) => cleared(p.member.name)).map((p) => p.member.name);
  if (printCmd && starting.length) notes.push(t.notChecked(starting.join(', ')));
  // Without the hub nobody delivers what such a member writes.
  if (planned.lead.action === 'open' && activeMembers(run).some((m) => m.program !== undefined) && hubPluginArgs().length === 0) notes.push(t.messagesWait);
  for (const note of notes) {
    if (printCmd) ports.out.info(comment(note));
    else ports.out.show(attention(note));
  }
  return { ...planned, members: planned.members.filter((p) => !leftDown.includes(p)) };
}

/** The conversation a member goes on with. One on opencode keeps its own, from the first message it was given. */
export function conversationOf(run: TeamRun, member: RunMember, ports: TeamPorts): string | undefined {
  if (member.program === undefined) return sessionResumeId(run, member, ports);
  return member.program.opened ? member.program.session : undefined;
}

/** The second stage: who comes back, with which conversation, and the steps that do it. */
function prepareResume(asked: Asked, catalog: PersonaCatalog, opts: ResumeOptions, ports: TeamPorts): Resume {
  const printCmd = opts.printCmd === true;
  const tuningOf = catalogTuning(catalog, ports);
  const { run, retuned } = changedRun(asked.run, opts.change, catalog, tuningOf, ports);
  refuseTakenBoard(run, ports);
  // A record that names a wrong worktrees folder refuses here, before a member starts.
  if (run.options.worktrees) runWorktreesDir(run, ports.env);
  const decision = withoutRefused(run, withoutOtherPrograms(run, planResume(run, undefined, ports), printCmd, opts.programs, ports), printCmd, ports);
  const revive = decision.members.filter((p) => p.action !== 'keep');
  const resumeIds = new Map(revive.map((p) => [p.member.name, conversationOf(run, p.member, ports)]));
  const leadId = decision.lead.action === 'open' ? sessionResumeId(run, run.lead, ports) : undefined;
  const resumedAt = (opts.now ?? ports.now()).toISOString();
  const plan = planResumeSteps(run, decision, catalog, resumedAt, resumeIds, ports, { printCmd });
  // Only a Claude session keeps the prompt it started with.
  if (leadId !== undefined || revive.some((p) => p.member.program === undefined && resumeIds.get(p.member.name) !== undefined)) warnIfStalePrompt(ports);
  return { ...asked, run, decision, revive, resumeIds, leadId, resumedAt, plan, change: opts.change, retuned, tuningOf };
}

/** `--print-cmd`: what the resume would do. */
function describeResume({ run, source, decision, plan, leadId, change, retuned }: Resume, catalog: PersonaCatalog, opts: ResumeOptions, ports: TeamPorts): void {
  const { out } = ports;
  if (retuned) out.info(comment(recordedTexts(run.options).change.tier(run.run, change!.tier!, retuned.was)));
  if (change?.worktrees !== undefined) out.info(comment(`worktrees for new members: ${change.worktrees ? 'on' : 'off'}`));
  for (const { member, state, action } of decision.members) if (action === 'keep') out.info(comment(`${member.name}: keep (${shownState(state)})`));
  for (const line of describePlan(plan, ports)) out.info(line);
  const lead = leadWay(run, source, opts.interactive ?? true, ports);
  if (lead.way === 'attach') {
    out.info('# lead: runs in tmux; then, in this terminal:');
    out.info(ports.host.attachHint(leadSessionId(run.run)));
    return;
  }
  if (lead.way === 'elsewhere') {
    out.info(comment(`lead: already open (${shownState(lead.state)}); not opened again`));
    return;
  }
  const id = leadSessionId(run.run);
  // As the start would find it: a session of the lead's name that is not the lead stays, and nothing is started over it.
  if (lead.way === 'tmux' && ports.host.probe(id) !== 'absent' && !isLeadThere(run.run, ports.host)) {
    out.info(comment(recordedTexts(run.options).leadTmux.notOurs(id)));
    return;
  }
  const label = `${run.lead.persona} persona + team`;
  let step: Step;
  if (lead.way === 'tmux') {
    step = leadStep(run, catalog, claudeBin(ports.env), leadId, undefined, ports, { printCmd: true, label, inTmux: {} });
  } else {
    const args = leadArgs(run, catalog, leadId, undefined, ports, { printCmd: true });
    step = Object.assign(leadExec(run, claudeBin(ports.env), args, ports.env, label, sessionOf(run, run.lead, profileFilesOf(run, ports.env), ports.env, true)), { note: `lead, in this terminal (cd ${quotedFolder(run.cwd)}):` });
  }
  for (const line of describePlan({ steps: [step] }, ports)) out.info(line);
}

/**
 * What the project's files make rein ask, for every session this resume opens, the lead's too: before the record changes
 * or a member starts, so a "no" leaves all as it was (ADR 0012, section 10). A worktree that is made again or reset is
 * looked at once more when its member starts.
 */
function askProject({ run, source, plan }: Resume, interactive: boolean, ports: TeamPorts): void {
  for (const step of plan.steps) {
    // A member on another program does not send through Claude Code's connection.
    if (step.kind !== 'start-session' || step.member.program !== undefined) continue;
    // Until a worktree is made again, the files found from its place are the main folder's, which the member may never read.
    // A question about them costs little; with no terminal it would be a refusal, and the member's start looks anyway.
    if (!interactive && !ports.folderExists(step.spec.cwd)) continue;
    checkConnection(ports, step.spec.cwd, step.lang, step.network, step.repoOnly);
  }
  // With no terminal the lead is not opened, and neither is one that is open elsewhere.
  if (interactive && leadWay(run, source, interactive, ports).way !== 'elsewhere') checkConnection(ports, run.cwd, recordedLang(run.options), run.options.network, run.options.repoOnly);
}

/** Whether this terminal can hold the lead. */
const isInteractive = (opts: ResumeOptions): boolean => opts.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);

/** The third stage: the last questions, and then the record with what the resume changes. */
function writeResume(resume: Resume, catalog: PersonaCatalog, opts: ResumeOptions, ports: TeamPorts): TeamRun {
  const { run, revive, decision, moved, network, accepted, change, retuned, tuningOf } = resume;
  // Before the record changes or a session starts: the members to bring back, and those a new tier restarts (ADR 0005, section 9.4).
  requirePlaces(run, retuned?.members ?? [], ports);
  // Those on another program that are still here passed their checks.
  requireCanStart(run, revive.map((p) => p.member), ports, ['program']);
  if (!revive.length) warnNoHost(run, ports);
  askProject(resume, isInteractive(opts), ports);
  const decide = opts.isolation?.write;
  const writes = decide !== undefined || Object.keys(moved).length > 0 || network !== undefined || accepted !== undefined || retuned !== undefined || change?.worktrees !== undefined;
  if (!writes) return run;
  const written = ports.runs.update(run.run, (latest) => {
    decide?.(latest);
    if (Object.keys(moved).length) latest.options.gateways = { ...latest.options.gateways, ...moved };
    if (network) latest.options.network = network;
    if (accepted) Object.assign(latest.options, { profile: { ...latest.options.profile!, ...accepted.mark }, account: accepted.label });
    if (change?.worktrees !== undefined) switchWorktrees(latest, change.worktrees, ports);
    if (change?.tier !== undefined) retune(latest, change.tier, catalog, tuningOf);
  }).run;
  if (accepted) tellAccepted(written, run, decision, accepted, ports);
  return written;
}

/** What follows the writing of an accepted account: said when nobody was asked, or when sessions keep the old address. */
function tellAccepted(written: TeamRun, before: TeamRun, decision: ResumePlan, { mark, unasked }: Accepted, ports: TeamPorts): void {
  const t = recordedTexts(written.options).connection;
  if (unasked) ports.out.show(attention(t.unrecordedNote(written.run, t.accountOf(mark.kind, mark.origin))));
  if (before.options.profile?.kind === undefined) return;
  // A session left open keeps the address it started with, where its key helper now gives it no key. One with a profile,
  // or on another program, does not use the folder's address.
  const open = decision.members.filter((p) => p.action === 'keep' && p.member.gateway === undefined && p.member.program === undefined).map((p) => p.member.name);
  if (open.length) ports.out.show(attention(t.openKeepOld(written.run, open.join(' '))));
  if (decision.lead.action !== 'open' && written.lead.gateway === undefined) ports.out.show(attention(t.leadKeepsOld(written.run)));
}

/** The members as the resume left them. */
interface Brought {
  run: TeamRun;
  /** The ones it started: with their conversation, or without one. */
  resumed: string[];
  fresh: string[];
}

/** The fourth stage: starts the members that are down, and says how the team is now. What was done is said also when something ends it early. */
function bringBack(written: TeamRun, resume: Resume, catalog: PersonaCatalog, opts: ResumeOptions, ports: TeamPorts): Brought {
  const { decision, plan, retuned, change } = resume;
  // Before any session starts: merged branches go back to the base, work in progress stays (ADR 0005, section 4).
  // A worktree that is gone is said after the members started: most are made again with them.
  const swept = written.options.worktrees ? sweepRun(written.run, ports, { goneLater: true, quiet: true }) : [];
  // The ones that stay up run with the old tier until they restart: named from here on, so that a resume cut short says so.
  const stayedUp = new Set(decision.members.filter((p) => p.action === 'keep').map((p) => p.member.name));
  const onOldTier = retuned?.members.filter((m) => stayedUp.has(m.name)) ?? [];
  const tier = retuned && { tier: change!.tier!, retuned, restarts: { ...noRestarts(), rest: onOldTier.map((m) => m.name) } };
  let hasRows = false;
  let isCutShort = true;
  try {
    // Before the lead takes this terminal.
    teamReview(written, ports);
    const result = runPlan(plan, ports);
    for (const { name, why } of result.unentered) ports.out.show(attention(`${name}: ${why}`));
    if (result.stopped) throw refused((t) => t.teamErrors.stoppedWhileResuming(written.run, result.started.join(', ')));
    const run = result.run!;
    const brought = whoIsBack(run, resume, result, ports);
    // With no terminal the lead is not opened (`reopenLead`).
    const hasLead = decision.lead.action !== 'open' || isInteractive(opts);
    ports.out.show(resumedMessage(run, { ...brought, swept, hasLead, quota: quotaNote(run) }, ports));
    hasRows = true;
    // Restarted as `rein team set` does, or told when they are busy.
    const words = recordedTexts(run.options).change;
    if (tier) restartForTier(run.run, onOldTier, words, catalog, ports, tier.restarts);
    isCutShort = false;
    return { run, resumed: brought.resumed, fresh: brought.fresh };
  } finally {
    saySwept(written, swept.filter((e) => !e.gone && !(hasRows && isInRow(e))), ports);
    sayStillGone(written, swept, ports);
    if (tier || change?.worktrees !== undefined) sayChanged(written, { tier, worktrees: change?.worktrees, isCutShort, lead: decision.lead.action === 'open' ? undefined : 'up' }, ports);
  }
}

/** Who was up, and who came back with a conversation or without one. */
function whoIsBack(run: TeamRun, { decision, revive, resumeIds }: Resume, result: ReturnType<typeof runPlan>, ports: TeamPorts): Pick<Resumed, 'kept'> & Omit<Brought, 'run'> {
  const started = new Set(result.started);
  // Up already: kept from the start, or brought up by another rein since the plan was made.
  const upMeanwhile = new Set([...result.running, ...result.existed]);
  const names = (plans: ResumePlan['members']): string[] => plans.map((p) => p.member.name);
  // One added while the resume was asking is in no plan: its `add` started it.
  const planned = new Set(names(decision.members));
  const added = activeMembers(run).filter((m) => !planned.has(m.name) && !isDown(memberState(m, ports))).map((m) => m.name);
  const back = names(revive).filter((name) => started.has(name));
  return {
    kept: [...names(decision.members.filter((p) => p.action === 'keep')), ...names(revive).filter((name) => upMeanwhile.has(name)), ...added],
    resumed: back.filter((name) => resumeIds.get(name)),
    fresh: back.filter((name) => !resumeIds.get(name)),
  };
}

/** The team's quota level, when it is not the ordinary one. */
function quotaNote(run: TeamRun): string | undefined {
  const level = quotaOf(run) && cleanState(run.quotaState)?.level;
  const t = recordedTexts(run.options).quota;
  return level && level !== 'ok' ? t.atLevel(t.levels[level]) : undefined;
}

/** What the resume changed of the team, and why a member that stayed up did not restart with it. */
function sayChanged(run: TeamRun, done: SetDone, ports: TeamPorts): void {
  const texts = recordedTexts(run.options);
  ports.out.show(setMessage(run, done, texts.teamSet));
  // Said in the message itself when the restarts were cut short.
  if (!done.tier || done.isCutShort) return;
  const { failed, rest } = done.tier.restarts;
  for (const line of failed) ports.out.show(attention(line));
  if (rest.length) ports.out.show(attention(texts.change.notTried(rest.join(', '))));
}

/** The last stage: the lead is opened here, attached to in tmux, or left where it is, and said either way. */
function reopenLead({ run, resumed, fresh }: Brought, resume: Resume, catalog: PersonaCatalog, opts: ResumeOptions, ports: TeamPorts): void {
  const { source, decision, resumeIds, leadId, resumedAt } = resume;
  const t = recordedTexts(run.options).teamStart;
  // Asked again right before opening: another terminal may have opened it meanwhile.
  const interactive = isInteractive(opts);
  const lead = leadWay(run, source, interactive, ports);
  if (lead.way === 'elsewhere') {
    ports.out.show({ title: { shown: t.leadOpen(recordedTexts(run.options).teamStatus.stateWords.states[shownState(lead.state)] ?? shownState(lead.state)), piped: `${t.leadOpen(shownState(lead.state))} ${run.lead.session}` } });
    return;
  }
  // Without a terminal (a member running resume through its Bash tool) claude would hang the tool: rein says how to open it.
  if (!interactive) {
    const isInTmux = lead.way === 'attach';
    ports.out.show({
      title: isInTmux ? t.leadInTmux : t.leadNotOpen,
      next: [{ say: t.openLead, commands: [isInTmux ? attachCommands(run, ports)('lead') : `rein team resume ${run.run}`] }],
    });
    return;
  }
  if (lead.way === 'attach') {
    sayOpening(run, ports);
    runPlan({ steps: [leadOpen(run, ports.env)] }, ports);
    return;
  }
  // Open when the resume was planned and closed since: its conversation is not looked at yet.
  let conversation = leadId;
  if (decision.lead.action !== 'open') {
    conversation = sessionResumeId(run, run.lead, ports);
    // Said already when a member resumed.
    if (conversation !== undefined && [...resumeIds.values()].every((id) => id === undefined)) warnIfStalePrompt(ports);
  }
  sayOpening(run, ports);
  ports.chdir(run.cwd);
  const note: ResumeNote = { at: new Date(resumedAt), restarted: resumed, fresh };
  launchLead(run, catalog, conversation, note, ports, lead.way === 'tmux');
}

/**
 * Said at every resume of a team with a member on opencode whose mode is not yolo, as at its start: the member has
 * rein's own rules (ADR 0021), and a team made by an older rein was never told. With `printCmd`, a comment.
 */
function sayModeNotFollowed({ options }: TeamRun, members: RunMember[], printCmd: boolean, ports: TeamPorts): void {
  const { permission = 'yolo', lang } = options;
  if (permission === 'yolo' || !members.some((m) => m.program !== undefined)) return;
  const line = textsFor(lang).summary.modeNotOpencode(permission);
  if (printCmd) ports.out.info(comment(line));
  else ports.out.show(attention(line));
}

/**
 * `rein team resume`: brings back the members that are down, then reopens the lead here, or opens the one in tmux. Its
 * stages: the questions, the plan, the record, the members, the lead.
 */
export function resumeTeam(run: TeamRun, catalog: PersonaCatalog, opts: ResumeOptions = {}, ports: TeamPorts = realPorts()): void {
  refuseOlder(run);
  const given = catalog;
  catalog = catalogFor(run, given);
  checkPersonas(run, catalog);
  let resume = prepareResume(askResume(run, opts.printCmd === true, ports), catalog, opts, ports);
  const { isolation, printCmd } = opts;
  // That a team becomes isolated is said once the record has it, and before any session starts.
  const converts = isolation?.converts === true && !printCmd;
  const would = isolation?.would ?? isolation?.say;
  if (printCmd && would) ports.out.info(comment(would));
  if (!printCmd && !converts && isolation?.say) ports.out.show(attention(isolation.say));
  if (!converts) sayRepoOnlyTeam(run, catalog, ports, printCmd);
  sayHooksOff(resume.run, activeMembers(resume.run), ports);
  sayModeNotFollowed(resume.run, activeMembers(resume.run), opts.printCmd === true, ports);
  if (opts.printCmd) {
    describeResume(resume, catalog, opts, ports);
    return;
  }
  const written = writeResume(resume, catalog, opts, ports);
  if (converts && written.options.repoOnly) {
    // The notice comes last: what stays out grows with the person's setup, and would push the way back off the screen.
    sayRepoOnlyTeam(written, catalog, ports);
    ports.out.show(attention(isolation!.say!));
    // Both are said once, and the lead may take the whole terminal next: with a person there, rein waits until they read them.
    ports.ask?.(recordedTexts(written.options).isolation.readNotice, 'Enter', []);
  } else if (converts) {
    // Somebody came up while the resume was asking, or another resume decided otherwise: the team goes on as its record says.
    if (written.options.repoOnly === undefined) ports.out.show(attention(recordedTexts(written.options).isolation.teamStillUp(written.run)));
    catalog = catalogFor(written, given);
    // The specs folder and the board stay where this resume found them (`followMoves`): the plan writes them.
    const { specs, board } = resume.run.options;
    const asRecorded = { ...written, options: { ...written.options, specs, board } };
    resume = { ...resume, run: asRecorded, plan: planResumeSteps(asRecorded, resume.decision, catalog, resume.resumedAt, resume.resumeIds, ports) };
  }
  reopenLead(bringBack(written, resume, catalog, opts, ports), resume, catalog, opts, ports);
  started();
}
