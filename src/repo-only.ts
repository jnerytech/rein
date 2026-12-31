/**
 * What a session that takes its context from its repository alone (an isolated one, ADR 0028) is given. Claude Code then reads
 * the repository's settings only (`--setting-sources project`), so rein passes what a session needs of the user's two settings
 * files, by a closed list of keys, and names what it leaves. What restricts is kept in doubt, what permits is dropped in doubt.
 */
import { namedGuards, whyBroken } from './guard-names.js';
import { linkToOwnSetup } from './project-links.js';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep, win32 } from 'node:path';
import { type BringList, bringDir, guardDecision, isNamed, isSame, readBringList, type Thing } from './bring.js';
import { claudeConfigDir, CONVERSATION_ID, transcriptFiles } from './claude-store.js';
import { anchorSettings, managedMcpFile, managedSettingsFile, PATH_TOOLS } from './claude-settings.js';
import { HARMLESS_SWITCHES, hasSecret, insideSession, isAccountVar, isModelVar, isSwitchOff, isSwitchOn, NETWORK_ENV, PROVIDER_ENV, readSettingsFile, switchedOn, userSettingsFile } from './connection.js';
import { contextFolder } from './context.js';
import { isUnder, tildePath, upFrom } from './file-place.js';
import { type BrokenGuard, type Guards, guardsOf, NO_SAY, type OwnThing, variableNames, withoutReinPlugin } from './guards.js';
import { checkoutRoot, physical, reinConfigDir, reinStateDir, repositoryRoot, runGit } from './locations.js';
import { withoutMemoryEntry } from './memory/install.js';
import { DEFAULT_LANG } from './options.js';
import { textsFor, type MenuTexts } from './menu-texts.js';
import { attention, type Message } from './message.js';
import { hasConnectors, ownServers, whyNoStart } from './own-servers.js';
import { withoutUserPersonas, type PersonaCatalog } from './personas.js';
import { projectFiles, type Ask } from './project-connection.js';
import { type AskAbout, askServers, inLine, type JudgedServer, judgeServers, keptAnswers, namedServers, namedSome, readRepositoryServers, type RepoServer, type ServerRules, type ServerState } from './repo-servers.js';
import { refused } from './say.js';

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A path as `claudeMdExcludes` takes it: these characters would be read as a pattern, and a backslash does not stop that (tried with 2.1.358). */
const asPattern = (path: string): string => (process.platform === 'win32' ? path.replaceAll(win32.sep, '/') : path).replaceAll(/[()[\]{}]/g, '?');

/** The texts that Claude Code reads in each folder above a project. */
const TEXTS_ABOVE = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md'];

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
      ...TEXTS_ABOVE.map((name) => asPattern(join(folder, name))),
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

