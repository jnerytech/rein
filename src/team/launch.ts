import { fileURLToPath } from 'node:url';
import { UsageError } from '../args.js';
import { formatCommand } from '../command.js';
import { claudeBin, launch, prepare } from '../launch.js';
import { findSavedSession, liveSessionState, nextSessionName } from '../session-name.js';
import { reinManual } from '../manual.js';
import { DEFAULT_LANG } from '../options.js';
import type { PersonaCatalog } from '../personas.js';
import {
  COORDINATOR_NAME,
  DEFAULT_DYNAMIC_MAX,
  isValidName,
  memberNameFor,
  numberMembers,
  validateTeam,
  type TeamDef,
} from './definition.js';
import { isDown, memberState } from './commands.js';
import {
  coordinatorLaunchOptions,
  MEMBER_ENV,
  memberLaunchOptions,
  memberPreamble,
  teamDescription,
  type ResumeNote,
} from './member.js';
import {
  activeMembers,
  nextRunId,
  readRun,
  sessionNameFor,
  tmuxNameFor,
  updateRun,
  writeRun,
  type RunMember,
  type TeamRun,
} from './registry.js';
import { attachCommand, hasSession, isPaneDead, killSession, newDetachedSession, requireTmux } from './tmux.js';
import { isFolderTrusted } from './trust.js';

/**
 * Set in every session of a team (coordinator and members), so `rein team add/status/...` run from
 * inside one of them act on that team even when several teams run in the same folder.
 */
export const RUN_ENV = 'REIN_TEAM_RUN';

/**
 * Variables a member must see as rein saw them. tmux sessions inherit the tmux server's
 * environment, not this shell's, so these are passed explicitly.
 */
const FORWARDED_ENV = [
  'XDG_STATE_HOME',
  'XDG_CONFIG_HOME',
  'CLAUDE_CONFIG_DIR',
  'REIN_CLAUDE_BIN',
  'REIN_LANG',
  'REIN_AUTOCOMPACT',
  'REIN_REMOTE_CONTROL',
  'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
  'PATH',
];

export function forwardedEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of FORWARDED_ENV) if (env[key]) out[key] = env[key]!;
  return out;
}

/** The command a member's tmux session runs: this same rein, in its internal member mode. */
function memberCommand(run: string, member: string): string[] {
  const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
  return [process.execPath, cli, 'team', 'member', run, member];
}

/** Turns a definition into a run record for `cwd`, picking a run id whose tmux sessions are free. */
export function createRun(def: TeamDef, team: string, cwd: string, now: Date = new Date()): TeamRun {
  const members = numberMembers(def.members);
  let id = nextRunId(cwd, team);
  // A leftover tmux session from an older run with the same id: move on to the next number.
  while (members.some((m) => hasSession(tmuxNameFor(id, m.name)))) {
    const n = Number(/-(\d+)$/.exec(id)?.[1] ?? '0') + 1;
    id = id.replace(/-\d+$/, `-${String(n).padStart(2, '0')}`);
  }
  const addedAt = now.toISOString();
  return {
    run: id,
    team,
    cwd,
    startedAt: addedAt,
    coordinator: { ...def.coordinator, session: sessionNameFor(id, COORDINATOR_NAME) },
    members: members.map((m) => ({
      ...m,
      session: sessionNameFor(id, m.name),
      tmux: tmuxNameFor(id, m.name),
      addedAt,
    })),
    options: {
      lang: def.lang ?? DEFAULT_LANG,
      permission: def.permission ?? 'yolo',
      model: def.model,
      effort: def.effort,
      ...(def.dynamic ? { dynamic: { ...def.dynamic, max: def.dynamic.max ?? DEFAULT_DYNAMIC_MAX } } : {}),
    },
    stoppedAt: null,
  };
}

/**
 * The saved conversation a team session should resume: the one with exactly its name, changed
 * since the run started. Undefined means a new session under that name. Start, add, member and
 * resume all go through here, so a session is resumed whenever it has something to resume.
 */
