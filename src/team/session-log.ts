/**
 * The `session` line of rein's log (ADR 0035): a start, a restart or a stop of a team's session, by what it is and never
 * by its name, its persona or its folder.
 */
import { logEvent } from '../log.js';
import { accountLabel, type RunMember, type TeamRun } from '../shared/run-record.js';

/** Where the session's credential comes from, or undefined when the record does not say. */
function connection(run: TeamRun, profile: string | undefined): string | undefined {
  if (profile !== undefined) {
    const host = run.options.gateways?.[profile]?.host;
    if (host === undefined) return undefined;
    return /^https:\/\/api\.anthropic\.com(:443)?$/.test(host) ? 'key' : 'gateway';
  }
  const account = run.options.account;
  if (account === undefined) return undefined;
  if (account.startsWith('gateway ')) return 'gateway';
  if (account === accountLabel({ host: '', source: 'apiKeyHelper' })) return 'key';
  return account === accountLabel({ host: '', source: 'provider' }) ? 'provider' : 'account';
}

/** `member` is undefined for the lead; with no run at hand nothing is written. */
export function logSession(run: TeamRun | undefined, member: RunMember | undefined, what: 'start' | 'restart' | 'stop', host: 'tmux' | 'terminal', env: NodeJS.ProcessEnv, ok = true): void {
  if (!run) return;
  logEvent(
    'session',
    {
      do: what,
      role: member ? 'member' : 'lead',
      tier: run.options.tier ?? 'medium',
      mode: run.options.permission,
      own: member ? member.worktree !== undefined : false,
      conn: connection(run, (member ?? run.lead).gateway),
      host,
      ok,
    },
    env,
  );
}
