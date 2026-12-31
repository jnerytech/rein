/** What `rein team status` and `rein team list` print. */
import { menuLanguage, recordedTexts, recordedLang } from '../menu-language.js';
import { MENU_TEXTS, type MenuTexts } from '../menu-texts.js';
import type { Message, Words } from '../message.js';
import { withPath } from '../terminal.js';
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
import { HUB_STALE_MS, readHubStatus } from './hub-status-file.js';
import { modelCallsText } from './model-calls.js';
import { silentWatchers } from './quota-watch.js';
import { realPorts, type TeamPorts } from './ports.js';
import { placeState, whyUnavailable } from './workspace.js';
import { folderOf, workplaceOf } from './workplace.js';
import { activeMembers, listRuns, runsHere, type RunMember, type TeamRun } from './registry.js';
import { withMail } from './commands.js';

/** The stopped teams `rein team list` names, the newest first; the others are counted. */
const MAX_STOPPED = 5;

/** `waiting (rate limit · 40s)`: the state as a listing shows it, in `words`. */
function programState(row: ProgramRow, now: number, words?: StateWords): string {
  const state = words?.states[row.state] ?? row.state;
  if (row.state !== 'waiting') return state;
  const seconds = row.retryAt !== undefined ? Math.ceil((row.retryAt - now) / 1000) : 0;
  const left = seconds < 60 ? `${seconds}s` : `${Math.ceil(seconds / 60)}m`;
  const next = seconds > 0 ? ` · ${left}` : '';
  return `${state} (${(row.waitingFor && words?.waitingFor[row.waitingFor]) ?? waitingWords(row.waitingFor)}${next})`;
}

type Next = NonNullable<Message['next']>;

type StateWords = MenuTexts['teamStatus']['stateWords'];

/** A state as a terminal says it in the team's language; a pipe keeps the word of the program, which agents and scripts know. */
const stateCell = (state: string, words: Readonly<Record<string, string>>): Words => ({ shown: words[state] ?? state, piped: state });

/** A fact of the pipe's form as a sentence of its own in a terminal. */
const asSentence = (text: string): Words => ({ shown: `${text.charAt(0).toUpperCase()}${text.slice(1)}.`, piped: text });

/** Where the run's members work. A pipe gets how many folders of their own there are, their base and their place. */
function workplaceText(run: TeamRun, said: Words, ports: TeamPorts): Words[] {
  const { worktrees } = run.options;
  if (!worktrees) return [said];
  const t = recordedTexts(run.options).teamStatus;
  const places = run.members.flatMap((m) => (m.worktree ? [{ name: m.name, ...placeState(run, m.worktree.root, ports) }] : []));
  const count = places.filter((p) => p.state === 'there').length;
  const away = places.flatMap((p) => (p.state === 'unavailable' ? [`${p.name} (${whyUnavailable(p, t)})`] : [])).join(', ');
  const where = folderOf(run, ports);
  return [
    { shown: typeof said === 'string' ? said : said.shown, piped: `${t.worktrees(count, worktrees.base)}${worktrees.newMembers === false ? t.newShare : ''}${away ? t.unavailable(away) : ''}` },
    { shown: where.wrong ?? '', piped: t.folder(where.wrong ?? where.path) },
    { shown: away ? t.foldersAway(away) : '', piped: '' },
  ];
}

/** What `status` says of the run as a whole, under its sessions. */
function runText(run: TeamRun, workplace: readonly Words[], ports: TeamPorts): Words[] {
  const texts = recordedTexts(run.options);
  const t = texts.teamStatus;
  const tier = run.options.tier ?? DEFAULT_TIER;
  const active = activeMembers(run).length;
  const max = run.options.dynamic?.max;
  const profile = profileLabel(run, run.options.gateway);
  const quota = quotaStatus(run, ports);
  const failed = withMail(run, ports, () => failedNotices(run.run, ports.env));
  return [
    { shown: t.members(active, tier, max), piped: `tier ${tier}${max === undefined ? '' : t.dynamic(active, max)}` },
    ...workplace,
    // Isolated is the usual case, and said of no team.
    ...(run.options.repoOnly ? [] : [{ shown: t.ownSetupShown, piped: t.ownSetup }]),
    ...(profile ? [asSentence(texts.teamProfile.teamLine(profile).trim())] : []),
    ...modelCallsText(run, ports),
    ...(quota ? [quota] : []),
    ...(quota ? silentWatchers(run.run, ports.env, ports.now().getTime()).map(({ who, seconds }) => ({ shown: t.silentWatcher(who, seconds), piped: texts.quota.watcherSilent(who, seconds) })) : []),
    ...(failed ? [asSentence(opencodeTexts(recordedLang(run.options)).failedNotices(failed.count, failed.folder))] : []),
  ];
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
  ports.out.show(statusMessage(run, ports));
}