export function sessionResumeId(run: TeamRun, session: string): string | undefined {
  return findSavedSession(run.cwd, session, new Date(run.startedAt))?.id;
}

function memberArgs(
  run: TeamRun,
  member: RunMember,
  catalog: PersonaCatalog,
  resumeId: string | undefined = sessionResumeId(run, member.session),
): string[] {
  return prepare(catalog, memberLaunchOptions(run, member, resumeId), {
    appendix: memberPreamble(run, member, catalog),
    manual: reinManual(run.cwd),
  });
}

function coordinatorArgs(
  run: TeamRun,
  catalog: PersonaCatalog,
  resumeId: string | undefined = sessionResumeId(run, run.coordinator.session),
  note?: ResumeNote,
): string[] {
  return prepare(catalog, coordinatorLaunchOptions(run, resumeId), {
    team: teamDescription(run, catalog, note),
    manual: reinManual(run.cwd),
  });
}

function printMembers(run: TeamRun): void {
  const members = activeMembers(run);
  const nameWidth = Math.max(...members.map((m) => m.name.length));
  const sessionWidth = Math.max(...members.map((m) => m.session.length));
  for (const m of members) {
    console.log(`   ${m.name.padEnd(nameWidth)}   session ${m.session.padEnd(sessionWidth)}   ${attachCommand(m.tmux)}`);
  }
}

export interface StartOptions {
  printCmd?: boolean;
  cwd?: string;
}

/** Starts members in the background, then turns this terminal into the coordinator. */
export function startTeam(def: TeamDef, team: string, catalog: PersonaCatalog, opts: StartOptions = {}): void {
  const cwd = opts.cwd ?? process.cwd();
  for (const warning of validateTeam(def, new Set(catalog.keys()))) console.error(`rein: ${warning}`);
  const run = createRun(def, team, cwd);
  const bin = claudeBin();

  const members = run.members.length > 0;
  if (opts.printCmd) {
    for (const m of run.members) {
      console.log(`# ${m.name}: tmux session ${m.tmux}`);
      console.log(formatCommand('tmux', ['new-session', '-d', '-s', m.tmux, '-c', cwd, '--', ...memberCommand(run.run, m.name)]));
      console.log(`#   which runs: ${formatCommand(bin, memberArgs(run, m, catalog), `${m.persona} persona + team preamble`)}`);
    }
    console.log('# coordinator, in this terminal:');
    console.log(formatCommand(bin, coordinatorArgs(run, catalog)));
    return;
  }

  // A dynamic team may start with the coordinator alone; `rein team add` checks tmux and trust later.
  if (members) {
    requireTmux();
    requireTrusted(cwd);
  }

  writeRun(run);
  for (const m of run.members) newDetachedSession(m.tmux, cwd, memberCommand(run.run, m.name), forwardedEnv());

  const mode = run.options.permission === 'yolo' ? 'yolo' : `${run.options.permission} mode`;
  const dynamic = run.options.dynamic;
  if (members) {
    console.log(`\n◇  Team ${run.run}: ${run.members.length} member${run.members.length === 1 ? '' : 's'} started in the background (${mode}):\n`);
    printMembers(run);
    console.log('\n   Open a member in another terminal with its attach command (detach: Ctrl+B then D).');
  } else {
    console.log(`\n◇  Team ${run.run}: no members yet (${mode}).\n`);
  }
  if (dynamic) console.log(`   Dynamic: the coordinator recruits and removes members, up to ${dynamic.max} active at once.`);
  console.log(`   Status: rein team status · Stop: rein team stop ${run.run}\n`);
  console.log('└  Starting the coordinator…\n');

  launchCoordinator(run, coordinatorArgs(run, catalog));
}

