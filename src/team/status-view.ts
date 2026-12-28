/** What `rein team status` and `rein team list` print. */
import { plain } from '../fs-util.js';
import { menuLanguage } from '../menu-language.js';
import { MENU_TEXTS, textsFor, type MenuTexts } from '../menu-texts.js';
import { localDate, timeAgo } from '../session-name.js';
import { DEFAULT_TIER } from '../options.js';
import { tuningCell } from '../personas.js';
import { programName, waitingWords, type ProgramRow } from '../shared/program-row.js';
import { effectiveTuning } from '../shared/member-state.js';
import { profileLabel } from '../shared/run-record.js';
import { listedMember, listTeams } from './definition.js';
import { attachCommands, openMember } from './open-command.js';
import { programMemberRow } from './member-row.js';
import { isDown, isLeadInTmux, isLeadUp, isOlder, isResumable, isRunActive, memberState, type LiveStates, shownState } from './run-state.js';
import { failedNotices } from './mail.js';
import { textsFor as opencodeTexts } from './opencode/texts.js';
import { quotaStatus } from './quota.js';
import { modelCallsLines } from './model-calls.js';
import { silentWatchers } from './quota-watch.js';
import { realPorts, type TeamPorts } from './ports.js';
import { placeState, runWorktreesDir, whyUnavailable } from './workspace.js';
import { activeMembers, listRuns, runsHere, type RunMember, type TeamRun } from './registry.js';
import { withMail } from './commands.js';

/** The stopped teams `rein team list` names, the newest first; the others are counted. */
const MAX_STOPPED = 5;

/** `waiting (rate limit · 40s)`: the state as a listing shows it. */
function programState(row: ProgramRow, now: number): string {
  if (row.state !== 'waiting') return row.state;
  const seconds = row.retryAt !== undefined ? Math.ceil((row.retryAt - now) / 1000) : 0;
  const left = seconds < 60 ? `${seconds}s` : `${Math.ceil(seconds / 60)}m`;
  const next = seconds > 0 ? ` · ${left}` : '';
  return `waiting (${waitingWords(row.waitingFor)}${next})`;
}

/** The run's folder of worktrees as `status` shows it, or why its record names none rein would use. */
function folderShown(run: TeamRun, ports: TeamPorts): string {
  try {
    return plain(runWorktreesDir(run, ports.env));
  } catch (err) {
    return (err as Error).message;
  }
}

/** The lines of the run's worktrees, when its members have them. */
function printWorktreeLines(run: TeamRun, ports: TeamPorts): void {
  if (!run.options.worktrees) return;
  const places = run.members.flatMap((m) => (m.worktree ? [{ name: m.name, ...placeState(run, m.worktree.root, ports) }] : []));
  const t = textsFor(run.options.lang).teamStatus;
  const worktrees = places.filter((p) => p.state === 'there').length;
  const shared = run.options.worktrees.newMembers === false ? t.newShare : '';
  const away = places.flatMap((p) => (p.state === 'unavailable' ? [`${p.name} (${whyUnavailable(p, t)})`] : []));
  const missing = away.length ? t.unavailable(away.join(', ')) : '';
  ports.out.info(`${t.worktrees(worktrees, run.options.worktrees.base)}${shared}${missing}`);
  ports.out.info(t.folder(folderShown(run, ports)));
}

/** What `status` says of the run as a whole, above its sessions. */
function printRunLines(run: TeamRun, ports: TeamPorts): void {
  const t = textsFor(run.options.lang).teamStatus;
  ports.out.info(t.head(run.run, run.cwd, run.stoppedAt && localDate(run.stoppedAt, run.options.lang)));
  const dynamic = run.options.dynamic ? t.dynamic(activeMembers(run).length, run.options.dynamic.max) : '';
  ports.out.info(`  tier ${run.options.tier ?? DEFAULT_TIER}${dynamic}`);
  if (run.options.repoOnly) ports.out.info(t.repoOnly);
  const profileTexts = textsFor(run.options.lang).teamProfile;
  const teamProfile = profileLabel(run, run.options.gateway);
  if (teamProfile) ports.out.info(profileTexts.teamLine(teamProfile));
  printWorktreeLines(run, ports);
  ports.out.info(`  ${modelCallsLines(run, ports).join('\n  ')}`);
  const quota = quotaStatus(run, ports);
  if (quota) {
    ports.out.info(`  ${quota}`);
    for (const { who, seconds } of silentWatchers(run.run, ports.env, ports.now().getTime())) ports.out.info(textsFor(run.options.lang).quota.watcherSilent(who, seconds));
  }
  const failed = withMail(run, ports, () => failedNotices(run.run, ports.env));
  if (failed) ports.out.info(`  ${opencodeTexts(run.options.lang).failedNotices(failed.count, plain(failed.folder))}`);
}

