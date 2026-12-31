/** What a team's start, its resume and `rein team add` show (ADR 0032): who is there, where members work, and what to type. */
import { recordedLang } from '../menu-language.js';
import { plain } from '../fs-util.js';
import { textsFor } from '../menu-texts.js';
import type { Message, Row, Words } from '../message.js';
import { homePath } from '../terminal.js';
import { timeAgo } from '../session-name.js';
import type { AddResult } from './add.js';
import { attachCommands, openMember } from './open-command.js';
import { textsFor as opencodeTexts } from './opencode/texts.js';
import type { TeamPorts } from './ports.js';
import { boardNote } from './project-board.js';
import { limitHint } from './quota.js';
import { activeMembers, type TeamRun } from './registry.js';
import type { SweepEntry } from './sweep.js';
import { workplaceOf, workplaceOfMember } from './workplace.js';
import { envIncludeToWrite } from './workspace.js';

type Next = NonNullable<Message['next']>;

/** Said of a team that makes worktrees, now or when its lead recruits: what `envIncludeToWrite` found. */
function envMissed(run: TeamRun, ports: TeamPorts): string | undefined {
  const hasWorktrees = run.options.worktrees && (Boolean(run.options.dynamic) || run.members.some((m) => m.worktree));
  return hasWorktrees ? envIncludeToWrite(run.cwd, ports.git) : undefined;
}

/** A team that has just started, before its lead opens. */
export function startedMessage(run: TeamRun, ports: TeamPorts): Message {
  const { permission, dynamic } = run.options;
  const lang = recordedLang(run.options);
  const t = textsFor(lang).teamStart;
  const members = activeMembers(run);
  const command = attachCommands(run, ports);
  const place = workplaceOf(run, ports);
  const envList = envMissed(run, ports);
  const board = boardNote(run, ports);
  const hint = limitHint(run, ports.env);
  const text: Words[] = [
    place.said,
    ...(dynamic ? [t.dynamic(dynamic.max)] : []),
    t.mode(permission ?? 'yolo'),
    ...(envList ? [{ shown: t.envNotCopied(homePath(plain(envList))), piped: t.envNotCopied(plain(envList)) }] : []),
    ...(board ? [board] : []),
  ];
  const next: Next = [
    ...(hint ? [hint] : []),
    { say: t.toCheck, commands: ['rein team status'] },
    ...place.next,
    { say: t.toStop, commands: [`rein team stop ${run.run}`] },
  ];
  return {
    mark: 'done',
    title: members.length ? t.started(run.run, members.length) : t.startedAlone(run.run),
    rows: members.map((m) => ({ cells: [m.name], piped: [m.session, command(m.name)] })),
    text,
    next,
  };
}

/** How a resume left each member. */
export interface Resumed {
  /** Up already. */
  kept: readonly string[];
  /** Started with their conversation, and without one. */
  resumed: readonly string[];
  fresh: readonly string[];
  /** What the sweep before the start did with their folders. */
  swept: readonly SweepEntry[];
  /** The lead is open, or opens next. */
  hasLead: boolean;
  /** The quota level, when it is not the ordinary one. */
  quota?: string;
}

/** Whether a row of the resume says all there is about what the sweep did: the rest is said in words of the sweep. */
export function isInRow(e: SweepEntry): boolean {
  if (e.outcome === 'reset' || e.outcome === 'unchanged') return true;
  return e.outcome === 'kept' && e.work !== undefined && !(e.note ?? e.away ?? e.refused ?? e.unconfirmed ?? e.submodule);
}

/** A team that is running again. */
export function resumedMessage(run: TeamRun, { kept, resumed, fresh, swept, hasLead, quota }: Resumed, ports: TeamPorts): Message {
  const lang = recordedLang(run.options);
  const t = textsFor(lang).teamStart;
  const members = activeMembers(run);
  const command = attachCommands(run, ports);
  const base = run.options.worktrees?.base ?? '';
  const how = (name: string): string | undefined => {
    if (resumed.includes(name)) return t.continues;
    if (fresh.includes(name)) return t.fresh;
    return kept.includes(name) ? t.kept : undefined;
  };
  const folder = (name: string): string[] => {
    const entry = swept.find((e) => e.member === name);
    if (!entry || !isInRow(entry) || entry.outcome === 'unchanged') return [];
    return [entry.outcome === 'reset' ? t.folderUpdated(base) : t.holds(entry.work!)];
  };
  const rows = members.map((m): Row => {
    const attach = openMember(m, command, ports, lang);
    return { cells: [m.name, [how(m.name) ?? t.down, ...folder(m.name)].join('; ')], piped: [m.session, ...(attach === undefined ? [] : [attach])] };
  });
  const down = members.filter((m) => how(m.name) === undefined).map((m) => m.name);
  let title = hasLead ? t.runningAgain(run.run) : t.membersAgain(run.run);
  if (down.length) title = t.runningWithout(run.run, down);
  return { mark: down.length ? undefined : 'done', title, rows, text: quota ? [quota] : [] };
}

/** What a new member does first; a pipe names the lead's session and says how to write to the member. */
function whatNext(run: TeamRun, { member, revived, resumes }: Pick<AddResult, 'member' | 'revived' | 'resumes'>): Words {
  const lang = recordedLang(run.options);
  const t = textsFor(lang).addMember;
  const lead = run.lead.session;
  // Nothing is sent to one on another program that has its conversation: it waits.
  if (revived && resumes) return member.program === undefined ? { shown: t.saysBack(t.theLead), piped: t.saysBack(lead) } : t.waits;
  const shown = t.introduces(t.theLead);
  if (revived) return { shown, piped: t.introduces(lead) };
  return { shown, piped: member.program === undefined ? t.messageIt(lead) : opencodeTexts(lang).added(lead, member.name) };
}

/** A member that `rein team add` added or brought back. */
export function addedMessage(run: TeamRun, { member, revived, removedAt, resumes }: AddResult, ports: TeamPorts): Message {
  const lang = recordedLang(run.options);
  const texts = textsFor(lang);
  const t = texts.addMember;
  const command = attachCommands(run, ports)(member.name);
  const open = openMember(member, () => command, ports, lang);
  const since = removedAt ? t.removedAgo(timeAgo(new Date(removedAt), ports.now(), texts.ago)) : '';
  const back = resumes ? t.resuming(since) : t.asNew;
  return {
    mark: 'done',
    title: revived ? t.broughtBack(member.name, run.run) : t.added(member.name, run.run),
    text: [
      ...(revived ? [back] : []),
      whatNext(run, { member, revived, resumes }),
      workplaceOfMember(run, member),
      { shown: '', piped: t.session(member.session) },
      // Not a command: the member's host is not one this rein has.
      ...(open === undefined || open === command ? [] : [open]),
    ],
    next: open === command ? [{ say: t.openIt, commands: [open] }] : [],
  };
}
