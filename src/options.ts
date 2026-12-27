import type { ProfileSession } from './profile-session.js';

/** How Claude Code should ask for permissions. `yolo` skips every check. */
export const PERMISSION_MODES = ['yolo', 'default', 'acceptEdits', 'auto', 'plan'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** Start a fresh session, continue the latest one, or pick one to resume. */
export const SESSION_MODES = ['new', 'continue', 'resume'] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

export const DEFAULT_LANG = 'en';

/** Effort levels Claude Code accepts with `--effort`. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

export function isEffort(value: string): boolean {
  return (EFFORT_LEVELS as readonly string[]).includes(value);
}

/** The value of a menu's choice that gives claude nothing: the persona's or the account's own stays. */
export const NONE = '';

export const MODEL_CHOICES = [NONE, 'opus', 'sonnet', 'haiku'];
export const EFFORT_CHOICES: string[] = [NONE, ...EFFORT_LEVELS];

/** The cost tiers a team can run in; `medium` is each persona's `model:`/`effort:`. */
export const TIERS = ['low', 'medium', 'high'] as const;

export type Tier = (typeof TIERS)[number];

export const DEFAULT_TIER = 'medium' satisfies Tier;

export function isTier(value: unknown): value is Tier {
  return (TIERS as readonly unknown[]).includes(value);
}

/** Everything needed to build the `claude` command line, whichever mode produced it. */
export interface LaunchOptions {
  persona?: string;
  lang: string;
  permission: PermissionMode;
  model?: string;
  effort?: string;
  /** A team session's recorded auto-compact window ('off' = none); unset: REIN_AUTOCOMPACT or the default. */
  autocompact?: string;
  session: SessionMode;
  /** With `session: 'resume'`, the session to resume; without it claude shows its picker. */
  resumeId?: string;
  /** Session name chosen by the user; when undefined rein derives one. */
  name?: string;
  /** Arguments forwarded to `claude` untouched. */
  passthrough: string[];
  /** False leaves `--remote-control` out (team members); unset: REIN_REMOTE_CONTROL decides. */
  remoteControl?: false;
  /**
   * With `session: 'resume'`, renders the system prompt anew (`--system-prompt-snapshot off`):
   * otherwise Claude Code resends the one recorded on the conversation's first request, and the
   * persona and team text of this launch never reach the model.
   */
  refreshPrompt?: boolean;
  /** `--repo-only`: the session takes its context from its repository alone (ADR 0028). */
  repoOnly?: boolean;
  /** A `--mcp-config` of rein's own: a team's sessions get the server of the team's tools (ADR 0022). */
  mcpConfig?: string;
  /** The profile of `.env` files a solo or guided session uses (ADR 0018); a team's sessions have the one their record names. */
  profile?: ProfileSession;
}

export function isPermissionMode(value: string): value is PermissionMode {
  return (PERMISSION_MODES as readonly string[]).includes(value);
}
