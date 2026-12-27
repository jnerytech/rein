/**
 * The process that keeps an opencode member, in the member's own session (ADR 0021, section 1): it ends a server left
 * behind, takes what the guards give, starts the server, opens the member's session, shows opencode's screen in the pane,
 * and writes the member's state file until the screen closes, the pane is stopped or the server ends. It ends the server
 * with it. With no guards or no prompt it starts nothing: a record written by hand opens nothing.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { plain } from '../../fs-util.js';
import { StartRefused } from '../../errors.js';
import { gitCeiling, reinStateDir } from '../../locations.js';
import { quotaDir } from '../../run-paths.js';
import { cleanState, usdOf } from '../../shared/quota.js';
import { textsFor } from '../../menu-texts.js';
import { AGENT_STATE_BEAT_MS, AGENT_STATE_VERSION, programModelFault, type AgentProcess, type AgentState } from '../../shared/agent-state.js';
import { MEMBER_NAME } from '../../shared/hub-status.js';
import { MEMBER_NAME_ENV, writeNotice } from '../mail.js';
import type { GuardedSettings, MemberGuards, MemberLaunch, MemberProgram } from '../program.js';
import { readRun, stateDir, updateRun, type RunMember } from '../registry.js';
import { RUN_ENV } from '../session-args.js';
import { ApiError, type Api } from './api.js';
import { checkVersion, findOpencode } from './binary.js';
import { startDelivery } from './delivery.js';
import { startHold, type Hold, type HoldOptions } from './hold.js';
import { lockMember, readAgentState, removeState, statePathOf, writeState } from './member-state.js';
import { endServer, isSameProcess, ownProcess, systemProcesses, type ProcessPorts } from './process.js';
import { confined, startServer, type OpencodeServer } from './server.js';
import { spendKeeper, type SpendKeeper } from './spend.js';
import { SessionWatch, type LeadNotice, type SessionAnswers } from './watch.js';
import { refused, usage } from '../../say.js';
import { printErr } from '../../terminal.js';

/** The agent a member's session runs as. opencode has others of its own, which its subagents and a person can use. */
export const AGENT_ID = 'rein';

const SESSION_ID = /^ses[A-Za-z0-9_-]{0,64}$/;

/** How long events are gathered before the server is asked again. */
const GATHER_MS = 100;
/** How often the mail folder is looked at. */
const MAIL_MS = 1_000;
/** Before the events are followed again, when the stream ended and the server did not. */
const AGAIN_MS = 1_000;
const SCREEN_MS = 2_000;
/** A request to a server that died fails a moment before its exit is seen. */
const GONE_MS = 500;
/** How long a supervisor that is ending is waited for, and how often it is looked at. */
const LEAVING_MS = 10_000;
const LOOK_MS = 100;
const PAGE = 200;
const PAGES = 500;
/** How many ends of turns are looked through for a failure the lead was not told of. */
const ENDS_LOOKED = 10;

export interface SupervisorPorts {
  processes?: ProcessPorts;
  /** Tells the lead one of rein's notices; by default, through the mail folder. */
  notify?: (notice: LeadNotice) => void;
  /** Where rein says what a person at the pane should read. */
  say?: (line: string) => void;
  beatMs?: number;
  mailMs?: number;
  startMs?: number;
}

/** What the record says of the member, checked: a member can write the record, and these go into a path and a request. */
function memberSettings(member: RunMember): { session: string; model: { providerID: string; id: string; variant?: string }; name: string } {
  const session = member.program?.session;
  if (!MEMBER_NAME.test(member.name)) throw usage((t) => t.teamErrors.unusableMember);
  if (typeof session !== 'string' || !SESSION_ID.test(session)) throw usage((t) => t.teamErrors.noOpencodeSession(member.name));
  // Without a model opencode picks a hosted one and sends it the prompt (ADR 0021, section 6).
  if (typeof member.model !== 'string' || !member.model) throw usage((t) => t.teamErrors.noModel(member.name));
  const fault = programModelFault(member.model);
  if (fault) {
    const refusedModel = plain(member.model);
    throw usage((t) => `${member.name}: ${t.commandErrors.badModel(refusedModel, t.commandErrors.modelProblems[fault])}`);
  }
  const model = /^([^/]+)\/(.+)$/.exec(member.model)!;
  const variant = typeof member.effort === 'string' && member.effort !== 'default' ? member.effort : undefined;
  return { name: member.name, session, model: { providerID: model[1]!, id: model[2]!, ...(variant ? { variant } : {}) } };
}

