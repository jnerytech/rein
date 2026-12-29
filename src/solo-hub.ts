/**
 * The rein hub in a single session (rein with no team): a line above the prompt, or its details,
 * with the session's model, context, cost, turns and account limits. The mod is the one
 * a team's lead loads (src/team/hub.ts, ADR 0009); it tells the two apart by `REIN_TEAM_RUN`.
 */
import { existsSync } from 'node:fs';
import type { LaunchOptions } from './options.js';
import { forwardsFlag } from './command.js';
import { HUB_MEMORY_ENV, HUB_NODE_ENV, HUB_PROFILE_ENV } from './memory/progress.js';
import { hubDir, hubPluginArgs, setupSkillArgs } from './team/hub.js';

/** Read by the hub for the effort the session was asked for: Claude Code does not tell a mod. */
export const EFFORT_ENV = 'REIN_EFFORT';

/** The language the hub of a single session writes in. A team's hub reads its own from the run's record. */
export const HUB_LANG_ENV = 'REIN_HUB_LANG';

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

/** The options with the skill of the setup (ADR 0033, section 2), for a single session with a persona that somebody talks to. */
export function withSetupSkill(options: LaunchOptions, skill: string[] = setupSkillArgs()): LaunchOptions {
  const { passthrough, persona } = options;
  if (!persona || !skill.length || forwardsFlag(passthrough, '-p', '--print')) return options;
  return { ...options, passthrough: [...skill, ...passthrough] };
}

/** Puts what the hub cannot ask Claude Code in the environment `claude` starts with: the session's language and its `--effort`; no effort leaves it unset. `memory` (`memoryForHub`) is for a session that reads rein's memory. */
export function exportForHub(args: string[], lang: string, env: NodeJS.ProcessEnv = process.env, memory: Record<string, string> = {}): void {
  env[HUB_LANG_ENV] = lang;
  // Never those of the session this one is started from.
  for (const name of [HUB_MEMORY_ENV, HUB_NODE_ENV, HUB_PROFILE_ENV]) delete env[name];
  Object.assign(env, memory);
  const at = args.indexOf('--effort');
  const value = at === -1 ? undefined : args[at + 1];
  if (value && !value.startsWith('-')) env[EFFORT_ENV] = value;
  else delete env[EFFORT_ENV];
}
