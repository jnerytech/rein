import { dirname, join } from 'node:path';
import { NOTES_INDEX } from '../notes.js';
import { UsageError } from '../errors.js';
import { DEFAULT_LANG, type LaunchOptions } from '../options.js';
import { isRepoSpecsDir } from '../storage.js';
import { projectPaths } from '../project.js';
import { isTranslated } from '../project-answers.js';
import { resolveVariant, type PersonaCatalog } from '../personas.js';
import { hostForMember, hostMissing, type SessionHost } from './host.js';
import { catalogWorkspace } from './workspace.js';
import { effectiveTuning } from '../shared/member-state.js';
import { messageFile } from '../shared/mail.js';
import { activeMembers, memberCwd, specsPath, type RunMember, type TeamRun } from './registry.js';
import { teamText } from './texts.js';

function describe(catalog: PersonaCatalog, persona: string, lang: string): string {
  const entry = catalog.get(persona);
  if (!entry) return '';
  const { variant } = resolveVariant(entry, lang);
  // The lead reads it as prompt text: a built-in is English (ADR 0016), a user's own persona as it wrote it.
  return variant.source === 'built-in' ? resolveVariant(entry, DEFAULT_LANG).variant.description : variant.description;
}

/** How a Claude session is told that a member is on another program, and so not reached with SendMessage; '' for one on Claude Code. */
function programMark(member: RunMember): string {
  return member.program ? ` ${teamText('team-teammate-program', { PROGRAM: member.program.name, NAME: member.name })}` : '';
}

/** The teammates of `reader`: a Claude member addresses them by session, one on another program by name. */
function teammateLines(run: TeamRun, catalog: PersonaCatalog, reader: RunMember): string[] {
  return activeMembers(run)
    .filter((m) => m.name !== reader.name)
    .map((m) => {
      const description = describe(catalog, m.persona, run.options.lang);
      const does = description ? `: ${description}` : '';
      const about = `${m.name} (${m.persona})${does}`;
      return reader.program ? `- ${about}` : `- ${m.session} — ${about}${programMark(m)}`;
    });
}

/**
 * What a handoff id is in this run (ADR 0006, section 3): the commit hash of the member's branch when
 * members have worktrees, else a fingerprint of the diff, which every verifier and devops recompute.
 */
export function handoffRule(run: TeamRun, shared = false): string {
  const { worktrees } = run.options;
  if (!worktrees) return teamText('team-handoff-fingerprint');
  const branch = teamText('team-handoff-worktree', { BASE: worktrees.base });
  if (!shared) return branch;
  return teamText('team-handoff-mixed', { WORKTREE: branch, CWD: run.cwd, SHARED: teamText('team-handoff-fingerprint') });
}

/** Whether a persona's members write code: the ones that get a worktree. */
function writesCode(catalog: PersonaCatalog, persona: string, lang: string): boolean {
  return catalogWorkspace(catalog)(persona, lang) === 'worktree';
}

/** Whether a run with worktrees also has code written in the shared folder, or will (ADR 0010, section 3). */
function sharesFolder(run: TeamRun, catalog: PersonaCatalog): boolean {
  const { worktrees, lang } = run.options;
  if (!worktrees) return false;
  return worktrees.newMembers === false || activeMembers(run).some((m) => !m.worktree && writesCode(catalog, m.persona, lang));
}

/** The team's workflow, who hands work to whom and how (ADR 0006): the end of every member's preamble and of the lead's description. */
export function teamWorkflow(run: TeamRun, shared = false): string {
  return teamText('team-workflow', { HANDOFF: handoffRule(run, shared) });
}

/** Where the member works, in its preamble (ADR 0005, section 7): its own worktree, the main checkout beside members' worktrees, or the shared folder. */
function workspaceLine(run: TeamRun, member: RunMember, catalog: PersonaCatalog): string {
  const { lang, worktrees } = run.options;
  if (!worktrees) return teamText('team-preamble-shared');
  if (!member.worktree) {
    const main = teamText('team-preamble-main', { RUN: run.run, BASE: worktrees.base });
    // One that writes code here (ADR 0010) also coordinates with whoever else does.
    return writesCode(catalog, member.persona, lang) ? `${main}\n${teamText('team-preamble-shared')}` : main;
  }
  return teamText('team-preamble-worktree', { WORKTREE: member.worktree.cwd, BRANCH: member.worktree.branch, BASE: worktrees.base });
}

/** What stands for a quote inside single quotes, for a POSIX shell. */
const ESCAPED_QUOTE = String.raw`'\''`;