/** The longest value of an environment variable on Linux (`MAX_ARG_STRLEN`), less its name. */
const MAX_CONFIG_BYTES = 128 * 1024 - 64;

/**
 * `OPENCODE_CONFIG_CONTENT`: what the guards give, and the member's agent with its system text. The permissions go at the
 * top as well as in the agent: an agent's rules are its own, so a subagent would not have them.
 */
export function memberConfig(guarded: GuardedSettings, system: string, model: string): string {
  const agents = typeof guarded.config.agents === 'object' && guarded.config.agents !== null ? guarded.config.agents : {};
  return JSON.stringify({
    ...guarded.config,
    permissions: guarded.permissions,
    model,
    default_agent: AGENT_ID,
    agents: { ...agents, [AGENT_ID]: { description: 'A member of a rein team', mode: 'primary', system, permissions: guarded.permissions } },
  });
}

/** Whether the supervisor a state file names still runs, after giving one that is ending the time to end. */
async function stillKeeps(supervisor: AgentProcess, ports: ProcessPorts): Promise<boolean> {
  for (let waited = 0; ; waited += LOOK_MS) {
    if (supervisor.pid === process.pid || ports.inspect(supervisor.pid) === 'gone' || !isSameProcess(supervisor, ports)) return false;
    if (waited >= LEAVING_MS) return true;
    await ports.wait(LOOK_MS);
  }
}

const data = (reply: unknown): unknown => (reply as { data?: unknown } | null)?.data;
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The session, with its state: whether it runs, and whether it waits for a person. */
async function ask(api: Api, session: string): Promise<SessionAnswers> {
  const of = `/api/session/${session}`;
  const [found, active, permissions, forms] = await Promise.all([of, '/api/session/active', `${of}/permission`, `${of}/form`].map((path) => api.call('GET', path)));
  const sessions = (data(active) as object | undefined) ?? {};
  return {
    session: data(found),
    running: Object.hasOwn(sessions, session),
    sessions: Object.keys(sessions).length,
    asked: array(data(permissions)).length + array(data(forms)).length > 0,
  };
}

/** Every item of a list the server pages, oldest first, and whether that is all of them. `filter` narrows it: `name=value&`. */
async function listAll(api: Api, route: string, filter = ''): Promise<{ items: unknown[]; whole: boolean }> {
  const items: unknown[] = [];
  let query = `${filter}order=asc&limit=${PAGE}`;
  for (let page = 0; page < PAGES; page++) {
    const reply = (await api.call('GET', `${route}?${query}`)) as { data?: unknown; cursor?: { next?: unknown } };
    const found = array(reply.data);
    items.push(...found);
    const next = reply.cursor?.next;
    if (found.length < PAGE || typeof next !== 'string') return { items, whole: true };
    query = `limit=${PAGE}&cursor=${encodeURIComponent(next)}`;
  }
  return { items, whole: false };
}

/** Every message of the session, oldest first. */
const messages = async (api: Api, session: string): Promise<unknown[]> => (await listAll(api, `/api/session/${session}/message`)).items;

/** The sessions of the helpers `session` started, and of theirs, at every depth: each is a session of its own. */
async function helpersOf(api: Api, session: string): Promise<unknown[]> {
  const seen = new Set([session]);
  const found: unknown[] = [];
  const parents = [session];
  for (let parent = parents.pop(); parent !== undefined; parent = parents.pop()) {
    const { items } = await listAll(api, '/api/session', `parentID=${encodeURIComponent(parent)}&`);
    for (const item of items as { id?: unknown; parentID?: unknown }[]) {
      // Looked at here too: the page after the first is asked by its cursor alone.
      if (item.parentID !== parent || typeof item.id !== 'string' || seen.has(item.id)) continue;
      seen.add(item.id);
      found.push(item);
      parents.push(item.id);
    }
  }
  return found;
}