type Session = TeamRun['lead'] | RunMember;

/** `rein team status` of one team: a row for each session, what holds for the team, and what to type. */
export function statusMessage(run: TeamRun, ports: TeamPorts): Message {
  const t = recordedTexts(run.options).teamStatus;
  const states = ports.claude.liveStates(); // One scan of the sessions for the whole command.
  const hosted = isLeadInTmux(run, ports);
  const lead = shownState(states.get(run.lead.session) ?? (hosted ? 'running' : 'not running'));
  // Read once for each member on another program: its column, its account, its model and its state all come from one file.
  const others = new Map<Session, ProgramRow>(run.members.filter((m) => m.program !== undefined).map((m) => [m, programMemberRow(run, m, ports)]));
  const columns = columnsOf(run, others);
  const workplace = workplaceOf(run, ports);
  const command = attachCommands(run, ports, states);
  const models = otherModels(run, ports);
  // Only a session that is up: one that is down takes the current files when it comes back.
  const outOfDate = (session: Session, isUp: boolean): boolean => isUp && ports.sessions.isContextOutOfDate(run.run, session.session);
  const sessionCells = (name: string, session: Session): string[] => {
    const [tuning, ...rest] = columns(session);
    const change = models.get(name);
    return [change ? `${tuning}, ${t.nowOn(change.running, change.byHand)}` : tuning!, ...rest];
  };
  const members = run.members.map((m) => {
    const other = others.get(m);
    const state = m.removedAt ? undefined : other?.state ?? shownState(memberState(m, ports, states));
    const cell = (): Words => {
      if (state === undefined) return t.removed(timeAgo(new Date(m.removedAt!), ports.now(), recordedTexts(run.options).ago));
      if (!other) return stateCell(state, t.stateWords.states);
      const now = ports.now().getTime();
      return { shown: programState(other, now, t.stateWords), piped: programState(other, now) };
    };
    return {
      member: m,
      cells: [m.name, cell(), ...sessionCells(m.name, m)],
      attach: state === undefined ? undefined : openMember(m, command, ports),
      // The context a member on another program started with is not tracked.
      isOld: outOfDate(m, state !== undefined && !other && !isDown(state)),
      heldBack: other && state !== undefined && isDown(state) ? m.program?.heldBack : undefined,
    };
  });
  const row = (session: Session, cells: readonly Words[], attach: string | undefined) => ({ cells, piped: [session.session, ...(attach === undefined ? [] : [attach])] });
  const stopped = run.stoppedAt && localDate(run.stoppedAt, recordedLang(run.options));
  // Not a command: the member's host is not one this rein has.
  const unopened = members.filter(({ member, attach }) => attach !== undefined && attach !== command(member.name));
  const opened = members.find(({ member, attach }) => attach === command(member.name));
  // A switch that nobody asked for, said with how to go back; what the person typed is only shown in its row.
  const moved = [{ name: 'lead', attach: hosted ? command('lead') : undefined }, ...members.map(({ member, attach }) => ({ name: member.name, attach }))].flatMap(({ name, attach }) => {
    const change = models.get(name);
    return change && !change.byHand ? [{ say: t.otherModel(name, change.running, change.chosen), attach }] : [];
  });
  return {
    title: withPath((cwd) => t.head(run.run, cwd, stopped), run.cwd),
    rows: [
      row(run.lead, ['lead', stateCell(lead, { ...t.stateWords.states, ...t.stateWords.lead }), ...sessionCells('lead', run.lead)], hosted ? command('lead') : undefined),
      ...members.map(({ member, cells, attach }) => row(member, cells, attach)),
    ],
    text: [
      ...runText(run, workplaceText(run, workplace.said, ports), ports),
      ...members.flatMap(({ member, heldBack }) => (heldBack === undefined ? [] : [t.heldBack(member.name, heldBack)])),
      ...unopened.map(({ member, attach }) => ({ shown: `${member.name}: ${attach!}`, piped: '' })),
      ...moved.filter((one) => one.attach === undefined).map((one) => one.say),
    ],
    next: [
      ...stuckNext(run, ports, states, others),
      ...moved.flatMap(({ say, attach }) => (attach === undefined ? [] : [{ say, commands: [attach] }])),
      ...outOfDateNext(run, outOfDate(run.lead, lead !== 'not running'), members.filter((m) => m.isOld).map((m) => m.member.name)),
      ...openNext(opened?.member.name, hosted, command, t),
      ...(run.stoppedAt || isResumable(run, ports, states) ? [{ say: run.stoppedAt || !isLeadUp(run, ports, states) ? t.resumeTeam : t.resumeMembers, commands: [`rein team resume ${run.run}`] }] : []),
      ...workplace.next,
    ],
  };
}