function requireTrusted(cwd: string): void {
  if (!isFolderTrusted(cwd)) {
    throw new UsageError(
      `Claude Code has not trusted ${cwd} yet, and background members cannot answer its trust prompt. ` +
        'Run "rein --plain" here once, accept the prompt, exit, and run the command again.',
    );
  }
}

/** Runs the coordinator in this terminal, with the team's run id in its environment. */
function launchCoordinator(run: TeamRun, args: string[]): void {
  launch(claudeBin(), args, {
    env: { [RUN_ENV]: run.run },
    onExit: () => {
      console.log(`\nrein: team ${run.run} members are still running in the background.`);
      console.log(`      See them with: rein team status ${run.run} · stop them with: rein team stop ${run.run}`);
    },
  });
}

/** Internal `rein team member <run> <member>`: what each member's tmux session runs. */
export function runMemberSession(runId: string, memberName: string, catalog: PersonaCatalog): void {
  const run = readRun(runId);
  const member = run.members.find((m) => m.name === memberName);
  if (!member) throw new UsageError(`Team ${runId} has no member "${memberName}".`);
  if (member.removedAt) throw new UsageError(`${memberName} was removed from team ${runId}.`);
  process.chdir(run.cwd);
  launch(claudeBin(), memberArgs(run, member, catalog), { env: { ...MEMBER_ENV, [RUN_ENV]: run.run } });
}

/** `rein team add`: one more member in the background of a running team. */
/**
 * The record of a member `rein team add` would start, or a UsageError. Its name is never one used
 * before in the run, removed members included: the name is what `findSavedSession` resumes by. In a
 * dynamic team the limits apply here, in code, and recruits get the recruit model and effort.
 */
export function newMember(run: TeamRun, persona: string, name?: string, now: Date = new Date()): RunMember {
  const dynamic = run.options.dynamic;
  if (dynamic) {
    if (dynamic.allow && !dynamic.allow.includes(persona)) {
      throw new UsageError(`Persona "${persona}" is not allowed in team ${run.run}. Allowed: ${dynamic.allow.join(', ')}.`);
    }
    if (activeMembers(run).length >= dynamic.max) {
      throw new UsageError(
        `Team ${run.run} already has ${dynamic.max} active members (its limit). Remove one with rein team remove <member> first.`,
      );
    }
  }
  const taken = run.members.map((m) => m.name);
  const memberName = name ? (/-\d+$/.test(name) ? name : nextSessionName(name, taken)) : memberNameFor(persona, taken);
  if (!isValidName(memberName) || /^coordinator(-\d+)?$/.test(memberName) || taken.includes(memberName)) {
    throw new UsageError(`Member name "${memberName}" is invalid or already in team ${run.run}.`);
  }
  const model = dynamic ? (dynamic.model ?? run.options.model) : undefined;
  const effort = dynamic ? (dynamic.effort ?? run.options.effort) : undefined;
  return {
    name: memberName,
    persona,
    session: sessionNameFor(run.run, memberName),
    tmux: tmuxNameFor(run.run, memberName),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    addedAt: now.toISOString(),
  };
}

export function addMember(run: TeamRun, persona: string, name: string | undefined, catalog: PersonaCatalog): RunMember {
  if (!catalog.has(persona)) {
    throw new UsageError(`Unknown persona "${persona}". Available: ${[...catalog.keys()].join(', ')}.`);
  }
  requireTmux();
  requireTrusted(run.cwd);
  // Checked and recorded under the run's lock against the record on disk, so two adds at once
  // cannot both pass the limit or overwrite each other. The session starts outside the lock.
  const { result: member } = updateRun(run.run, (latest) => {
    const added = newMember(latest, persona, name);
    latest.members.push(added);
    return added;
  });
  if (!newDetachedSession(member.tmux, run.cwd, memberCommand(run.run, member.name), forwardedEnv())) {
    // Some other process owns a tmux session with this name: never record a member pointing at it.
    updateRun(run.run, (latest) => {
      latest.members = latest.members.filter((m) => m.name !== member.name);
    });
    throw new UsageError(
      `A tmux session named ${member.tmux} already exists, so ${member.name} was not added. ` +
        `Close it (tmux kill-session -t ${member.tmux}) and run the command again.`,
    );
  }
  return member;
}

