/**
 * The rein hub in a single session (rein with no team): a pane beside the chat and a line above
 * the prompt with the session's model, context, cost, turns and account limits. The mod is the one
 * a team's lead loads (src/team/hub.ts, ADR 0009); it tells the two apart by `REIN_TEAM_RUN`.
 */
import { existsSync } from 'node:fs';
import type { LaunchOptions } from './options.js';
import { forwardsFlag } from './command.js';
import { hubDir, hubPluginArgs } from './team/hub.js';

/** Read by the hub's pane for the effort the session was asked for: Claude Code does not tell a mod. */
export const EFFORT_ENV = 'REIN_EFFORT';

/**
 * The options with the hub added to what is forwarded to `claude`: not under `-p` (nothing to draw
 * on), not with `REIN_HUB=off`, and not twice. Team sessions never pass through here.
 */
export function withSoloHub(options: LaunchOptions, env: NodeJS.ProcessEnv = process.env, dir: string = hubDir(), exists?: typeof existsSync): LaunchOptions {
  const { passthrough } = options;
  if (forwardsFlag(passthrough, '-p', '--print') || passthrough.includes(dir)) return options;
  const plugin = hubPluginArgs(env, dir, exists);
  return plugin.length ? { ...options, passthrough: [...plugin, ...passthrough] } : options;
}

/** Puts the session's `--effort` in the environment `claude` starts with, for the hub; none: leaves it unset. */
export function exportEffort(args: string[], env: NodeJS.ProcessEnv = process.env): void {
  const at = args.indexOf('--effort');
  const value = at === -1 ? undefined : args[at + 1];
  if (value && !value.startsWith('-')) env[EFFORT_ENV] = value;
  else delete env[EFFORT_ENV];
}
