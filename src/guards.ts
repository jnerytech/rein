/**
 * The person's guards in an isolated session (ADR 0036, section 4): the hooks of theirs that can stop or change an action, and
 * the plugins with such a hook. They pass by name with what they need, and one that cannot work there is named, never counted as on.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { isAccountVar } from './connection.js';
import { isUnder } from './file-place.js';
import { safeRead } from './fs-util.js';
import { canShow, commandWord, isSafeWord, shortWord } from './guard-names.js';
import { physical } from './locations.js';
import { oneLine } from './notes.js';
import type { OwnFile } from './repo-only.js';

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The events with no say, by the documentation of 2.1.358 (exit code 2 and decision control). A hook of any other one, new ones too, is a guard. */
export const NO_SAY = new Set([
  'SessionStart', 'SubagentStart', 'Setup', 'Notification', 'SessionEnd', 'PostCompact', 'PostModelSwitch', 'InstructionsLoaded',
  'StopFailure', 'Interrupt', 'CwdChanged', 'DirectoryAdded', 'FileChanged', 'PermissionDenied',
]);
/** It changes the screen alone, for instance to hide a key while it is shared: it passes, and is no guard. */
const SCREEN_EVENT = 'MessageDisplay';

const isGuardEvent = (event: string): boolean => !NO_SAY.has(event) && event !== SCREEN_EVENT;

/** rein's plugin as Claude Code names it once installed (ADR 0033), and the marketplace it comes from. */
export const REIN_PLUGIN = 'rein@jnerytech';
export const REIN_MARKET = 'jnerytech';

/**
 * The person's `settings` without rein's own plugin: it is no choice of theirs to name, since rein gives its skill to a session by
 * itself (ADR 0036, section 4). Its marketplace stays when another plugin comes from it.
 */
export function withoutReinPlugin(settings: Json): Json {
  const { enabledPlugins: plugins, extraKnownMarketplaces: markets } = settings;
  if (!isRecord(plugins) || !Object.hasOwn(plugins, REIN_PLUGIN)) return settings;
  const others = Object.entries(plugins).filter(([name]) => name !== REIN_PLUGIN);
  const rest = { ...settings };
  if (others.length > 0) rest.enabledPlugins = Object.fromEntries(others);
  else delete rest.enabledPlugins;
  if (isRecord(markets) && !others.some(([name]) => name.endsWith(`@${REIN_MARKET}`))) {
    const sources = Object.entries(markets).filter(([name]) => name !== REIN_MARKET);
    if (sources.length > 0) rest.extraKnownMarketplaces = Object.fromEntries(sources);
    else delete rest.extraKnownMarketplaces;
  }
  return rest;
}

/** Why a guard does not work in the session. `server`: it calls an MCP server that stays out; `program`: its program is not there. */
export type BrokenWhy = 'server' | 'off' | 'limited' | 'program' | 'options' | 'marketplace' | 'missing';

export interface BrokenGuard {
  name: string;
  why: BrokenWhy;
  /** The program that is not there, where it can be shown. */
  missing?: string;
}

/** One hook or plugin of the person's as the list of `rein bring` knows it. It holds no command, address or value: a key can be in any. */
export interface OwnThing {
  kind: 'hook' | 'plugin';
  /** What the list finds it by: the event and the program of a hook, `name@marketplace` of a plugin. */
  name: string;
  /** Of a hook: the script or program it is shown by (`guard-names.ts`). */
  shown?: string;
  /** What a plugin says of itself. */
  about: string;
  /** The file or folder it is in; '' when rein cannot tell. */
  from: string;
  /** It can stop or change an action, or rein cannot tell. */
  isGuard: boolean;
  why?: BrokenWhy;
  missing?: string;
  /** A plugin with MCP servers of its own, which do not start in an isolated session: `--strict-mcp-config` keeps them out. */
  hasServers?: boolean;
  /** Of the hook, or of a plugin's hooks: another one is another thing to decide. */
  hash: string;
}