/** `path` as one word of the member's shell, whatever the folders are named. */
const quoted = (path: string): string => `'${path.replaceAll("'", ESCAPED_QUOTE)}'`;

/** Where the researcher's reports are (ADR 0011, section 2): worked out each time, never recorded in the run. */
export const researchFolder = (run: TeamRun, env: NodeJS.ProcessEnv = process.env): string => projectPaths(run.cwd, env, () => {}).research;

/**
 * Whether a member on Claude Code is refused at once what would wait for an approval, since nobody watches its terminal
 * (ADR 0029). Only in `auto`, where it can test and commit with no approval; in the modes that ask for those it waits for
 * the person. The lead always asks.
 */
export const refusesPrompts = (permission: string): boolean => permission === 'auto';

/**
 * Whether the team writes its specs, research and notes in English (ADR 0034, section 7): only where the person has `rein read`
 * translate them. Elsewhere they could not read what the team writes.
 */
const writesEnglish = (run: TeamRun, env: NodeJS.ProcessEnv = process.env): boolean => isTranslated(run.options.lang, run.cwd, env);

/** The language of the spec template a session of the team gets. */
export const specLang = (run: TeamRun, env: NodeJS.ProcessEnv = process.env): string => (writesEnglish(run, env) ? DEFAULT_LANG : run.options.lang);

/** Where the reports are, and whether the team writes its documents in English. */
interface TeamDocuments {
  research?: string;
  english?: boolean;
}

/** Both, for the sessions of `run`. */
export const teamDocuments = (run: TeamRun, env: NodeJS.ProcessEnv = process.env): TeamDocuments => ({ research: researchFolder(run, env), english: writesEnglish(run, env) });

/** Appended to a member's persona: who it is, who its teammates are and how the team works. */
export function memberPreamble(run: TeamRun, member: RunMember, catalog: PersonaCatalog, board: string, specsTracked = false, notes?: string, { research = researchFolder(run), english = false }: TeamDocuments = {}): string {
  const others = teammateLines(run, catalog, member);
  const onAnother = member.program !== undefined;
  // Only a member on another program writes through a file: the block for Claude Code has no such names.
  const file = onAnother ? join(memberCwd(run, member), messageFile(member.name, '<name>')) : '';
  const teammates = onAnother ? 'team-preamble-teammates-opencode' : 'team-preamble-teammates';
  const preamble = teamText(onAnother ? 'team-preamble-opencode' : 'team-preamble', {
    MESSAGE_FILE: file,
    MESSAGE_ARG: quoted(file),
    NAME: member.name,
    RUN: run.run,
    SESSION: member.session,
    LEAD: run.lead.session,
    BOARD: board,
    SPECS: specsPath(run, board),
    RESEARCH: research,
    WORKSPACE: workspaceLine(run, member, catalog),
    REFUSED: refusesPrompts(run.options.permission) ? `\n${teamText('team-preamble-refused')}` : '',
    TEAMMATES: others.length
      ? teamText(teammates, { LIST: others.join('\n') })
      : teamText('team-preamble-alone'),
  });
  // The pm writes the specs, so it commits them where git tracks them (ADR 0011, section 3).
  const specs = specsPath(run, board);
  const commits = specsTracked && member.persona === 'pm' && isRepoSpecsDir(specs);
  const tracked = commits ? `\n\n${teamText('team-specs-tracked', { ROOT: dirname(dirname(specs)) })}` : '';
  // Not for a member on another program, which reads no note (ADR 0023, section 1e).
  const kept = notes && !onAnother ? `\n\n${notesText(notes)}` : '';
  const language = english ? `\n\n${teamText('team-documents-english')}` : '';
  return `${preamble}${tracked}${language}${kept}\n\n${teamWorkflow(run, sharesFolder(run, catalog))}`;
}

/** What a session is told of the team's notes, in the folder `notes` (ADR 0023, section 1c). */
function notesText(notes: string): string {
  return teamText('team-notes', { FOLDER: notes, INDEX: join(notes, NOTES_INDEX) });
}

/** What `rein team resume` did, told to the reopened lead. */
export interface ResumeNote {
  at: Date;
  /** Members brought back with their own conversation. */
  restarted: string[];
  /** Members brought back as new sessions, since they had never saved one. */
  fresh: string[];
}

