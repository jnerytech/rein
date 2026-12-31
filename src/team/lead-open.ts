/**
 * Where the lead of a team opens and what the user's terminal says of it, for a start, a resume, `attach lead` and
 * `--print-cmd` (ADR 0027, sections 1, 3 and 4). The step of the plan that starts it is made in `start.ts`.
 */
import { recordedLang } from '../menu-language.js';
import { type AccountSource, type MenuTexts, textsFor } from '../menu-texts.js';
import { attention } from '../message.js';
import { checkFolder, runFolder } from './account.js';
import { readLeadEnd } from './lead-end.js';
import { leadPlace } from './lead-place.js';
import { markWaiting, reopenedSince, takeRestartRequest } from './lead-wait.js';
import { attachCommands } from './open-command.js';
import type { TeamPorts } from './ports.js';
import type { RunMember, TeamRun } from './registry.js';
import { isDown, isLeadInTmux, memberState } from './run-state.js';

/**
 * Whether the lead this command opens goes to tmux (`leadPlace`), saying why when the account keeps it in the terminal.
 */
export function opensInTmux(lang: string, source: AccountSource, interactive: boolean, ports: TeamPorts): boolean {
  const found = leadPlace({ env: ports.env, platform: ports.platform ?? process.platform, interactive, source, host: ports.host });
  if (found.place === 'terminal' && found.why === 'provider') ports.out.show(attention(textsFor(lang).leadTmux.providerInTerminal));
  return found.place === 'tmux';
}

/** Where the account of the folder comes from, for a command that only prints: a folder that cannot be read is told by the account's own line. */
export function printedSource(run: TeamRun, env: NodeJS.ProcessEnv): AccountSource {
  try {
    return checkFolder(runFolder(run, env), undefined).source;
  } catch {
    return 'claude.ai';
  }
}

/** What there is to do with the lead of a run that a command is to open (ADR 0027, section 4). */
export type LeadWay =
  /** It runs in tmux: this terminal attaches to it. */
  | { way: 'attach' }
  /** It is open in another terminal, and is left there; `state` is what Claude Code says of it. */
  | { way: 'elsewhere'; state: string }
  /** It is to be started: in tmux, or in this terminal. */
  | { way: 'tmux' | 'terminal' };

/** Where the lead of `run` is, or where it opens. The host is asked first: Claude Code's list of sessions is per account folder. */
export function leadWay(run: TeamRun, source: AccountSource, interactive: boolean, ports: TeamPorts): LeadWay {
  if (isLeadInTmux(run, ports)) return { way: 'attach' };
  const state = ports.claude.liveState(run.lead.session);
  if (state !== undefined) return { way: 'elsewhere', state };
  return { way: opensInTmux(recordedLang(run.options), source, interactive, ports) ? 'tmux' : 'terminal' };
}

/** The run's record; undefined when it cannot be read, as after a removal from another terminal. */
function recordOf(run: string, ports: TeamPorts): TeamRun | undefined {
  try {
    return ports.runs.read(run);
  } catch {
    return undefined;
  }
}

/** How to open the lead of `run` from where the person typed: with no record to tell it by, the whole command. */
function attachLeadCommand(run: string, ports: TeamPorts): string {
  const record = recordOf(run, ports);
  return record ? attachCommands(record, ports)('lead') : `rein team attach lead --run ${run}`;
}

/**
 * How many of `members` run now; undefined when the host does not tell. One whose host this rein cannot ask about counts
 * as running, as in `isRunActive`.
 */
function runningCount(members: readonly RunMember[], ports: TeamPorts): number | undefined {
  try {
    return members.filter((m) => !isDown(memberState(m, ports))).length;
  } catch {
    return undefined;
  }
}

/** What the user's terminal says when the lead has closed and the team goes on. */
export function closingNotice(run: string, lang: string, ports: TeamPorts): void {
  const t = textsFor(lang).launch;
  const left = recordOf(run, ports);
  const title = t.teamTitle(run);
  const comeBack = [t.comeBack, `rein team resume ${run}`] as const;
  // A stopped team runs nothing; named, it can still be resumed.
  if (left?.stoppedAt) return ports.out.notice({ title, line: t.stopped, commands: [comeBack] });
  // A dynamic team's lead may end with no member recruited, or all removed: nothing runs in the background then.
  const members = left?.members.filter((m) => !m.removedAt);
  const stop = [t.stop, `rein team stop ${run}`] as const;
  ports.out.notice({
    title,
    line: members?.length === 0 ? t.noMembers : t.stillRunning(members && runningCount(members, ports)),
    commands: members?.length === 0 ? [comeBack, stop] : [comeBack, [t.see, `rein team status ${run}`], stop],
  });
}

