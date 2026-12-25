/**
 * Where the lead of a team runs, the name of its tmux session, how that session looks, and whether a session
 * of that name is the lead's (ADR 0027, sections 1, 3 and 5).
 */
import type { MenuTexts, AccountSource } from '../menu-texts.js';
import { LEAD_NAME } from './definition.js';
import type { SessionHost, SessionView } from './host.js';
import { tmuxNameFor } from './registry.js';

/** The tmux session of a run's lead: from the run alone, so the record does not change with where the lead runs. */
export const leadSessionId = (run: string): string => tmuxNameFor(run, LEAD_NAME);

/**
 * Deny rules that keep a member from the lead's tmux session: they stop a mistake, not an agent that sets out to get
 * around them (a pane number is enough). The name ends at `-lead`, as tmux takes the start of a name for it (ADR 0027,
 * section 5).
 */
export function leadPaneSettings(run: string): object {
  const command = `tmux *${tmuxNameFor(run, 'lead')}*`;
  return { permissions: { deny: [`Bash(${command})`, `PowerShell(${command})`] } };
}

/** How the lead's session looks. Only fixed text of rein's: a record can hold what tmux would run. */
export const leadView = (texts: MenuTexts): SessionView => ({ history: 50_000, mouse: true, status: texts.leadTmux.status });

export interface LeadAsked {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  /** Whether this command's input and output are a terminal. */
  interactive: boolean;
  /** Where the account of the team's folder comes from (`checkFolder`). */
  source: AccountSource;
  host: SessionHost;
}

/** `why` is set where the lead would have gone to tmux, and there is something to say of why it does not. */
export type LeadPlace = { place: 'tmux' } | { place: 'terminal'; why?: 'provider' };

/** Where a lead that is being opened runs: asked once, in the user's terminal. */
export function leadPlace({ env, platform, interactive, source, host }: LeadAsked): LeadPlace {
  const here: LeadPlace = { place: 'terminal' };
  if (env.REIN_LEAD_TMUX === 'off' || platform === 'win32' || !interactive) return here;
  // A pane already outlives the terminal it is seen in: nothing is nested or switched.
  if (host.isThisPane?.(env)) return here;
  try {
    host.check?.();
  } catch {
    return here;
  }
  // A cloud provider's credentials (`AWS_*`) are the terminal's: in tmux the lead would get those of whoever opened the server.
  return source === 'provider' ? { place: 'terminal', why: 'provider' } : { place: 'tmux' };
}

/**
 * Whether a session of the lead's name, started with `commands`, runs `rein team lead-session` of this run: anyone
 * can make a session of that name first. It catches a mistake, not somebody who sets out to imitate the command.
 */
export function isLeadSession(run: string, commands: readonly string[]): boolean {
  const escaped = run.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const command = new RegExp(`cli\\.js["']? team lead-session ${escaped}( |$)`);
  return commands.some((started) => command.test(started));
}