/** What `rein team resume` does with a member: leave it, start it, or kill its dead pane and start it. */
export type MemberAction = 'keep' | 'start' | 'restart';

export interface ResumePlan {
  /** `alive`: the coordinator is open in another terminal, so it is not opened again. */
  coordinator: { action: 'open' | 'alive'; state?: string };
  members: { member: RunMember; state: string; action: MemberAction }[];
}

export interface SessionStates {
  member: (member: RunMember) => string;
  coordinator: (session: string) => string | undefined;
}

const LIVE_STATES: SessionStates = {
  member: (m) => memberState(m),
  coordinator: (session) => liveSessionState(session),
};

/**
 * Decides what to bring back. A member that is up, or still starting (its pane is alive), is kept so
 * that two processes never share a session; a stopped one is started; an exited one is restarted.
 */
export function planResume(run: TeamRun, states: SessionStates = LIVE_STATES): ResumePlan {
  const coordinatorState = states.coordinator(run.coordinator.session);
  return {
    coordinator: coordinatorState ? { action: 'alive', state: coordinatorState } : { action: 'open' },
    members: activeMembers(run).map((member) => {
      const state = states.member(member);
      const action: MemberAction = !isDown(state) ? 'keep' : state === 'exited' ? 'restart' : 'start';
      return { member, state, action };
    }),
  };
}

function checkPersonas(run: TeamRun, catalog: PersonaCatalog): void {
  for (const persona of [run.coordinator.persona, ...activeMembers(run).map((m) => m.persona)]) {
    if (!catalog.has(persona)) {
      throw new UsageError(`Team ${run.run} uses the persona "${persona}", which no longer exists. Available: ${[...catalog.keys()].join(', ')}.`);
    }
  }
}

export interface ResumeOptions {
  printCmd?: boolean;
  now?: Date;
  /** Whether this terminal can host the coordinator (default: stdin and stdout are TTYs). */
  interactive?: boolean;
}

/**
 * What to do with the coordinator once members are back: leave it (`alive`, open elsewhere), open
 * it here, or, without a terminal (e.g. a member running resume through its Bash tool, where
 * claude would hang the tool), say how to open it.
 */
export function coordinatorStep(alive: boolean, interactive: boolean): 'alive' | 'open' | 'tell' {
  if (alive) return 'alive';
  return interactive ? 'open' : 'tell';
}

export interface PaneProbe {
  hasSession: (name: string) => boolean;
  isPaneDead: (name: string) => boolean;
}

/**
 * Checked again right before killing an exited member's session: another `rein team resume` may
 * have restarted it since the plan was made, and its live pane must not be killed.
 */
export function stillExited(tmuxName: string, probe: PaneProbe = { hasSession, isPaneDead }): boolean {
  return !probe.hasSession(tmuxName) || probe.isPaneDead(tmuxName);
}

function revivedList(resumed: string[], fresh: string[]): string {
  const parts = [resumed.length ? `resumed: ${resumed.join(', ')}` : '', fresh.length ? `started fresh: ${fresh.join(', ')}` : ''];
  return parts.filter(Boolean).join(' · ') || 'no member needed reviving';
}

