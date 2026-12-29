/**
 * What a session that takes its context from its repository alone (`--repo-only`, ADR 0028) is given. Claude Code then reads
 * the repository's settings only (`--setting-sources project`), so rein passes what a session needs of the user's two settings
 * files, by a closed list of keys, and names what it leaves. What restricts is kept in doubt, what permits is dropped in doubt.
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep, win32 } from 'node:path';
import { claudeConfigDir, CONVERSATION_ID, transcriptFiles } from './claude-store.js';
import { anchorSettings, managedMcpFile, PATH_TOOLS } from './claude-settings.js';
import { HARMLESS_SWITCHES, hasSecret, insideSession, isAccountVar, isModelVar, NETWORK_ENV, PROVIDER_ENV, readSettingsFile, switchedOn, userSettingsFile } from './connection.js';
import { isUnder } from './file-place.js';
import { safeRead } from './fs-util.js';
import { checkoutRoot, physical, reinStateDir, repositoryRoot, runGit } from './locations.js';
import { withoutMemoryEntry } from './memory/install.js';
import { DEFAULT_LANG } from './options.js';
import { textsFor, type MenuTexts } from './menu-texts.js';
import { attention, type Message } from './message.js';
import { resolveVariant, withoutUserPersonas, type PersonaCatalog } from './personas.js';
import { projectFiles, type Ask } from './project-connection.js';
import { type AskAbout, askServers, type JudgedServer, judgeServers, keptAnswers, namedServers, namedSome, readRepositoryServers, type ServerRules, type ServerState } from './repo-servers.js';
import { refused } from './say.js';

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A path as `claudeMdExcludes` takes it: these characters would be read as a pattern, and a backslash does not stop that (tried with 2.1.358). */
const asPattern = (path: string): string => (process.platform === 'win32' ? path.replaceAll(win32.sep, '/') : path).replaceAll(/[()[\]{}]/g, '?');

/** `folder` and the folders above it. */
function upFrom(folder: string): string[] {
  const above = dirname(folder);
  return above === folder ? [folder] : [folder, ...upFrom(above)];
}

/**
 * The `claudeMdExcludes` of a session in `checkout` (ADR 0028, section 2). The first pattern keeps out every memory file that
 * is not in the checkout, imports included; Claude Code takes one such `!` pattern only. The others name the files of the
 * folders above and of the Claude Code folder, in case the first stops working.
 */
export function claudeMdExcludes(checkout: string, claudeDir: string): string[] {
  const own = physical(checkout);
  // A folder of Claude Code that holds the checkout (a worktree below `.claude/`) is left out by its own files, not whole.
  const inside = (folder: string): string[] =>
    (isUnder(folder, own) ? [join(folder, 'CLAUDE.md'), join(folder, 'rules', '**')] : [join(folder, '**')]).map(asPattern);
  const above = upFrom(own).slice(1);
  const patterns = [
    `!${asPattern(join(own, '**'))}`,
    ...above.flatMap((folder) => [
      ...['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md'].map((name) => asPattern(join(folder, name))),
      ...inside(join(folder, '.claude')),
    ]),
    ...inside(physical(claudeDir)),
  ];
  return [...new Set(patterns)];
}

/** How long git is waited for, when rein asks whose a file is. */
const GIT_TIMEOUT_MS = 5000;

const hasGitDir = (folder: string): boolean => upFrom(folder).some((each) => existsSync(join(each, '.git')));

/**
 * Whether git, asked from `folder` (a submodule there answers for itself), has `path` below it, in any capitals, in the index
 * or in the last commit. True when git cannot tell, as where there is no `.git` at all. A bare repository that lies in the folder is not asked: its files could
 * come with the repository around it, and say that nothing there is tracked.
 */
function inGit(folder: string, path: string, env: NodeJS.ProcessEnv): boolean {
  if (!hasGitDir(folder)) return true;
  const ask = (...args: string[]) =>
    runGit(folder, ['-c', 'safe.bareRepository=explicit', ...args], { env: { ...env, GIT_LITERAL_PATHSPECS: '0' }, timeout: GIT_TIMEOUT_MS });
  const prefix = ask('rev-parse', '--show-prefix');
  if (!prefix.ok) return true;
  // `icase`: a disk that does not tell capitals apart gives `settings.local.json` for a tracked `Settings.local.json`.
  const spec = `:(top,icase,literal)${prefix.out.trim()}${path}`;
  const listed = ask('ls-files', '-z', '--', spec);
  if (!listed.ok || listed.out !== '') return true;
  const head = ask('rev-parse', '--verify', '--quiet', 'HEAD');
  if (head.status === 1) return false;
  // Taken out of the index and not yet committed, the file still came with the repository.
  const gone = ask('diff-index', '--cached', '--name-only', '-z', 'HEAD', '--', spec);
  return !head.ok || !gone.ok || gone.out !== '';
}