/**
 * Takes the permissions off every session of the database that has its own: they win over the ones rein gives, and any
 * member on this provider can have written them (ADR 0021, step 2a). The list has child and archived sessions, and those
 * of every folder.
 */
async function clearPermissions(api: Api): Promise<void> {
  const { items, whole } = await listAll(api, '/api/session');
  // Too many to look at them all: one left with permissions of its own may be the one that matters.
  if (!whole) throw refused((t) => t.teamErrors.tooManySessions);
  for (const { id, permissions } of items as { id?: unknown; permissions?: unknown }[]) {
    if (permissions === undefined || permissions === null || (Array.isArray(permissions) && permissions.length === 0)) continue;
    await api.call('PATCH', `/api/session/${encodeURIComponent(String(id))}`, { permissions: [] });
  }
}

/** A folder as the system names it, links followed, so two spellings of one folder are one. */
function folderOf(path: unknown): unknown {
  try {
    return typeof path === 'string' ? realpathSync(path) : path;
  } catch {
    return path;
  }
}

/**
 * Creates the session when the server has none of that id. One that is there was in the member's hands, so it is brought
 * back to what the record says: its agent, its model and its folder. Permissions of its own, which would win over the
 * guards', are removed: asked of the session by its id too, so that this one does not rest on the list.
 */
async function openSession(api: Api, id: string, model: { providerID: string; id: string; variant?: string }, cwd: string): Promise<void> {
  const path = `/api/session/${id}`;
  let found: unknown;
  try {
    found = data(await api.call('GET', path));
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 404) throw err;
    await api.call('POST', '/api/session', { id, agent: AGENT_ID, model, location: { directory: cwd } });
    return;
  }
  const session = (found ?? {}) as { agent?: unknown; model?: { providerID?: unknown; id?: unknown; variant?: unknown }; location?: { directory?: unknown }; permissions?: unknown };
  if (array(session.permissions).length) await api.call('PATCH', path, { permissions: [] });
  if (session.agent !== AGENT_ID) await api.call('POST', `${path}/agent`, { agent: AGENT_ID });
  const { providerID, id: modelId, variant } = session.model ?? {};
  if (providerID !== model.providerID || modelId !== model.id || (variant ?? 'default') !== (model.variant ?? 'default')) await api.call('POST', `${path}/model`, { model });
  if (folderOf(session.location?.directory) !== folderOf(cwd)) await api.call('POST', `${path}/move`, { directory: cwd });
}

/** Sends the first message to a session that has none; says whether it did. */
async function kickOff(api: Api, id: string, kickoff: string): Promise<boolean> {
  // The inbox first: a prompt goes from it to the messages, so one read this way round is not missed.
  if (array(data(await api.call('GET', `/api/session/${id}/inbox`))).length || (await messages(api, id)).length) return false;
  await api.call('POST', `/api/session/${id}/prompt`, { text: kickoff });
  return true;
}

/**
 * Whether the server before this one left work undone: a turn with no end, or a prompt accepted and not read. opencode
 * writes no end for a turn cut with its server, so it is told from the session's times (ADR 0021, step 2a).
 */
async function leftUndone(api: Api, session: string): Promise<boolean> {
  let found: unknown;
  try {
    found = data(await api.call('GET', `/api/session/${session}`));
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return false;
    throw err;
  }
  if (array(data(await api.call('GET', `/api/session/${session}/inbox`))).length) return true;
  const { busy, idle } = (found as { time?: { busy?: unknown; idle?: unknown } } | undefined)?.time ?? {};
  return typeof busy === 'number' && !(typeof idle === 'number' && idle >= busy);
}

/** Brings the member's session back to the record, reads it, and tells the lead when an earlier server left work undone. */
async function takeSession(api: Api, settings: ReturnType<typeof memberSettings>, cwd: string, watch: SessionWatch, tell: (notice: LeadNotice) => void): Promise<void> {
  // Read before the session is touched: a move of it wakes a prompt that waits, and the times then tell of that turn.
  const undone = await leftUndone(api, settings.session);
  // Before the member's own session is touched: it can start others, and go on with one that is there.
  await clearPermissions(api);
  await openSession(api, settings.session, settings.model, cwd);
  watch.first(await messages(api, settings.session), await ask(api, settings.session));
  if (undone) tell({ notice: 'turn-cut', reason: 'not-rerun' });
}

