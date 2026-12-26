import { checkTeamAccount, describeTeamAccount } from './account.js';
import { copyAdoption, planAdoption } from './adopt-repo.js';
import { checkConnection } from './connection-check.js';
import { catalogTuning } from './run-factory.js';
import { restartRetuned, retune, switchWorktrees, type Retuned, type TeamChange } from './set.js';
import { existsSync, readdirSync } from 'node:fs';
import { textsFor, type AccountSource, type MenuTexts } from '../menu-texts.js';
import { RefusedError, UsageError } from '../errors.js';
import { claudeBin } from '../launch.js';
import type { PersonaCatalog } from '../personas.js';
import { projectPaths } from '../project.js';
import { boardHolder, isProjectBoard, refuseTakenBoard } from './project-board.js';
import { isDown, isLeadInTmux, memberState } from './run-state.js';
import type { SessionHost } from './host.js';
import type { ResumeNote } from './member.js';
import { memberHost, realPorts, type TeamPorts } from './ports.js';
import { activeMembers, hostOf, memberCwd, refuseOlder, refuseProgram, type RunMember, type TeamRun } from './registry.js';
import { cleanState } from '../shared/quota.js';
import { refuseHooksOff } from './hooks-check.js';
import { meterSettings, nodeMissing, quotaOf } from './quota.js';
import { teamReview } from './review.js';
import { leadExec, leadOpen, describePlan, runPlan, type Plan, type Step } from './plan.js';
import { leadSessionId } from './lead-place.js';
import { leadArgs, forwardedEnv, memberArgs, memberCommand, sessionResumeId, warnIfStalePrompt } from './session-args.js';
import { checkTeamProfiles, profileFilesOf, profileNames, sessionOf, withHosts } from './profiles.js';
import { launchLead, leadStep as runLeadStep, opensInTmux, printedSource, printMembers, warnNoHost } from './start.js';
import { requireCanStart } from './start-checks.js';
import { sweepRun } from './sweep.js';
import { requirePlaces, runWorktreesDir, startRefusal } from './workspace.js';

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
      const action: MemberAction = !isDown(state) ? 'keep' : state === 'exited' ? 'restart' : 'start';
      return { member, state, action };
    }),
  };
}

