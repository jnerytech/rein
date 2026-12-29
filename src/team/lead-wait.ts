/**
 * What the rein that waits for a lead in the person's terminal leaves in the run's folder, and the request it finds there
 * (ADR 0033, section 5). A member can write either file: a request leads to a question, and a file of a rein that does
 * not wait makes `/restart` end the lead with nobody to open it again.
 */
import { lstatSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { safeRead, writeNewFile } from '../fs-util.js';
import type { SessionEnd } from '../launch.js';
import { restartRequestPath, waitingDir } from '../shared/restart-files.js';
import type { RestartFrom, TeamPorts } from './ports.js';
import { runDir, stateDir } from './registry.js';

/** Says that this rein waits for the lead of `run`, and gives what takes it back. Without the file, `/restart` says no rein waits. */
export function markWaiting(run: string, env: NodeJS.ProcessEnv): () => void {
  const dir = waitingDir(stateDir(env), run);
  const file = join(dir, String(process.pid));
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    rmSync(file, { force: true });
    writeNewFile(file, '', 0o600);
  } catch {
    return () => {};
  }
  return () => {
    try {
      rmSync(file, { force: true });
    } catch {
      // A process that is gone waits for nothing: the hub asks for it.
    }
  };
}

/** Takes the request away and says whether there was one. Anything but a plain file, a link included, is removed and is none. */
export function takeRestartRequest(run: string, env: NodeJS.ProcessEnv): boolean {
  const file = restartRequestPath(stateDir(env), run);
  try {
    const found = lstatSync(file, { throwIfNoEntry: false });
    if (!found) return false;
    rmSync(file, { recursive: true, force: true });
    return found.isFile();
  } catch {
    return false;
  }
}

/**
 * Whether the lead that ran in this terminal and ended is to be asked about: by its `/restart`, or by an `/exit` with a
 * draft that waits. Never after one that failed.
 */
export function leadOpensAgain(run: string, end: SessionEnd, ports: TeamPorts): RestartFrom | undefined {
  const isAsked = takeRestartRequest(run, ports.env);
  if (!('code' in end) || end.code !== 0) return undefined;
  if (isAsked) return { run, occasion: 'asked' };
  return ports.waits(run, 'draft') ? { run, occasion: 'exit' } : undefined;
}

const reopenedPath = (run: string, env: NodeJS.ProcessEnv): string => join(runDir(run, env), 'reopened');

/** Leaves when the lead is closed to be opened again, so another terminal attached to it does not take that for a failure. */
export function markReopened(run: string, ports: Pick<TeamPorts, 'env' | 'now'>): void {
  const file = reopenedPath(run, ports.env);
  try {
    rmSync(file, { force: true });
    writeNewFile(file, String(ports.now().getTime()), 0o600);
  } catch {
    // The other terminal then says that the lead ended.
  }
}

/** Whether the lead was closed to be opened again since `since`. A member can write the file: it only changes what is said. */
export function reopenedSince(run: string, since: number, env: NodeJS.ProcessEnv): boolean {
  const found = safeRead(reopenedPath(run, env), 32);
  return 'text' in found && Number(found.text) >= since;
}