/** The first message, for a session that has none; the lead is told when one given before is not there. */
async function greet(api: Api, { run, member, env, prompt }: MemberLaunch, session: string, tell: (notice: LeadNotice) => void, say: (line: string) => void): Promise<void> {
  const began = await kickOff(api, session, prompt!.kickoff);
  // Given once before, and nothing of it is there now: the database went, as with a logout.
  if (began && member.program?.opened) tell({ notice: 'conversation-lost', reason: 'started-anew' });
  if (!member.program?.opened || member.program.heldBack !== undefined) rememberOpened(run.run, member.name, env, say);
}

/** `say`, for a line that is said only the first time. */
function once(say: (line: string) => void): (line: string) => void {
  const said = new Set<string>();
  return (line) => {
    if (said.has(line)) return;
    said.add(line);
    say(line);
  };
}

/** What a killed process left: commits not brought out, and git's locks. Nothing of the member runs yet (`claim`). */
function syncLeftovers(guards: MemberGuards, say: (line: string) => void): void {
  const unsynced = guards.sync?.({ out: true, closed: true });
  if (unsynced !== undefined) say(`rein: ${unsynced}`);
}

/**
 * Keeps in the run's record that the member was given its first message: with nothing of it later, its conversation is
 * gone. Why it was once not brought back no longer holds.
 */
function rememberOpened(run: string, member: string, env: NodeJS.ProcessEnv, say: (line: string) => void): void {
  try {
    updateRun(
      run,
      (record) => {
        const program = record.members.find((one) => one.name === member && !one.removedAt)?.program;
        if (!program) return;
        program.opened = true;
        delete program.heldBack;
      },
      { dir: stateDir(env) },
    );
  } catch (err) {
    say(`rein: the record of ${member} could not be written: ${(err as Error).message}`);
  }
}

/** Where a start stands, for what the lead is told when it fails. */
interface Start {
  /** Set until the member runs, except while another process may have it. */
  tellLead: boolean;
}

/**
 * The window in dollars, as the record says now. While the record cannot be read, or has a ceiling and no window of it that
 * can be, what was last read stands: a damaged record lets nobody go.
 */
function ceilingOf({ run, env }: MemberLaunch): HoldOptions['ceiling'] {
  let last: ReturnType<HoldOptions['ceiling']> = {};
  return () => {
    try {
      const record = readRun(run.run, stateDir(env));
      const state = cleanState(record.quotaState);
      const window = state?.windows.usd;
      if (usdOf(record.options.quota) === undefined) last = {};
      else if (window !== undefined) last = { level: window.level, since: window.since, wakeAt: state!.wakeAt };
    } catch {
      // The record is being written, or is not one any more.
    }
    return last;
  };
}

/** What the record kept of an earlier process: a member can write it, so only times are taken. */
function marksOf({ program }: RunMember): HoldOptions['marks'] {
  const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
  return { ...(time(program?.asked) ? { asked: program.asked } : {}), ...(time(program?.cut) ? { cut: program.cut } : {}) };
}

function keepMarks({ run, member, env }: MemberLaunch, marks: HoldOptions['marks']): void {
  updateRun(
    run.run,
    (record) => {
      const program = record.members.find((one) => one.name === member.name && !one.removedAt)?.program;
      if (!program) return;
      delete program.asked;
      delete program.cut;
      Object.assign(program, marks);
    },
    { dir: stateDir(env) },
  );
}

/** Keeps in the record that the member was not told to go on, so the lead's process says that it sleeps. */
function keepNotWoken({ run, member, env }: MemberLaunch, say: (line: string) => void): void {
  try {
    updateRun(
      run.run,
      (record) => {
        const state = cleanState(record.quotaState);
        if (!state) return;
        const now = Date.now();
        record.quotaState = { ...state, notWoken: { ...state.notWoken, [member.name]: { reason: 'failed', at: now, wakeAt: state.wakeAt ?? now } } };
      },
      { dir: stateDir(env) },
    );
  } catch (err) {
    say(`rein: the record of ${member.name} could not be written: ${(err as Error).message}`);
  }
}