/** "2026-12-10 14:05 UTC": the same in every language. */
function shortUtc(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function resumeLine(note: ResumeNote, lang: string): string {
  const parts = [teamText('team-resume', { AT: shortUtc(note.at) })];
  if (note.restarted.length) parts.push(teamText('team-resume-restarted', { MEMBERS: note.restarted.join(', ') }));
  if (note.fresh.length) parts.push(teamText('team-resume-fresh', { MEMBERS: note.fresh.join(', ') }));
  return parts.join(' ');
}

/**
 * What recruits run with, field by field: the value the team sets, else each persona's default
 * (shown in the personas list, where a persona that declares none leaves it to Claude Code).
 */
function recruitTuning(model: string | undefined, effort: string | undefined, lang: string): string {
  const vars = { MODEL: model ?? '', EFFORT: effort ?? '' };
  if (model && effort) return teamText('team-recruit-tuning-both', vars);
  if (model) return teamText('team-recruit-tuning-model', vars);
  if (effort) return teamText('team-recruit-tuning-effort', vars);
  return teamText('team-recruit-tuning-none', vars);
}

/** How the lead of a dynamic team recruits and removes members, with the run's limits. */
function dynamicPolicy(run: TeamRun): string {
  const dynamic = run.options.dynamic!;
  const lang = run.options.lang;
  return teamText('team-dynamic-policy', {
    MAX: String(dynamic.max),
    ALLOWED: dynamic.allow ? dynamic.allow.join(', ') : teamText('team-dynamic-any-persona'),
    TUNING: recruitTuning(dynamic.model ?? run.options.model, dynamic.effort ?? run.options.effort, lang),
  });
}

/** How to open a member's session: `command`; a host this rein does not have is named, not opened. */
export function attachLine(member: RunMember, command: string, host?: SessionHost, lang: string = DEFAULT_LANG): string {
  const { kind, id } = member.host;
  try {
    hostForMember(member, host);
    return command;
  } catch (err) {
    if (err instanceof UsageError) return `(${id}: ${hostMissing(kind)})`;
    throw err;
  }
}

/** What the lead is told about where members work: all in worktrees, all in the folder, or some of each. */
function worktreesLine(run: TeamRun, shared: boolean): string {
  const { worktrees } = run.options;
  const vars = { RUN: run.run, BASE: worktrees?.base ?? '', CWD: run.cwd };
  if (!worktrees) return teamText('team-description-shared', vars);
  if (!shared) return teamText('team-description-worktrees', vars);
  const next = teamText(worktrees.newMembers === false ? 'team-new-members-shared' : 'team-new-members-worktree');
  return teamText('team-description-worktrees-mixed', { ...vars, NEW_MEMBERS: next });
}

/**
 * The lead's `{{TEAM}}`: the run and, for each member, its session name and how to open it
 * (`host` is the ports' host, used for members recorded in its kind).
 */
export function teamDescription(run: TeamRun, catalog: PersonaCatalog, board: string, resume?: ResumeNote, host?: SessionHost, notes?: string, { research = researchFolder(run), english = false }: TeamDocuments = {}): string {
  const lang = run.options.lang;
  const active = activeMembers(run);
  const shared = sharesFolder(run, catalog);
  const members = active.map((m) => {
    const description = describe(catalog, m.persona, lang);
    const line = teamText('team-description-member', {
      NAME: m.name,
      PERSONA: m.persona,
      DESCRIPTION: description ? `: ${description}` : '',
      SESSION: m.session,
      // With `--run`: the person may type it anywhere.
      ATTACH: attachLine(m, `rein team attach ${m.name} --run ${run.run}`, host, lang),
      MARK: programMark(m),
    });
    return m.worktree ? `${line}\n  ${teamText('team-description-member-worktree', { BRANCH: m.worktree.branch })}` : line;
  });
  const header = active.length
    ? teamText('team-description-members', { COUNT: String(active.length) })
    : teamText('team-description-empty');
  return [
    teamText('team-description', {
      RUN: run.run,
      CWD: run.cwd,
      LEAD: run.lead.session,
      BOARD: board,
      SPECS: specsPath(run, board),
      RESEARCH: research,
      MEMBERS: [header, ...members].join('\n'),
    }),
    worktreesLine(run, shared),
    ...(refusesPrompts(run.options.permission) ? [teamText('team-description-refused')] : []),
    ...(run.options.dynamic ? ['', dynamicPolicy(run)] : []),
    ...(english ? ['', teamText('team-documents-english')] : []),
    ...(notes ? ['', notesText(notes), teamText('team-notes-lead', { RUN: run.run })] : []),
    '',
    teamWorkflow(run, shared),
    ...(resume ? [resumeLine(resume, lang)] : []),
  ].join('\n');
}

/** What the lead of a project with no context does: say once how the user sets it up (ADR 0015, section 1). */
export function projectSetup(): string {
  return teamText('team-context-none');
}

/**
 * First message of a member session. An interactive session does nothing until it gets one, so
 * without it a member would never introduce itself (and Claude Code would not save the session).
 */
export function memberKickoff(run: TeamRun, member: RunMember): string {
  const late = member.addedAt > run.startedAt;
  if (member.program) return teamText(late ? 'team-kickoff-late-opencode' : 'team-kickoff-opencode');
  return teamText(late ? 'team-kickoff-late' : 'team-kickoff', { LEAD: run.lead.session });
}

/** A member brought back with `rein team add`; `removedAt` is when it had been removed. */
export interface Revival {
  removedAt?: string;
}

/** A member restarted by `rein team refresh`; `files` are the context files in its new prompt. */
export interface Refresh {
  refreshed: true;
  files?: string[];
}

/** Why a member's process starts, when its first message says so. */
export type MemberEvent = Revival | Refresh;

/** First message of a member restarted by `rein team refresh`. */
export function memberRefreshNotice(run: TeamRun, files: string[]): string {
  return teamText('team-refresh', {
    FILES: files.length ? ` ${teamText('team-refresh-files', { FILES: files.join(', ') })}` : '',
  });
}

/** What the lead of a project with context does about it: tell the user when a line looks wrong, never write it (ADR 0015, section 1). */
export function projectContext(): string {
  return teamText('team-context');
}

/** First message of a member brought back with its conversation (once: resume does not repeat it). */
export function memberRevivalNotice(run: TeamRun, member: RunMember, removedAt?: string): string {
  const when = removedAt ? new Date(removedAt) : undefined;
  const valid = when && !Number.isNaN(when.getTime()) ? shortUtc(when) : undefined;
  return teamText('team-revival', {
    RUN: run.run,
    LEAD: run.lead.session,
    REMOVED: valid ? ` ${teamText('team-revival-removed', { REMOVED_AT: valid })}` : '',
  });
}

/**
 * Launch options for a member session in the team's mode: a saved conversation resumed with no first
 * message (or, when it was just brought back or refreshed, with the notice that says so); without
 * one, a new named session that introduces itself. Never with Remote Control: only the lead is listed
 * on claude.ai and the app, not every background member.
 */
export function memberLaunchOptions(run: TeamRun, member: RunMember, resumeId?: string, event?: MemberEvent): LaunchOptions {
  const notice = () => {
    if (!event) return [];
    return ['refreshed' in event ? memberRefreshNotice(run, event.files ?? []) : memberRevivalNotice(run, member, event.removedAt)];
  };
  const first = resumeId ? notice() : [memberKickoff(run, member)];
  return {
    persona: member.persona,
    ...replyOf(run),
    permission: run.options.permission,
    ...effectiveTuning(run, member),
    autocompact: member.autocompact,
    ...sessionChoice(resumeId),
    name: member.session,
    passthrough: first,
    remoteControl: false,
    repoOnly: run.options.repoOnly,
  };
}

/** The team's language, and whether the person chose it. */
const replyOf = (run: TeamRun): Pick<LaunchOptions, 'lang' | 'langChosen'> => ({ lang: run.options.lang, ...(run.options.langChosen === true ? { langChosen: true } : {}) });

function sessionChoice(resumeId: string | undefined): Pick<LaunchOptions, 'session' | 'resumeId'> {
  return resumeId ? { session: 'resume', resumeId } : { session: 'new' };
}

/** Launch options for the lead: a new named session, or `resumeId` resumed under the same name. */
export function leadLaunchOptions(run: TeamRun, resumeId?: string): LaunchOptions {
  return {
    persona: run.lead.persona,
    ...replyOf(run),
    permission: run.options.permission,
    ...effectiveTuning(run, run.lead),
    autocompact: run.lead.autocompact,
    ...sessionChoice(resumeId),
    name: run.lead.session,
    passthrough: [],
    repoOnly: run.options.repoOnly,
  };
}

/**
 * Environment for background members: they must not grab the IDE connection of the terminal
 * rein was started from (Claude Code inherits it through these variables).
 */
export const MEMBER_ENV: Record<string, string | undefined> = {
  CLAUDE_CODE_AUTO_CONNECT_IDE: 'false',
  CLAUDE_CODE_SSE_PORT: undefined,
  ENABLE_IDE_INTEGRATION: undefined,
};
