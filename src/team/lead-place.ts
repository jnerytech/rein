/**
 * Where the lead of a team runs, the name of its tmux session, how that session looks, and whether a session
 * of that name is the lead's (ADR 0027, sections 1, 3 and 5).
 */
import { commandDenies } from '../claude-settings.js';
import { textsFor, type AccountSource, type MenuTexts } from '../menu-texts.js';
import { LEAD_NAME } from './definition.js';
import type { SessionHost, SessionView } from './host.js';
import { tmuxNameFor } from './registry.js';

/**
 * Tells the hub of the lead's session where that session runs, for what it says of leaving and coming back: `own`, a
 * tmux session of rein's; `pane`, one of the person's tmux; `terminal`, the terminal itself. `$TMUX` alone does not
 * say: an editor opened from tmux passes it on.
 */
export const LEAD_PLACE_ENV = 'REIN_LEAD_PLACE';

/** The tmux session of a run's lead: from the run alone, so the record does not change with where the lead runs. */
export const leadSessionId = (run: string): string => tmuxNameFor(run, LEAD_NAME);

/** The same rules for each shell tool of Claude Code: `PowerShell` may be there beside `Bash`, on any system. */
const inBothShells = (commands: readonly string[]): string[] => [...commands.map((command) => `Bash(${command})`), ...commands.map((command) => `PowerShell(${command})`)];

/**
 * Deny rules for the tmux commands that close more than one session, the whole team among them: the server, and a
 * `kill-session` with no target (it ends the caller's) or with `-a` (every other). Every session of a team has them.
 * A command in a script or in `bash -c` is not seen, and a private server named with `-L` or `-S` is not refused.
 */
export const tmuxServerDenies = (): string[] => [...commandDenies(['tmux kill-server']), ...inBothShells(['tmux kill-session', 'tmux kill-session -a*', 'tmux kill-session * -a*'])];

/**
 * The tmux deny rules of a member: those of every session, no kill that names a session of the team, and nothing at all
 * on the lead's. They stop a mistake, not an agent that sets out to get around them (a pane number is enough). The
 * lead's name ends at `-lead`, as tmux takes the start of a name for it (ADR 0027, section 5).
 */
export function memberTmuxSettings(run: string): object {
  return { permissions: { deny: [...tmuxServerDenies(), ...inBothShells([`tmux kill-*${tmuxNameFor(run, '')}*`, `tmux *${tmuxNameFor(run, 'lead')}*`])] } };
}

/** How the lead's session looks. Only fixed text of rein's: a record can hold what tmux would run. */
export const leadView = (texts: MenuTexts): SessionView => ({ history: 50_000, mouse: true, status: texts.leadTmux.status });

/** A member's looks the same: whoever attaches to it reads how to leave. */
export const viewOfMember = (lang: string): SessionView => leadView(textsFor(lang));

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
  const escaped = run.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const command = new RegExp(String.raw`cli\.js["']? team lead-session ${escaped}( |$)`);
  return commands.some((started) => command.test(started));
}

/** Whether the session that has the lead's name runs the lead of this run (`isLeadSession`). */
export const isLeadThere = (run: string, host: SessionHost): boolean => isLeadSession(run, host.startCommands?.(leadSessionId(run)) ?? []);

/** Closes what is left of this run's lead once its program exited. A session of its name that is not the lead stays. */
export const stopExitedLead = (run: string, host: SessionHost): boolean => isLeadThere(run, host) && (host.stopIfExited?.(leadSessionId(run)) ?? false);
