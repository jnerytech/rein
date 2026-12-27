import type { ProfileSession } from './profile-session.js';

/** How Claude Code should ask for permissions. `yolo` skips every check. */
export const PERMISSION_MODES = ['yolo', 'default', 'acceptEdits', 'auto', 'plan'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** The modes from the one that asks most to the one that asks nothing. */
const BY_STRICTNESS: readonly PermissionMode[] = ['plan', 'default', 'acceptEdits', 'auto', 'yolo'];

/**
 * The mode a resumed conversation takes, from the names claude recorded in it: the strictest of them, so that it is not
 * looser than it was; undefined where there is none. A mode rein has no name for is one that asks.
 */
export function strictestMode(recorded: readonly string[]): PermissionMode | undefined {
  const names = recorded.map((name): PermissionMode => {
    if (name === 'bypassPermissions') return 'yolo';
    return name !== 'yolo' && (PERMISSION_MODES as readonly string[]).includes(name) ? (name as PermissionMode) : 'default';
  });
  const modes = new Set(names);
  return BY_STRICTNESS.find((mode) => modes.has(mode));
}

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

/**
 * The options of claude, by the values they take. Read from `claude --help` of `CLAUDE_FLAGS_VERSION`, and from the program
 * for the ones it takes and does not list. rein counts the arguments of a request with them, and no persona is named like
 * one (`CLAUDE_FLAG_NAMES`). An option that a later claude adds is in no list until it is written here.
 */
export const CLAUDE_FLAGS_VERSION = '2.1.358';

/** Those that take no value and are common before a request: rein joins the words after them into one. */
export const CLAUDE_FLAGS_WITHOUT_VALUE: ReadonlySet<string> = new Set(['-p', '--print', '-c', '--continue', '--verbose', '--dangerously-skip-permissions']);

/** The other ones that take no value. */
export const CLAUDE_OTHER_SWITCHES: ReadonlySet<string> = new Set([
  '--allow-account-switch', '--allow-dangerously-skip-permissions', '--ax-screen-reader', '--background', '--bare', '--bg', '--brief',
  '--chrome', '--desktop', '--disable-slash-commands', '--exclude-dynamic-system-prompt-sections', '--fork-session',
  '--forward-subagent-text', '--ide', '--include-hook-events', '--include-partial-messages', '--no-chrome',
  '--no-session-persistence', '--replay-user-messages', '--restricted', '--safe-mode', '--strict-mcp-config',
]);

export const CLAUDE_TAKES_ONE: ReadonlySet<string> = new Set([
  '--agent', '--agents', '--append-system-prompt', '--append-system-prompt-file', '--autocompact', '--debug-file', '--effort',
  '--environment', '--fallback-model', '--input-format', '--json-schema', '--max-budget-usd', '--model', '--name', '-n',
  '--output-format', '--permission-mode', '--permission-prompts', '--plugin-dir', '--plugin-url',
  '--remote-control-session-name-prefix', '--session-id', '--setting-sources', '--settings', '--system-prompt',
  '--system-prompt-snapshot',
]);

/** Those that take every argument after them, up to the next option. */
export const CLAUDE_TAKES_MANY: ReadonlySet<string> = new Set([
  '--add-dir', '--allowed-tools', '--allowedTools', '--betas', '--disallowed-tools', '--disallowedTools', '--file',
  '--mcp-config', '--tools',
]);

/** Those whose value may be left out: rein cannot count what follows one. */
const CLAUDE_OPTIONAL_VALUE = ['--cloud', '--debug', '--from-pr', '--prompt-suggestions', '--remote-control', '--resume', '--teleport', '--tmux', '--worktree'];

/** Those claude takes and its help does not list. */
const CLAUDE_UNLISTED = [
  '--advisor', '--agent-color', '--agent-id', '--agent-name', '--agent-type', '--agents-view-if-allowed',
  '--allow-other-models', '--append-subagent-system-prompt', '--append-subagent-system-prompt-file', '--attach-serve',
  '--await-claim', '--await-initialize', '--channels', '--checkout-stand-in', '--client-data-url', '--correlation-id',
  '--dangerously-load-development-channels', '--debug-to-stderr', '--deep-link-cwd-b64', '--deep-link-last-fetch',
  '--deep-link-origin', '--deep-link-repo', '--enable-auth-status', '--enable-auto-mode', '--fast-mode',
  '--forward-home-settings', '--hold-repository-while-parked', '--host-auth-is-org-sign-in', '--ignore-persisted-trust',
  '--include-unsupported-models', '--inherit-permission-mode', '--init', '--init-only', '--initialize-fields',
  '--instruction-dirs', '--launch-model-request', '--lead-shell-folder', '--lead-verify-key', '--maintenance',
  '--managed-settings', '--managed-settings-in-initialize', '--max-thinking-tokens', '--max-turns',
  '--messaging-socket-path', '--metadata', '--on-branch', '--parent-session-id', '--permission-prompt-tool',
  '--plan-mode-instructions', '--plan-mode-required', '--plugin-dir-no-mcp', '--pool', '--prefill', '--prefill-b64',
  '--proactivity', '--project-config-root', '--rc', '--ref', '--remote', '--reply-on-resume', '--resume-drops-turn',
  '--resume-session-at', '--rewind-files', '--runner-declares', '--sdk-url', '--self-hosted-runner-wizard',
  '--session-began-as-copy', '--session-mirror', '--stand-in-rules-from-checkout', '--system-prompt-file',
  '--task-budget', '--team-name', '--teammate-mode', '--thinking', '--thinking-display', '--tree-ready-file',
  '--watch-artifact', '--watch-artifact-no-autoreact', '--workload',
];

/** The long name of each of them, without its dashes. */
export const CLAUDE_FLAG_NAMES: readonly string[] = [
  ...CLAUDE_FLAGS_WITHOUT_VALUE, ...CLAUDE_OTHER_SWITCHES, ...CLAUDE_TAKES_ONE, ...CLAUDE_TAKES_MANY,
  ...CLAUDE_OPTIONAL_VALUE, ...CLAUDE_UNLISTED,
].filter((flag) => flag.startsWith('--')).map((flag) => flag.slice(2));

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
  /** The id a new conversation gets, where rein has to know it: one with `--repo-only`, so that a resume keeps it. */
  sessionId?: string;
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