export interface Guards {
  /** Every hook and plugin that is surely the person's and on for them, guard or not. */
  things: OwnThing[];
  /** What goes in rein's `--settings` for them. */
  settings: Json;
  /** Plugins of the person's skills folder: no settings entry turns one on, so each is given as a folder. */
  folders: string[];
  /** Those that work, as a line names them. */
  on: string[];
  broken: BrokenGuard[];
  /** Plugins that are on for the person, stay out, and have no guard rein could find: named, so that a miss is seen. */
  quiet: string[];
  /** Plugins that come in without their MCP servers. */
  withoutServers: string[];
  /** Hooks and plugins of files rein cannot tell about: a repository may have written them, so none passes and none is named. */
  unsure: number;
  /** Variables of the person's that the repository sets to something else: its value stands. */
  repositorySets: string[];
  /** Variables of the person's that came after their answer: they do not pass. */
  newVariables: string[];
  /** By the list: the guards left out, less the other hooks that come in. */
  moreHooksOut: number;
}

// ---- Hooks ----

interface HookEntry {
  event: string;
  label: string;
  hook: Json;
}

const hashOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value) ?? '').digest('hex');

/** The hooks of `hooks`, each as `Event (matcher)`. */
function hookEntries(hooks: unknown): HookEntry[] {
  if (!isRecord(hooks)) return [];
  return Object.entries(hooks)
    .flatMap(([event, groups]) => (Array.isArray(groups) ? (groups as unknown[]) : []).flatMap((group) => {
      if (!isRecord(group) || !Array.isArray(group.hooks)) return [];
      const label = typeof group.matcher === 'string' && group.matcher !== '' ? `${event} (${group.matcher})` : event;
      return (group.hooks as unknown[]).filter(isRecord).map((hook) => ({ event, label, hook }));
    }));
}

/** Those that are guards. */
const guardEntries = (hooks: unknown): HookEntry[] => hookEntries(hooks).filter(({ event }) => isGuardEvent(event));

const FIRST_WORD = /^\s*(?:"([^"]+)"|'([^']+)'|([^\s;|&<>()]+))/;

/** The program of a hook's command when it is written as a full path and nothing is there. Any other command is the shell's to find. */
function missingProgram({ type, command }: Json): string | undefined {
  if (type !== 'command' || typeof command !== 'string') return undefined;
  const [, double, single, bare] = FIRST_WORD.exec(command) ?? [];
  const word = (double ?? single ?? bare)?.replace(/^(?:~|\$HOME|\$\{HOME\})(?=[\\/])/, homedir());
  if (word === undefined || word.includes('$') || !isAbsolute(word)) return undefined;
  // Git Bash writes a path of Windows as `/c/x`, which only it can look up.
  if (process.platform === 'win32' && word.startsWith('/')) return undefined;
  return existsSync(word) ? undefined : word;
}

const WORD = /"([^"]*)"|'([^']*)'|[^\s;|&<>()"']+/g;
const RUNS_A_SCRIPT = /^(?:sh|bash|zsh|dash|node|bun|deno|python[\d.]*|ruby|perl|php|pwsh|powershell)$/;

/** What the list finds a hook by, after its event: the program, or the script a known program runs, with none of its arguments. */
function ranBy({ type, command, server, url }: Json): string {
  if (type === 'mcp_tool') return String(server);
  if (type === 'http') return URL.canParse(String(url)) ? new URL(String(url)).host : 'http';
  if (type !== 'command' || typeof command !== 'string') return String(type);
  const [first = '', second = ''] = [...command.matchAll(WORD)].slice(0, 2).map(([word, double, single]) => double ?? single ?? word);
  const isScript = RUNS_A_SCRIPT.test(first) && /[\\/]|(?:\.\w+$)/.test(second) && !second.startsWith('-');
  const word = isScript ? second : first;
  // As saved lists have it: `guard-names.ts` says how it is shown.
  return isSafeWord(word) && !/[()]/.test(word) ? word : 'command';
}

/** What a hook runs, the same for every event it is on. */
const commandOf = ({ type, command, args, server, tool, url, prompt }: Json): string => JSON.stringify([type, command, args, server, tool, url, prompt]) ?? '';

/** The whole word a hook is shown by, with no argument. */
function shownWord(hook: Json): string {
  if (hook.type === 'command' && typeof hook.command === 'string') return commandWord(hook.command, hook.args);
  const tool = hook.type === 'mcp_tool' && typeof hook.tool === 'string' && isSafeWord(hook.tool) ? `.${hook.tool}` : '';
  return `${ranBy(hook)}${tool}`;
}

