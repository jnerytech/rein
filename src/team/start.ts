import { UsageError } from '../args.js';
import { contextRoot } from '../context.js';
import { claudeBin } from '../launch.js';
import { textsFor } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import type { PersonaCatalog } from '../personas.js';
import { projectTeamNotice, validateTeam, type TeamDef } from './definition.js';
import { attachLine } from './member.js';
import { realPorts, type TeamPorts } from './ports.js';
import { activeMembers, hostOf, memberCwd, type RunMember, type TeamRun } from './registry.js';
import { ClaimTakenError, leadExec, describePlan, runPlan, type Plan, type Step } from './plan.js';
import { catalogTuning, createRun } from './run-factory.js';
import { catalogWorkspace, missingWorktrees } from './workspace.js';
import { leadArgs, forwardedEnv, memberArgs, memberCommand } from './session-args.js';

export interface StartOptions {
  printCmd?: boolean;
  cwd?: string;
  /** The definition's file when it is a project team (`.rein/teams`), which the repository chose. */
  projectFile?: string;
}

/**
 * Background members can not answer Claude Code's trust prompt, so their folder must be trusted: the
 * folder itself or a parent, or the main worktree's root, since Claude Code trusts a worktree of a
 * trusted repository (ADR 0005, section 6).
 */
export function requireTrusted(cwd: string, ports: TeamPorts = realPorts()): void {
  if (!ports.claude.isTrusted(cwd) && !ports.claude.isTrusted(contextRoot(cwd))) {
    throw new UsageError(
      `Claude Code has not trusted ${cwd} yet, and background members cannot answer its trust prompt. ` +
        'Run "rein --plain" here once, accept the prompt, exit, and run the command again.',
    );
  }
}

/**
 * The trust `members` need before their sessions start. Members in the main checkout need `run.cwd`
 * (`requireTrusted`). Members with a worktree need the repository root: Claude Code trusts a worktree
 * through the repository it belongs to, so a trusted subfolder is not enough (ADR 0005, section 6).
 */
export function requireTrustedMembers(run: TeamRun, members: readonly RunMember[], ports: TeamPorts = realPorts()): void {
  if (members.some((m) => !m.worktree)) requireTrusted(run.cwd, ports);
  if (!members.some((m) => m.worktree)) return;
  const root = contextRoot(run.cwd);
  if (!ports.claude.isTrusted(root)) {
    throw new UsageError(
      `Claude Code has not trusted ${root} yet, and members in a git worktree need it: trust the repository root, not only a subfolder. ` +
        'Run "rein --plain" there once, accept the prompt, exit, and run the command again.',
    );
  }
}

/** Says once that uncommitted work of the main checkout is not in the members' worktrees. */
function warnUncommitted(run: TeamRun, ports: TeamPorts): void {
  if (!missingWorktrees(run, run.members).length) return;
  const status = ports.git(run.cwd, ['status', '--porcelain']);
  if (status.ok && status.out.trim()) ports.out.warn(`rein: uncommitted changes in ${run.cwd} are not in members' worktrees`);
}

export function printMembers(run: TeamRun, ports: TeamPorts = realPorts()): void {
  const members = activeMembers(run);
  const nameWidth = Math.max(...members.map((m) => m.name.length));
  const sessionWidth = Math.max(...members.map((m) => m.session.length));
  const { lang } = run.options;
  const { session } = textsFor(lang).launch;
  for (const m of members) {
    ports.out.info(`   ${m.name.padEnd(nameWidth)}   ${session} ${m.session.padEnd(sessionWidth)}   ${attachLine(m, ports.host, lang)}`);
  }
}

/**
 * What `rein team` does for `run` once its id is chosen: claim it, start each member, tell the
 * person, then turn this terminal into the lead.
 */