/** Whether every part of `file` below `root` is there under that very name, as the disk has it, and none is a link. */
function plainPath(root: string, file: string): boolean {
  let at = root;
  try {
    for (const part of relative(root, file).split(sep)) {
      if (!readdirSync(at).includes(part)) return false;
      at = join(at, part);
      if (lstatSync(at).isSymbolicLink()) return false;
    }
  } catch {
    return false;
  }
  return true;
}

/**
 * Whether `file`, a `settings.local.json` below the checkout `root`, is surely the user's (ADR 0028, section 3): no link
 * leads to it and git does not have it, so it did not come with the repository.
 */
export function surelyOwn(root: string, file: string, env: NodeJS.ProcessEnv): boolean {
  if (!plainPath(root, file)) return false;
  return !inGit(dirname(file), basename(file), env) && !inGit(root, relative(root, file).split(sep).join('/'), env);
}

/** A settings file of the user's, as a session of `--repo-only` reads it. */
export interface OwnFile {
  /** Its path, for messages. */
  file: string;
  settings: Json;
  /** Where its paths count from: the Claude Code folder for the user's `settings.json`, the session's folder for a `settings.local.json`. */
  folder: string;
  /** `user`: the `settings.json` of the Claude Code folder; `local`: a `settings.local.json` that is surely the user's; `doubt`: one rein cannot tell about. */
  from: 'user' | 'local' | 'doubt';
}

export interface Protections {
  /** The hooks that could stop an action, as `event (matcher)`, of the files that are surely the user's. */
  hooks: string[];
  /** How many more such hooks a file rein cannot tell about has: a repository may have written them, so none is named. */
  unsureHooks: number;
  /** The plugins that are on, by those files: what they hold is not read, so each may hold a guard. */
  plugins: string[];
  /** As `unsureHooks`, of plugins. */
  unsurePlugins: number;
}

export interface Passed {
  /** What goes into rein's `--settings`. */
  settings: Json;
  /** The keys of the user's files that do not pass, such as `hooks`, `env.NAME` or `permissions.additionalDirectories`. Never a value. */
  leftOut: string[];
  /** Those of `leftOut` that only a file rein cannot tell about has: a repository may have written them, so none is named. */
  unsureLeftOut: Set<string>;
  /**
   * The variables of an account, and `apiKeyHelper`, that a `settings.local.json` sets: none passes, so the session uses the
   * user's own account, which the start must say.
   */
  otherAccount: string[];
  /** The allow rules left out because, written for their folder, they could open one beside it, and the files they are in. */
  dropped: string[];
  droppedFrom: string[];
  /** What of the user's could stop an action and no longer does: its hooks, and their plugins, which may hold one. */
  stopping: Protections;
  /** How many other hooks of the user's are left out. */
  otherHooks: number;
  /** The files rein cannot tell are the user's, when something of them was left out. */
  doubted: string[];
}

const passesEnv = (name: string): boolean => isAccountVar(name) || NETWORK_ENV.includes(name) || name.toUpperCase() === 'NO_PROXY' || PROVIDER_ENV.test(name);

/** Without these there is no model: from the user's `settings.json` alone, whatever the repository says. */
const CONNECTION_KEYS = new Set(['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh']);

/** The values that only restrict, by key: nothing else of these keys passes, so none takes back what the repository sets. */
const RESTRICTS = new Map<string, (value: unknown) => boolean>([
  ['disableAutoMode', (value) => value === 'disable'],
  ['disableBypassPermissionsMode', (value) => value === 'disable'],
  ['disableSkillShellExecution', (value) => value === true],
  ['denyInsteadOfPrompting', (value) => value === true],
  ['deniedMcpServers', Array.isArray],
  // A refusal of a repository's server stays one.
  ['disabledMcpjsonServers', Array.isArray],
]);

/** The lists of what a hook at an address may use, which only hold something back. */
const ALLOWLISTS: readonly string[] = ['allowedHttpHookUrls', 'httpHookAllowedEnvVars'];

const restricts = (key: string, value: unknown): boolean => RESTRICTS.get(key)?.(value) ?? false;

/**
 * Variables that only stop Claude Code from sending data, as its documentation of 2.1.358 lists them: they pass from any of
 * the user's files, when the value does turn the sending off. The first are on with any value but an empty one, `0` too.
 */