export function printStatus(run: TeamRun, ports: TeamPorts = realPorts()): void {
  // Nothing else of an older record is read (ADR 0008).
  if (isOlder(run)) {
    // Its record says nothing of a language (ADR 0008): the command's own.
    // `status` reports it, so it has no mark and goes to stdout.
    const refusal = menuLanguage(undefined, ports.env).texts.teamErrors.olderRunShown(run.run, run.schemaVersion ?? 0);
    ports.out.show({ ...refusal, mark: undefined });
    return;
  }
  const states = ports.claude.liveStates(); // One scan of the sessions for the whole command.
  const hosted = isLeadInTmux(run, ports);
  const lead = shownState(states.get(run.lead.session) ?? (hosted ? 'running' : 'not running'));
  printRunLines(run, ports);
  const width = Math.max('lead'.length, ...run.members.map((m) => m.name.length));
  const sessionWidth = Math.max(run.lead.session.length, ...run.members.map((m) => m.session.length));
  // Read once for each member on another program: its column, its account, its model and its state all come from one file.
  const others = new Map<TeamRun['lead'], ProgramRow>(run.members.filter((m) => m.program !== undefined).map((m) => [m, programMemberRow(run, m, ports)]));
  const tuning = (s: TeamRun['lead']) => tuningCell(others.get(s) ?? effectiveTuning(run, s));
  const tuningWidth = Math.max(tuning(run.lead).length, ...run.members.map((m) => tuning(m).length));
  // The profile column exists only while some session has one; a session without shows a dash.
  const profile = (s: TeamRun['lead']) => others.get(s)?.account ?? profileLabel(run, s.gateway) ?? '–';
  const anyProfile = others.size > 0 || [run.lead, ...run.members].some((s) => s.gateway !== undefined);
  // The program column exists only in a team with more than Claude Code.
  const programOf = (s: TeamRun['lead']) => ('program' in s && s.program !== undefined ? programName(s.program) : 'claude');
  const programWidth = others.size > 0 ? Math.max(...[run.lead, ...run.members].map((s) => programOf(s).length)) : 0;
  const program = (s: TeamRun['lead']) => (programWidth ? `  ${programOf(s).padEnd(programWidth)}` : '');
  const profileWidth = anyProfile ? Math.max(...[run.lead, ...run.members].map((s) => profile(s).length)) : 0;
  const account = (s: TeamRun['lead']) => (anyProfile ? `  ${profile(s).padEnd(profileWidth)}` : '');
  const cells = (name: string, s: TeamRun['lead']) =>
    `  ${name.padEnd(width)}  ${s.session.padEnd(sessionWidth)}${program(s)}  ${tuning(s).padEnd(tuningWidth)}${account(s)}`;
  // Only a session that is up: one that is down takes the current files when it comes back.
  const outOfDate = (session: string, isUp: boolean) =>
    isUp && ports.sessions.isContextOutOfDate(run.run, session) ? textsFor(run.options.lang).teamStatus.outOfDate : '';
  // Another program's state can say why it waits: the column grows to the longest, so what follows stays in line.
  const stateWidth = Math.max(8, ...[...others].filter(([m]) => !(m as RunMember).removedAt).map(([, row]) => programState(row, ports.now().getTime()).length));
  const command = attachCommands(run, ports, states);
  const leadState = hosted ? `${lead.padEnd(stateWidth)}  ${command('lead')}` : lead;
  ports.out.info(`${cells('lead', run.lead)}  ${leadState}${outOfDate(run.lead.session, lead !== 'not running')}`);
  for (const m of run.members) {
    const other = others.get(m);
    const inTeam = () => (other ? programState(other, ports.now().getTime()) : shownState(memberState(m, ports, states)));
    const state = m.removedAt ? textsFor(run.options.lang).teamStatus.removed(timeAgo(new Date(m.removedAt), ports.now(), textsFor(run.options.lang).ago)) : inTeam();
    const opened = m.removedAt ? undefined : openMember(m, command, ports);
    const attach = opened === undefined ? '' : `  ${opened}`;
    // The context a member on another program started with is not tracked.
    const note = heldBackNote(run, m, other) ?? outOfDate(m.session, !m.removedAt && !other && !isDown(state));
    ports.out.info(`${cells(m.name, m)}  ${state.padEnd(stateWidth)}${attach}${note}`.trimEnd());
  }
  for (const line of stuckLines(run, ports, states, others)) ports.out.info(line);
  if (run.stoppedAt || isResumable(run, ports, states)) ports.out.info(textsFor(run.options.lang).teamStatus.resume(run.run));
}

/** Why the automatic resume left a member on another program down, for as long as it is down. */
function heldBackNote(run: TeamRun, member: RunMember, row: ProgramRow | undefined): string | undefined {
  const why = !member.removedAt && row && isDown(row.state) ? member.program?.heldBack : undefined;
  return why === undefined ? undefined : textsFor(run.options.lang).teamStatus.heldBack(plain(why));
}