/** `rein team resume`: brings back the members that are down, then reopens the coordinator here. */
export function resumeTeam(run: TeamRun, catalog: PersonaCatalog, opts: ResumeOptions = {}): void {
  checkPersonas(run, catalog);
  const plan = planResume(run);
  const revive = plan.members.filter((p) => p.action !== 'keep');
  const resumeIds = new Map(revive.map((p) => [p.member.name, sessionResumeId(run, p.member.session)]));
  const coordinatorId = plan.coordinator.action === 'open' ? sessionResumeId(run, run.coordinator.session) : undefined;
  const bin = claudeBin();

  if (opts.printCmd) {
    for (const { member, state, action } of plan.members) {
      if (action === 'keep') {
        console.log(`# ${member.name}: keep (${state})`);
        continue;
      }
      const id = resumeIds.get(member.name);
      console.log(`# ${member.name}: ${action} (${state}), ${id ? `resuming session ${id}` : 'as a new session'}`);
      if (action === 'restart') console.log(formatCommand('tmux', ['kill-session', '-t', `=${member.tmux}`]));
      console.log(formatCommand('tmux', ['new-session', '-d', '-s', member.tmux, '-c', run.cwd, '--', ...memberCommand(run.run, member.name)]));
      console.log(`#   which runs: ${formatCommand(bin, memberArgs(run, member, catalog, id), `${member.persona} persona + team preamble`)}`);
    }
    if (plan.coordinator.action === 'alive') {
      console.log(`# coordinator: already open (${plan.coordinator.state}); not opened again`);
    } else {
      console.log(`# coordinator, in this terminal (cd ${run.cwd}):`);
      console.log(formatCommand(bin, coordinatorArgs(run, catalog, coordinatorId), `${run.coordinator.persona} persona + team`));
    }
    return;
  }

  if (revive.length) {
    requireTmux();
    requireTrusted(run.cwd);
  }
  const resumedAt = (opts.now ?? new Date()).toISOString();
  run = updateRun(run.run, (latest) => {
    latest.stoppedAt = null;
    latest.resumedAt = resumedAt;
  }).run;
  // A member removed since the plan was made stays down.
  const stillActive = new Set(activeMembers(run).map((m) => m.name));

  const kept = plan.members.filter((p) => p.action === 'keep').map((p) => p.member.name);
  const resumed: string[] = [];
  const fresh: string[] = [];
  for (const { member, action } of revive.filter((p) => stillActive.has(p.member.name))) {
    if (action === 'restart') {
      if (!stillExited(member.tmux)) {
        kept.push(member.name);
        continue;
      }
      killSession(member.tmux);
    }
    // The member process makes the same resume-or-new choice itself (sessionResumeId).
    if (!newDetachedSession(member.tmux, run.cwd, memberCommand(run.run, member.name), forwardedEnv())) {
      kept.push(member.name); // Another rein brought it up a moment ago.
      continue;
    }
    (resumeIds.get(member.name) ? resumed : fresh).push(member.name);
  }

  const summary = [
    kept.length ? `kept ${kept.join(', ')}` : '',
    resumed.length ? `resumed ${resumed.join(', ')}` : '',
    fresh.length ? `started fresh ${fresh.join(', ')}` : '',
  ].filter(Boolean);
  console.log(`\n◇  Team ${run.run}: ${summary.join(' · ') || 'no members'}\n`);
  if (activeMembers(run).length) printMembers(run);

  // Checked again right before opening: another terminal may have reopened it meanwhile.
  const coordinatorState = liveSessionState(run.coordinator.session);
  const interactive = opts.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const step = coordinatorStep(coordinatorState !== undefined, interactive);
  if (step === 'alive') {
    console.log(`\nCoordinator ${run.coordinator.session} is already open (${coordinatorState}); ${revivedList(resumed, fresh)}.`);
    return;
  }
  if (step === 'tell') {
    console.log(`\nThe coordinator ${run.coordinator.session} is not open, and this is not a terminal (${revivedList(resumed, fresh)}).`);
    console.log(`Open it in a terminal with: rein team resume ${run.run}`);
    return;
  }
  console.log(`\n└  ${coordinatorId ? 'Resuming' : 'Starting'} the coordinator…\n`);
  process.chdir(run.cwd);
  const note: ResumeNote = { at: new Date(resumedAt), restarted: resumed, fresh };
  launchCoordinator(run, coordinatorArgs(run, catalog, coordinatorId, note));
}
