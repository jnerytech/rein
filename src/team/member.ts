import { dirname } from 'node:path';
import { UsageError } from '../args.js';
import { DEFAULT_LANG, type LaunchOptions } from '../options.js';
import type { ProjectSetup } from '../project.js';
import { isRepoSpecsDir, type StorageMode } from '../storage.js';
import { resolveVariant, type PersonaCatalog } from '../personas.js';
import { hostForMember, hostMissing, type SessionHost } from './host.js';
import { catalogWorkspace } from './workspace.js';
import { effectiveTuning } from '../shared/member-state.js';
import { activeMembers, hostOf, specsPath, type RunMember, type TeamRun } from './registry.js';
import { teamText } from './texts.js';

function describe(catalog: PersonaCatalog, persona: string, lang: string): string {
  const entry = catalog.get(persona);
  if (!entry) return '';
  const { variant } = resolveVariant(entry, lang);
  // The lead reads it as prompt text: a built-in is English (ADR 0016), a user's own persona as it wrote it.
  return variant.source === 'built-in' ? resolveVariant(entry, DEFAULT_LANG).variant.description : variant.description;
}

function teammateLines(run: TeamRun, catalog: PersonaCatalog, except?: string): string[] {
  return activeMembers(run)
    .filter((m) => m.name !== except)
    .map((m) => {
      const description = describe(catalog, m.persona, run.options.lang);
      return `- ${m.session} — ${m.name} (${m.persona})${description ? `: ${description}` : ''}`;
    });
}

/**
 * What a handoff id is in this run (ADR 0006, section 3): the commit hash of the member's branch when
 * members have worktrees, else a fingerprint of the diff, which every verifier and devops recompute.
 */
export function handoffRule(run: TeamRun, shared = false): string {
  const { lang, worktrees } = run.options;
  if (!worktrees) return teamText('team-handoff-fingerprint', lang);
  const branch = teamText('team-handoff-worktree', lang, { BASE: worktrees.base });
  if (!shared) return branch;
  return teamText('team-handoff-mixed', lang, { WORKTREE: branch, CWD: run.cwd, SHARED: teamText('team-handoff-fingerprint', lang) });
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
  return teamText('team-workflow', run.options.lang, { HANDOFF: handoffRule(run, shared) });
}

/** Where the member works, in its preamble (ADR 0005, section 7): its own worktree, the main checkout beside members' worktrees, or the shared folder. */
function workspaceLine(run: TeamRun, member: RunMember, catalog: PersonaCatalog): string {
  const { lang, worktrees } = run.options;
  if (!worktrees) return teamText('team-preamble-shared', lang);
  if (!member.worktree) {
    const main = teamText('team-preamble-main', lang, { RUN: run.run, BASE: worktrees.base });
    // One that writes code here (ADR 0010) also coordinates with whoever else does.
    return writesCode(catalog, member.persona, lang) ? `${main}\n${teamText('team-preamble-shared', lang)}` : main;
  }
  return teamText('team-preamble-worktree', lang, { WORKTREE: member.worktree.cwd, BRANCH: member.worktree.branch, BASE: worktrees.base });
}

/** Appended to a member's persona: who it is, who its teammates are and how the team works. */
export function memberPreamble(run: TeamRun, member: RunMember, catalog: PersonaCatalog, board: string, specsTracked = false): string {
  const lang = run.options.lang;
  const others = teammateLines(run, catalog, member.name);
  const preamble = teamText('team-preamble', lang, {
    NAME: member.name,
    RUN: run.run,
    SESSION: member.session,
    LEAD: run.lead.session,
    BOARD: board,
    SPECS: specsPath(run, board),
    WORKSPACE: workspaceLine(run, member, catalog),
    TEAMMATES: others.length
      ? teamText('team-preamble-teammates', lang, { LIST: others.join('\n') })
      : teamText('team-preamble-alone', lang),
  });
  // The pm writes the specs, so it commits them where git tracks them (ADR 0011, section 3).
  const specs = specsPath(run, board);
  const commits = specsTracked && member.persona === 'pm' && isRepoSpecsDir(specs);
  const tracked = commits ? `\n\n${teamText('team-specs-tracked', lang, { ROOT: dirname(dirname(specs)) })}` : '';
  return `${preamble}${tracked}\n\n${teamWorkflow(run, sharesFolder(run, catalog))}`;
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
  const parts = [teamText('team-resume', lang, { AT: shortUtc(note.at) })];
  if (note.restarted.length) parts.push(teamText('team-resume-restarted', lang, { MEMBERS: note.restarted.join(', ') }));
  if (note.fresh.length) parts.push(teamText('team-resume-fresh', lang, { MEMBERS: note.fresh.join(', ') }));
  return parts.join(' ');
}

