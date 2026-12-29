/**
 * What Claude Code's settings are made of and what the user's own already say: permission rules and hooks as rein writes
 * them, two `--settings` objects joined as one, the rules that keep a session off the persona and context files (ADR 0017),
 * and the settings that turn hooks off (ADR 0013, decision 5) or allow writing with no question (ADR 0017, section 9).
 * Reading here writes nothing. No team in here.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { release, userInfo } from 'node:os';
import { isAbsolute, join, posix, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contextRoot, home, reinConfigDir, repositoryRoot, worktreeTop } from './locations.js';
import { safeRead } from './fs-util.js';
import { ACCEPTED_SCRIPTS, SCRIPT_NAME } from './memory/install.js';
import { lookupProject, notesFolder } from './project.js';

export const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'];

/** `path` as a permission rule writes an absolute one: `//` first, no trailing slash; a Windows path as Claude Code matches it. */
export function absoluteRulePath(path: string): string {
  return `//${forwardSlashed(path).replace(/^\/+/, '').replace(/(?<!\/)\/+$/, '')}`;
}

/**
 * The deny rules of `tool` for `path`, with `below` after it (`/**`). An accented letter is written in two ways, as one
 * character or as a letter and its accent. Claude Code tells them apart in a rule, and a Mac's disk does not: with one
 * rule the same file would be open under the other spelling. So there is a rule for the path as it is and for each
 * spelling; one alone for a path with no accents. A path that mixes both in a way of its own is not covered.
 */
export function denyRules(tool: 'Read' | 'Edit', path: string, below = ''): string[] {
  return [...new Set([path, path.normalize('NFC'), path.normalize('NFD')])].map((spelled) => `${tool}(${absoluteRulePath(spelled)}${below})`);
}

/**
 * The tools of Claude Code whose permission rules take a path, as of 2.1.358: keep them in step with it, as the rule of a
 * tool that is missing here goes on as written, and then `/x` counts from another folder.
 */
export const PATH_TOOLS = ['Read', 'Edit', 'Write', 'NotebookEdit', 'MultiEdit', 'NotebookRead', 'Glob', 'Grep', 'LS', 'Cd'];
/** A rule of such a tool whose path starts with one `/`: it counts from the folder of the file that holds it. */
const RULE_FROM_FILE = new RegExp(String.raw`^(${PATH_TOOLS.join('|')})\((\/(?!\/)[\s\S]*)\)$`);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The settings of a file in `folder`, saying the same wherever they are copied to (ADR 0012, section 10). Claude Code counts
 * two kinds of path from the folder of the file that holds them, and they are made absolute here: `/x` in a permission rule,
 * and a relative path of `sandbox`. Every other path means the same anywhere. Measured with Claude Code 2.1.358.
 *
 * An `allow` rule that the folder's name would widen is left out, and `leftOut` is told of it: Claude Code then asks.
 */
export function anchorSettings(settings: Record<string, unknown>, folder: string, leftOut: (rule: string) => void = () => {}): Record<string, unknown> {
  const anchored = { ...settings };
  if (isRecord(settings.permissions)) {
    const permissions = { ...settings.permissions };
    // A rule that keeps out is written for each spelling of the folder (`denyRules`); one that lets in, for the folder as it is.
    const spelled = [...new Set([folder, folder.normalize('NFC'), folder.normalize('NFD')])];
    for (const [kind, folders] of [['deny', spelled], ['ask', spelled], ['allow', [folder]]] as const) {
      const rules = permissions[kind];
      if (!Array.isArray(rules)) continue;
      // A name that is written as `?`, or that has one, stands for any one character or more: a folder beside this one could match.
      const wide = kind === 'allow' && /[[\]*?\\]/.test(absoluteRulePath(folder));
      permissions[kind] = rules.flatMap((rule: unknown) => {
        if (!wide || typeof rule !== 'string' || !RULE_FROM_FILE.test(rule)) return anchoredRules(rule, folders);
        leftOut(rule);
        return [];
      });
    }
    anchored.permissions = permissions;
  }
  if (isRecord(settings.sandbox)) anchored.sandbox = anchoredSandbox(settings.sandbox, folder);
  return anchored;
}