/**
 * The sessions that the hub saw answer with another model than chosen for them. Only figures of a hub that still writes:
 * older ones say nothing of how a session runs now.
 */
function otherModels(run: TeamRun, ports: TeamPorts): Map<string, { running: string; chosen: string; byHand: boolean }> {
  const status = readHubStatus(run, ports);
  if (typeof status !== 'object' || ports.now().getTime() - status.at > HUB_STALE_MS) return new Map();
  return new Map(status.sessions.flatMap((s) => (s.model && s.chosenModel ? [[s.name, { running: s.model, chosen: s.chosenModel, byHand: s.byHand === true }] as const] : [])));
}

/** How to open one session: a member's, or the lead's when it is the only one. */
function openNext(member: string | undefined, isLeadHosted: boolean, command: (name: string) => string, t: MenuTexts['teamStatus']): Next {
  if (member !== undefined) return [{ say: t.openMember, commands: [command(member)] }];
  return isLeadHosted ? [{ say: t.openLead, commands: [command('lead')] }] : [];
}

/** The cells after the state: model and effort, and only where some session has one, its program and its account. */
function columnsOf(run: TeamRun, others: ReadonlyMap<Session, ProgramRow>): (session: Session) => string[] {
  const hasProfile = others.size > 0 || [run.lead, ...run.members].some((s) => s.gateway !== undefined);
  const programOf = (s: Session): string => ('program' in s && s.program !== undefined ? programName(s.program) : 'claude');
  return (s) => [
    tuningCell(others.get(s) ?? effectiveTuning(run, s)),
    ...(others.size > 0 ? [programOf(s)] : []),
    // A session without one shows a dash.
    ...(hasProfile ? [others.get(s)?.account ?? profileLabel(run, s.gateway) ?? '–'] : []),
  ];
}

/** How the sessions that started with an older context take the current one. */
function outOfDateNext(run: TeamRun, isLeadOld: boolean, members: readonly string[]): Next {
  const t = recordedTexts(run.options).teamStatus;
  return [
    ...(members.length ? [{ say: t.outOfDate(members.join(', ')), commands: [`rein team refresh ${members.join(' ')} --run ${run.run}`] }] : []),
    ...(isLeadOld ? [{ say: t.leadOutOfDate, commands: [`rein team resume ${run.run}`] }] : []),
  ];
}

/** How to let each stuck session go on: a session host runs no shell to type `fg` in, so it takes a signal. */
function stuckNext(run: TeamRun, ports: TeamPorts, states: LiveStates, others: ReadonlyMap<Session, ProgramRow>): Next {
  const texts = recordedTexts(run.options);
  const claude = [{ name: 'lead', session: run.lead.session }, ...activeMembers(run).filter((m) => m.program === undefined)].filter((s) => states.get(s.session) === 'stuck');
  const open = claude.length > 0 ? ports.claude.liveSessions() : [];
  const stuck = [
    ...claude.flatMap((s) => open.filter((one) => one.name === s.session).map((one) => ({ name: s.name, pid: one.pid }))),
    ...[...others].flatMap(([m, row]) => (row.stuckPid !== undefined ? [{ name: (m as RunMember).name, pid: row.stuckPid }] : [])),
  ];
  return stuck.map(({ name, pid }) => ({ say: texts.teamStuck(name), commands: [`kill -CONT ${pid}`] }));
}

