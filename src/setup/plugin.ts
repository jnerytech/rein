/**
 * The offer to put `/rein:setup` in the person's own Claude Code (ADR 0033, "From npm to the plugin"): one yes or no the
 * first time the menu opens, and a row of its first screen for whoever said no. rein runs `claude plugin install` only
 * then, says the command first, and never does it from npm's install, a pipe, CI or a session.
 */
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { claudeBin, claudeProgram } from '../claude-bin.js';
import { confirm, say } from '../clack.js';
import { insideSession } from '../connection.js';
import { MenuCancelled } from '../errors.js';
import { writeJsonAtomic } from '../fs-util.js';
import { REIN_MARKET, REIN_PLUGIN } from '../guards.js';
import type { MenuTexts } from '../menu-texts.js';
import { askStep } from '../prompts.js';
import { dropTypedInput } from '../typed-input.js';
import { readUserConfig, userConfigFile } from '../worktrees-choice.js';

const INSTALL = ['plugin', 'install', 'rein', '--marketplace', 'jnerytech/rein'];
export const INSTALL_LINE = `claude ${INSTALL.join(' ')}`;
/** The plugin, and then its source, which stays in the person's settings without the second. A command to a line. */
export const REMOVE_LINES = `claude plugin uninstall ${REIN_PLUGIN}\nclaude plugin marketplace remove ${REIN_MARKET}`;

/** Runs the person's `claude` from their home folder, so that no setting of a project has a say in what is added. */
function claude(env: NodeJS.ProcessEnv, args: string[], timeout: number): { ok: boolean; out: string } {
  try {
    const result = spawnSync(claudeProgram(claudeBin(env), env), args, { cwd: homedir(), env, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'] });
    return { ok: result.status === 0, out: result.stdout ?? '' };
  } catch {
    return { ok: false, out: '' };
  }
}

/** What the person answered, or that rein found the plugin there; kept in rein's `config.json` for every project. */
function answered(env: NodeJS.ProcessEnv): 'installed' | 'declined' | undefined {
  const { setupPlugin } = readUserConfig(env);
  return setupPlugin === 'installed' || setupPlugin === 'declined' ? setupPlugin : undefined;
}

function keep(env: NodeJS.ProcessEnv, setupPlugin: 'installed' | 'declined'): void {
  writeJsonAtomic(userConfigFile(env), { ...readUserConfig(env), setupPlugin });
}

/** Whether the start screen offers the plugin: it was asked for and is not there. */
export function offersPluginRow(env: NodeJS.ProcessEnv): boolean {
  try {
    return answered(env) === 'declined';
  } catch {
    return false;
  }
}

/** Adds the plugin, saying the command first and then what came of it. A failure is one line, and the row stays. */
export function addPlugin(env: NodeJS.ProcessEnv, t: MenuTexts): void {
  const texts = t.setup.plugin;
  say(texts.running(INSTALL_LINE));
  const { ok } = claude(env, INSTALL, 120_000);
  keep(env, ok ? 'installed' : 'declined');
  say(ok ? texts.added(REMOVE_LINES) : texts.failed(INSTALL_LINE));
}

/** The question, once: nothing when it was answered, the plugin is there, or nobody is there to answer. */
export async function offerPlugin(env: NodeJS.ProcessEnv, t: MenuTexts): Promise<void> {
  try {
    if (env.CI || insideSession(env) || answered(env) !== undefined) return;
    // No `claude`, or one too old to say what it has: asked another time.
    const list = claude(env, ['plugin', 'list', '--json'], 20_000);
    if (!list.ok) return;
    if ((JSON.parse(list.out) as { id?: unknown }[]).some((plugin) => plugin.id === REIN_PLUGIN)) return keep(env, 'installed');
    // Kept before the question, so that leaving at it does not bring it back.
    keep(env, 'declined');
    // A key typed before the question was shown answers nothing.
    await dropTypedInput();
    if ((await askStep(confirm({ message: t.setup.plugin.ask(INSTALL_LINE, REMOVE_LINES), initialValue: false, active: t.yes, inactive: t.no }), t)) === true) addPlugin(env, t);
  } catch (err) {
    // Ctrl+C leaves rein; anything else of an offer never stops the start.
    if (err instanceof MenuCancelled) throw err;
  }
}