/** How to let each stuck session go on: a session host runs no shell to type `fg` in, so it takes a signal. */
function stuckLines(run: TeamRun, ports: TeamPorts, states: LiveStates, others: ReadonlyMap<TeamRun['lead'], ProgramRow>): string[] {
  const texts = textsFor(run.options.lang);
  const claude = [{ name: 'lead', session: run.lead.session }, ...activeMembers(run).filter((m) => m.program === undefined)].filter((s) => states.get(s.session) === 'stuck');
  const open = claude.length > 0 ? ports.claude.liveSessions() : [];
  const stuck = [
    ...claude.flatMap((s) => open.filter((one) => one.name === s.session).map((one) => ({ name: s.name, pid: one.pid }))),
    ...[...others].flatMap(([m, row]) => (row.stuckPid !== undefined ? [{ name: (m as RunMember).name, pid: row.stuckPid }] : [])),
  ];
  return stuck.map(({ name, pid }) => texts.teamStuck(name, pid));
}

/** The team's default profile at the end of its line in `rein team list`; nothing for a team with none. */
function profileOf(run: TeamRun, texts: MenuTexts): string {
  const label = profileLabel(run, run.options.gateway);
  return label ? texts.teamProfile.listed(label) : '';
}

/** `rein team list`; teams that cannot start, checked against `personas`, say why. */
export function printList(personas?: ReadonlySet<string>, cwd: string = process.cwd(), ports: TeamPorts = realPorts(), texts: MenuTexts = MENU_TEXTS.en): void {
  const t = texts.teamList;
  const saved = listTeams(cwd, undefined, personas, texts.problems);
  ports.out.info(t.saved);
  if (saved.length === 0) ports.out.info(t.noSaved);
  for (const team of saved) {
    const head = `  ${team.name} (${t.source[team.source]})`;
    if (team.error) {
      ports.out.info(`${head}  ${t.invalid(team.error)}`);
      continue;
    }
    const members = team.def.members.map(listedMember).join(', ') || t.none;
    ports.out.info(`${head}  ${team.def.dynamic ? t.dynamic : ''}${t.members(members)}`);
  }
  const states = ports.claude.liveStates(); // One scan of the sessions for the whole command.
  const running = listRuns().filter((r) => isRunActive(r, ports, states));
  ports.out.info(t.running);
  if (running.length === 0) ports.out.info(t.noRunning);
  for (const run of running) {
    const lead = isLeadUp(run, ports, states) ? '' : t.leadDown;
    const members = activeMembers(run).map((m) => m.name).join(', ') || t.none;
    ports.out.info(`  ${run.run}  ${t.team(run.team)}  ${run.cwd}  ${t.members(members)}${profileOf(run, texts)}${lead}`);
  }
  // Not stopped, yet nothing is up (e.g. after a reboot): only resume can bring these back.
  const here = runsHere(cwd);
  const down = here.filter((r) => !r.stoppedAt && !isRunActive(r, ports, states));
  const resumable = down.filter((r) => !isOlder(r));
  if (resumable.length) {
    ports.out.info(t.resumable);
    for (const run of resumable) ports.out.info(comeBackLine(run, texts));
  }
  printStopped(here.filter((r) => r.stoppedAt && !isOlder(r) && !isRunActive(r, ports, states)), ports, texts);
  printOlder(cwd, ports, texts);
}

/** When a run started, as `rein team list` says it. */
const startedAgo = (run: TeamRun, texts: MenuTexts): string => texts.teamList.started(timeAgo(new Date(run.startedAt), new Date(), texts.ago));

/** A team that is down, and the command that brings it back. */
const comeBackLine = (run: TeamRun, texts: MenuTexts): string => `  ${run.run}  ${texts.teamList.team(run.team)}  ${startedAgo(run, texts)}  rein team resume ${run.run}`;

/** The teams stopped on purpose: only its name brings one back, so the names are here. */
function printStopped(stopped: TeamRun[], ports: TeamPorts, texts: MenuTexts): void {
  if (stopped.length === 0) return;
  ports.out.info(texts.teamList.stopped);
  for (const run of stopped.slice(0, MAX_STOPPED)) ports.out.info(comeBackLine(run, texts));
  if (stopped.length > MAX_STOPPED) ports.out.info(texts.teamList.moreStopped(stopped.length - MAX_STOPPED));
}

/** The runs of an older rein: stopped or not, all that is left to do with them is to prune them (ADR 0008). */
function printOlder(cwd: string, ports: TeamPorts, texts: MenuTexts): void {
  const older = runsHere(cwd).filter(isOlder);
  if (older.length === 0) return;
  ports.out.info(texts.teamList.older);
  for (const run of older) ports.out.info(`  ${run.run}  ${startedAgo(run, texts)}`);
}
