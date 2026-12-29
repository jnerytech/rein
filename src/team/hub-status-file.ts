/** Reads what the hub of a run last wrote of its sessions (ADR 0020, section 3): a member can write that file, so it is read as one. */
import { join } from 'node:path';
import { safeRead } from '../fs-util.js';
import { MAX_HUB_STATUS_BYTES, parseHubStatus, RUN_NAME, type HubStatus } from '../shared/hub-status.js';
import type { TeamPorts } from './ports.js';
import { runDir, type TeamRun } from './registry.js';

/** Figures older than this are of a hub that stopped writing. */
export const HUB_STALE_MS = 30_000;

const attempt = <T>(read: () => T, otherwise: T): T => {
  try {
    return read();
  } catch {
    return otherwise;
  }
};

/** The status file of the run's hub: none, unreadable (a link, a pipe, too big, not one of this run) or read. */
export function readHubStatus(run: TeamRun, ports: TeamPorts): HubStatus | 'none' | 'bad' {
  if (typeof run.run !== 'string' || !RUN_NAME.test(run.run)) return 'none';
  const read = safeRead(join(runDir(run.run, ports.env), 'hub', 'status.json'), MAX_HUB_STATUS_BYTES);
  if ('unreadable' in read) return read.unreadable === 'missing' ? 'none' : 'bad';
  const status = attempt(() => parseHubStatus(JSON.parse(read.text)), undefined);
  return status?.run === run.run && status.at <= ports.now().getTime() + HUB_STALE_MS ? status : 'bad';
}