/** Writes the lead a notice about this member. */
function notifier({ run, member, env }: MemberLaunch, ports: SupervisorPorts): (notice: LeadNotice) => void {
  return ports.notify ?? (({ notice, reason }) => writeNotice(run.run, member.name, notice, reason, env));
}

/** `notifier`, for where nothing else follows: a notice that cannot be written is said in the pane, and ends nothing. */
function leadTeller(launch: MemberLaunch, ports: SupervisorPorts): (notice: LeadNotice) => void {
  const say = ports.say ?? printErr;
  const notify = notifier(launch, ports);
  return (notice) => {
    try {
      notify(notice);
    } catch (err) {
      say(`rein: the lead could not be told: ${(err as Error).message}`);
    }
  };
}

/** `outer`: the child keeps an isolation, which ignores a request to end and takes all inside with it when killed. */
async function stopProcess(child: ChildProcess, exited: Promise<unknown>, outer: boolean): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill(outer ? 'SIGKILL' : 'SIGTERM');
  const killer = setTimeout(() => child.kill('SIGKILL'), SCREEN_MS);
  try {
    await exited;
  } finally {
    clearTimeout(killer);
  }
}

/** Why the member ends. */
type End = { why: 'screen'; code: number } | { why: 'server' } | { why: 'signal' };

/** Follows the session and keeps the state file, until `stop`. */
function follow(
  server: OpencodeServer,
  session: string,
  watch: SessionWatch,
  write: () => void,
  ports: Required<Pick<SupervisorPorts, 'notify' | 'say' | 'beatMs'>> & { sync: NonNullable<MemberGuards['sync']>; spend: SpendKeeper | undefined },
): { listening: Promise<void>; stop: () => Promise<void> } {
  let stopped = false;
  let gather: NodeJS.Timeout | undefined;
  let retry: NodeJS.Timeout | undefined;
  let stream: { close: () => void } | undefined;
  let work = Promise.resolve();
  let written = '';
  let lost = false;
  let untold = '';
  let saved = '';
  let listens: () => void;
  const listening = new Promise<void>((resolve) => (listens = resolve));

  const save = (): void => {
    saved = JSON.stringify(watch.figures());
    try {
      write();
      written = '';
    } catch (err) {
      const message = (err as Error).message;
      if (message !== written) ports.say(`rein: the member's state could not be written: ${message}`);
      written = message;
    }
  };
  const ends = async (): Promise<unknown[]> => array(data(await server.api.call('GET', `/api/session/${session}/message?order=desc&limit=${ENDS_LOOKED}&type=idle`)));
  let waiting = false;
  /** The end of a turn that was last seen, and what was last said of work that could not be brought out. */
  const end = (): string => {
    const { state, stateSince, turns } = watch.figures();
    return state === 'idle' || state === 'error' ? `${turns} ${stateSince}` : '';
  };
  let ended = end();
  let unsynced: string | undefined;
  let unkept = false;
  /** For a team with a ceiling in dollars. Said once when it cannot be written, as it is written over the screen. */
  const keepSpend = async (): Promise<void> => {
    if (!ports.spend) return;
    const read = async (id: string): Promise<unknown[]> => [data(await server.api.call('GET', `/api/session/${id}`)), ...(await helpersOf(server.api, id))];
    const kept = await ports.spend.keep(read).catch(() => false);
    if (!kept && !unkept) ports.say("rein: not all of what the member's sessions cost could be read and written");
    unkept = !kept;
  };
  /** One at a time, so an older answer never lands after a newer one, and at most one more waiting: a server that hangs piles none up. */
  const refresh = (): Promise<void> => {
    if (waiting) return work;
    waiting = true;
    work = work.then(async () => {
      waiting = false;
      if (stopped) return;
      const since = watch.seq();
      try {
        watch.answers(await ask(server.api, session), since);
      } catch {
        watch.answers(undefined);
      }
      try {
        watch.models(data(await server.api.call('GET', '/api/model')));
      } catch {
        // The window of the model is only shown: what was known stays.
      }
      try {
        watch.helpers(await helpersOf(server.api, session));
      } catch {
        // Their cost is only shown: what was known stays.
      }
      await keepSpend();
      try {
        await watch.tell(ends, ports.notify);
        untold = '';
      } catch (err) {
        // Tried again at the next look; said once, since it is written over the screen.
        const message = (err as Error).message;
        if (message !== untold) ports.say(`rein: the lead could not be told yet: ${message}`);
        untold = message;
      }
      const now = end();
      const out = now !== '' && now !== ended;
      if (now !== '') ended = now;
      const why = ports.sync({ out });
      // Once for each reason: it is written over opencode's screen.
      if (why !== undefined && why !== unsynced) ports.say(`rein: ${why}`);
      if (out) unsynced = why;
      if (!stopped) save();
    });
    return work;
  };
  const soon = (): void => {
    gather ??= setTimeout(() => {
      gather = undefined;
      void refresh();
    }, GATHER_MS);
  };
  const listen = async (): Promise<void> => {
    if (stopped) return;
    try {
      const opened = await server.api.events((event) => {
        const costs = ports.spend?.heard(event) === true;
        if (watch.event(event) || costs) soon();
        // An answer streams an event for each piece of text: the file is written only when it would differ.
        else if (JSON.stringify(watch.figures()) !== saved) save();
      });
      if (stopped) return opened.close();
      stream = opened;
      // What happened while nothing was listening is not repeated: asked first, then counted again from the messages.
      if (lost) {
        await refresh();
        watch.history(await messages(server.api, session));
      }
      lost = false;
      void refresh();
      listens();
      await opened.ended;
    } catch {
      // The server is ending or is not answering: tried again below, on a stream of its own.
      stream?.close();
      listens();
    }
    lost = true;
    if (!stopped) retry = setTimeout(() => void listen(), AGAIN_MS);
  };

  void listen();
  const beat = setInterval(() => void refresh(), ports.beatMs);
  return {
    listening,
    stop: async () => {
      stopped = true;
      clearInterval(beat);
      clearTimeout(gather);
      clearTimeout(retry);
      stream?.close();
      await work;
      // The last answer may have ended since the last look.
      await keepSpend();
    },
  };
}

