/** The person's own MCP servers, as Claude Code keeps them in its global config: for the list of `rein bring` and the sessions it gives them to (ADR 0036, section 3). */
import { existsSync } from 'node:fs';
import { isAbsolute, resolve, win32 } from 'node:path';
import { claudeGlobalConfigPath } from './claude-store.js';
import { RESERVED_SERVER } from './command.js';
import { readRegular } from './fs-util.js';
import { checkoutRoot, repositoryRoot } from './locations.js';
import { programPath, runs } from './program-path.js';

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Why a server of the person's would not start: its program is not found, they turned it off in Claude Code, or a list in the settings may stop it. */
export type ServerWhy = 'program' | 'off' | 'limited';

/** The program is one path, spaces and all, and no line of a shell as a hook's is. Without one the server needs an address. */
function isProgramMissing(definition: unknown, cwd: string, env: NodeJS.ProcessEnv): boolean {
  if (!isRecord(definition)) return true;
  if (typeof definition.command !== 'string') return typeof definition.url !== 'string';
  const command = definition.command.replaceAll(/\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}/g, (_, name: string, other = '') => env[name] ?? other);
  // Windows starts a program by more names than the one written: only a full path can be said to be missing.
  if (process.platform === 'win32') return isAbsolute(command) && !existsSync(command);
  if (command.includes('/')) return !runs(resolve(cwd, command));
  return programPath(command, { ...env, ...(isRecord(definition.env) ? definition.env as NodeJS.ProcessEnv : {}) }) === undefined;
}

/** Claude Code's global config; empty when it cannot be read. */
export function globalConfig(env: NodeJS.ProcessEnv): Json {
  try {
    const value: unknown = JSON.parse(readRegular(claudeGlobalConfigPath(env)).toString('utf8'));
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

/** What Claude Code keeps for the project of `cwd`, the nearest folder last. */
function projectEntries(cwd: string, config: Json): Json[] {
  const projects = isRecord(config.projects) ? config.projects : {};
  const checkout = checkoutRoot(cwd);
  // Claude Code writes a path of Windows with `/` there.
  const folders = [repositoryRoot(cwd) ?? checkout, checkout, cwd].flatMap((folder) => [folder, folder.replaceAll(win32.sep, '/')]);
  return folders.map((folder) => projects[folder]).filter(isRecord);
}

/** Whether a list of one of `limits` stops the server `name`, which Claude Code does with no word (tried with 2.1.358). An entry by command or address is not compared: it counts as one that does. */
const isStopped = (name: string, limits: readonly Json[]): boolean =>
  limits.some(({ deniedMcpServers: denied, allowedMcpServers: allowed }) =>
    allowed !== undefined || (Array.isArray(denied) && denied.some((entry) => !isRecord(entry) || typeof entry.serverName !== 'string' || entry.serverName === name)));

/** Why a server of the person's would not start in `cwd`, as far as can be known before; undefined when nothing says so. `limits`: the settings that hold in the session. */
export function whyNoStart(name: string, definition: unknown, cwd: string, env: NodeJS.ProcessEnv, { config = globalConfig(env), limits = [] }: { config?: Json; limits?: readonly Json[] } = {}): ServerWhy | undefined {
  // Claude Code leaves these out also when rein passes them (tried with 2.1.358).
  const isOff = projectEntries(cwd, config).some(({ disabledMcpServers: off }) => Array.isArray(off) && off.includes(name));
  if (isOff) return 'off';
  if (isStopped(name, limits)) return 'limited';
  return isProgramMissing(definition, cwd, env) ? 'program' : undefined;
}

/**
 * The person's own MCP servers by name, each with its definition: those of every project, and those they added for this one, which
 * stand over the others. A definition may hold a key, so none is shown.
 */
export function ownServers(cwd: string, env: NodeJS.ProcessEnv, config: Json = globalConfig(env)): Map<string, unknown> {
  const places = [config, ...projectEntries(cwd, config)];
  const servers = places.flatMap(({ mcpServers }) => (isRecord(mcpServers) ? Object.entries(mcpServers) : []));
  return new Map(servers.filter(([name]) => !RESERVED_SERVER.test(name)));
}

/** Whether the account has connectors, which no isolated session gets: it takes only the servers rein passes. */
export function hasConnectors(env: NodeJS.ProcessEnv): boolean {
  const connected = globalConfig(env).claudeAiMcpEverConnected;
  return Array.isArray(connected) && connected.length > 0;
}