const STOPS_SENDING_WHEN_SET = new Set(['DISABLE_TELEMETRY', 'DISABLE_ERROR_REPORTING', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']);
const STOPS_SENDING_WHEN_ON = new Set(['DO_NOT_TRACK', 'CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY', 'DISABLE_FEEDBACK_COMMAND', 'DISABLE_BUG_COMMAND']);

function stopsSending(name: string, value: unknown): boolean {
  if (STOPS_SENDING_WHEN_ON.has(name)) return switchedOn({ env: { [name]: value } }, name);
  return STOPS_SENDING_WHEN_SET.has(name) && ['string', 'number', 'boolean'].includes(typeof value) && String(value) !== '';
}

/** The single values of `sandbox` whose stricter side is known, by their path below it (2.1.358's documentation). */
const STRICT_SANDBOX = new Map<string, unknown>([
  ['enabled', true],
  ['failIfUnavailable', true],
  ['autoAllowBashIfSandboxed', false],
  ['allowUnsandboxedCommands', false],
  ['enableWeakerNestedSandbox', false],
  ['enableWeakerNetworkIsolation', false],
  ['allowAppleEvents', false],
  ['allowNestedUserNamespaces', false],
  ['allowNewRepositories', false],
  ['filesystem.disabled', false],
  ['filesystem.allowManagedReadPathsOnly', true],
  ['network.allowAllUnixSockets', false],
  ['network.allowLocalBinding', false],
  ['network.strictAllowlist', true],
  ['network.allowManagedDomainsOnly', true],
  ['credentials.preset', 'standard'],
  ['credentials.allowPlaintextInject', false],
  ['credentials.sigv4.streaming', 'deny'],
  ['credentials.sigv4.presigned', 'deny'],
  ['credentials.sigv4.sigv4a', 'deny'],
]);
/** The objects of `sandbox` that are one value: a part of one is nothing without the rest. */
const WHOLE_SANDBOX = new Set(['ripgrep', 'network.tlsTerminate']);
/** The lists of `sandbox` that only restrict; of `credentials`, the entries that deny. */
const RESTRICTING_LISTS = new Set(['filesystem.denyRead', 'filesystem.denyWrite', 'filesystem.ask', 'network.deniedDomains']);
const DENYING_LISTS = new Set(['credentials.files', 'credentials.envVars']);

/** The parts of `sandbox` that only restrict, taken from a file rein cannot tell about. */
function restrictingSandbox(sandbox: Json, above = ''): Json {
  const kept = Object.entries(sandbox).flatMap(([name, value]): [string, unknown][] => {
    const path = `${above}${name}`;
    if (RESTRICTING_LISTS.has(path)) return Array.isArray(value) ? [[name, value]] : [];
    if (DENYING_LISTS.has(path)) {
      const denied = Array.isArray(value) ? value.filter((entry) => isRecord(entry) && entry.mode === 'deny') : [];
      return denied.length > 0 ? [[name, denied]] : [];
    }
    if (!isRecord(value) || WHOLE_SANDBOX.has(path)) return STRICT_SANDBOX.has(path) && STRICT_SANDBOX.get(path) === value ? [[name, value]] : [];
    const part = restrictingSandbox(value, `${path}.`);
    return Object.keys(part).length > 0 ? [[name, part]] : [];
  });
  return Object.fromEntries(kept);
}

/** What one file is read against: the repository's `settings.json` files, and whether a file that is surely the user's lists hook addresses. */
interface Around {
  repository: readonly Json[];
  /** The `ALLOWLISTS` that a file which is surely the user's gives. */
  listed: ReadonlySet<string>;
  /** A local file names an account of its own, which does not pass: neither does its `model`, a name that may be known there alone. */
  localAccount: boolean;
}

/**
 * Whether a single value of the user's `settings.json` passes: `--settings` outranks the repository, which that file never
 * did, so it does when the repository says nothing of it, or when it is the stricter value.
 */
function userPasses(around: Around, path: readonly string[], value: unknown, stricter?: unknown): boolean {
  const at = (settings: unknown): unknown => path.reduce<unknown>((part, name) => (isRecord(part) && Object.hasOwn(part, name) ? part[name] : undefined), settings);
  return (stricter !== undefined && value === stricter) || around.repository.every((settings) => at(settings) === undefined);
}

/** The user's `sandbox` without the single values the repository's would lose to. Lists are joined, as Claude Code joins them. */
function yieldingSandbox(around: Around, sandbox: Json, leave: Leave, above: readonly string[] = []): Json {
  const kept = Object.entries(sandbox).flatMap(([name, value]): [string, unknown][] => {
    const path = [...above, name];
    const key = path.join('.');
    if (Array.isArray(value)) return [[name, value]];
    if (isRecord(value) && !WHOLE_SANDBOX.has(key)) return [[name, yieldingSandbox(around, value, leave, path)]];
    if (userPasses(around, ['sandbox', ...path], value, STRICT_SANDBOX.get(key))) return [[name, value]];
    leave(`sandbox.${key}`);
    return [];
  });
  return Object.fromEntries(kept);
}

const PATH_RULE = new RegExp(String.raw`^\s*(?:${PATH_TOOLS.join('|')})\s*\(`);
const WHOLE_PATH_RULE = new RegExp(String.raw`^(?:${PATH_TOOLS.join('|')})\((?![\s]+[/~])[\s\S]*\)$`);

/** A rule rein cannot rewrite with certainty: not a text, or one of a path tool that is not written as one. */
const unreadable = (rule: unknown): boolean => typeof rule !== 'string' || (PATH_RULE.test(rule) && !WHOLE_PATH_RULE.test(rule));

/** The lists of `sandbox.filesystem` that rein knows: one of them that is no list cannot be read. */
const PATH_LISTS = new Set(['allowWrite', 'denyWrite', 'denyRead', 'allowRead', 'ask']);

const pathEntry = (entry: unknown): boolean => typeof entry === 'string' || (isRecord(entry) && typeof entry.path === 'string');

/** What of `permissions` cannot be read as what it is, if anything. */
function unreadablePermissions(permissions: unknown): { what: unknown } | undefined {
  if (permissions === undefined) return undefined;
  if (!isRecord(permissions)) return { what: { permissions } };
  for (const kind of ['allow', 'deny', 'ask']) {
    const rules = permissions[kind];
    if (rules === undefined) continue;
    if (!Array.isArray(rules)) return { what: { [kind]: rules } };
    const at = rules.findIndex(unreadable);
    if (at !== -1) return { what: rules[at] as unknown };
  }
  return undefined;
}

/** What of the paths of `sandbox` cannot be read as what it is, if anything. */
function unreadableSandbox(sandbox: unknown): { what: unknown } | undefined {
  if (sandbox === undefined) return undefined;
  if (!isRecord(sandbox)) return { what: { sandbox } };
  const { filesystem, credentials } = sandbox;
  const readable = ([name, value]: [string, unknown]): boolean => (Array.isArray(value) ? value.every(pathEntry) : !PATH_LISTS.has(name));
  if (filesystem !== undefined && !(isRecord(filesystem) && Object.entries(filesystem).every(readable))) return { what: { filesystem } };
  const files = isRecord(credentials) ? credentials.files : undefined;
  if (files !== undefined && !(Array.isArray(files) && files.every((file) => isRecord(file) && typeof file.path === 'string'))) return { what: { files } };
  return undefined;
}

/** Stops the start when a rule or a path of `source` cannot be read as what it is: it could pass and match nothing. */
function refuseUnreadable(source: OwnFile): void {
  const found = unreadablePermissions(source.settings.permissions) ?? unreadableSandbox(source.settings.sandbox);
  if (!found) return;
  const shown = shownName(JSON.stringify(found.what));
  const file = shownName(source.file);
  throw refused((t) => t.repoOnly.unreadableRule(file, shown));
}

/** `more` added to `all`: lists are joined, objects are merged, and of anything else the value of `more` stands. */
export function added(all: Json, more: Json): Json {
  const joined: Json = { ...all };
  for (const [key, value] of Object.entries(more)) {
    const before = joined[key];
    if (Array.isArray(before) && Array.isArray(value)) joined[key] = [...before, ...value.filter((entry) => !before.includes(entry))];
    else if (isRecord(before) && isRecord(value)) joined[key] = added(before, value);
    else joined[key] = value;
  }
  return joined;
}

/** The events of the user's hooks that can stop an action, each with its matcher. */
function stoppingHooks(hooks: unknown): string[] {
  if (!isRecord(hooks)) return [];
  return ['PreToolUse', 'PermissionRequest'].flatMap((event) => {
    const groups = hooks[event];
    if (!Array.isArray(groups)) return [];
    return groups.map((group: unknown) => (isRecord(group) && typeof group.matcher === 'string' && group.matcher !== '' ? `${event} (${group.matcher})` : event));
  });
}

/** The plugins the files turn on. A file in doubt turns none off: what restricts is kept in doubt. */
function pluginsOf(files: readonly OwnFile[], sure: boolean, found: readonly string[] = []): string[] {
  const on = new Map(found.map((name): [string, boolean] => [name, true]));
  for (const { settings, from } of files) {
    if ((from !== 'doubt') !== sure || !isRecord(settings.enabledPlugins)) continue;
    for (const [name, value] of Object.entries(settings.enabledPlugins)) on.set(name, value !== false);
  }
  return [...on].filter(([, enabled]) => enabled).map(([name]) => name);
}

/** The most read of a plugin's manifest. */
const MOST_OF_A_MANIFEST = 64 * 1024;

/** The plugins Claude Code loads from the user's skills folder, with no entry in any settings, as `<name>@skills-dir` (tried with 2.1.358). */
function skillsPlugins(claudeDir: string): string[] {
  const skills = join(claudeDir, 'skills');
  try {
    return readdirSync(skills).flatMap((folder) => {
      try {
        // The folder may be a link, as Claude Code follows it; a pipe in the file's place is not waited on.
        const read = safeRead(realpathSync(join(skills, folder, '.claude-plugin', 'plugin.json')), MOST_OF_A_MANIFEST);
        if (!('text' in read)) return [];
        const { name } = JSON.parse(read.text) as { name?: unknown };
        return [`${typeof name === 'string' && name !== '' ? name : folder}@skills-dir`];
      } catch {
        // No plugin, or one Claude Code would not load either.
        return [];
      }
    });
  } catch {
    return [];
  }
}

/** `found` are the plugins that are on with no entry in a settings file, which only a `false` there turns off. */
function protectionsOf(files: readonly OwnFile[], found: readonly string[]): Protections {
  const hooksOf = (sure: boolean): string[] => files.filter((file) => (file.from !== 'doubt') === sure).flatMap((file) => stoppingHooks(file.settings.hooks));
  const plugins = pluginsOf(files, true, found);
  const unsurePlugins = pluginsOf(files, false).filter((name) => !plugins.includes(name)).length;
  return { hooks: hooksOf(true), unsureHooks: hooksOf(false).length, plugins, unsurePlugins };
}

/** The hooks and the plugins of `stopping` as a line names them; neither when there are none. */
const namedProtections = (t: MenuTexts, stopping: Protections): { hooks?: string; plugins?: string } => ({
  hooks: namedSome(t, stopping.hooks, stopping.unsureHooks),
  plugins: namedSome(t, stopping.plugins, stopping.unsurePlugins),
});

/** How many hooks the user has for the events that stop nothing. */
function otherHooks(hooks: unknown): number {
  if (!isRecord(hooks)) return 0;
  return Object.entries(hooks).reduce((sum, [event, groups]) => (event === 'PreToolUse' || event === 'PermissionRequest' || !Array.isArray(groups) ? sum : sum + groups.length), 0);
}

type Leave = (key: string) => void;

/** What of `permissions` passes; `leave` takes the keys that do not. */
function permissionsOf(source: OwnFile, permissions: Json, leave: Leave): Json {
  const kept: Json = {};
  for (const [key, value] of Object.entries(permissions)) {
    if (key === 'deny' || key === 'ask' || (key === 'allow' && source.from !== 'doubt') || restricts(key, value)) kept[key] = value;
    else leave(`permissions.${key}`);
  }
  return kept;
}

function sandboxOf(source: OwnFile, sandbox: Json, around: Around, leave: Leave): Json {
  if (source.from === 'user') return yieldingSandbox(around, sandbox, leave);
  if (source.from === 'local') return sandbox;
  leave('sandbox');
  return restrictingSandbox(sandbox);
}

/** Whether a variable of a settings' `env` passes. */
function passesVariable(source: OwnFile, name: string, value: unknown, around: Around): boolean {
  if (stopsSending(name, value)) return true;
  if (source.from !== 'user' || !passesEnv(name)) return false;
  // The names of the models are not the way to them: there the repository's stand, as they do today.
  return !(isModelVar(name) || name === 'CLAUDE_CODE_SUBAGENT_MODEL') || userPasses(around, ['env', name], value);
}

function envOf(source: OwnFile, env: Json, around: Around, leave: Leave): Json {
  const kept = Object.entries(env).filter(([name, value]) => {
    const passes = passesVariable(source, name, value, around);
    if (!passes) leave(`env.${name}`);
    return passes;
  });
  return Object.fromEntries(kept);
}

/** The names by which one file sets an account: never their values. A model's name says nothing of another account. */
function accountOf({ settings }: OwnFile): string[] {
  const env = isRecord(settings.env) ? Object.keys(settings.env) : [];
  const names = env.filter((name) => isAccountVar(name) && !isModelVar(name) && !HARMLESS_SWITCHES.includes(name)).map((name) => `env.${name}`);
  return settings.apiKeyHelper === undefined ? names : ['apiKeyHelper', ...names];
}

/** Whether another key than those three passes, as it is. */
function passesKey(source: OwnFile, key: string, value: unknown, around: Around): boolean {
  const sure = source.from !== 'doubt';
  // Which model and how long conversations are kept: rein cannot tell which of two values is the stricter.
  if (key === 'model' || key === 'cleanupPeriodDays') {
    if (key === 'model' && source.from !== 'user' && around.localAccount) return false;
    if (source.from === 'local') return true;
    return source.from === 'user' && userPasses(around, [key], value);
  }
  if (source.from === 'user' && CONNECTION_KEYS.has(key)) return true;
  // The answer the user gave to Claude Code's warning about skipped checks: repeated, never given.
  if (key === 'skipDangerousModePermissionPrompt') return sure && value === true;
  // With no list, every address and every variable of a hook's own is allowed: a file in doubt may give the first one, and adds to none.
  if (ALLOWLISTS.includes(key)) return Array.isArray(value) && (sure || !around.listed.has(key));
  return restricts(key, value);
}

/** What of one file passes, by the closed list; its paths are still as written. */
function passedOf(source: OwnFile, around: Around, result: Passed): Json {
  const leave: Leave = (key) => {
    const doubt = source.from === 'doubt';
    if (!result.leftOut.includes(key)) {
      result.leftOut.push(key);
      if (doubt) result.unsureLeftOut.add(key);
    } else if (!doubt) result.unsureLeftOut.delete(key);
    if (doubt && !result.doubted.includes(source.file)) result.doubted.push(source.file);
  };
  const kept: Json = {};
  for (const [key, value] of Object.entries(source.settings)) {
    if (key === 'permissions') kept.permissions = permissionsOf(source, value as Json, leave);
    else if (key === 'sandbox') kept.sandbox = sandboxOf(source, value as Json, around, leave);
    else if (key === 'env' && isRecord(value)) {
      const env = envOf(source, value, around, leave);
      if (Object.keys(env).length > 0) kept.env = env;
    } else if (passesKey(source, key, value, around)) kept[key] = value;
    else leave(key);
  }
  return kept;
}

/**
 * The settings of the user's files that a session of `--repo-only` is given, with what was left out (ADR 0028, section 3).
 * `files` are in Claude Code's order, the later one over the earlier: the user's, then the local ones. `repository` holds the
 * repository's `settings.json` files, which Claude Code reads itself. Stops the start on a rule it cannot rewrite with certainty.
 */
export function passedSettings(files: readonly OwnFile[], repository: readonly Json[] = [], found: readonly string[] = []): Passed {
  const otherAccount = [...new Set(files.filter((file) => file.from !== 'user').flatMap(accountOf))];
  const result: Passed = { settings: {}, leftOut: [], unsureLeftOut: new Set(), otherAccount, dropped: [], droppedFrom: [], stopping: protectionsOf(files, found), otherHooks: 0, doubted: [] };
  const around: Around = {
    repository,
    listed: new Set(ALLOWLISTS.filter((key) => files.some((file) => file.from !== 'doubt' && Array.isArray(file.settings[key])))),
    localAccount: otherAccount.length > 0,
  };
  for (const source of files) {
    refuseUnreadable(source);
    result.otherHooks += otherHooks(source.settings.hooks);
    const drop = (rule: string): void => {
      result.dropped.push(rule);
      if (!result.droppedFrom.includes(source.file)) result.droppedFrom.push(source.file);
    };
    result.settings = added(result.settings, anchorSettings(passedOf(source, around, result), source.folder, drop));
  }
  return result;
}

/** What a session of `--repo-only` in `cwd` reads of the user's files, and the repository's `settings.json` files. */
function sessionFiles(cwd: string, env: NodeJS.ProcessEnv): { checkout: string; files: OwnFile[]; repository: Json[]; memoryHook: boolean } {
  const checkout = checkoutRoot(cwd);
  const claudeDir = claudeConfigDir(env);
  // In the home folder the "repository's" `.claude/` is the user's own, which Claude Code would read as the project's.
  const own = [cwd, checkout].map((folder) => join(folder, '.claude')).find((folder) => physical(folder) === physical(claudeDir));
  if (own !== undefined) {
    throw refused((t) => t.repoOnly.ownFolder(shownName(own)));
  }
  const project = projectFiles(cwd);
  const files: OwnFile[] = [];
  let memoryHook = false;
  const read = (file: string, folder: string, from: () => OwnFile['from']): void => {
    const settings = readSettingsFile(file);
    if (!settings) return;
    const source = from();
    // rein's own entry there is no hook of the user's: the session gets the facts from rein itself.
    const without = source === 'user' ? undefined : withoutMemoryEntry(settings, env);
    memoryHook ||= without !== undefined;
    files.push({ file, settings: without ?? settings, folder, from: source });
  };
  read(userSettingsFile(env), claudeDir, () => 'user');
  // Claude Code's order: the file of the session's folder is the last, so it stands over the others.
  for (const { path } of project.filter((file) => file.local).toReversed()) {
    const root = isUnder(checkout, path) ? checkout : (repositoryRoot(cwd) ?? checkout);
    read(path, cwd, () => (surelyOwn(root, path, env) ? 'local' : 'doubt'));
  }
  const repository = project.filter((file) => !file.local).map((file) => readSettingsFile(file.path)).filter((settings) => settings !== undefined);
  return { checkout, files, repository, memoryHook };
}

/** A name or a path the repository may have written, as a terminal can show it: a line break in it would look like a line of rein's. */
const shownName = (name: string): string => name.replaceAll(/\p{C}/gu, '?');

/** The lines that say which of the user's settings were left out: variables and hooks by number, other keys by name. */
function leftOutLines({ leftOut, unsureLeftOut, stopping, otherHooks: others }: Passed, t: MenuTexts): string[] {
  const { hooks, plugins } = namedProtections(t, stopping);
  const settingsKeys = leftOut.filter((key) => !key.startsWith('env.') && key !== 'hooks');
  const named = namedSome(t, settingsKeys.filter((key) => !unsureLeftOut.has(key)), settingsKeys.filter((key) => unsureLeftOut.has(key)).length);
  const variables = leftOut.filter((key) => key.startsWith('env.')).length;
  const keys = [
    ...(named === undefined ? [] : [named]),
    ...(variables > 0 ? [t.repoOnly.variables(variables)] : []),
    ...(others > 0 ? [t.repoOnly.hooks(others)] : []),
  ];
  return [
    ...(keys.length > 0 ? [t.repoOnly.leftOut(keys.join(', '))] : []),
    ...(hooks === undefined ? [] : [t.repoOnly.stopping(hooks)]),
    ...(plugins === undefined ? [] : [t.repoOnly.stoppingPlugins(plugins)]),
  ];
}

/** Whether a `claudeMdExcludes` has a pattern that starts with `!`: beside rein's own, everything is left out, the checkout's too. */
const hasNegation = (settings: Json): boolean => Array.isArray(settings.claudeMdExcludes) && settings.claudeMdExcludes.some((pattern) => typeof pattern === 'string' && pattern.startsWith('!'));

/** The order in which the start names the servers of the repository: those that run first. */
const SERVER_STATES: readonly ServerState[] = ['pass', 'unanswered', 'refused', 'account', 'tooLong', 'reserved'];

/** What the start says of the MCP servers: a company's file of them decides alone, since rein then passes no option about them. */
function serverLines(t: MenuTexts, company: boolean, servers: readonly JudgedServer[]): string[] {
  if (company) return [t.repoOnly.companyServers];
  return SERVER_STATES.flatMap((state) => {
    const names = namedServers(t, servers.filter((server) => server.state === state).map((server) => server.name));
    return names === undefined ? [] : [t.repoOnly.servers[state](names)];
  });
}

/** What the settings files say of the repository's servers: the names refused, and whether a proxy or a certificate holds a secret. */
function serverRules(files: readonly OwnFile[], repository: readonly Json[], env: NodeJS.ProcessEnv): Pick<ServerRules, 'refused' | 'secretNetwork'> {
  const settings = [...files.map((file) => file.settings), ...repository];
  const refused = settings.flatMap((one) => (Array.isArray(one.disabledMcpjsonServers) ? (one.disabledMcpjsonServers as unknown[]) : []));
  const variables = [env, ...settings.map((one) => (isRecord(one.env) ? one.env : {}))].flatMap((one) => Object.entries(one));
  const secret = variables.filter(([name, value]) => typeof value === 'string' && NETWORK_ENV.includes(name) && hasSecret(name, value));
  return { refused: new Set(refused.filter((name) => typeof name === 'string')), secretNetwork: new Set(secret.map(([name]) => name.toUpperCase())) };
}

/** The repository's servers for a session in `cwd`, each with whether it starts; none where a company's file decides. */
function judgedServers(cwd: string, env: NodeJS.ProcessEnv, read: ReturnType<typeof sessionFiles>, company: boolean): JudgedServer[] {
  if (company) return [];
  const rules = { ...serverRules(read.files, read.repository, env), answers: keptAnswers(cwd, env), width: process.stdout.columns || 80 };
  return judgeServers(readRepositoryServers(cwd, read.checkout), rules);
}

/** Whether `value` holds a string that is not empty, at any depth: the only thing a key can be written in. */
const holdsText = (value: unknown): boolean => {
  if (typeof value === 'string') return value !== '';
  if (Array.isArray(value)) return value.some(holdsText);
  return isRecord(value) && Object.values(value).some(holdsText);
};

export interface RepoOnlySession {
  /** What rein's `--settings` holds under its own values: the user's settings that pass, and what keeps the rest out. */
  settings: Json;
  /** Whether a string of the user's settings is among them: then they go on no command line, since a key can be in any. */
  ofTheUser: boolean;
  /** Whether a `settings.local.json`, which the session does not read, runs rein's memory script. */
  memoryHook: boolean;
  /** The user's hooks and plugins that could stop an action and no longer apply, as a line names them. */
  stopping: (t: MenuTexts) => { hooks?: string; plugins?: string };
  /** The repository's MCP servers, as `.mcp.json` was read this once: those in state `pass` are the ones to pass. */
  servers: JudgedServer[];
  /** The lines of the servers that do not start, for a member whose folder is not its team's. */
  leftOutServers: (t: MenuTexts) => string[];
  /** What the start says, in the user's language. `flag` is the `--settings` the user typed, and `typed` the other flags of theirs that add something. */
  said: (t: MenuTexts, typed: readonly string[], flag?: Json) => Message;
}

/** What a session of `--repo-only` in `cwd` gets (ADR 0028, sections 2 and 3). Stops the start when it cannot be used there. */
export function repoOnlySession(cwd: string, env: NodeJS.ProcessEnv, companyMcp: string = managedMcpFile()): RepoOnlySession {
  const read = sessionFiles(cwd, env);
  const { checkout, files, repository, memoryHook } = read;
  const passed = passedSettings(files, repository, skillsPlugins(claudeConfigDir(env)));
  const company = existsSync(companyMcp);
  const servers = judgedServers(cwd, env, read, company);
  const keepOut = { autoMemoryEnabled: false, disableClaudeAiConnectors: true, claudeMdExcludes: claudeMdExcludes(checkout, claudeConfigDir(env)) };
  const leftOutServers = (t: MenuTexts): string[] => (company ? [] : serverLines(t, false, servers.filter((server) => server.state !== 'pass')));
  const said = (t: MenuTexts, typed: readonly string[], flag: Json = {}): Message =>
    attention(
      t.repoOnly.title,
      t.repoOnly.only,
      ...leftOutLines(passed, t),
      ...(passed.doubted.length > 0 ? [t.repoOnly.doubted(passed.doubted.map(shownName).join(', '))] : []),
      ...serverLines(t, company, servers),
      ...(passed.otherAccount.length > 0 ? [t.repoOnly.otherAccount(passed.otherAccount.map(shownName).join(', '))] : []),
      ...(passed.dropped.length > 0 ? [t.connection.allowLeftOut(passed.droppedFrom.map(shownName).join(', '), passed.dropped.map(shownName).join(', '))] : []),
      ...(typed.length > 0 ? [t.repoOnly.typed(typed.join(', '))] : []),
      ...([...repository, flag].some(hasNegation) ? [t.repoOnly.negation] : []),
      t.repoOnly.noSandbox,
    );
  return { settings: added(passed.settings, keepOut), ofTheUser: holdsText(passed.settings), memoryHook, stopping: (t) => namedProtections(t, passed.stopping), servers, leftOutServers, said };
}

/**
 * Asks about the servers of the `.mcp.json` of `cwd` that the user has not answered for (ADR 0028, section 4). Only a command
 * of the user's at a terminal asks, before anything starts; inside a session, and with nobody to answer, nothing is asked.
 */
export async function askRepositoryServers(cwd: string, who: Pick<AskAbout, 'env' | 'drop'> & { ask: Ask | undefined; lang: string | undefined }, companyMcp: string = managedMcpFile()): Promise<void> {
  const { env, ask, lang, drop } = who;
  if (!ask || insideSession(env)) return;
  const { servers } = repoOnlySession(cwd, env, companyMcp);
  await askServers(cwd, servers, { env, ask, drop, texts: textsFor(lang ?? DEFAULT_LANG), width: process.stdout.columns || 80 });
}

/**
 * The personas a session of `--repo-only` has (ADR 0028, section 5): rein's and the repository's. Stops the start when the one
 * chosen is only the user's.
 */
export function repositoryPersonas(catalog: PersonaCatalog, chosen: string | undefined, lang: string): PersonaCatalog {
  const kept = withoutUserPersonas(catalog);
  const persona = chosen === undefined || kept.has(chosen) ? undefined : catalog.get(chosen);
  if (persona) {
    const { path, lang: folder } = resolveVariant(persona, lang).variant;
    throw refused((t) => t.repoOnly.userPersona(persona.name, shownName(path), shownName(folder)));
  }
  return kept;
}

/**
 * The conversations opened with `--repo-only`, so that a resume keeps it. One empty file per conversation in rein's state
 * folder, by claude's folder at its real path, which is what a team keeps: a repository cannot take one back, and two
 * sessions that start at once write over nothing.
 */
const recordFolder = (claudeDir: string, env: NodeJS.ProcessEnv): string => join(reinStateDir(env), 'repo-only', createHash('sha256').update(physical(resolve(claudeDir))).digest('hex'));

/** How long a record is kept before its transcript is looked for: claude writes one at the first message, not at the start. */
const UNWRITTEN_MS = 7 * 24 * 60 * 60 * 1000;

/** Takes away the records of conversations that are gone. */
function forgetGone(folder: string, claudeDir: string): void {
  for (const id of readdirSync(folder)) {
    const file = join(folder, id);
    if (CONVERSATION_ID.test(id) && Date.now() - lstatSync(file).mtimeMs > UNWRITTEN_MS && transcriptFiles(claudeDir, id).length === 0) unlinkSync(file);
  }
}

/** Records that conversation `id` of claude's folder `claudeDir` runs with `--repo-only`. Throws where it cannot. */
export function recordRepoOnly(claudeDir: string, id: string, env: NodeJS.ProcessEnv = process.env): void {
  if (!CONVERSATION_ID.test(id)) return;
  const folder = recordFolder(claudeDir, env);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  try {
    forgetGone(folder, claudeDir);
  } catch {
    // What is not forgotten now is forgotten at a later start.
  }
  writeFileSync(join(folder, id), '', { mode: 0o600 });
}

/**
 * Whether no more than folders stand at `path` and above it. Windows answers "no such entry" for a path through a file, and
 * every system for one through a link to nothing: only what is there tells that from a record not begun.
 */
function onlyFolders(path: string): boolean {
  for (let at = path; ; at = dirname(at)) {
    if (lstatSync(at, { throwIfNoEntry: false })) return statSync(at, { throwIfNoEntry: false })?.isDirectory() === true;
    if (dirname(at) === at) return true;
  }
}

/**
 * Whether any of `ids` was recorded; with no ids, whether any conversation of `claudeDir` was. Undefined where the record
 * cannot be read.
 */
export function recordedRepoOnly(claudeDir: string, ids: readonly string[] | undefined, env: NodeJS.ProcessEnv = process.env): boolean | undefined {
  const folder = recordFolder(claudeDir, env);
  const there = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  try {
    const recorded = ids ? ids.some((id) => CONVERSATION_ID.test(id) && there(join(folder, id))) : there(folder) && readdirSync(folder).length > 0;
    if (recorded) return true;
    return onlyFolders(folder) ? false : undefined;
  } catch {
    return undefined;
  }
}