/** The name each command of `hooks` is shown by: its script or program, with its folder, or a number, where two would share one. */
function shownCommands(hooks: readonly Json[]): Map<string, string> {
  const words = new Map(hooks.map((hook) => [commandOf(hook), oneLine(shownWord(hook))]));
  const names = new Map<string, string>();
  const taken = new Map<string, number>();
  for (const [short, same] of Map.groupBy(words, ([, word]) => shortWord(word))) {
    for (const [command, word] of same) {
      const longer = same.length === 1 ? short : word.split(/[\\/]/).filter(Boolean).slice(-2).join('/');
      const count = (taken.get(longer) ?? 0) + 1;
      taken.set(longer, count);
      names.set(command, count === 1 ? longer : `${longer} #${count}`);
    }
  }
  return names;
}

/** The person's hooks, each with a name of its own: the second of the same name is `… #2`. */
function hookThings(files: readonly OwnFile[]): (HookEntry & { thing: OwnThing })[] {
  const seen = new Map<string, number>();
  const found = files.flatMap(({ file, settings }) => hookEntries(settings.hooks).filter(({ event }) => event !== SCREEN_EVENT).map((entry) => ({ file, entry })));
  const shown = shownCommands(found.map(({ entry }) => entry.hook));
  return found.map(({ file, entry }) => {
      const { event, label, hook } = entry;
      const name = oneLine(`${label}: ${ranBy(hook)}`);
      const count = (seen.get(name) ?? 0) + 1;
      seen.set(name, count);
      const thing: OwnThing = { kind: 'hook', name: count === 1 ? name : `${name} #${count}`, shown: shown.get(commandOf(hook))!, about: '', from: file, isGuard: isGuardEvent(event), hash: hashOf([label, hook]) };
    return { ...entry, thing };
  });
}

/** The hooks of one file as they pass: those of `chosen`, and those that change the screen alone. */
function passedHooks(hooks: Json, chosen: ReadonlySet<Json>): Json {
  const kept = Object.entries(hooks).flatMap(([event, groups]): [string, unknown][] => {
    if (!Array.isArray(groups)) return [];
    const some = (groups as unknown[]).flatMap((group) => {
      if (!isRecord(group) || !Array.isArray(group.hooks)) return [];
      const own = (group.hooks as unknown[]).filter((hook) => isRecord(hook) && (event === SCREEN_EVENT ? hook.type !== 'mcp_tool' : chosen.has(hook)));
      return own.length > 0 ? [{ ...group, hooks: own }] : [];
    });
    return some.length > 0 ? [[event, some]] : [];
  });
  return Object.fromEntries(kept);
}

/** Above any real list of addresses; what is past it counts as one that does not have the address. */
const MOST_PATTERNS = 1000;
const LONGEST_PATTERN = 2048;