/**
 * What recruits run with, field by field: the value the team sets, else each persona's default
 * (shown in the personas list, where a persona that declares none leaves it to Claude Code).
 */
function recruitTuning(model: string | undefined, effort: string | undefined, lang: string): string {
  const vars = { MODEL: model ?? '', EFFORT: effort ?? '' };
  if (model && effort) return teamText('team-recruit-tuning-both', lang, vars);
  if (model) return teamText('team-recruit-tuning-model', lang, vars);
  if (effort) return teamText('team-recruit-tuning-effort', lang, vars);
  return teamText('team-recruit-tuning-none', lang, vars);
}

/** How the lead of a dynamic team recruits and removes members, with the run's limits. */
function dynamicPolicy(run: TeamRun): string {
  const dynamic = run.options.dynamic!;
  const lang = run.options.lang;
  return teamText('team-dynamic-policy', lang, {
    MAX: String(dynamic.max),
    ALLOWED: dynamic.allow ? dynamic.allow.join(', ') : teamText('team-dynamic-any-persona', lang),
    TUNING: recruitTuning(dynamic.model ?? run.options.model, dynamic.effort ?? run.options.effort, lang),
  });
}

/** How to open a member's session; a host this rein does not have is named, not opened. */
export function attachLine(member: RunMember, host?: SessionHost, lang: string = DEFAULT_LANG): string {
  const { kind, id } = hostOf(member);
  try {
    return hostForMember(member, host).attachHint(id);
  } catch (err) {
    if (err instanceof UsageError) return `(${id}: ${hostMissing(kind, lang)})`;
    throw err;
  }
}

/** What the lead is told about where members work: all in worktrees, all in the folder, or some of each. */
function worktreesLine(run: TeamRun, shared: boolean): string {
  const { lang, worktrees } = run.options;
  const vars = { RUN: run.run, BASE: worktrees?.base ?? '', CWD: run.cwd };
  if (!worktrees) return teamText('team-description-shared', lang, vars);
  if (!shared) return teamText('team-description-worktrees', lang, vars);
  const next = teamText(worktrees.newMembers === false ? 'team-new-members-shared' : 'team-new-members-worktree', lang);
  return teamText('team-description-worktrees-mixed', lang, { ...vars, NEW_MEMBERS: next });
}

/**
 * The lead's `{{TEAM}}`: the run and, for each member, its session name and how to open it
 * (`attachHint` of its host; `host` is the ports' host, used for members recorded in its kind).
 */
export function teamDescription(run: TeamRun, catalog: PersonaCatalog, board: string, resume?: ResumeNote, host?: SessionHost): string {
  const lang = run.options.lang;
  const active = activeMembers(run);
  const shared = sharesFolder(run, catalog);
  const members = active.map((m) => {
    const description = describe(catalog, m.persona, lang);
    const line = teamText('team-description-member', lang, {
      NAME: m.name,
      PERSONA: m.persona,
      DESCRIPTION: description ? `: ${description}` : '',
      SESSION: m.session,
      ATTACH: attachLine(m, host, lang),
    });
    return m.worktree ? `${line}\n  ${teamText('team-description-member-worktree', lang, { BRANCH: m.worktree.branch })}` : line;
  });
  const header = active.length
    ? teamText('team-description-members', lang, { COUNT: String(active.length) })
    : teamText('team-description-empty', lang);
  return [
    teamText('team-description', lang, {
      RUN: run.run,
      CWD: run.cwd,
      LEAD: run.lead.session,
      BOARD: board,
      SPECS: specsPath(run, board),
      MEMBERS: [header, ...members].join('\n'),
    }),
    worktreesLine(run, shared),
    ...(run.options.dynamic ? ['', dynamicPolicy(run)] : []),
    '',
    teamWorkflow(run, shared),
    ...(resume ? [resumeLine(resume, lang)] : []),
  ].join('\n');
}