/** How a lead that failed ended, with its last lines. */
function sayLeadFailed(hostId: string, code: number | undefined, texts: MenuTexts, ports: TeamPorts): void {
  ports.out.show(attention(code === undefined ? texts.leadTmux.endedUnknown : texts.leadTmux.endedWith(code)));
  for (const line of ports.host.lastLines?.(hostId) ?? []) ports.out.warn(`  ${line}`);
}

/**
 * Whether the lead runs. The host says it; one that says how it ended exits right after and is waited for, since a file
 * beside a lead that keeps running is not its own (a member can write it).
 */
function isLeadUp(run: string, hostId: string, ports: TeamPorts): boolean {
  const runs = (): boolean => ports.host.probe(hostId) === 'running';
  if (readLeadEnd(run, ports.env) !== undefined) for (let tries = 0; tries < 20 && runs(); tries++) ports.sleep(100);
  return runs();
}

/**
 * Attaches to the lead and waits. While it waits, the lead's `/restart` can send this terminal back to ask what waits
 * (ADR 0033, section 5). One written before is not for this rein, and a switch-client waits for nothing: it returns at once.
 */
function attachWaiting(run: string, hostId: string, ports: TeamPorts): number {
  takeRestartRequest(run, ports.env);
  const waited = markWaiting(run, ports.env);
  try {
    return ports.host.attach(hostId);
  } finally {
    waited();
  }
}

/** Says that the lead goes on, with how to come back and how to stop it; gives `code` back. */
function sayLeadGoesOn(run: string, lang: string, line: string, code: number, ports: TeamPorts): number {
  const t = textsFor(lang).launch;
  ports.out.notice({ title: t.teamTitle(run), line, commands: [[t.comeBack, attachLeadCommand(run, ports)], [t.stop, `rein team stop ${run}`]] });
  return code;
}

/** Says how the lead ended, with its last lines when it failed, and gives the exit code of that. */
function sayLeadEnded(run: string, hostId: string, lang: string, ports: TeamPorts): number {
  const texts = textsFor(lang);
  const record = recordOf(run, ports);
  const code = readLeadEnd(run, ports.env);
  // A stop ends the lead: nothing failed.
  const failed = !record?.stoppedAt && code !== 0;
  if (failed) sayLeadFailed(hostId, code, texts, ports);
  ports.host.stopIfExited?.(hostId);
  // A first start in which `claude` never ran has forgotten the run: there is nothing to come back to.
  if (record) closingNotice(run, lang, ports);
  return failed ? (code ?? 1) : 0;
}

/**
 * Opens the lead's session in this terminal and waits; then says that the lead goes on, or how it ended: with its last
 * lines when it failed (ADR 0027, section 3). Gives the exit code rein ends with.
 */
export function openLead({ run, hostId, lang }: { run: string; hostId: string; lang: string }, ports: TeamPorts): number {
  const texts = textsFor(lang);
  const isUp = (): boolean => isLeadUp(run, hostId, ports);
  let attachedAt = 0;
  const attach = (): number => {
    attachedAt = ports.now().getTime();
    return attachWaiting(run, hostId, ports);
  };
  // A lead that has ended sends nobody back any more: there is nothing to attach to.
  const attached = isUp() ? attach() : undefined;
  if (attached === 0 && takeRestartRequest(run, ports.env) && isUp()) {
    ports.restart({ run, hostId, occasion: 'asked' });
    return 0;
  }
  // Another terminal's `/restart` closed it to open it again: nothing ended here.
  const isReopened = attached !== undefined && reopenedSince(run, attachedAt, ports.env) && !recordOf(run, ports)?.stoppedAt;
  if (isReopened) return sayLeadGoesOn(run, lang, texts.leadTmux.reopened, 0, ports);
  if (attached !== undefined && isUp()) return sayLeadGoesOn(run, lang, attached === 0 ? texts.leadTmux.goesOn : texts.leadTmux.notOpened, attached, ports);
  return sayLeadEnded(run, hostId, lang, ports);
}