/** Whether `url` matches `pattern`, where `*` is any text. A repository can write the pattern, so no regular expression: each part is looked for once, after the one before it. */
function matchesAddress(pattern: unknown, url: string): boolean {
  if (typeof pattern !== 'string' || pattern.length > LONGEST_PATTERN || url.length > LONGEST_PATTERN) return false;
  const [start = '', ...parts] = pattern.split('*');
  const end = parts.pop();
  if (end === undefined) return pattern === url;
  if (!url.startsWith(start)) return false;
  let at = start.length;
  for (const part of parts) {
    const found = url.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return url.length - end.length >= at && url.endsWith(end);
}

/** Whether a list in a settings file keeps a hook from its address, or from a variable it sends: then the hook does nothing, with no word (tried with 2.1.358). */
function isLimited({ type, url, allowedEnvVars }: Json, limits: readonly Json[] = []): boolean {
  if (type !== 'http') return false;
  const variables = Array.isArray(allowedEnvVars) ? allowedEnvVars : [];
  return limits.some(({ allowedHttpHookUrls: urls, httpHookAllowedEnvVars: names }) =>
    (Array.isArray(urls) && !urls.slice(0, MOST_PATTERNS).some((pattern) => matchesAddress(pattern, String(url)))) || (Array.isArray(names) && !variables.every((name) => names.includes(name))));
}

/** Why a hook would not work. A call to a server that stays out does nothing. */
function brokenHook(hook: Json, { servers, limits }: Choice): Pick<BrokenGuard, 'why' | 'missing'> | undefined {
  if (hook.type === 'mcp_tool') return servers.has(String(hook.server)) ? undefined : { why: 'server' };
  if (isLimited(hook, limits)) return { why: 'limited' };
  const program = missingProgram(hook);
  return program === undefined ? undefined : { why: 'program', ...(canShow(program) ? { missing: program } : {}) };
}

/** Sorts the hooks into those that work and those that do not, and gives those that pass. */
function judgeHooks(files: readonly OwnFile[], guards: Guards, choice: Choice): Set<Json> {
  const judged = hookThings(files).map(({ hook, thing }) => {
    const broken = brokenHook(hook, choice);
    return { hook, broken, thing: { ...thing, ...broken } };
  });
  guards.things.push(...judged.map(({ thing }) => thing));
  const chosen = judged.filter(({ thing }) => choice.comesIn(thing));
  const guarding = judged.filter(({ thing }) => thing.isGuard);
  guards.moreHooksOut = guarding.length - chosen.length;
  for (const { broken, thing } of chosen.filter(({ thing }) => thing.isGuard)) {
    if (broken) guards.broken.push({ name: thing.name, ...broken });
    else guards.on.push(thing.name);
  }
  return new Set(chosen.filter(({ broken }) => broken?.why !== 'server').map(({ hook }) => hook));
}

// ---- Plugins ----

/** The most read of a plugin's file, and of Claude Code's list of what is installed. */
const MOST_OF_A_FILE = 64 * 1024;
const MOST_OF_A_LIST = 1024 * 1024;
const MOST_OF_A_MARKETPLACE = 8 * 1024 * 1024;

function jsonOf(file: string, most = MOST_OF_A_FILE): Json | undefined {
  try {
    const read = safeRead(realpathSync(file), most);
    const value: unknown = 'text' in read ? JSON.parse(read.text.replace(/^\uFEFF/, '')) : undefined;
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The plugins Claude Code loads from the person's skills folder, with no entry in any settings, as `<name>@skills-dir` (tried with 2.1.358), each with its folder. */
export function skillsPlugins(claudeDir: string): Map<string, string> {
  const skills = join(claudeDir, 'skills');
  let folders: string[];
  try {
    folders = readdirSync(skills);
  } catch {
    return new Map();
  }
  return new Map(folders.flatMap((folder): [string, string][] => {
    const file = join(skills, folder, '.claude-plugin', 'plugin.json');
    // Most skills are no plugin, and to look is quicker than to fail.
    const manifest = existsSync(file) ? jsonOf(file) : undefined;
    if (!manifest) return [];
    const { name } = manifest;
    return [[`${typeof name === 'string' && name !== '' ? name : folder}@skills-dir`, join(skills, folder)]];
  }));
}

/** What a file of the person's says of itself, as one short line. */
export const aboutLine = (text: unknown): string => (typeof text === 'string' ? [...oneLine(text)].slice(0, MOST_OF_A_LINE).join('') : '');
const MOST_OF_A_LINE = 150;

interface PluginHooks {
  isGuard: boolean;
  /** Its guards. */
  guards: Json[];
  hasOptions: boolean;
  hasServers: boolean;
  about: string;
  hash: string;
}

/** What rein cannot read may hold a guard. */
const UNREADABLE: PluginHooks = { isGuard: true, guards: [], hasOptions: false, hasServers: false, about: '', hash: hashOf('unreadable') };

/** The hook files and objects of a plugin, by its own manifest and by its `entries` in the marketplace; undefined when one cannot be read as what it is. */
function hookSources(folder: string, manifests: readonly Json[]): Json[] | undefined {
  const standard = join(folder, 'hooks', 'hooks.json');
  const declared: unknown[] = manifests.flatMap(({ hooks }) => (hooks === undefined ? [] : [hooks].flat()));
  const files = [...(existsSync(standard) ? [standard] : []), ...declared];
  const sources = files.map((source) => {
    if (typeof source !== 'string') return isRecord(source) ? source : undefined;
    const file = resolve(folder, source);
    return isUnder(folder, file) ? jsonOf(file) : undefined;
  });
  return sources.every((source) => source !== undefined) ? sources : undefined;
}

/** Whether a plugin declares MCP servers: in its own `.mcp.json`, its manifest or the marketplace's entry. */
const hasServers = (folder: string, manifests: readonly Json[]): boolean => existsSync(join(folder, '.mcp.json')) || manifests.some(({ mcpServers }) => mcpServers !== undefined);

function pluginHooks(folder: string, entries: readonly Json[]): PluginHooks {
  const file = join(folder, '.claude-plugin', 'plugin.json');
  const manifest = jsonOf(file) ?? (existsSync(file) ? undefined : {});
  const sources = manifest && hookSources(folder, [manifest, ...entries]);
  if (!sources) return UNREADABLE;
  const hasOptions = isRecord(manifest.userConfig) && Object.keys(manifest.userConfig).length > 0;
  // `modules`: hooks written as code, which rein does not read.
  const isCode = sources.some((source) => source.modules !== undefined);
  const lists = sources.map((source) => source.hooks ?? source);
  const found = lists.flatMap(guardEntries);
  return { isGuard: isCode || found.length > 0, guards: found.map(({ hook }) => hook), hasOptions, hasServers: hasServers(folder, [manifest, ...entries]), about: aboutLine(manifest.description), hash: hashOf(sources) };
}

/** The settings of the files that are surely the person's, the later one over the earlier, for a key that holds entries by name. */
const entriesOf = (files: readonly OwnFile[], key: string): Json => Object.assign({}, ...files.map(({ settings }) => (isRecord(settings[key]) ? settings[key] : {}))) as Json;

/** Whether two sources of a marketplace are the same, in whatever order their fields are. */
function sameSource(one: unknown, other: unknown): boolean {
  if (typeof one !== 'object' || typeof other !== 'object' || one === null || other === null) return one === other;
  const names = new Set([...Object.keys(one), ...Object.keys(other)]);
  return [...names].every((name) => sameSource((one as Json)[name], (other as Json)[name]));
}

/** What Claude Code has in its own files of the plugins and marketplaces, and what the settings say of them. */
interface PluginWorld {
  installed: Json;
  known: Json;
  own: Json;
  repository: readonly Json[];
  /** The folders a plugin installed for a project counts in. */
  projects: readonly string[];
  /** The files of the marketplaces read so far, by their place. */
  files: Map<string, Json | undefined>;
}

/** The marketplace to pass with a plugin, which pins it to the source the person trusted; undefined when rein cannot tell that the source is theirs. */
function marketplaceOf(market: string, world: PluginWorld): Json | undefined {
  const known = isRecord(world.known[market]) ? world.known[market] : undefined;
  const own = isRecord(world.own[market]) ? world.own[market] : undefined;
  if (!known) return undefined;
  if (own) return sameSource(known.source, own.source) ? own : undefined;
  const isNamedThere = world.repository.some(({ extraKnownMarketplaces: named }) => isRecord(named) && Object.hasOwn(named, market));
  return isNamedThere || !isRecord(known.source) ? undefined : { source: known.source };
}

/** The plugin as the marketplace's own file has it, where hooks can be written too; undefined when the file or the entry cannot be read. */
function marketplaceEntry(plugin: string, market: string, world: PluginWorld): Json | undefined {
  const known = world.known[market];
  const place = isRecord(known) ? known.installLocation : undefined;
  if (typeof place !== 'string') return undefined;
  if (!world.files.has(place)) world.files.set(place, jsonOf(place.endsWith('.json') ? place : join(place, '.claude-plugin', 'marketplace.json'), MOST_OF_A_MARKETPLACE));
  const list = world.files.get(place)?.plugins;
  return (Array.isArray(list) ? (list as unknown[]) : []).filter(isRecord).find(({ name }) => name === plugin);
}

/** Where the plugin that Claude Code would run is: the marketplace's own folder when that is a folder, else the installed copy. */
function installedFolder(name: string, market: Json, { installed, projects }: PluginWorld): string | undefined {
  const list = isRecord(installed.plugins) ? installed.plugins[name] : undefined;
  const entries = (Array.isArray(list) ? (list as unknown[]) : []).filter(isRecord);
  const entry = entries.find(({ scope }) => scope === 'user') ?? entries.find(({ projectPath }) => typeof projectPath === 'string' && projects.includes(physical(projectPath)));
  if (!entry) return undefined;
  const source = isRecord(market.source) ? market.source : {};
  const inside = isRecord(entry.entryDeclarations) ? entry.entryDeclarations.relativeSource : undefined;
  if (source.source === 'directory' && typeof source.path === 'string' && typeof inside === 'string') return join(source.path, inside);
  return typeof entry.installPath === 'string' ? entry.installPath : undefined;
}

/** A plugin rein cannot look into: it may have a guard. */
function brokenPlugin(name: string, why: BrokenWhy, guards: Guards, choice: Choice): void {
  const thing: OwnThing = { kind: 'plugin', name, about: '', from: '', isGuard: true, why, hash: UNREADABLE.hash };
  guards.things.push(thing);
  if (choice.comesIn(thing)) guards.broken.push({ name, why });
}

/** Sorts one plugin, and says whether it comes in. `entries`: what the marketplace says of it; null when that cannot be read, and then it may have a guard. */
function judgePlugin(name: string, folder: string, guards: Guards, choice: Choice, entries: readonly Json[] | null): boolean {
  if (!existsSync(folder)) {
    brokenPlugin(name, 'missing', guards, choice);
    return false;
  }
  const { isGuard, guards: own, hasOptions, hasServers: servers, about, hash } = entries ? pluginHooks(folder, entries) : UNREADABLE;
  const thing: OwnThing = { kind: 'plugin', name, about, from: folder, isGuard, ...(servers ? { hasServers: true } : {}), hash };
  // A plugin's servers stay out. Given as a folder, it has none of the options the person set for it.
  if (own.some(({ type }) => type === 'mcp_tool')) thing.why = 'server';
  else if (own.some((hook) => isLimited(hook, choice.limits))) thing.why = 'limited';
  else if (hasOptions && name.endsWith('@skills-dir')) thing.why = 'options';
  guards.things.push(thing);
  if (!choice.comesIn(thing)) {
    if (!isGuard) guards.quiet.push(name);
    return false;
  }
  if (servers) guards.withoutServers.push(name);
  if (!isGuard) return true;
  if (thing.why === undefined) guards.on.push(name);
  else guards.broken.push({ name, why: thing.why });
  return true;
}

type PluginEntries = Record<'enabledPlugins' | 'pluginConfigs' | 'extraKnownMarketplaces', Json>;

/** Takes one installed plugin into `entries`, or says why it does not work. */
function judgeInstalled(name: string, configs: Json, world: PluginWorld, guards: Guards, choice: Choice, entries: PluginEntries): void {
  const at = name.lastIndexOf('@');
  const market = name.slice(at + 1);
  const source = marketplaceOf(market, world);
  const folder = source && installedFolder(name, source, world);
  const entry = marketplaceEntry(name.slice(0, at), market, world);
  if (folder === undefined) brokenPlugin(name, source ? 'missing' : 'marketplace', guards, choice);
  else if (judgePlugin(name, folder, guards, choice, entry ? [entry] : null)) {
    entries.enabledPlugins[name] = true;
    entries.extraKnownMarketplaces[market] = source;
    if (configs[name] !== undefined) entries.pluginConfigs[name] = configs[name];
  }
}

function judgePlugins(names: readonly string[], sure: readonly OwnFile[], bySkills: ReadonlyMap<string, string>, world: PluginWorld, guards: Guards, choice: Choice): void {
  const configs = entriesOf(sure, 'pluginConfigs');
  const entries: PluginEntries = { enabledPlugins: {}, pluginConfigs: {}, extraKnownMarketplaces: {} };
  for (const name of names) {
    const ownFolder = bySkills.get(name);
    if (ownFolder === undefined) judgeInstalled(name, configs, world, guards, choice, entries);
    else if (judgePlugin(name, ownFolder, guards, choice, [])) guards.folders.push(ownFolder);
  }
  for (const [key, value] of Object.entries(entries)) if (Object.keys(value).length > 0) guards.settings[key] = value;
}

/** The plugins the files turn on. A file in doubt turns none off: what restricts is kept in doubt. `found` are on with no entry. */
function pluginsOf(files: readonly OwnFile[], found: Iterable<string> = []): string[] {
  const on = new Map([...found].map((name): [string, boolean] => [name, true]));
  for (const [name, value] of files.flatMap(({ settings }) => (isRecord(settings.enabledPlugins) ? Object.entries(settings.enabledPlugins) : []))) on.set(name, value !== false);
  return [...on].filter(([, isOn]) => isOn).map(([name]) => name);
}

// ---- What they need ----

/** Variables that steer Claude Code or rein: one of them loads plugin folders, which would bring back what stays out (tried). */
const STEERS = /^(?:CLAUDE|ANTHROPIC|REIN)_/i;

/** The names of the person's variables that a guard may read, whatever the repository sets. */
export const variableNames = (files: readonly OwnFile[], repository: readonly Json[]): string[] => {
  const guards = { repositorySets: [] as string[], newVariables: [] as string[] };
  return [...Object.keys(guardVariables(files.filter(({ from }) => from !== 'doubt'), repository, guards, {})), ...guards.repositorySets];
};

/** The person's variables a guard may read. Where the repository sets one to something else, its value stands. */
function guardVariables(sure: readonly OwnFile[], repository: readonly Json[], guards: Pick<Guards, 'repositorySets' | 'newVariables'>, choice: Pick<Choice, 'variables'>): Json {
  const kept: Json = {};
  for (const [name, value] of Object.entries(entriesOf(sure, 'env'))) {
    if (STEERS.test(name) || isAccountVar(name) || !['string', 'number', 'boolean'].includes(typeof value)) continue;
    const theirs = repository.flatMap(({ env }) => (isRecord(env) && Object.hasOwn(env, name) ? [env[name]] : []));
    if (choice.variables && !choice.variables.has(name)) guards.newVariables.push(name);
    else if (theirs.length === 0) kept[name] = value;
    else if (theirs.some((one) => String(one) !== String(value))) guards.repositorySets.push(name);
  }
  return kept;
}

/** What of the person's comes in. */
export interface Choice {
  comesIn: (thing: OwnThing) => boolean;
  /** The servers of theirs that come in: a hook that calls one works. */
  servers: ReadonlySet<string>;
  /** The settings that hold in the session, whose lists may keep a hook from its address. */
  limits?: readonly Json[];
  /** The variables they were shown when they answered; absent before that, when all pass that may. */
  variables?: ReadonlySet<string>;
}

/** With no answer: the guards, and nothing else. */
const UNANSWERED: Choice = { comesIn: ({ isGuard }) => isGuard, servers: new Set() };

export interface GuardWorld {
  /** The person's settings files in Claude Code's order. */
  files: readonly OwnFile[];
  /** The repository's `settings.json` files. */
  repository: readonly Json[];
  claudeDir: string;
  /** The session's folder and its checkout. */
  projects: readonly string[];
}

/** The person's hooks and plugins for one session: by `choice`, or with no answer of theirs all the guards that are surely theirs. */
export function guardsOf({ files, repository, claudeDir, projects }: GuardWorld, choice: Choice = UNANSWERED): Guards {
  const none: Guards = { things: [], settings: {}, folders: [], on: [], broken: [], quiet: [], withoutServers: [], unsure: 0, repositorySets: [], newVariables: [], moreHooksOut: 0 };
  const sure = files.filter(({ from }) => from !== 'doubt');
  const doubt = files.filter(({ from }) => from === 'doubt');
  const guards = structuredClone(none);
  const bySkills = skillsPlugins(claudeDir);
  const plugins = pluginsOf(sure, bySkills.keys());
  guards.unsure = doubt.flatMap(({ settings }) => guardEntries(settings.hooks)).length + pluginsOf(doubt).filter((name) => !plugins.includes(name)).length;
  const hooks = sure.flatMap(({ settings }) => (isRecord(settings.hooks) ? [settings.hooks] : []));
  const chosen = judgeHooks(sure, guards, choice);
  const passed: Json = {};
  for (const [event, groups] of hooks.flatMap((one) => Object.entries(passedHooks(one, chosen)))) passed[event] = [...((passed[event] as unknown[] | undefined) ?? []), ...(groups as unknown[])];
  if (Object.keys(passed).length > 0) guards.settings.hooks = passed;
  const lists = join(claudeDir, 'plugins');
  const world: PluginWorld = {
    installed: jsonOf(join(lists, 'installed_plugins.json'), MOST_OF_A_LIST) ?? {},
    known: jsonOf(join(lists, 'known_marketplaces.json'), MOST_OF_A_LIST) ?? {},
    own: entriesOf(sure, 'extraKnownMarketplaces'),
    repository: [...repository, ...doubt.map(({ settings }) => settings)],
    projects: projects.map(physical),
    files: new Map(),
  };
  judgePlugins(plugins, sure, bySkills, world, guards, choice);
  // The person turned their hooks off, those of their plugins too: there is nothing to keep on.
  if (sure.findLast(({ settings }) => settings.disableAllHooks !== undefined)?.settings.disableAllHooks === true) {
    return { ...none, things: guards.things.map((thing) => ({ ...thing, isGuard: false })) };
  }
  if (!guards.things.some((thing) => choice.comesIn(thing))) return guards;
  const env = guardVariables(sure, repository, guards, choice);
  if (Object.keys(env).length > 0) guards.settings.env = env;
  // A repository with `true` would silence them.
  guards.settings.disableAllHooks = false;
  guards.on = [...new Set(guards.on)];
  return guards;
}