export function planStart(run: TeamRun, catalog: PersonaCatalog, ports: TeamPorts = realPorts()): Plan {
  const bin = claudeBin(ports.env);
  const worktrees: Step[] = run.members.filter((m) => m.worktree).map((m) => ({ kind: 'create-worktree', run, member: m, mode: 'new' }));
  const sessions: Step[] = run.members.map((m) => ({
    kind: 'start-session',
    member: m,
    hostId: hostOf(m).id,
    spec: { cwd: memberCwd(run, m), argv: memberCommand(run.run, m.name), env: forwardedEnv(ports.env) },
    // Some other process took a session with this name since createRun checked.
    ifExists: `team ${run.run} was not started`,
    shows: () => ({ bin, args: memberArgs(run, m, catalog, undefined, undefined, ports), label: `${m.persona} persona + team preamble` }),
  }));
  return {
    steps: [
      { kind: 'claim', run },
      ...worktrees,
      ...sessions,
      { kind: 'say', lines: startSummary(run, ports) },
      leadExec(run, bin, leadArgs(run, catalog, undefined, undefined, ports), ports.env, `${run.lead.persona} persona + team`),
    ],
  };
}

function startSummary(run: TeamRun, ports: TeamPorts): string[] {
  const lines: string[] = [];
  const info = { ...ports, out: { ...ports.out, info: (line: string) => lines.push(line) } };
  const t = textsFor(run.options.lang).launch;
  const mode = t.mode(run.options.permission);
  const dynamic = run.options.dynamic;
  if (run.members.length) {
    lines.push(`\n◇  ${t.membersStarted(run.run, run.members.length, mode)}\n`);
    printMembers(run, info);
    lines.push(`\n   ${t.openMember}`);
  } else {
    lines.push(`\n◇  ${t.noMembersYet(run.run, mode)}\n`);
  }
  if (dynamic) lines.push(`   ${t.dynamic(dynamic.max)}`);
  lines.push(`   ${t.statusAndStop(run.run)}\n`);
  lines.push(`└  ${t.startingLead}\n`);
  return lines;
}

/**
 * Starts members in the background, then turns this terminal into the lead. When another
 * `rein team` claims the chosen run id meanwhile, plans again with the next one. A member session
 * taken meanwhile undoes the whole start (see `runPlan`).
 */
export function startTeam(def: TeamDef, team: string, catalog: PersonaCatalog, opts: StartOptions = {}, ports: TeamPorts = realPorts()): void {
  const { out } = ports;
  const cwd = opts.cwd ?? process.cwd();
  const { problems } = textsFor(def.lang ?? DEFAULT_LANG);
  for (const warning of validateTeam(def, new Set(catalog.keys()), problems)) out.warn(`rein: ${warning}`);
  if (opts.projectFile) out.warn(`rein: ${projectTeamNotice(opts.projectFile, def)}`);
  const tuningOf = catalogTuning(catalog, ports);
  const workspaceOf = catalogWorkspace(catalog);

  if (opts.printCmd) {
    const run = createRun(def, team, cwd, { tuningOf, workspaceOf }, ports);
    for (const line of describePlan(planStart(run, catalog, ports), ports)) out.info(line);
    return;
  }

  // A dynamic team may start with the lead alone; `rein team add` checks the host and trust later.
  if (def.members.length > 0) ports.host.check?.();

  const taken: string[] = [];
  let warned = false;
  for (;;) {
    const run = createRun(def, team, cwd, { tuningOf, workspaceOf, taken }, ports);
    if (run.members.length > 0) requireTrustedMembers(run, run.members, ports);
    if (!warned) warnUncommitted(run, ports);
    warned = true;
    try {
      runPlan(planStart(run, catalog, ports), ports);
      return;
    } catch (err) {
      if (!(err instanceof ClaimTakenError)) throw err;
      taken.push(err.run);
    }
  }
}

/** Runs the lead in this terminal, with the team's run id in its environment. */
export function launchLead(run: TeamRun, args: string[], ports: TeamPorts = realPorts()): void {
  runPlan({ steps: [leadExec(run, claudeBin(ports.env), args, ports.env)] }, ports);
}
