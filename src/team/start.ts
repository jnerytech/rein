import { LocalizedError, UsageError } from '../args.js';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { repositoryRoot, findProjectRoot } from '../locations.js';
import { checkGuardVersion } from '../claude-cli.js';
import { claudeBin } from '../launch.js';
import { plain } from '../fs-util.js';
import { textsFor } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import type { PersonaCatalog } from '../personas.js';
import type { ProfileSession } from '../profile-session.js';
import { numberMembers, projectTeamNotice, validateTeam, type TeamDef } from './definition.js';
import { profileFilesOf, sessionOf, startProfiles, type ProfileFlags } from './profiles.js';
import { checkTeamAccount, describeTeamAccount } from './account.js';
import { accountLabel } from '../shared/run-record.js';
import { attachLine, type ResumeNote } from './member.js';
import { realPorts, type TeamPorts } from './ports.js';
import { refuseHooksOff } from './hooks-check.js';
import { meterSettings, nodeMissing, quotaNotes } from './quota.js';
import { boardNote, BoardTakenError } from './project-board.js';
import { activeMembers, hostOf, memberCwd, type RunMember, type TeamRun } from './registry.js';
import { ClaimTakenError, leadExec, describePlan, runPlan, type Plan, type Step } from './plan.js';
import { catalogTuning, createRun } from './run-factory.js';
import { catalogWorkspace, missingWorktrees, worktreeBase } from './workspace.js';
import { leadArgs, forwardedEnv, memberArgs, memberCommand } from './session-args.js';

export interface StartOptions {
  printCmd?: boolean;
  cwd?: string;
  /** The definition's file when it is a project team (`.rein/teams`), which the repository chose. */
  projectFile?: string;
  /** `--profile`, `--no-env` and `--profiles` (ADR 0018, item 8). */
  profile?: ProfileFlags;
}

/**
 * Background members can not answer Claude Code's trust prompt, so their folder must not raise it:
 * in a git repository the repository's root must be trusted (a worktree needs no trust of its own,
 * ADR 0005, section 6), outside git the folder or a parent.
 */
export function requireTrusted(cwd: string, ports: TeamPorts = realPorts()): void {
  if (ports.claude.isTrusted(cwd)) return;
  const root = repositoryRoot(cwd);
  throw new UsageError(
    `Claude Code has not trusted ${root ? `the repository ${root}` : cwd} yet, and background members cannot answer its trust prompt. ` +
      `Run "claude" in ${root ?? cwd} once, accept the prompt, exit, and run the command again.`,
  );
}

/** The trust `members` need before their sessions start: members in a worktree need it as much as the others. */
export function requireTrustedMembers(run: TeamRun, members: readonly RunMember[], ports: TeamPorts = realPorts()): void {
  if (members.length > 0) requireTrusted(run.cwd, ports);
}

/**
 * Says why a team that would have worktrees has none: every member then changes the files of the folder itself.
 * A folder with no `.git` at all has no worktrees to miss.
 */
