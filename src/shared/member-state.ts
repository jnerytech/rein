// Pure: copied into the hub plugin (ADR 0001). What rein and the hub derive from a run record and
// what they observed, so the two never disagree.

import type { HostProbe } from './host-probe.js';
import type { TeamRun } from './run-record.js';

/** How long a session that has not reported a status yet counts as starting, for readers without a host. */
export const STARTING_GRACE_MS = 3 * 60_000;

/**
 * A member's state: `removed`, else its live Claude status (`busy`, `idle`, …) when it runs, else
 * what its host says: `stopped` when it has no session, `exited` when the session ended, else
 * `starting` (up, but Claude has not reported yet).
 */
export function deriveMemberState(input: { removed: boolean; probe: HostProbe; live?: string }): string {
  if (input.removed) return 'removed';
  if (input.live !== undefined) return input.live;
  if (input.probe === 'absent') return 'stopped';
  return input.probe === 'exited' ? 'exited' : 'starting';
}

/**
 * What a reader that cannot ask the host (the hub) assumes it would say: nothing once the team was
 * stopped, else running for `STARTING_GRACE_MS` after the session started, then exited.
 */
export function probeWithoutHost(input: { stopped: boolean; startedAt: number; now: number }): HostProbe {
  if (input.stopped) return 'absent';
  return input.now - input.startedAt < STARTING_GRACE_MS ? 'running' : 'exited';
}

/**
 * The model and effort a session runs with, as rein launches it: the ones recorded for it (its own,
 * the team's or the recruit's, else its persona's, resolved when it was created), else the team's
 * (runs from before sessions recorded them). `default`, set by hand, is nothing: rein passes no flag.
 */
export function effectiveTuning(
  run: Pick<TeamRun, 'options'>,
  session: { model?: string; effort?: string; pinned?: { model?: string; effort?: string } },
): { model?: string; effort?: string } {
  const pick = (key: 'model' | 'effort'): string | undefined => {
    // Nothing is recorded for `default`, so `pinned` keeps the team's value from coming back.
    const value = session[key] ?? session.pinned?.[key] ?? run.options[key];
    return value === 'default' ? undefined : value;
  };
  return { model: pick('model'), effort: pick('effort') };
}
