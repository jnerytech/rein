/** How Claude Code should ask for permissions. `yolo` skips every check. */
export const PERMISSION_MODES = ['yolo', 'default', 'acceptEdits', 'plan'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** Start a fresh session, continue the latest one, or pick one to resume. */
export const SESSION_MODES = ['new', 'continue', 'resume'] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

export const DEFAULT_LANG = 'en';

/** Everything needed to build the `claude` command line, whichever mode produced it. */
export interface LaunchOptions {
  persona?: string;
  lang: string;
  permission: PermissionMode;
  model?: string;
  effort?: string;
  session: SessionMode;
  /** With `session: 'resume'`, the session to resume; without it claude shows its picker. */
  resumeId?: string;
  /** Session name chosen by the user; when undefined rein derives one. */
  name?: string;
  /** Arguments forwarded to `claude` untouched. */
  passthrough: string[];
}

export function isPermissionMode(value: string): value is PermissionMode {
  return (PERMISSION_MODES as readonly string[]).includes(value);
}