/** `rein team list`: the saved teams, the ones that run, and what this folder can bring back; saved teams that cannot start, checked against `personas`, say why. */
export function printList(personas?: ReadonlySet<string>, cwd: string = process.cwd(), ports: TeamPorts = realPorts(), texts: MenuTexts = MENU_TEXTS.en): void {
  const t = texts.teamList;
  ports.out.show(savedMessage(personas, cwd, texts));
  const states = ports.claude.liveStates(); // One scan of the sessions for the whole command.
  const running = listRuns().filter((r) => isRunActive(r, ports, states));
  ports.out.show(runningMessage(running, (run) => isLeadUp(run, ports, states), texts));
  // Not stopped, yet nothing is up (e.g. after a reboot): only resume can bring these back.
  const here = runsHere(cwd);
  const down = here.filter((r) => !isOlder(r) && !isRunActive(r, ports, states));
  const resumable = down.filter((r) => !r.stoppedAt);
  if (resumable.length) ports.out.show(comeBackMessage(t.resumable, resumable, resumable.length, texts));
  // Stopped on purpose: only its name brings one back, so the names are here.
  const stopped = down.filter((r) => r.stoppedAt);
  if (stopped.length) ports.out.show(comeBackMessage(t.stopped, stopped, MAX_STOPPED, texts));
  // Of an older rein, stopped or not: `resume` refuses them (ADR 0008).
  const older = here.filter(isOlder);
  if (older.length) {
    ports.out.show({
      title: t.older,
      rows: older.map((run) => ({ cells: [run.run, startedAgo(run, texts)] })),
      next: [{ say: t.olderNext, commands: [`rein team status ${older[0]!.run}`] }],
    });
  }
}

function savedMessage(personas: ReadonlySet<string> | undefined, cwd: string, texts: MenuTexts): Message {
  const t = texts.teamList;
  const saved = listTeams(cwd, undefined, personas, texts.problems);
  if (saved.length === 0) return { title: t.noSaved, next: [{ say: t.saveOne, commands: ['rein team'] }] };
  const about = (team: (typeof saved)[number]): string => {
    if (team.error) return t.invalid(team.error);
    return `${team.def.dynamic ? t.dynamic : ''}${team.def.members.map(listedMember).join(', ') || t.none}`;
  };
  const startable = saved.find((team) => !team.error);
  return {
    title: t.saved,
    rows: saved.map((team) => ({ cells: [team.name, t.source[team.source], about(team)] })),
    next: startable ? [{ say: t.startOne, commands: [`rein team ${startable.name}`] }] : [],
  };
}

function runningMessage(running: readonly TeamRun[], isLeadThere: (run: TeamRun) => boolean, texts: MenuTexts): Message {
  const t = texts.teamList;
  if (running.length === 0) return { title: t.noRunning };
  const about = (run: TeamRun): string => {
    const profile = profileLabel(run, run.options.gateway);
    return [activeMembers(run).map((m) => m.name).join(', ') || t.none, ...(profile ? [texts.teamProfile.listed(profile).trim()] : []), ...(isLeadThere(run) ? [] : [t.leadDown])].join(' · ');
  };
  return {
    title: t.running,
    rows: running.map((run) => ({ cells: [run.run, withPath((path) => path, run.cwd), about(run)], piped: [t.team(run.team)] })),
    next: [{ say: t.lookAtOne, commands: [`rein team status ${running[0]!.run}`] }],
  };
}

/** When a run started, as `rein team list` says it. */
const startedAgo = (run: TeamRun, texts: MenuTexts): string => texts.teamList.started(timeAgo(new Date(run.startedAt), new Date(), texts.ago));

/** Teams that are down, the newest first, at most `shown` of them; a pipe gets the command of each. */
function comeBackMessage(title: string, runs: readonly TeamRun[], shown: number, texts: MenuTexts): Message {
  const t = texts.teamList;
  return {
    title,
    rows: runs.slice(0, shown).map((run) => ({ cells: [run.run, startedAgo(run, texts)], piped: [t.team(run.team), `rein team resume ${run.run}`] })),
    text: runs.length > shown ? [t.moreStopped(runs.length - shown)] : [],
    next: [{ say: t.resumeOne, commands: [`rein team resume ${runs[0]!.run}`] }],
  };
}
