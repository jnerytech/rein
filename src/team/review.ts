/**
 * The memory review a team asks for by itself, at its start and resume and when one of its sessions writes a candidate
 * (ADR 0026, section 3): as the account of the session that asks, in the team's Claude folder and through its profile,
 * and not at all once the team's quota limit warns or stops it: what is left is for the work.
 */
import { reviewWhenDue } from '../memory/background.js';
import { cleanState } from '../shared/quota.js';
import { folderEnv } from './account.js';
import type { TeamPorts } from './ports.js';
import { readRun, type TeamRun } from './registry.js';

const isAtLimit = (run: TeamRun): boolean => (cleanState(run.quotaState)?.level ?? 'ok') !== 'ok';

/** The same of the team of the session that runs `rein memory curate`; a record that cannot be read limits nothing. */
export function isOverQuota(id: string): boolean {
  try {
    return isAtLimit(readRun(id));
  } catch {
    return false;
  }
}

/** `who` is the session that asks: its profile pays, the lead's when none is named. */
export function teamReview(run: TeamRun, ports: TeamPorts, who: { gateway?: string } = run.lead): void {
  const env = run.options.profile ? { ...folderEnv(ports.env, run.options.profile), ...run.options.network } : ports.env;
  const overQuota = isAtLimit(run);
  reviewWhenDue(run.cwd, env, { profile: who.gateway, overQuota }, ports.now(), ports.startReview);
}