export function checkPersonas(run: TeamRun, catalog: PersonaCatalog): void {
  for (const persona of [run.lead.persona, ...activeMembers(run).map((m) => m.persona)]) {
    if (!catalog.has(persona)) {
      throw new UsageError(`Team ${run.run} uses the persona "${persona}", which no longer exists. Available: ${[...catalog.keys()].join(', ')}.`);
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
}

/**
 * What to do with the lead once members are back: leave it (`alive`, open elsewhere), open
 * it here, or, without a terminal (e.g. a member running resume through its Bash tool, where
 * claude would hang the tool), say how to open it.
 */
export function leadStep(alive: boolean, interactive: boolean): 'alive' | 'open' | 'tell' {
  if (alive) return 'alive';
  return interactive ? 'open' : 'tell';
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
  return panes.live(member.session) || !stillExited(hostOf(member).id, panes);
}

function revivedList(resumed: string[], fresh: string[], t: MenuTexts['launch']): string {
  const parts = [resumed.length ? t.revivedResumed(resumed.join(', ')) : '', fresh.length ? t.revivedFresh(fresh.join(', ')) : ''];
  return parts.filter(Boolean).join(' · ') || t.noneRevived;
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
  const steps: Step[] = [
    {
      kind: 'update-run',
      run: run.run,
      describe: `team run ${run.run} resumed at ${resumedAt}`,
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
    const hostId = hostOf(member).id;
    const id = resumeIds.get(member.name);
    if (action === 'restart') steps.push({ kind: 'stop-session', member, hostId, onlyIfExited: true });
    // A worktree that is gone (deleted by hand, or removed with the member) is made again from the member's branch.
    if (member.worktree) steps.push({ kind: 'create-worktree', run, member, mode: 'again' });
    steps.push({
      kind: 'start-session',
      member,
      lang: run.options.lang,
      network: run.options.network,
      hostId,
      // The member process makes the same resume-or-new choice itself (sessionResumeId).
      spec: { cwd: memberCwd(run, member), argv: memberCommand(run, member, ports.env), env: forwardedEnv(ports.env) },
      note: `${member.name}: ${action} (${state}), ${id ? `resuming session ${id}` : 'as a new session'}`,
      shows: () => ({ bin, args: memberArgs(run, member, catalog, id, undefined, ports, { printCmd }), label: `${member.persona} persona + team preamble` }),
    });
  }
  return { steps, endedByStop: run.run, goesOnWithout: true };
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

/** `rein team resume`: brings back the members that are down, then reopens the lead here, or opens the one in tmux. */
export function resumeTeam(run: TeamRun, catalog: PersonaCatalog, opts: ResumeOptions = {}, ports: TeamPorts = realPorts()): void {
  const { out } = ports;
  // The terminal's proxies and certificates when they changed: in `run`, and written to the record after the last question.
  let newNetwork: Record<string, string> | undefined;
  refuseOlder(run);
  checkPersonas(run, catalog);
  // Before anything else: the folder, its account, and the question about what the terminal exports (ADR 0012, section 10).
  let source: AccountSource;
  if (opts.printCmd) {
    const account = describeTeamAccount(ports, { kind: 'resume', cwd: run.cwd, lang: run.options.lang, run, leadRuns: () => isLeadInTmux(run, ports) });
    if (account) out.info(`# ${account}`);
    source = printedSource(run, ports.env);
  } else {
    const account = checkTeamAccount(ports, { kind: 'resume', cwd: run.cwd, lang: run.options.lang, run, leadRuns: () => isLeadInTmux(run, ports) });
    run = account.run!;
    newNetwork = account.network;
    source = account.account.source;
  }
  run = followMoves(run, ports);
  // The profiles of the team are read again: an address that changed is asked about, and written with the other changes after the last question (ADR 0018, item 8).
  const moved = checkTeamProfiles(run, profileNames(run), ports, opts.printCmd === true);
  run = withHosts(run, moved);
  if (!opts.printCmd) {
    refuseHooksOff(quotaOf(run) !== undefined, run.cwd, run.options.lang, ports.env, run.options.profile?.dir);
    // The meter's status line too: on Windows it cannot name a path with a quote (team/quota.ts).
    meterSettings(run, 'lead', ports);
    const unmeasured = nodeMissing(run, ports);
    if (unmeasured) out.warn(unmeasured);
  }
  // A run from before the project kept its files in `.rein/`: its board and specs may move there, if the user says yes.
  let adoption = planAdoption(run, ports);
  const standing = adoption && planResume(run, undefined, ports);
  if (standing && (standing.lead.action === 'alive' || standing.members.some((p) => p.action === 'keep'))) {
    // The lead or a member that stays up keeps the paths it started with: two boards in one team. Stop first.
    out.warn(`rein: ${textsFor(run.options.lang).storage.adoptRunning(run.run)}`);
    adoption = undefined;
  }
  if (adoption) {
    const words = textsFor(run.options.lang);
    const lines = adoption.lines.join('\n');
    if (opts.printCmd) for (const line of [words.storage.adoptQuestion(lines).split('\n')[0]!, ...adoption.lines]) out.info(`# ${line}`);
    else if (!ports.ask) {
      out.warn(`rein: ${words.storage.adoptNoTerminal(run.run)}`);
      adoption = undefined;
    } else if (!ports.ask(words.storage.adoptQuestion(lines), words.connection.answerHint, words.connection.yesAnswers)) adoption = undefined;
  }
  if (adoption) run = { ...run, options: { ...run.options, ...adoption.options } };
  // The change goes into `run` now, so the plan and the commands use it; the record gets it with the network, after the questions.
  const change = opts.change;
  const tuningOf = catalogTuning(catalog, ports);
  let retuned: Retuned | undefined;
  if (change && (change.tier !== undefined || change.worktrees !== undefined)) {
    const next = structuredClone(run);
    if (change.worktrees !== undefined) switchWorktrees(next, change.worktrees, ports);
    if (change.tier !== undefined) retuned = retune(next, change.tier, catalog, tuningOf);
    run = next;
  }
  const words = textsFor(run.options.lang).change;
  refuseTakenBoard(run, ports);
  // A record that names a wrong worktrees folder refuses here, before a member starts.
  if (run.options.worktrees) runWorktreesDir(run, ports.env);
  const planned = planResume(run, undefined, ports);
  // A member that could not start in its worktree is left out and said, and the others resume.
  const refusals = new Map(planned.members.flatMap(({ member, action }) => {
    const why = action === 'keep' ? undefined : startRefusal(run, member, ports);
    return why ? [[member.name, why] as const] : [];
  }));
  const decision = { ...planned, members: planned.members.filter(({ member }) => !refusals.has(member.name)) };
  for (const why of refusals.values()) {
    if (opts.printCmd) out.info(`# ${why}`);
    else out.warn(`rein: ${why}`);
  }
  const revive = decision.members.filter((p) => p.action !== 'keep');
  // Before the record changes or any session starts: no member is brought back when one of them cannot be.
  for (const { member } of revive) refuseProgram(member);
  const resumeIds = new Map(revive.map((p) => [p.member.name, sessionResumeId(run, p.member, ports)]));
  const leadId = decision.lead.action === 'open' ? sessionResumeId(run, run.lead, ports) : undefined;
  const resumedAt = (opts.now ?? ports.now()).toISOString();
  const plan = planResumeSteps(run, decision, catalog, resumedAt, resumeIds, ports, { printCmd: opts.printCmd === true });
  if (leadId !== undefined || [...resumeIds.values()].some((id) => id !== undefined)) warnIfStalePrompt(ports);

  if (opts.printCmd) {
    if (retuned) out.info(`# ${words.tier(run.run, change!.tier!, retuned.was)}`);
    if (change?.worktrees !== undefined) out.info(`# worktrees for new members: ${change.worktrees ? 'on' : 'off'}`);
    for (const { member, state, action } of decision.members) if (action === 'keep') out.info(`# ${member.name}: keep (${state})`);
    for (const line of describePlan(plan, ports)) out.info(line);
    const label = `${run.lead.persona} persona + team`;
    if (isLeadInTmux(run, ports)) {
      out.info('# lead: runs in tmux; then, in this terminal:');
      out.info(ports.host.attachHint(leadSessionId(run.run)));
    } else if (decision.lead.action === 'alive') {
      out.info(`# lead: already open (${decision.lead.state}); not opened again`);
    } else {
      let step: Step;
      if (opensInTmux(run.options.lang, source, opts.interactive ?? true, ports)) {
        step = runLeadStep(run, catalog, claudeBin(ports.env), leadId, undefined, ports, { printCmd: true, label, inTmux: {} });
      } else {
        const args = leadArgs(run, catalog, leadId, undefined, ports, { printCmd: true });
        step = Object.assign(leadExec(run, claudeBin(ports.env), args, ports.env, label, sessionOf(run, run.lead, profileFilesOf(run, ports.env), ports.env, true)), { note: `lead, in this terminal (cd ${run.cwd}):` });
      }
      for (const line of describePlan({ steps: [step] }, ports)) out.info(line);
    }
    return;
  }

  // Before the record changes or a session starts: the members to bring back, and those a new tier restarts (ADR 0005, section 9.4).
  requirePlaces(run, retuned?.members ?? [], ports);
  requireCanStart(run, revive.map((p) => p.member), ports);
  if (!revive.length) warnNoHost(run, ports);
  // The project's files are asked about first, and only then the network and the change are written: a "no" leaves the record as it was (ADR 0012, section 10).
  const writes = Object.keys(moved).length > 0 || newNetwork !== undefined || retuned !== undefined || change?.worktrees !== undefined || adoption !== undefined;
  if (writes) {
    for (const step of plan.steps) if (step.kind === 'start-session') checkConnection(ports, step.spec.cwd, step.lang, step.network);
    if (decision.lead.action === 'open') checkConnection(ports, run.cwd, run.options.lang, run.options.network);
  }
  if (writes) {
    // The copies are made and read back first: a failure leaves the record as it was.
    if (adoption) copyAdoption(adoption, run, ports);
    run = ports.runs.update(run.run, (latest) => {
      if (adoption) Object.assign(latest.options, adoption.options);
      if (Object.keys(moved).length) latest.options.gateways = { ...latest.options.gateways, ...moved };
      if (newNetwork) latest.options.network = newNetwork;
      if (change?.worktrees !== undefined) switchWorktrees(latest, change.worktrees, ports);
      if (change?.tier !== undefined) retune(latest, change.tier, catalog, tuningOf);
    }).run;
    if (retuned) out.info(words.tier(run.run, change!.tier!, retuned.was));
    if (change?.worktrees === false) out.info(words.worktreesOff(run.run, run.cwd));
    if (change?.worktrees === true) out.info(words.worktreesOn(run.run, run.options.worktrees!.base));
  }
  // Before any session starts: merged branches go back to the base, work in progress stays (ADR 0005, section 4).
  if (run.options.worktrees) sweepRun(run.run, ports);
  // Before the lead takes this terminal.
  teamReview(run, ports);
  const result = runPlan(plan, ports);
  for (const { name, why } of result.unentered) out.warn(`rein: ${name}: ${why}`);
  if (result.stopped) {
    const started = result.started.length ? ` Started before that: ${result.started.join(', ')}.` : '';
    throw new RefusedError(`Team ${run.run} was stopped while it was resuming: no further member was started.${started}`);
  }
  run = result.run!;
  const started = new Set(result.started);
  // Up already: kept from the start, or brought up by another rein since the plan was made.
  const upMeanwhile = new Set([...result.running, ...result.existed]);
  const kept = [
    ...decision.members.filter((p) => p.action === 'keep').map((p) => p.member.name),
    ...revive.filter((p) => upMeanwhile.has(p.member.name)).map((p) => p.member.name),
  ];
  const resumed = revive.filter((p) => started.has(p.member.name) && resumeIds.get(p.member.name)).map((p) => p.member.name);
  const fresh = revive.filter((p) => started.has(p.member.name) && !resumeIds.get(p.member.name)).map((p) => p.member.name);

  const t = textsFor(run.options.lang).launch;
  const summary = [
    kept.length ? t.kept(kept.join(', ')) : '',
    resumed.length ? t.resumed(resumed.join(', ')) : '',
    fresh.length ? t.startedFresh(fresh.join(', ')) : '',
  ].filter(Boolean);
  out.info(`\n◇  ${t.resumedTeam(run.run, summary.join(' · '))}\n`);
  if (activeMembers(run).length) printMembers(run, ports);
  const quotaNow = quotaOf(run) && cleanState(run.quotaState)?.level;
  if (quotaNow && quotaNow !== 'ok') out.info(textsFor(run.options.lang).quota.atLevel(textsFor(run.options.lang).quota.levels[quotaNow]));
  // The ones that stayed up run with the old tier: restarted as `rein team set` does, or told when they are busy.
  const stayedUp = new Set(decision.members.filter((p) => p.action === 'keep').map((p) => p.member.name));
  const restartFailed = retuned ? restartRetuned(run.run, retuned.members.filter((m) => stayedUp.has(m.name)), words, catalog, ports).failed : [];
  for (const line of restartFailed) out.warn(`rein: ${line}`);

  // Checked again right before opening: another terminal may have reopened it meanwhile. The host is asked too: Claude
  // Code's list of sessions is per account folder, and says nothing of a lead that runs in tmux with another one. A lead
  // in tmux is attached to; one that is open in a terminal is left alone.
  const inTmux = isLeadInTmux(run, ports);
  const leadState = ports.claude.liveState(run.lead.session);
  const interactive = opts.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const step = leadStep(!inTmux && leadState !== undefined, interactive);
  if (step === 'alive') {
    if (retuned?.lead) out.info(words.leadTier);
    out.info(`\n${t.leadAlreadyOpen(run.lead.session, leadState!, revivedList(resumed, fresh, t))}`);
    return;
  }
  const tmuxTexts = textsFor(run.options.lang).leadTmux;
  if (step === 'tell') {
    const revived = revivedList(resumed, fresh, t);
    out.info(`\n${inTmux ? tmuxTexts.runsInTmux(run.lead.session, revived) : t.leadNotOpen(run.lead.session, revived)}`);
    out.info(t.openWith(inTmux ? `rein team attach lead --run ${run.run}` : `rein team resume ${run.run}`));
    return;
  }
  if (inTmux) {
    if (retuned?.lead) out.info(words.leadTier);
    out.info(`\n└  ${tmuxTexts.opening}\n`);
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
  const toTmux = opensInTmux(run.options.lang, source, interactive, ports);
  out.info(`\n└  ${conversation ? t.resumingLead : t.startingLead}\n`);
  ports.chdir(run.cwd);
  const note: ResumeNote = { at: new Date(resumedAt), restarted: resumed, fresh };
  launchLead(run, catalog, conversation, note, ports, toTmux);
}