/** What a lead's texts say of where the project's rein files live (ADR 0007, section 6; ADR 0011, section 1). */
export interface StorageNote {
  /** Where the context goes: `repo` makes the lead move approved context into `.rein/context/` (`{{CONTEXT_SAVE}}`). */
  mode: StorageMode;
  /** This machine has not chosen whether git tracks `.rein/`, so the setup asks the user once. */
  ask: boolean;
}

const EXTERNAL: StorageNote = { mode: 'external', ask: false };

/** The `{{CONTEXT_SAVE}}` step: after a space, in repo mode; nothing in external mode. */
function contextSave(lang: string, context: string, { mode }: StorageNote): string {
  return mode === 'repo' ? ` ${teamText('team-context-save', lang, { CONTEXT: context })}` : '';
}

/** The setup phase a lead runs first, in a project with no context yet (ADR 0003, section 3). */
export function projectSetup(lang: string, { context, global }: ProjectSetup, storage: StorageNote = EXTERNAL): string {
  return [
    teamText('project-setup', lang, { CONTEXT: context, CONTEXT_SAVE: contextSave(lang, context, storage) }),
    ...(storage.ask ? [teamText('project-setup-storage', lang, { CONTEXT: context })] : []),
    ...(global === undefined ? [] : [teamText('project-setup-global', lang, { GLOBAL: global })]),
  ].join('\n\n');
}

/**
 * First message of a member session. An interactive session does nothing until it gets one, so
 * without it a member would never introduce itself (and Claude Code would not save the session).
 */
export function memberKickoff(run: TeamRun, member: RunMember): string {
  const late = member.addedAt > run.startedAt;
  return teamText(late ? 'team-kickoff-late' : 'team-kickoff', run.options.lang, { LEAD: run.lead.session });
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
  const lang = run.options.lang;
  return teamText('team-refresh', lang, {
    FILES: files.length ? ` ${teamText('team-refresh-files', lang, { FILES: files.join(', ') })}` : '',
  });
}

/** What the lead of a project with context does about it, after the setup (ADR 0003, section 4). */
export function projectContext(lang: string, context: string, storage: StorageNote = EXTERNAL): string {
  return teamText('team-context', lang, { CONTEXT: context, CONTEXT_SAVE: contextSave(lang, context, storage) });
}

/** First message of a member brought back with its conversation (once: resume does not repeat it). */
export function memberRevivalNotice(run: TeamRun, member: RunMember, removedAt?: string): string {
  const lang = run.options.lang;
  const when = removedAt ? new Date(removedAt) : undefined;
  const valid = when && !Number.isNaN(when.getTime()) ? shortUtc(when) : undefined;
  return teamText('team-revival', lang, {
    RUN: run.run,
    LEAD: run.lead.session,
    REMOVED: valid ? ` ${teamText('team-revival-removed', lang, { REMOVED_AT: valid })}` : '',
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
    lang: run.options.lang,
    permission: run.options.permission,
    ...effectiveTuning(run, member),
    autocompact: member.autocompact ?? run.options.autocompact,
    ...sessionChoice(resumeId),
    name: member.session,
    passthrough: first,
    remoteControl: false,
  };
}

function sessionChoice(resumeId: string | undefined): Pick<LaunchOptions, 'session' | 'resumeId'> {
  return resumeId ? { session: 'resume', resumeId } : { session: 'new' };
}

/** Launch options for the lead: a new named session, or `resumeId` resumed under the same name. */
export function leadLaunchOptions(run: TeamRun, resumeId?: string): LaunchOptions {
  return {
    persona: run.lead.persona,
    lang: run.options.lang,
    permission: run.options.permission,
    ...effectiveTuning(run, run.lead),
    autocompact: run.lead.autocompact ?? run.options.autocompact,
    ...sessionChoice(resumeId),
    name: run.lead.session,
    passthrough: [],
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