/** Takes the member for this process: what a supervisor that ended badly left is ended, and the state file names this one. */
async function claim(launch: MemberLaunch, ports: SupervisorPorts, { path, name, say, write }: { path: string; name: string; say: (line: string) => void; write: () => void }): Promise<void> {
  // Two processes for one member would end each other's server and write over each other's state.
  const release = lockMember(path, name);
  try {
    const left = await opencodeProgram(ports).endLeftover(launch.run, launch.member, launch.env);
    const { kept } = left;
    if (left.running) throw refused((t) => t.teamErrors.leftRunning(launch.member.name, String(kept), path));
    if (left.kept) say(`rein: ${left.kept}`);
    write();
  } finally {
    release();
  }
}

/** Ends the screen of a member whose server ended, says why, and gives the exit code. */
async function stopAfterServer(ended: { screen?: ChildProcess; screenExit?: Promise<End>; isolated: boolean; output: () => string | undefined; name: string; say: (line: string) => void }): Promise<number> {
  const { screen, screenExit, say } = ended;
  if (screen && screenExit) await stopProcess(screen, screenExit, ended.isolated);
  // The screen is gone in the middle of a frame: back to the pane's own screen and cursor, to read why.
  if (screen && process.stdout.isTTY) process.stdout.write('\x1b[?1049l\x1b[?25h\x1b[?1000l\x1b[?1006l\x1b[0m\n');
  const said = ended.output();
  const rest = said ? `\n${said}` : '';
  say(`rein: opencode's server ended, so ${ended.name} stops.${rest}`);
  return 1;
}

/** The settings and the program of a member, refused before anything starts. */
function prepared(member: RunMember, guarded: GuardedSettings, system: string): { config: string; bin: string } {
  const config = memberConfig(guarded, guarded.note === undefined ? system : `${system}\n\n${guarded.note}`, member.model!);
  // Linux takes no longer variable: spawning would fail with a bare E2BIG.
  if (Buffer.byteLength(config) > MAX_CONFIG_BYTES) throw refused((t) => t.teamErrors.systemTooLong(member.name, Buffer.byteLength(config), MAX_CONFIG_BYTES));
  const bin = findOpencode(guarded.env);
  checkVersion(bin, guarded.env);
  return { config, bin };
}

