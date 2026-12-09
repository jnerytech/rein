import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { UsageError } from '../args.js';
import type { PermissionMode } from '../options.js';
import { nextSessionName } from '../session-name.js';
import { writeJsonAtomic } from './definition.js';

export interface RunMember {
  name: string;
  persona: string;
  /** Claude session name, the address teammates use with SendMessage. */
  session: string;
  /** Detached tmux session the member runs in. */
  tmux: string;
  model?: string;
  effort?: string;
  addedAt: string;
}

/** A team that was started: the source of status, add, attach, stop and the coordinator's {{TEAM}}. */
export interface TeamRun {
  run: string;
  team: string;
  cwd: string;
  startedAt: string;
  coordinator: { persona: string; session: string; model?: string; effort?: string };
  members: RunMember[];
  options: { lang: string; permission: PermissionMode; model?: string; effort?: string };
  stoppedAt: string | null;
}

export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  const stateHome = env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  return join(stateHome, 'rein', 'teams');
}

export function sessionNameFor(run: string, member: string): string {
  return `${run}-${member}`;
}

/** tmux session names cannot contain dots or colons. */
export function tmuxNameFor(run: string, member: string): string {
  return `rein-${run}-${member}`.replace(/[.:]/g, '-');
}

export function writeRun(run: TeamRun, dir: string = stateDir()): void {
  writeJsonAtomic(join(dir, `${run.run}.json`), run);
}

export function readRun(id: string, dir: string = stateDir()): TeamRun {
  const path = join(dir, `${id}.json`);
  if (!existsSync(path)) throw new UsageError(`No team run "${id}". See rein team list.`);
  return JSON.parse(readFileSync(path, 'utf8')) as TeamRun;
}

export function listRuns(dir: string = stateDir()): TeamRun[] {
  if (!existsSync(dir)) return [];
  const runs: TeamRun[] = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json')) continue;
    try {
      runs.push(JSON.parse(readFileSync(join(dir, file), 'utf8')) as TeamRun);
    } catch {
      // Half-written or foreign file; skip it.
    }
  }
  return runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/** `<folder>-<team>-NN`, one past the highest run number used for that base. */
export function nextRunId(cwd: string, team: string, dir: string = stateDir()): string {
  const base = `${basename(cwd) || 'root'}-${team}`;
  return nextSessionName(base, listRuns(dir).map((r) => r.run));
}

/** Several teams run in this folder and none was named. */
export class AmbiguousRunError extends UsageError {
  constructor(readonly runs: TeamRun[]) {
    super(`Several teams are running here; pass --run with one of: ${runs.map((r) => r.run).join(', ')}.`);
  }
}

function sameProject(runCwd: string, cwd: string): boolean {
  return cwd === runCwd || cwd.startsWith(`${runCwd}/`) || runCwd.startsWith(`${cwd}/`);
}

/**
 * The run a subcommand without `--run` means: the only active run for this folder,
 * else an error listing the candidates.
 */
export function resolveRun(
  id: string | undefined,
  cwd: string,
  isActive: (run: TeamRun) => boolean,
  dir: string = stateDir(),
  orLatest = false,
): TeamRun {
  if (id) return readRun(id, dir);
  const here = listRuns(dir).filter((r) => sameProject(r.cwd, cwd));
  const active = here.filter(isActive);
  if (active.length === 1) return active[0]!;
  if (active.length === 0) {
    if (orLatest && here[0]) return here[0];
    throw new UsageError('No running team for this folder. Start one with rein team.');
  }
  throw new AmbiguousRunError(active);
}