function anchoredRules(rule: unknown, folders: readonly string[]): unknown[] {
  const found = typeof rule === 'string' ? RULE_FROM_FILE.exec(rule) : null;
  if (!found) return [rule];
  return folders.map((folder) => {
    // `[`, `]`, `*` and `\` of the folder's name would be read as a pattern; `?` stands for any one character. The
    // slash that is left of a root folder goes, as the rule's path brings its own.
    const at = absoluteRulePath(folder).replaceAll(/[[\]*\\]/g, '?').replace(/\/$/, '');
    return `${found[1]}(${at}${found[2]})`;
  });
}

function anchoredSandbox(sandbox: Record<string, unknown>, folder: string): Record<string, unknown> {
  const at = (path: unknown): unknown => (typeof path === 'string' && path !== '' && !path.startsWith('~') && !isAbsolute(path) ? resolve(folder, path) : path);
  const inObject = (entry: unknown): unknown => (isRecord(entry) && 'path' in entry ? { ...entry, path: at(entry.path) } : entry);
  const anchored = { ...sandbox };
  if (isRecord(sandbox.filesystem)) {
    const filesystem = { ...sandbox.filesystem };
    // Every list of `filesystem` holds paths, one that a later Claude Code adds included, so none is named here. An entry
    // of `ask` may be an object with the `path`.
    for (const [key, list] of Object.entries(filesystem)) if (Array.isArray(list)) filesystem[key] = list.map((entry: unknown) => inObject(at(entry)));
    anchored.filesystem = filesystem;
  }
  if (isRecord(sandbox.credentials) && Array.isArray(sandbox.credentials.files)) {
    anchored.credentials = { ...sandbox.credentials, files: sandbox.credentials.files.map(inObject) };
  }
  return anchored;
}

/**
 * A drive or network path of Windows as Claude Code matches it in a rule (`c/Users/…`, `//server/share/…`), the long
 * forms (`\\?\…`) included. Any other path as it is: on Linux a backslash is part of a name.
 */