/** A server as the state file names it, so a later start can end one that was left. */
function namedServer({ pid, port }: OpencodeServer, processes: ProcessPorts): NonNullable<AgentState['server']> {
  const start = processes.startOf(pid);
  return { pid, ...(start === undefined ? {} : { start }), port };
}

/** Says what could not be ended of a server, and what was not brought over: what it committed last, after a turn that never ended too. */
function sayWhatIsLeft(started: boolean, left: string | undefined, guards: MemberGuards, say: (line: string) => void): void {
  if (left) say(`rein: ${left}`);
  const unsynced = started ? guards.sync?.({ out: true, closed: !left }) : undefined;
  if (unsynced !== undefined) say(`rein: ${unsynced}`);
}

/** Tells the lead that the member did not start, unless it already runs or another process may have it. */
function notStarted(start: Start, tell: (notice: LeadNotice) => void, reason: LeadNotice['reason'] = 'other'): void {
  if (start.tellLead) tell({ notice: 'not-started', reason });
}

async function keep(launch: MemberLaunch, ports: SupervisorPorts, start: Start): Promise<number> {
  const { run, member, cwd, env, guards, prompt } = launch;
  // Both or nothing: with no prompt opencode would run with its own, and with no guards with the user's accounts.
  if (!guards || !prompt) throw refused((t) => t.teamErrors.noPartYet(member.name, Boolean(guards)));
  const settings = memberSettings(member);
  const processes = ports.processes ?? systemProcesses();
  const say = ports.say ?? printErr;
  const notify = notifier(launch, ports);
  const beatMs = ports.beatMs ?? AGENT_STATE_BEAT_MS;

  const guarded = guards.prepare();
  const { config, bin } = prepared(member, guarded, prompt.system);

  const path = statePathOf(run.run, settings.name, env);
  const supervisor: AgentProcess = ownProcess(processes);
  const watch = new SessionWatch(settings.session);
  let named: AgentState['server'];
  const write = (): void =>
    writeState(path, { version: AGENT_STATE_VERSION, run: run.run, member: settings.name, at: Date.now(), supervisor, ...(named ? { server: named } : {}), ...watch.figures() });

  let signalled: () => void;
  const signal = new Promise<End>((resolve) => (signalled = () => resolve({ why: 'signal' })));
  let stopping = false;
  const onSignal = (): void => {
    stopping = true;
    start.tellLead = false;
    signalled();
  };
  start.tellLead = false;
  await claim(launch, ports, { path, name: settings.name, say, write });
  start.tellLead = true;
  const tell = leadTeller(launch, ports);
  for (const name of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) process.on(name, onSignal);

  let server: OpencodeServer | undefined;
  let screen: ChildProcess | undefined;
  let screenExit: Promise<End> | undefined;
  let following: ReturnType<typeof follow> | undefined;
  let delivery: ReturnType<typeof startDelivery> | undefined;
  let hold: Hold | undefined;
  const { isolation } = guarded;
  let stopKeeping: (() => void) | undefined;
  // Once for each reason: it is written over opencode's screen.
  const stopWatching = launch.watch?.(once(say));
  const serverEnded = (): Promise<number> => stopAfterServer({ screen, screenExit, isolated: isolation !== undefined, output: () => server?.output(), name: settings.name, say });
  try {
    stopKeeping = isolation?.keep();
    syncLeftovers(guards, say);
    server = await startServer({
      bin,
      cwd,
      env: { ...guarded.env, ...gitCeiling(member.worktree, guarded.env), [RUN_ENV]: run.run, [MEMBER_NAME_ENV]: settings.name, OPENCODE_CONFIG_CONTENT: config },
      lockDir: join(reinStateDir(env), 'opencode'),
      startMs: ports.startMs,
      processes,
      ...confined(isolation, cwd),
    });
    named = namedServer(server, processes);
    // Written at once: from here on a killed supervisor leaves a server that the file must name.
    write();
    await guards.ready(server.api);
    await takeSession(server.api, settings, cwd, watch, tell);
    write();
    const spend = usdOf(run.options.quota) === undefined ? undefined : spendKeeper(quotaDir(run.run, env), settings.name, settings.session);
    following = follow(server, settings.session, watch, write, { notify, say, beatMs, spend, sync: (what) => guards.sync?.(what) });
    // Stopped while it was starting: the pane may be gone, so no screen is opened.
    if (stopping) return 0;
    // Not in the member's folder: the screen would run the plugins the project holds.
    const shown = ['--server', server.url, '-s', settings.session];
    const screened = isolation?.wrap(bin, shown, { cwd: guarded.screenCwd, detached: false }) ?? { file: bin, args: shown };
    screen = spawn(screened.file, screened.args, { cwd: guarded.screenCwd, env: server.env, stdio: 'inherit' });
    screenExit = new Promise<End>((resolve) => {
      screen!.once('exit', (code) => resolve({ why: 'screen', code: code ?? 1 }));
      screen!.once('error', (err) => {
        say(`rein: opencode's screen did not open: ${err.message}`);
        resolve({ why: 'screen', code: 1 });
      });
    });
    // Sent once the events are followed, so its turn is seen from the start.
    await following.listening;
    const { api } = server;
    const { programSave: save, programWake: wake } = textsFor(run.options.lang).quota;
    const everyMs = ports.mailMs ?? MAIL_MS;
    hold = startHold({
      api,
      session: settings.session,
      member: settings.name,
      ceiling: ceilingOf(launch),
      marks: marksOf(member),
      keep: (marks) => keepMarks(launch, marks),
      guards,
      greet: () => greet(api, launch, settings.session, tell, say),
      words: { save, wake },
      notWoken: () => keepNotWoken(launch, say),
      say,
      everyMs,
    });
    await hold.start();
    // After the first message, so nothing gets in before it.
    delivery = startDelivery({ api, session: settings.session, run: run.run, member: settings.name, env, watch, guards, notify, say, everyMs, holds: hold.holds });
    start.tellLead = false;

    const end = await Promise.race([screenExit, server.exited.then((): End => ({ why: 'server' })), signal]);
    if (end.why === 'server') return await serverEnded();
    return end.why === 'screen' ? end.code : 0;
  } catch (err) {
    if (server && (await Promise.race([server.exited.then(() => true), sleep(GONE_MS, false, { ref: false })]))) {
      notStarted(start, tell);
      return await serverEnded();
    }
    throw err;
  } finally {
    stopWatching?.();
    await hold?.stop();
    await delivery?.stop();
    await following?.stop();
    if (screen && screenExit) await stopProcess(screen, screenExit, isolation !== undefined);
    const left = await server?.stop();
    stopKeeping?.();
    sayWhatIsLeft(server !== undefined, left, guards, say);
    // With its server ended there is nothing left to say: with no file the member reads as its session does.
    if (readAgentState(run.run, settings.name, env)?.supervisor.pid === process.pid) removeState(path);
    for (const name of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) process.off(name, onSignal);
  }
}

export function opencodeProgram(ports: SupervisorPorts = {}): MemberProgram {
  return {
    name: 'opencode',
    check(env) {
      checkVersion(findOpencode(env), env);
    },
    async run(launch) {
      const start: Start = { tellLead: true };
      try {
        return await keep(launch, ports, start);
      } catch (err) {
        // Nobody watches the member's pane: the lead is told that it did not start, by a code.
        notStarted(start, leadTeller(launch, ports), err instanceof StartRefused ? err.reason : 'other');
        throw err;
      } finally {
        // Also of a member refused after its view was built, which never ran in it.
        launch.guards?.release?.();
      }
    },
    async endLeftover(run, member, env) {
      const state = readAgentState(run.run, member.name, env);
      if (!state) return { ended: false };
      const processes = ports.processes ?? systemProcesses();
      // A server whose supervisor still runs is not left behind.
      if (await stillKeeps(state.supervisor, processes)) return { ended: false, kept: `process ${state.supervisor.pid} already keeps it`, running: true };
      const done = state.server ? await endServer(state.server, processes) : { ended: false };
      // A file that names a server that may still run stays: it is all that names it.
      if (!done.running) removeState(statePathOf(run.run, member.name, env));
      return done;
    },
  };
}
