import { fileURLToPath } from 'node:url';
import { UsageError } from '../args.js';
import { formatCommand } from '../command.js';
import { claudeBin, launch, prepare } from '../launch.js';
import { nextSessionName } from '../session-name.js';
import { reinManual } from '../manual.js';
import { DEFAULT_LANG } from '../options.js';
import type { PersonaCatalog } from '../personas.js';
import { COORDINATOR_NAME, isValidName, memberNameFor, numberMembers, validateTeam, type TeamDef } from './definition.js';
import {
  coordinatorLaunchOptions,
  MEMBER_ENV,
  memberLaunchOptions,
  memberPreamble,
  teamDescription,
} from './member.js';
import {
  nextRunId,
  readRun,
  sessionNameFor,
  tmuxNameFor,
  writeRun,
  type RunMember,
  type TeamRun,
} from './registry.js';
import { attachCommand, hasSession, newDetachedSession, requireTmux } from './tmux.js';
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
    },
    stoppedAt: null,
  };
}

function memberArgs(run: TeamRun, member: RunMember, catalog: PersonaCatalog): string[] {
  return prepare(catalog, memberLaunchOptions(run, member), {
    appendix: memberPreamble(run, member, catalog),
    manual: reinManual(run.cwd),
  });
}

function coordinatorArgs(run: TeamRun, catalog: PersonaCatalog): string[] {
  return prepare(catalog, coordinatorLaunchOptions(run), {
    team: teamDescription(run, catalog),
    manual: reinManual(run.cwd),
  });
}

function printMembers(run: TeamRun): void {
  const nameWidth = Math.max(...run.members.map((m) => m.name.length));
  const sessionWidth = Math.max(...run.members.map((m) => m.session.length));
  for (const m of run.members) {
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

  requireTmux();
  if (!isFolderTrusted(cwd)) {
    throw new UsageError(
      `Claude Code has not trusted ${cwd} yet, and background members cannot answer its trust prompt. ` +
        'Run "rein --plain" here once, accept the prompt, exit, and start the team again.',
    );
  }

  writeRun(run);
  for (const m of run.members) newDetachedSession(m.tmux, cwd, memberCommand(run.run, m.name), forwardedEnv());

  const mode = run.options.permission === 'yolo' ? 'yolo' : `${run.options.permission} mode`;
  console.log(`\n◇  Team ${run.run}: ${run.members.length} member${run.members.length === 1 ? '' : 's'} started in the background (${mode}):\n`);
  printMembers(run);
  console.log('\n   Open a member in another terminal with its attach command (detach: Ctrl+B then D).');
  console.log(`   Status: rein team status · Stop: rein team stop ${run.run}\n`);
  console.log('└  Starting the coordinator…\n');

  launch(bin, coordinatorArgs(run, catalog), {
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
  process.chdir(run.cwd);
  launch(claudeBin(), memberArgs(run, member, catalog), { env: { ...MEMBER_ENV, [RUN_ENV]: run.run } });
}

/** `rein team add`: one more member in the background of a running team. */
export function addMember(run: TeamRun, persona: string, name: string | undefined, catalog: PersonaCatalog): RunMember {
  if (!catalog.has(persona)) {
    throw new UsageError(`Unknown persona "${persona}". Available: ${[...catalog.keys()].join(', ')}.`);
  }
  const taken = run.members.map((m) => m.name);
  const memberName = name ? (/-\d+$/.test(name) ? name : nextSessionName(name, taken)) : memberNameFor(persona, taken);
  if (!isValidName(memberName) || /^coordinator(-\d+)?$/.test(memberName) || taken.includes(memberName)) {
    throw new UsageError(`Member name "${memberName}" is invalid or already in team ${run.run}.`);
  }
  requireTmux();
  const member: RunMember = {
    name: memberName,
    persona,
    session: sessionNameFor(run.run, memberName),
    tmux: tmuxNameFor(run.run, memberName),
    addedAt: new Date().toISOString(),
  };
  run.members.push(member);
  writeRun(run);
  newDetachedSession(member.tmux, run.cwd, memberCommand(run.run, member.name), forwardedEnv());
  return member;
}
