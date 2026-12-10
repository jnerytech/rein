import { UsageError } from '../args.js';
import type { LaunchOptions } from '../options.js';
import { resolveVariant, type PersonaCatalog } from '../personas.js';
import { hostForMember, type SessionHost } from './host.js';
import { activeMembers, hostOf, type RunMember, type TeamRun } from './registry.js';
import { teamText } from './texts.js';

function describe(catalog: PersonaCatalog, persona: string, lang: string): string {
  const entry = catalog.get(persona);
  return entry ? resolveVariant(entry, lang).variant.description : '';
}

function teammateLines(run: TeamRun, catalog: PersonaCatalog, except?: string): string[] {
  return activeMembers(run)
    .filter((m) => m.name !== except)
    .map((m) => {
      const description = describe(catalog, m.persona, run.options.lang);
      return `- ${m.session} — ${m.name} (${m.persona})${description ? `: ${description}` : ''}`;
    });
}

/** Appended to a member's persona: who it is, who its teammates are and how the team works. */
export function memberPreamble(run: TeamRun, member: RunMember, catalog: PersonaCatalog): string {
  const lang = run.options.lang;
  const others = teammateLines(run, catalog, member.name);
  return teamText('team-preamble', lang, {
    NAME: member.name,
    RUN: run.run,
    SESSION: member.session,
    COORDINATOR: run.coordinator.session,
    TEAMMATES: others.length
      ? teamText('team-preamble-teammates', lang, { LIST: others.join('\n') })
      : teamText('team-preamble-alone', lang),
  });
}

/** What `rein team resume` did, told to the reopened coordinator. */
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

/** How the coordinator of a dynamic team recruits and removes members, with the run's limits. */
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
export function attachLine(member: RunMember, host?: SessionHost): string {
  const { kind, id } = hostOf(member);
  try {
    return hostForMember(member, host).attachHint(id);
  } catch (err) {
    if (err instanceof UsageError) return `(${kind} session ${id}; this rein cannot open it)`;
    throw err;
  }
}

/**
 * The coordinator's `{{TEAM}}`: the run and, for each member, its session name and how to open it
 * (`attachHint` of its host; `host` is the ports' host, used for members recorded in its kind).
 */
export function teamDescription(run: TeamRun, catalog: PersonaCatalog, resume?: ResumeNote, host?: SessionHost): string {
  const lang = run.options.lang;
  const active = activeMembers(run);
  const members = active.map((m) => {
    const description = describe(catalog, m.persona, lang);
    return teamText('team-description-member', lang, {
      NAME: m.name,
      PERSONA: m.persona,
      DESCRIPTION: description ? `: ${description}` : '',
      SESSION: m.session,
      ATTACH: attachLine(m, host),
    });
  });
  const header = active.length
    ? teamText('team-description-members', lang, { COUNT: String(active.length) })
    : teamText('team-description-empty', lang);
  return [
    teamText('team-description', lang, {
      RUN: run.run,
      CWD: run.cwd,
      COORDINATOR: run.coordinator.session,
      MEMBERS: [header, ...members].join('\n'),
    }),
    ...(run.options.dynamic ? ['', dynamicPolicy(run)] : []),
    ...(resume ? [resumeLine(resume, lang)] : []),
  ].join('\n');
}

/**
 * First message of a member session. An interactive session does nothing until it gets one, so
 * without it a member would never introduce itself (and Claude Code would not save the session).
 */
export function memberKickoff(run: TeamRun, member: RunMember): string {
  const late = member.addedAt > run.startedAt;
  return teamText(late ? 'team-kickoff-late' : 'team-kickoff', run.options.lang, { COORDINATOR: run.coordinator.session });
}

/** A member brought back with `rein team add`; `removedAt` is when it had been removed. */
export interface Revival {
  removedAt?: string;
}

/** First message of a member brought back with its conversation (once: resume does not repeat it). */
export function memberRevivalNotice(run: TeamRun, member: RunMember, removedAt?: string): string {
  const lang = run.options.lang;
  const when = removedAt ? new Date(removedAt) : undefined;
  const valid = when && !Number.isNaN(when.getTime()) ? shortUtc(when) : undefined;
  return teamText('team-revival', lang, {
    RUN: run.run,
    COORDINATOR: run.coordinator.session,
    REMOVED: valid ? ` ${teamText('team-revival-removed', lang, { REMOVED_AT: valid })}` : '',
  });
}

/**
 * Launch options for a member session in the team's mode: a saved conversation resumed with no first
 * message (or, when it was just brought back, with the notice that it is back); without one, a new
 * named session that introduces itself.
 */
export function memberLaunchOptions(run: TeamRun, member: RunMember, resumeId?: string, revival?: Revival): LaunchOptions {
  const first = resumeId ? (revival ? [memberRevivalNotice(run, member, revival.removedAt)] : []) : [memberKickoff(run, member)];
  return {
    persona: member.persona,
    lang: run.options.lang,
    permission: run.options.permission,
    model: member.model ?? run.options.model,
    effort: member.effort ?? run.options.effort,
    ...sessionChoice(resumeId),
    name: member.session,
    passthrough: first,
  };
}

function sessionChoice(resumeId: string | undefined): Pick<LaunchOptions, 'session' | 'resumeId'> {
  return resumeId ? { session: 'resume', resumeId } : { session: 'new' };
}

/** Launch options for the coordinator: a new named session, or `resumeId` resumed under the same name. */
export function coordinatorLaunchOptions(run: TeamRun, resumeId?: string): LaunchOptions {
  return {
    persona: run.coordinator.persona,
    lang: run.options.lang,
    permission: run.options.permission,
    model: run.coordinator.model ?? run.options.model,
    effort: run.coordinator.effort ?? run.options.effort,
    ...sessionChoice(resumeId),
    name: run.coordinator.session,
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