function warnNoWorktrees(run: TeamRun, def: TeamDef, catalog: PersonaCatalog, ports: TeamPorts): void {
  const lang = run.options.lang;
  if (run.options.worktrees || def.worktrees === false) return;
  const workspaceOf = catalogWorkspace(catalog);
  if (!run.options.dynamic && !run.members.some((m) => workspaceOf(m.persona, lang) === 'worktree')) return;
  const base = worktreeBase(run.cwd, true, ports.git);
  if (!('reason' in base) || base.reason === 'off') return;
  if (base.reason === 'not-git' && !existsSync(join(findProjectRoot(run.cwd), '.git'))) return;
  const texts = textsFor(lang);
  const why = base.reason === 'not-git' ? texts.place.gitRefused(run.cwd) : texts.change.noWorktrees[base.reason](run.cwd);
  ports.out.warn(`rein: ${why} ${texts.place.shared(run.cwd)}`);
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
export function planStart(run: TeamRun, catalog: PersonaCatalog, ports: TeamPorts = realPorts(), printCmd = false): Plan {
  const bin = claudeBin(ports.env);
  const worktrees: Step[] = run.members.filter((m) => m.worktree).map((m) => ({ kind: 'create-worktree', run, member: m, mode: 'new' }));
  const sessions: Step[] = run.members.map((m) => ({
    kind: 'start-session',
    member: m,
    lang: run.options.lang,
    network: run.options.network,
    hostId: hostOf(m).id,
    spec: { cwd: memberCwd(run, m), argv: memberCommand(run, m, ports.env), env: forwardedEnv(ports.env) },
    // Some other process took a session with this name since createRun checked.
    ifExists: `team ${run.run} was not started`,
    shows: () => ({ bin, args: memberArgs(run, m, catalog, undefined, undefined, ports, { printCmd }), label: `${m.persona} persona + team preamble` }),
  }));
  return {
    steps: [
      { kind: 'claim', run },
      ...worktrees,
      ...sessions,
      { kind: 'say', lines: startSummary(run, ports) },
      leadStep(run, catalog, bin, undefined, undefined, ports, printCmd, `${run.lead.persona} persona + team`),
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
  if (run.options.worktrees?.dir) lines.push(`   ${t.worktreesFolder(plain(run.options.worktrees.dir))}`);
  const note = boardNote(run, ports);
  if (note) lines.push(`   ${note}`);
  lines.push(`   ${t.statusAndStop(run.run)}\n`);
  lines.push(`└  ${t.startingLead}\n`);
  return lines;
}

/**
 * A dynamic team's lead may open where no member can run, since it recruits later: said before it opens, and nothing is stopped.
 * A team with members to start or bring back stops at the host's own check instead.
 */
export function warnNoHost(run: TeamRun, ports: TeamPorts): void {
  if (!run.options.dynamic) return;
  try {
    ports.host.check?.();
  } catch (err) {
    // A host that says why, in the user's language, is quoted; anything else is a missing tmux.
    const texts = textsFor(run.options.lang);
    ports.out.warn(`rein: ${err instanceof LocalizedError ? err.localized(texts) : texts.launch.noTmux}`);
  }
}

/**
 * Starts members in the background, then turns this terminal into the lead. When another
 * `rein team` claims the chosen run id meanwhile, plans again with the next one, and when one takes
 * the project board, with a board of its own. A member session
 * taken meanwhile undoes the whole start (see `runPlan`).
 */
export function startTeam(def: TeamDef, team: string, catalog: PersonaCatalog, opts: StartOptions = {}, ports: TeamPorts = realPorts()): void {
  const { out } = ports;
  const cwd = opts.cwd ?? process.cwd();
  const { problems } = textsFor(def.lang ?? DEFAULT_LANG);
  for (const warning of validateTeam(def, new Set(catalog.keys()), problems)) out.warn(`rein: ${warning}`);
  if (opts.projectFile) out.warn(`rein: ${projectTeamNotice(opts.projectFile, def)}`);
  // A team file is committed: a profile name never goes there, so one that is there is not used.
  if (opts.projectFile && 'profile' in def) out.warn(`rein: ${textsFor(def.lang ?? DEFAULT_LANG).profileSession.teamFileProfile(opts.projectFile)}`);
  const tuningOf = catalogTuning(catalog, ports);
  const workspaceOf = catalogWorkspace(catalog);

  const lang = def.lang ?? DEFAULT_LANG;
  const texts = textsFor(lang);
  if (opts.printCmd) {
    const profiles = startProfiles(team, numberMembers(def.members), cwd, opts.profile ?? {}, ports, texts, true);
    const run = createRun(def, team, cwd, { tuningOf, workspaceOf, profiles }, ports);
    const account = describeTeamAccount(ports, { kind: 'new', cwd, lang });
    if (account) out.info(`# ${account}`);
    for (const line of profiles.lines) out.info(`# ${line}`);
    // Or the commands would leave the worktrees out with no word of why.
    warnNoWorktrees(run, def, catalog, ports);
    for (const line of describePlan(planStart(run, catalog, ports, true), ports)) out.info(line);
    return;
  }

  // Before anything is made: the folder's account, and what the terminal exports that the team will not use (ADR 0012, section 10).
  const { account } = checkTeamAccount(ports, { kind: 'new', cwd, lang });

  // The profiles are read and checked once, with the first-use question, before any record or session is made (ADR 0018, item 8).
  const profiles = startProfiles(team, numberMembers(def.members), cwd, opts.profile ?? {}, ports, texts);
  for (const line of profiles.lines) out.warn(`rein: ${line}`);

  // The limit's hooks need hooks on: a setting that turns them off stops the start, before any record is made (ADR 0013).
  refuseHooksOff(def.quota !== undefined, cwd, lang, ports.env);
  // On Windows the lead's guard needs a newer Claude Code than the rest of rein (ADR 0004).
  const unread = checkGuardVersion(claudeBin(ports.env), texts, ports.platform);
  if (unread) out.warn(unread);

  // A dynamic team may start with the lead alone; `rein team add` checks the host and trust later.
  if (def.members.length > 0) ports.host.check?.();

  const taken: string[] = [];
  let warned = false;
  for (;;) {
    const run = createRun(def, team, cwd, { tuningOf, workspaceOf, taken, profiles, account: accountLabel(account) }, ports);
    if (run.members.length > 0) requireTrustedMembers(run, run.members, ports);
    if (!warned) {
      // Stops here, before any session, when the meter's status line cannot be written (Windows).
      meterSettings(run, 'lead', ports);
      const unmeasured = nodeMissing(run, ports);
      if (unmeasured) out.warn(unmeasured);
      warnNoWorktrees(run, def, catalog, ports);
      warnUncommitted(run, ports);
      // The limits that count, before a session opens: a saved team's file may have set them.
      for (const line of quotaNotes(run)) out.info(line);
      if (run.members.length === 0) warnNoHost(run, ports);
    }
    warned = true;
    try {
      runPlan(planStart(run, catalog, ports), ports);
      return;
    } catch (err) {
      // Another team took the project board since `createRun` looked: the next one gets its own.
      if (err instanceof BoardTakenError) continue;
      if (!(err instanceof ClaimTakenError)) throw err;
      taken.push(err.run);
    }
  }
}

/**
 * The step that runs the lead. With an `openai` profile the arguments are not built here: the translator starts just before `claude`,
 * inside this process, and `leadArgs` runs once with its session (ADR 0019, section 2). `--print-cmd` builds them as always, with no translator.
 */
export function leadStep(run: TeamRun, catalog: PersonaCatalog, bin: string, resumeId: string | undefined, note: ResumeNote | undefined, ports: TeamPorts, printCmd = false, label?: string): Step {
  const files = profileFilesOf(run, ports.env);
  const session = sessionOf(run, run.lead, files, ports.env, printCmd);
  const build = (live?: ProfileSession): string[] => leadArgs(run, catalog, resumeId, note, ports, { printCmd, files, session: live });
  if (session?.translator && !printCmd) return leadExec(run, bin, [], ports.env, label, session, build);
  return leadExec(run, bin, build(), ports.env, label, session);
}

/** Runs the lead in this terminal, with the team's run id in its environment. */
export function launchLead(run: TeamRun, catalog: PersonaCatalog, resumeId: string | undefined, note: ResumeNote | undefined, ports: TeamPorts = realPorts()): void {
  runPlan({ steps: [leadStep(run, catalog, claudeBin(ports.env), resumeId, note, ports)] }, ports);
}