function forwardSlashed(path: string): string {
  const short = path.replace(/^\\\\\?\\(UNC\\)?/i, (_, unc: string | undefined) => (unc ? String.raw`\\` : ''));
  if (!/^([A-Za-z]:[\\/]|\\\\)/.test(short)) return short;
  return short.replaceAll(win32.sep, '/').replace(/^([A-Za-z]):\//, (_, drive: string) => `${drive.toLowerCase()}/`);
}

/** What stands for a quote inside single quotes, for a POSIX shell. */
const ESCAPED_QUOTE = String.raw`'\''`;

/** A word for `sh`, quoted only when it needs to be. */
export function shWord(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", ESCAPED_QUOTE)}'`;
}

/**
 * A hook that runs one of rein's scripts with node; `words` are the script and its arguments. A `guard` that cannot run
 * refuses the tool: only exit 2 blocks, so the `sh` line ends in it. On Windows node is started with no shell, because
 * Claude Code uses PowerShell when it finds no Git Bash and PowerShell does not read that line; `onFailure` then blocks.
 */
export function scriptHook(words: readonly string[], opts: { node?: string; guard?: boolean; platform?: NodeJS.Platform } = {}): object {
  const { node = process.execPath, guard = false, platform = process.platform } = opts;
  if (platform === 'win32') return { type: 'command', command: node, args: [...words], ...(guard ? { onFailure: 'block' } : {}) };
  return { type: 'command', command: `${[node, ...words].map(shWord).join(' ')}${guard ? ' || exit 2' : ''}` };
}

/** The folder a session works in and the branch its work goes into. */
export interface Workplace {
  folder: string;
  base?: string;
}

/** The two hooks around a compaction (ADR 0030), as settings. Without `at`, the state is that of the folder the session is in when it compacts. */
export function compactionHooks(
  at?: Workplace,
  { node, platform, hook = fileURLToPath(new URL('./hooks/compaction.js', import.meta.url)) }: { node?: string; platform?: NodeJS.Platform; hook?: string } = {},
): { PreCompact: object[]; SessionStart: object[] } {
  const place = at ? [at.folder, ...(at.base === undefined ? [] : [at.base])] : [];
  return {
    PreCompact: [{ hooks: [scriptHook([hook, 'before'], { node, platform })] }],
    SessionStart: [{ matcher: 'compact', hooks: [scriptHook([hook, 'after', ...place], { node, platform })] }],
  };
}

/** The tools a call of which can read a file or write over it. */
const FILE_TOOLS = 'Read|Edit|Write|NotebookEdit|Grep|Glob|Bash|PowerShell|Monitor';

/**
 * The guard of the passwords of `.env` (ADR 0037) as settings: before a tool runs and before a message is sent. Not a
 * `guard` of `scriptHook`: one that cannot run lets everything through.
 */
export function secretSettings(lang: string, { node, platform, hook = fileURLToPath(new URL('./hooks/secret-guard.js', import.meta.url)) }: { node?: string; platform?: NodeJS.Platform; hook?: string } = {}): object {
  const hooks = [scriptHook([hook, lang], { node, platform })];
  return { hooks: { PreToolUse: [{ matcher: FILE_TOOLS, hooks }], UserPromptSubmit: [{ hooks }] } };
}

/** Deny rules for `commands` with any arguments, in each shell tool of Claude Code: `PowerShell` may be there beside `Bash`, on any system. */
export function commandDenies(commands: readonly string[]): string[] {
  return [...commands.map((cmd) => `Bash(${cmd}:*)`), ...commands.map((cmd) => `PowerShell(${cmd} *)`)];
}

/**
 * Two `--settings` objects as one: hooks of the same event and the allow and deny rules are joined, the rest of the
 * second wins. The first may be the user's own: a part of it that has not the shape Claude Code takes stays as it is,
 * for Claude Code to judge.
 */
export function mergeSettings(a: object | undefined, b: object | undefined): object | undefined {
  if (!a || !b) return a ?? b;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, Record<string, unknown[]> | undefined>;
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  const joined = (mine: unknown, more: unknown[]): unknown => {
    if (mine === undefined) return more;
    return Array.isArray(mine) ? [...mine, ...more] : mine;
  };

  let hooks: unknown = x.hooks ?? {};
  if (isObject(hooks)) {
    const all = { ...hooks };
    for (const [event, list] of Object.entries(y.hooks ?? {})) all[event] = joined(all[event], list);
    hooks = all;
  }
  let permissions = x.permissions;
  const second = y.permissions;
  if ((permissions === undefined || isObject(permissions)) && (permissions || second)) {
    const mine: Record<string, unknown> = permissions ?? {};
    const deny = joined(mine.deny, second?.deny ?? []);
    const allow = joined(mine.allow, second?.allow ?? []);
    permissions = { ...mine, ...second, deny, ...(Array.isArray(allow) && allow.length === 0 ? {} : { allow }) };
  }
  return {
    ...a,
    ...b,
    hooks,
    env: { ...(isObject(x.env) ? x.env : {}), ...y.env },
    ...(permissions !== undefined ? { permissions } : {}),
  };
}

/** A settings file is a few KB; 256 KB is far above any real one and keeps a huge file from being read. */
const MAX_SETTINGS_BYTES = 256 * 1024;

/** Claude Code's managed settings file of this platform, where it has one that rein knows. */
export function managedSettingsFile(platform: NodeJS.Platform = process.platform): string | undefined {
  if (platform === 'linux') return '/etc/claude-code/managed-settings.json';
  if (platform === 'darwin') return '/Library/Application Support/ClaudeCode/managed-settings.json';
  return undefined;
}

/**
 * The settings a file holds, or undefined when it is not a readable regular file with a JSON object. A link is followed, as
 * Claude Code does (dotfiles keep settings as links); one that leads nowhere is missing.
 */
function settingsOf(file: string): Record<string, unknown> | undefined {
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    return undefined;
  }
  const read = safeRead(real, MAX_SETTINGS_BYTES);
  if (!('text' in read)) return undefined;
  try {
    // Claude Code reads a file that starts with a byte order mark, so what it turns off counts.
    const data: unknown = JSON.parse(read.text.replace(/^\uFEFF/, ''));
    return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** What turns the quota's hooks off, and in which file. */
export type HooksBlock = { kind: 'disableAllHooks' | 'allowManagedHooksOnly'; file: string };

/**
 * The first setting that would keep the quota hooks from running: `disableAllHooks: true` in the Claude
 * folder's, the project's or the managed settings, or `allowManagedHooksOnly: true` in the managed file.
 * `claudeDir` is the folder the team's Claude Code uses; `managed` the managed file (none: not checked). Without `cwd` the
 * project's files are not read: a session started with `--setting-sources user` does not read them either. With `repoOnly`,
 * only the repository's `settings.json` and the managed file are in effect (ADR 0028).
 */
export function hooksBlock(claudeDir: string, cwd: string | undefined, managed: string | undefined = managedSettingsFile(), repoOnly = false): HooksBlock | undefined {
  const names = repoOnly ? ['settings.json'] : ['settings.json', 'settings.local.json'];
  const project = cwd === undefined ? [] : names.map((name) => join(cwd, '.claude', name));
  const files = [...(repoOnly ? [] : [join(claudeDir, 'settings.json')]), ...project, ...(managed ? [managed] : [])];
  for (const file of files) {
    if (settingsOf(file)?.disableAllHooks === true) return { kind: 'disableAllHooks', file };
  }
  if (managed && settingsOf(managed)?.allowManagedHooksOnly === true) return { kind: 'allowManagedHooksOnly', file: managed };
  return undefined;
}

/**
 * What a session that skips the permission checks meets when it opens: `settled`, it opens with no question; `asks`, Claude
 * Code's warning about that mode, which only a person accepts; `unknown`, rein cannot tell.
 */
export type BypassWarning = 'settled' | 'asks' | 'unknown';

/** The company policies of a system, as far as they matter here. */
export interface Policies {
  /** The managed file, where rein knows it. */
  managed?: string;
  /** Files that Claude Code takes a policy from and rein does not read. */
  unread: readonly string[];
  /** Whether Windows' registry has one, asked last: it starts a program. */
  inRegistry(): boolean;
}

/** The policies of this system. Only the places are known here: those of a Mac and of Windows seen from WSL come from the texts of Claude Code 2.1.358 and its documentation, and were not tried. */
export function policiesOf(claudeDir: string, system: { platform?: NodeJS.Platform; wsl?: boolean; user?: string } = {}): Policies {
  const { platform = process.platform } = system;
  const wsl = system.wsl ?? (platform === 'linux' && /microsoft/i.test(release()));
  // Asked only on a Mac: a container may run as a user the system has no name for.
  const mac = (): string[] => ['', `/${system.user ?? userInfo().username}`].map((folder) => `/Library/Managed Preferences${folder}/com.anthropic.claudecode.plist`);
  return {
    managed: managedSettingsFile(platform),
    // The one it fetched for the account, and the system's own. A policy may ask that WSL takes Windows' too.
    unread: [join(claudeDir, 'remote-settings.json'), ...(platform === 'darwin' ? mac() : []), ...(wsl ? ['/mnt/c/Program Files/ClaudeCode'] : [])],
    inRegistry: () => wsl && ['HKLM', 'HKCU'].some(hasPolicyKey),
  };
}

/** Whether `hive` of Windows, seen from WSL, has Claude Code's policy. A Windows that does not start programs from here gives Claude Code none either. */
function hasPolicyKey(hive: string): boolean {
  const { status, error } = spawnSync('/mnt/c/Windows/System32/reg.exe', ['query', String.raw`${hive}\SOFTWARE\Policies\ClaudeCode`], { stdio: 'ignore', timeout: 5000 });
  // No answer in time says nothing: it is not taken for a no.
  return status === 0 || (error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
}

/**
 * Whether Claude Code's warning about skipped permission checks was accepted (ADR 0012, section 5). Only the person's
 * own files answer it: the Claude folder's `settings.json` (the user level, where accepting the warning writes
 * `skipDangerousModePermissionPrompt: true`) and the managed ones. A project file never does, not even a
 * `settings.local.json`, tracked or not, so rein does not let a project answer the warning for the person. In the own
 * files no `false` elsewhere takes the acceptance back. With `disableBypassPermissionsMode` in any of them, own or
 * project, there is no such mode, so no warning. `project` are the project's files.
 */
export function bypassWarning(claudeDir: string, project: readonly { path: string; local: boolean }[], policies: Policies = policiesOf(claudeDir), userSettings = true): BypassWarning {
  const { managed } = policies;
  const admin = managed === undefined ? [] : [managed, ...dropIns(`${managed.replace(/\.json$/, '')}.d`)];
  // `userSettings` false: the session does not read the user's own file (ADR 0028).
  const own = [...(userSettings ? [join(claudeDir, 'settings.json')] : []), ...admin];
  // Accepting the warning counts only from the person's own files, never from a project file (tracked or not).
  for (const path of own) {
    if (settingsOf(path)?.skipDangerousModePermissionPrompt === true) return 'settled';
  }
  let unread = managed === undefined || policies.unread.some((file) => existsSync(file));
  for (const path of [...own, ...project.map((file) => file.path)]) {
    const settings = settingsOf(path);
    if ((settings?.permissions as { disableBypassPermissionsMode?: unknown } | null | undefined)?.disableBypassPermissionsMode === 'disable') return 'settled';
    // A policy may come from a program that a managed file names.
    unread ||= (settings === undefined && existsSync(path)) || (admin.includes(path) && settings?.policyHelper !== undefined);
  }
  return unread || policies.inRegistry() ? 'unknown' : 'asks';
}

/** The settings files of a folder of managed ones; none when it is not there. */
function dropIns(folder: string): string[] {
  try {
    return readdirSync(folder).filter((name) => name.endsWith('.json')).map((name) => join(folder, name));
  } catch {
    return [];
  }
}

/**
 * A company's file of MCP servers, at the path Claude Code's docs give for each system ("Managed MCP configuration").
 * Where it is deployed, Claude Code exits at startup on `--mcp-config`.
 */
export function managedMcpFile(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'darwin') return '/Library/Application Support/ClaudeCode/managed-mcp.json';
  if (platform === 'win32') return String.raw`C:\Program Files\ClaudeCode\managed-mcp.json`;
  return '/etc/claude-code/managed-mcp.json';
}

/** The tools whose `allow` rules can write a file. */
const WRITE_TOOLS = new Set(['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit']);
/** Commands that write or run code: a wildcard after one of them lets it write anywhere (an open list, a known limit). */
const WRITING_COMMANDS = new Set(['echo', 'printf', 'tee', 'cat', 'cp', 'mv', 'sed', 'dd', 'install', 'sh', 'bash', 'node', 'python', 'perl']);

/** Whether the path pattern of a rule covers something inside one of `folders` (a literal path inside, or a wildcard above). */
function coversFolder(pattern: string, folders: readonly string[], root: string | undefined): boolean {
  // Both sides as a rule writes a path, with forward slashes and `/c/…` for `C:\…`.
  const slashed = (path: string): string => absoluteRulePath(path).slice(1);
  let path = pattern.replace(/^\/\//, '/').replace(/^~(?=\/)/, () => slashed(home()));
  if (!path.startsWith('/') && root !== undefined) path = posix.join(slashed(root), path.replace(/^\.\//, ''));
  const literal = path.split('*')[0] ?? '';
  const wild = path.includes('*');
  return folders.some((written) => {
    // Windows does not tell capitals apart in a path, the drive letter included.
    const fold = /^(?:[A-Za-z]:|\\\\)/.test(written) ? (text: string) => text.toLowerCase() : (text: string) => text;
    const folder = fold(slashed(written));
    return (wild && `${folder}/`.startsWith(fold(literal))) || fold(literal).startsWith(`${folder}/`) || fold(path) === folder;
  });
}

/**
 * Whether one rule of `permissions.allow` is broad (ADR 0017, section 9): of `Bash`, `PowerShell`, `Edit`, `Write` or `NotebookEdit`, and (a)
 * with no pattern, or `*`; (b) a `Bash` pattern with a wildcard after a command that writes or runs code (`Bash(echo:*)`);
 * or (c) a path pattern that covers a persona folder.
 */
function isBroad(rule: string, folders: readonly string[], root: string | undefined): boolean {
  const match = /^(\w+)(?:\((.*)\))?$/s.exec(rule.trim());
  if (!match || !WRITE_TOOLS.has(match[1]!)) return false;
  const tool = match[1]!;
  const pattern = match[2]?.trim();
  if (pattern === undefined || pattern === '' || pattern === '*') return true;
  // A PowerShell pattern is a command, never a path; only the rule that allows every command is told.
  if (tool === 'PowerShell') return false;
  if (tool === 'Bash') {
    const command = pattern.split(/[\s:]/)[0] ?? '';
    return WRITING_COMMANDS.has(command) && pattern.includes('*');
  }
  return coversFolder(pattern, folders, root);
}

/**
 * The broad rules the user's own settings allow (`Bash(*)`, `Edit(*)`, `Bash(echo:*)`, a path in a persona folder, and the
 * like) and the file that has them. Under `--setting-sources user` they still apply, so a `default` session stops asking
 * for what they cover (ADR 0015); the `--settings` deny rules of rein win over them. `folders` are the persona folders
 * and `root` the project's: a path rule is read against them. Undefined when there is none.
 */
export function broadAllow(claudeDir: string, folders: readonly string[] = [], root?: string): { file: string; rules: string[] } | undefined {
  const file = join(claudeDir, 'settings.json');
  const permissions = settingsOf(file)?.permissions;
  const allow = typeof permissions === 'object' && permissions !== null ? (permissions as { allow?: unknown }).allow : undefined;
  const rules = Array.isArray(allow) ? allow.filter((rule): rule is string => typeof rule === 'string' && isBroad(rule, folders, root)) : [];
  return rules.length ? { file, rules } : undefined;
}

/**
 * The checkout `cwd` is in and the repository's main checkout, so a session started in `repo/pkg`, or in a linked worktree,
 * guards the persona files of both;
 * `cwd` itself outside git. Git runs as it does for the rest of rein, in `cwd` and not where `GIT_DIR`
 * would point it.
 */
export function projectRoots(cwd: string): string[] {
  const roots = [worktreeTop(cwd), repositoryRoot(cwd) ?? ''].filter(Boolean);
  return roots.length ? [...new Set(roots)] : [cwd];
}

/**
 * The user's persona folders and the old `context/` ones under rein's config folder `dir`: the user's own, every
 * project's (`*`, which Claude Code may not match in the middle of a path) and this project's by its key.
 */
export function configDenies(dir: string, key?: string, folders = ['personas', 'context', 'preferences', 'review', 'setup', 'bring']): string[] {
  return folders.flatMap((folder) => [`${dir}/${folder}`, `${dir}/projects/*/${folder}`, ...(key ? [`${dir}/projects/${key}/${folder}`] : [])]);
}

/** The persona whose sessions write the persona and context files. */
const CREATOR = 'persona-creator';

/**
 * What keeps the file tools of the session of `persona`, started in `cwd`, off the persona and context files: they enter
 * the prompt of every later session (ADR 0017). The project's `.rein/personas` (in the checkout `cwd` is in, the main one
 * and the context root) and the user's folders under rein's config folder, the old `context/` ones too, and the folder of
 * the user's preferences (ADR 0026). The persona creator, whose guided sessions have a guard of their own (ADR 0015),
 * is kept off none of the persona and context files; a `personas/` folder of the project's own is not one of these.
 * Every session, that one too, is kept off the project's memory, which the notes tool and a review write, in the folder
 * rein reads and in the copy of each checkout; off rein's record of the reviews and of what the user accepted; and off
 * the draft of a setup, which `rein setup save` writes (ADR 0033), and the list of what comes in from outside (ADR 0036). Every session but the persona creator's is also kept off
 * the reading copies, to read them too (ADR 0034).
 * A shell gets around all of this.
 */
export function personaSettings(persona: string | undefined, cwd: string, env: NodeJS.ProcessEnv = process.env): { permissions: { deny: string[] } } {
  const { key } = lookupProject(cwd, env);
  const creator = persona === CREATOR;
  const roots = creator ? [] : [...new Set([...projectRoots(cwd), contextRoot(cwd)])];
  const memory = [notesFolder({ cwd, options: {} }, env), ...[...new Set([...projectRoots(cwd), contextRoot(cwd)])].map((root) => join(root, '.rein', 'memory'))];
  const config = reinConfigDir(env);
  const folders = [...new Set([...roots.map((root) => join(root, '.rein', 'personas')), ...configDenies(config, key, creator ? ['preferences', 'review', 'setup', 'bring'] : undefined), ...memory])];
  // The private script runs at each start of a session, and beside it is what the user accepted to run (ADR 0026, section 5).
  // A reading copy is for the person: no agent works from it, and none writes one (ADR 0034). The creator's guard has its list.
  const copies = creator ? [] : configDenies(config, key, ['copies']);
  const files = [SCRIPT_NAME, ACCEPTED_SCRIPTS].flatMap((name) => [`${config}/projects/*/${name}`, `${config}/projects/${key}/${name}`]);
  // One Edit rule covers every file-editing tool; Claude Code warns about Write(path) and NotebookEdit(path) rules.
  return { permissions: { deny: [...[...folders, ...copies].flatMap((folder) => denyRules('Edit', folder, '/**')), ...copies.flatMap((folder) => denyRules('Read', folder, '/**')), ...files.flatMap((file) => denyRules('Edit', file))] } };
}