/** A settings file of the user's, as an isolated session reads it. */
export interface OwnFile {
  /** Its path, for messages. */
  file: string;
  settings: Json;
  /** Where its paths count from: the Claude Code folder for the user's `settings.json`, the session's folder for a `settings.local.json`. */
  folder: string;
  /** `user`: the `settings.json` of the Claude Code folder; `local`: a `settings.local.json` that is surely the user's; `doubt`: one rein cannot tell about. */
  from: 'user' | 'local' | 'doubt';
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
  // Claude Code's own `claude-artifacts` server (it reads, publishes and deletes the account's artifacts): off stays off, never on.
  ['enableArtifact', (value) => value === false],
  ['disableArtifact', (value) => value === true],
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

/**
 * Switches of Claude Code's that only turn one of its own features off (2.1.358's documentation), by the value that does so: they
 * pass from any of the user's files, so an isolated session keeps off what the person turned off, and the switch never turns it on.
 */
const TURNS_OFF = new Map<string, (value: unknown) => boolean>([
  // `claude-artifacts`, which reads, publishes and deletes the account's artifacts: off when the switch is on.
  ['CLAUDE_CODE_DISABLE_ARTIFACT', isSwitchOn],
  // The editor's `ide` server (runs code and reads diagnostics): its auto-connect off when the switch is false.
  ['CLAUDE_CODE_AUTO_CONNECT_IDE', isSwitchOff],
]);

const turnsOff = (name: string, value: unknown): boolean => TURNS_OFF.get(name)?.(value) ?? false;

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

/** The way on that a refused isolated start names: a new one, or, for a team that would be converted, its own resume. */
export type WayOn = (texts: MenuTexts) => string;
const newStart: WayOn = (t) => t.repoOnly.newStart;

/** Stops the start when a rule or a path of `source` cannot be read as what it is: it could pass and match nothing. */
function refuseUnreadable(source: OwnFile, way: WayOn): void {
  const found = unreadablePermissions(source.settings.permissions) ?? unreadableSandbox(source.settings.sandbox);
  if (!found) return;
  const shown = shownName(JSON.stringify(found.what));
  const file = shownName(source.file);
  throw refused((t) => t.repoOnly.unreadableRule(file, shown, way(t)));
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

/** How many hooks the user has for the events with no say: they stay out. */
function otherHooks(hooks: unknown): number {
  if (!isRecord(hooks)) return 0;
  return Object.entries(hooks).reduce((sum, [event, groups]) => (NO_SAY.has(event) && Array.isArray(groups) ? sum + groups.length : sum), 0);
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
  if (stopsSending(name, value) || turnsOff(name, value)) return true;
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

/** The settings that change only what the person sees (ADR 0036, section 1): theirs pass where the repository says nothing. */
const SEEN_ONLY = new Set([
  'theme', 'statusLine', 'editorMode', 'viewMode', 'verbose', 'prefersReducedMotion', 'spinnerTipsEnabled', 'spinnerVerbs', 'preferredNotifChannel',
  'inputNeededNotifEnabled', 'agentPushNotifEnabled', 'awaySummaryEnabled', 'attribution',
]);
/** Those of them whose value is a name of Claude Code's, so no key can be written in one. */
const PLAIN_NAMES = new Set(['theme', 'editorMode', 'viewMode', 'preferredNotifChannel']);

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
  if (SEEN_ONLY.has(key)) return source.from === 'user' && userPasses(around, [key], value);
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
 * The settings of the user's files that an isolated session is given, with what was left out (ADR 0028, section 3).
 * `files` are in Claude Code's order, the later one over the earlier: the user's, then the local ones. `repository` holds the
 * repository's `settings.json` files, which Claude Code reads itself. Stops the start on a rule it cannot rewrite with certainty.
 */
export function passedSettings(files: readonly OwnFile[], repository: readonly Json[] = [], way: WayOn = newStart): Passed {
  const otherAccount = [...new Set(files.filter((file) => file.from !== 'user').flatMap(accountOf))];
  const result: Passed = { settings: {}, leftOut: [], unsureLeftOut: new Set(), otherAccount, dropped: [], droppedFrom: [], otherHooks: 0, doubted: [] };
  const around: Around = {
    repository,
    listed: new Set(ALLOWLISTS.filter((key) => files.some((file) => file.from !== 'doubt' && Array.isArray(file.settings[key])))),
    localAccount: otherAccount.length > 0,
  };
  for (const source of files) {
    refuseUnreadable(source, way);
    result.otherHooks += otherHooks(source.settings.hooks);
    const drop = (rule: string): void => {
      result.dropped.push(rule);
      if (!result.droppedFrom.includes(source.file)) result.droppedFrom.push(source.file);
    };
    result.settings = added(result.settings, anchorSettings(passedOf(source, around, result), source.folder, drop));
  }
  return result;
}

/** The `.claude/` of `cwd` or its checkout when it is the person's own Claude Code folder, as in their home: Claude Code would read it as the project's. */
export function ownClaudeFolder(cwd: string, env: NodeJS.ProcessEnv): string | undefined {
  const claudeDir = physical(claudeConfigDir(env));
  return [cwd, checkoutRoot(cwd)].map((folder) => join(folder, '.claude')).find((folder) => physical(folder) === claudeDir);
}

/** What an isolated session in `cwd` reads of the user's files, and the repository's `settings.json` files. */
function sessionFiles(cwd: string, env: NodeJS.ProcessEnv, way: WayOn = newStart): { checkout: string; files: OwnFile[]; repository: Json[]; memoryHook: boolean } {
  const checkout = checkoutRoot(cwd);
  const claudeDir = claudeConfigDir(env);
  const own = ownClaudeFolder(cwd, env);
  if (own !== undefined) {
    throw refused((t) => t.repoOnly.ownFolder(shownName(own), way(t)));
  }
  const link = linkToOwnSetup(cwd, checkout, env);
  if (link !== undefined) throw refused((t) => (link.why === 'link' ? t.repoOnly.ownLink(shownName(link.path), way(t)) : t.repoOnly.tooMany(shownName(link.path), way(t))));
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
    files.push({ file, settings: withoutReinPlugin(without ?? settings), folder, from: source });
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
function leftOutLines({ leftOut, unsureLeftOut, otherHooks }: Passed, guards: Guards, t: MenuTexts): string[] {
  const others = otherHooks + guards.moreHooksOut;
  const passes = (key: string): boolean => isRecord(guards.settings.env) && Object.hasOwn(guards.settings.env, key.slice('env.'.length));
  const settingsKeys = leftOut.filter((key) => !key.startsWith('env.') && key !== 'hooks' && !(key in guards.settings));
  const named = namedSome(t, settingsKeys.filter((key) => !unsureLeftOut.has(key)), settingsKeys.filter((key) => unsureLeftOut.has(key)).length);
  const variables = leftOut.filter((key) => key.startsWith('env.') && !passes(key)).length;
  const keys = [
    ...(named === undefined ? [] : [named]),
    ...(variables > 0 ? [t.repoOnly.variables(variables)] : []),
    ...(others > 0 ? [t.repoOnly.hooks(others)] : []),
  ];
  return keys.length > 0 ? [t.repoOnly.leftOut(keys.join(', '))] : [];
}

/** What the start says of the person's guards: those that are on, those that do not work and why, and what the repository changes for them. */
function guardLines({ on, broken, quiet, withoutServers, unsure, repositorySets, newVariables }: Guards, shown: ReadonlyMap<string, string>, t: MenuTexts): string[] {
  const names = namedSome(t, namedGuards(t, on, shown));
  return [
    ...(names === undefined ? [] : [t.repoOnly.guardsOn(names)]),
    ...[...Map.groupBy(broken, ({ why, missing }) => whyBroken(t, why, missing))].map(([why, some]) => t.repoOnly.guardBroken(namedSome(t, namedGuards(t, some.map(({ name }) => name), shown))!, why)),
    ...(quiet.length > 0 ? [t.repoOnly.quietPlugins(namedSome(t, quiet)!)] : []),
    ...(withoutServers.length > 0 ? [t.repoOnly.pluginServersOut(namedSome(t, withoutServers)!)] : []),
    ...(unsure > 0 ? [t.repoOnly.guardsUnsure(unsure)] : []),
    ...(repositorySets.length > 0 ? [t.repoOnly.repositorySets(namedSome(t, repositorySets)!)] : []),
    ...(newVariables.length > 0 ? [t.repoOnly.newVariables(namedSome(t, newVariables)!)] : []),
  ];
}

/** What the start says of what the person brought. */
function broughtLines({ names, broken, gone }: Brought, replaced: readonly string[], shown: ReadonlyMap<string, string>, t: MenuTexts): string[] {
  const named = (some: readonly string[]): string => namedSome(t, namedGuards(t, some, shown))!;
  return [
    ...(names.length > 0 ? [t.repoOnly.brought(named(names))] : []),
    ...(replaced.length > 0 ? [t.repoOnly.ownServerStands(namedServers(t, replaced)!)] : []),
    ...[...Map.groupBy(broken, ({ why, missing }) => whyBroken(t, why, missing))].map(([why, some]) => t.repoOnly.broughtBroken(named(some.map(({ name }) => name)), why)),
    ...(gone.length > 0 ? [t.repoOnly.broughtGone(named(gone))] : []),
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

/** The repository's servers for a session in `cwd`, each with whether it starts. */
function judgedServers(cwd: string, env: NodeJS.ProcessEnv, read: ReturnType<typeof sessionFiles>): JudgedServer[] {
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
  /** The person's guards that do not work in the session, as a line names them; undefined with none. */
  brokenGuards: (t: MenuTexts) => string | undefined;
  /** What the start says of guards that do not work, or may not: with the reason, and in the short form of every start. */
  guardProblems: (t: MenuTexts) => { full: string[]; short: string[] };
  /** The names of the person's guards that come into the session, working or not. */
  guardNames: string[];
  /** The names on the list of the guards that are on. */
  guardsOn: readonly string[];
  /** Guards by their names on the list, as a line says them, whether or not they are still there. */
  named: (t: MenuTexts, names: readonly string[]) => string | undefined;
  /** What they chose for this project that is no longer there, which `said` and `lines` name. */
  goneChosen: string[];
  /** Plugin folders of the person's to give the session: plugins of their skills folder, and their copies for this project. */
  pluginFolders: string[];
  /** The repository's MCP servers, as `.mcp.json` was read this once: those in state `pass` are the ones to pass. Without those `ownServers` takes the place of. */
  servers: JudgedServer[];
  /** The person's own servers that the project's list has. */
  ownServers: RepoServer[];
  /** The lines of the servers that do not start, for a member whose folder is not its team's. */
  leftOutServers: (t: MenuTexts) => string[];
  /**
   * What the start says, in the user's language; undefined where nothing of the person's stays out and nothing needs them. `flag` is
   * the `--settings` they typed, `typed` the other flags of theirs that add something, `ofRein` what rein has of theirs that stays
   * out, and `more` what is said only beside the rest.
   */
  said: (t: MenuTexts, typed: readonly string[], flag?: Json, ofRein?: readonly string[], more?: readonly string[]) => Message | undefined;
  /** What `said` says of what stays out and comes in, a fact a line, with no title or advice; undefined where it says nothing. */
  lines: (t: MenuTexts, typed: readonly string[], flag?: Json, ofRein?: readonly string[]) => string[] | undefined;
}

/** What `claudeMdExcludes` keeps out of the folders above `checkout`: files, and folders of rules. The person's own `.claude` is not one of these. */
export function textsAbovePaths(checkout: string, claudeDir: string): string[] {
  const own = physical(claudeDir);
  const inClaude = (folder: string): string[] => (physical(join(folder, '.claude')) === own ? [] : [join('.claude', 'CLAUDE.md'), join('.claude', 'rules')]);
  const paths = upFrom(physical(checkout)).slice(1).flatMap((folder) => [...TEXTS_ABOVE, ...inClaude(folder)].map((name) => join(folder, name)));
  return paths.filter((path) => existsSync(path));
}

/** The same, as a line names them. */
export const textsAbove = (checkout: string, claudeDir: string): string[] => textsAbovePaths(checkout, claudeDir).map((path) => tildePath(path, physical(homedir())));

/** What the person writes for Claude Code in folders of their own. */
const OWN_FOLDERS = ['skills', 'commands', 'agents', 'rules', 'output-styles'];

/** Whether the person has something that no settings file names: a text, a server, a connector. In doubt, yes. */
function hasOwnSetup(cwd: string, env: NodeJS.ProcessEnv): boolean {
  const claudeDir = claudeConfigDir(env);
  try {
    return (
      existsSync(join(claudeDir, 'CLAUDE.md')) ||
      OWN_FOLDERS.map((name) => join(claudeDir, name)).some((folder) => existsSync(folder) && readdirSync(folder).length > 0) ||
      ownServers(cwd, env).size > 0 ||
      hasConnectors(env)
    );
  } catch {
    return true;
  }
}

/** The person's hooks and plugins, as a session in `cwd` would find them. Throws as a start does, for a file that is not JSON or a folder where isolation cannot be. */
export function ownThings(cwd: string, env: NodeJS.ProcessEnv, companyMcp: string = managedMcpFile()): OwnThing[] {
  const read = sessionFiles(cwd, env);
  const list = readBringList(cwd, env);
  return chosenGuards(cwd, env, read, list, serversFor(cwd, env, read, list, existsSync(companyMcp))).things;
}

/** The names of the person's variables that a hook or a plugin of theirs may get. */
export function ownVariables(cwd: string, env: NodeJS.ProcessEnv): string[] {
  const { files, repository } = sessionFiles(cwd, env);
  return variableNames(files, repository);
}

/** The MCP servers of a session, but rein's own. */
interface SessionServers {
  /** The repository's, without those that one of the person's takes the place of. */
  repository: JudgedServer[];
  /** The person's that the list has and that can start. */
  own: RepoServer[];
  /** The names of the repository's that `own` takes the place of. */
  replaced: string[];
  /** Servers of the list that would not start. */
  broken: BrokenGuard[];
  gone: string[];
}

/** The settings whose lists hold in the session: the repository's, the person's, of which rein passes what restricts, and the company's own file. */
function limitsOf({ files, repository }: ReturnType<typeof sessionFiles>): Json[] {
  const managed = managedSettingsFile();
  const company = (): Json | undefined => {
    try {
      return managed === undefined ? undefined : readSettingsFile(managed);
    } catch {
      // Claude Code says so itself.
      return undefined;
    }
  };
  // The person's `allowedMcpServers` does not pass.
  const own = files.map(({ settings: { allowedMcpServers: _, ...settings } }) => settings);
  return [...repository, ...own, company()].filter((settings) => settings !== undefined);
}

function serversFor(cwd: string, env: NodeJS.ProcessEnv, read: ReturnType<typeof sessionFiles>, list: BringList, company: boolean): SessionServers {
  // A company's file decides all servers.
  if (company) return { repository: [], own: [], replaced: [], broken: [], gone: [] };
  const all = judgedServers(cwd, env, read);
  const names = list.items.filter(({ kind, for: who }) => kind === 'server' && who === 'me').map(({ name }) => name);
  const theirs = names.length > 0 ? ownServers(cwd, env) : new Map<string, unknown>();
  const there = names.filter((name) => theirs.has(name));
  const judged = there.map((name) => ({ name, definition: theirs.get(name), why: whyNoStart(name, theirs.get(name), cwd, env, { limits: limitsOf(read) }) }));
  const own = judged.filter(({ why }) => why === undefined).map(({ name, definition }): RepoServer => ({ name, definition }));
  const isReplaced = (server: JudgedServer): boolean => own.some(({ name }) => name === server.name);
  return {
    repository: all.filter((server) => !isReplaced(server)),
    own,
    replaced: all.filter(isReplaced).map(({ name }) => name),
    broken: judged.flatMap(({ name, why }) => (why === undefined ? [] : [{ name, why }])),
    gone: names.filter((name) => !theirs.has(name)),
  };
}

/** The person's hooks and plugins by the project's list: until they answered, their guards and nothing else. */
function chosenGuards(cwd: string, env: NodeJS.ProcessEnv, read: ReturnType<typeof sessionFiles>, list: BringList, servers: SessionServers): Guards {
  const { checkout, files, repository } = read;
  return guardsOf({ files, repository, claudeDir: claudeConfigDir(env), projects: [cwd, checkout] }, {
    comesIn: (thing) => (thing.isGuard ? guardDecision(list, thing) !== 'out' : list.items.some((item) => isSame(item, thing))),
    // Only the person's own that rein passes and that can start. One of the repository's with that name, approved or not, never decides for a guard of theirs.
    servers: new Set(servers.own.map(({ name }) => name)),
    limits: limitsOf(read),
    ...(list.answered ? { variables: new Set(list.variables) } : {}),
  });
}

/** What else comes in by the list, and what of it does not work or is not there any more. */
interface Brought {
  /** Copies for the person alone, as one plugin folder. */
  folders: string[];
  /** The names the start says, but the guards', which it names apart. */
  names: string[];
  broken: BrokenGuard[];
  gone: string[];
}

function broughtBy(list: BringList, things: readonly OwnThing[], servers: SessionServers, cwd: string, env: NodeJS.ProcessEnv): Brought {
  const mine = join(bringDir(cwd, env), 'mine');
  // What everyone has is the repository's by now, and the servers are sorted already.
  const items = list.items.filter((item) => item.for === 'me' && item.kind !== 'server');
  const thingOf = (item: Thing): OwnThing | undefined => things.find((thing) => isSame(thing, item));
  const isThere = (item: Thing): boolean => {
    if (item.kind === 'hook' || item.kind === 'plugin') return thingOf(item) !== undefined;
    return item.kind !== 'instructions' || existsSync(join(contextFolder(reinConfigDir(env)), item.name));
  };
  const there = items.filter(isThere);
  const others = there.filter((item) => !thingOf(item)?.isGuard);
  const copies = there.some(({ kind }) => !isNamed(kind) && kind !== 'claude-md') && existsSync(mine);
  return {
    folders: copies ? [mine] : [],
    names: [...others.filter((item) => thingOf(item)?.why === undefined), ...servers.own].map(({ name }) => name),
    broken: [
      ...others.flatMap((item): BrokenGuard[] => {
        const { why, missing } = thingOf(item) ?? {};
        return why === undefined ? [] : [{ name: item.name, why, ...(missing === undefined ? {} : { missing }) }];
      }),
      ...servers.broken,
    ],
    gone: [...items.filter((item) => !isThere(item)).map(({ name }) => name), ...servers.gone],
  };
}

/** What an isolated session in `cwd` gets (ADR 0028, sections 2 and 3). Stops the start when it cannot be used there. */
export function repoOnlySession(cwd: string, env: NodeJS.ProcessEnv, companyMcp: string = managedMcpFile(), way: WayOn = newStart): RepoOnlySession {
  const read = sessionFiles(cwd, env, way);
  const { checkout, files, repository, memoryHook } = read;
  const passed = passedSettings(files, repository, way);
  const list = readBringList(cwd, env);
  const company = existsSync(companyMcp);
  const sorted = serversFor(cwd, env, read, list, company);
  const guards = chosenGuards(cwd, env, read, list, sorted);
  const brought = broughtBy(list, guards.things, sorted, cwd, env);
  const servers = sorted.repository;
  const keepOut = { autoMemoryEnabled: false, disableClaudeAiConnectors: true, claudeMdExcludes: claudeMdExcludes(checkout, claudeConfigDir(env)) };
  const leftOutServers = (t: MenuTexts): string[] => (company ? [] : serverLines(t, false, servers.filter((server) => server.state !== 'pass')));
  const shown = new Map(guards.things.flatMap((thing) => (thing.shown === undefined ? [] : [[thing.name, thing.shown] as const])));
  const facts = (t: MenuTexts, typed: readonly string[], flag: Json): string[] => {
    // Never cut: the end of a path is the file it names.
    const above = namedSome(t, textsAbove(checkout, claudeConfigDir(env)), 0, (path) => inLine(path));
    return [
      ...(above === undefined ? [] : [t.repoOnly.above(above)]),
      ...leftOutLines(passed, guards, t),
      ...guardLines(guards, shown, t),
      ...broughtLines(brought, sorted.replaced, shown, t),
      ...(passed.doubted.length > 0 ? [t.repoOnly.doubted(passed.doubted.map(shownName).join(', '))] : []),
      ...serverLines(t, company, servers),
      ...(passed.otherAccount.length > 0 ? [t.repoOnly.otherAccount(passed.otherAccount.map(shownName).join(', '))] : []),
      ...(passed.dropped.length > 0 ? [t.connection.allowLeftOut(passed.droppedFrom.map(shownName).join(', '), passed.dropped.map(shownName).join(', '))] : []),
      ...(typed.length > 0 ? [t.repoOnly.typed(typed.join(', '))] : []),
      ...([...repository, flag].some(hasNegation) ? [t.repoOnly.negation] : []),
    ];
  };
  const isSilent = (lines: readonly string[], ofRein: readonly string[]): boolean => lines.length === 0 && ofRein.length === 0 && !hasOwnSetup(cwd, env);
  const said: RepoOnlySession['said'] = (t, typed, flag = {}, ofRein = [], more = []) => {
    const lines = facts(t, typed, flag);
    return isSilent(lines, ofRein) ? undefined : attention(t.repoOnly.title, t.repoOnly.only, ...lines, t.repoOnly.waysOn, ...ofRein, ...more, t.repoOnly.noSandbox);
  };
  const lines: RepoOnlySession['lines'] = (t, typed, flag = {}, ofRein = []) => {
    const some = facts(t, typed, flag);
    return isSilent(some, ofRein) ? undefined : [...some, ...ofRein];
  };
  const named: RepoOnlySession['named'] = (t, names) => namedSome(t, namedGuards(t, names, shown));
  const guardProblems: RepoOnlySession['guardProblems'] = (t) => {
    const names = named(t, guards.broken.map(({ name }) => name));
    return {
      full: guardLines({ ...guards, on: [], quiet: [], withoutServers: [], repositorySets: [], newVariables: [] }, shown, t),
      short: [...(names === undefined ? [] : [t.repoOnly.stillBroken(names)]), ...(guards.unsure > 0 ? [t.repoOnly.guardsUnsure(guards.unsure)] : [])],
    };
  };
  const guardNames = guards.things.filter((thing) => thing.isGuard && guardDecision(list, thing) !== 'out').map(({ name }) => name);
  const settings = added(passed.settings, guards.settings);
  const brokenGuards = (t: MenuTexts): string | undefined => namedSome(t, namedGuards(t, guards.broken.map(({ name }) => name), shown), guards.unsure);
  const ofTheUser = holdsText(Object.fromEntries(Object.entries(settings).filter(([key]) => !PLAIN_NAMES.has(key))));
  const session = { settings: added(settings, keepOut), ofTheUser, memoryHook, brokenGuards, guardProblems, guardNames, guardsOn: guards.on, named, goneChosen: brought.gone };
  return { ...session, pluginFolders: [...guards.folders, ...brought.folders], servers, ownServers: sorted.own, leftOutServers, said, lines };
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

/** The personas an isolated session has (ADR 0036, section 1): rein's, this project's, and the one of the user's that they chose by its name. */
export const isolatedPersonas = (catalog: PersonaCatalog, chosen: string | undefined): PersonaCatalog => withoutUserPersonas(catalog, new Set(chosen === undefined ? [] : [chosen]));

/**
 * The conversations opened isolated, so that a resume keeps it. One empty file per conversation in rein's state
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

/** Records that conversation `id` of claude's folder `claudeDir` is isolated. Throws where it cannot. */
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
