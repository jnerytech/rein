/**
 * The guards of a member on opencode (ADR 0021, sections 5 and 6): a push that fails with the reason, an environment made
 * from a list of what is allowed, empty settings for the tools that keep a login, opencode's rules, and a database and
 * settings folder that are not the user's. They stop mistakes, not a model that sets out to get around them: a member can
 * remove the variables.
 *
 * The push and the logins are stopped by the environment, which every command of the member has whatever permissions a
 * session of opencode gives itself. The rules only refuse with a reason.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RefusedError, StartRefused } from '../../errors.js';
import { hasSecret, PROXY_ENV } from '../../connection.js';
import { plain, writeFileAtomic } from '../../fs-util.js';
import { home, runGit } from '../../locations.js';
import type { GuardedSettings, MemberGuards, PermissionRule } from '../program.js';
import type { Told } from '../../shared/mail.js';
import type { RunMember, TeamRun } from '../../shared/run-record.js';
import type { Api } from './api.js';
import { findOpencode, onWindowsDrive } from './binary.js';
import { acceptedNames, openedFor, projectStateDir, requireConsent } from './consent.js';
import { canIsolate, isAcceptedWith, isolationReasons, unfinished, type Reason } from './isolation.js';
import { isolate, type Isolation } from './member-view.js';
import { memberNetwork, type MemberNetwork } from './network.js';
import { serveProxy } from './proxy.js';
import { quoted } from './jail.js';
import { channelFolder, serveChannel } from './channel.js';
import { bring, incoming, ownSpecOf, removeLocks, sync as syncRepository } from './repository.js';
import { realGit } from '../../git-port.js';
import { printErr } from '../../terminal.js';
import { withoutLogin } from './project-logins.js';
import { parseJsonc, SERVER_FILES, settingsDir } from './settings.js';
import { textsFor, type OpencodeTexts } from './texts.js';

export const BLOCKED_PUSH = 'rein-blocked://ask-a-claude-member-to-push/';
/** What a push that fails prints: a model that reads only git's complaint about the address may try to repair it. */
export const PUSH_REFUSAL =
  'rein: this push is blocked on purpose, and nothing is broken: a member on opencode does not push. Do not change the remote or git settings. Commit, and ask a Claude member or the user to push your branch.';

/** What passes from the environment rein saw. `LC_*` passes too, and the names the user added for the project. */
const ALLOWED = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'LANG',
  'LANGUAGE',
  'TERM',
  'COLORTERM',
  'TZ',
  'TMPDIR',
  'TMP',
  'TEMP',
  ...PROXY_ENV,
  'NO_PROXY',
  'no_proxy',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'REQUESTS_CA_BUNDLE',
  'CURL_CA_BUNDLE',
  'GIT_SSL_CAINFO',
  // Where rein keeps its state and settings: `rein team tell` inside the member must find the same.
  'XDG_STATE_HOME',
  'XDG_CONFIG_HOME',
  'REIN_LANG',
]);

export { parseJsonc, settingsDir } from './settings.js';

/** A provider's name as opencode writes it, and safe as the name of a folder. */
export const PROVIDER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface GuardOptions {
  /** The folder the member works in. */
  cwd: string;
  /**
   * The project's folder, for a member whose folder has a repository of its own: git outside does not open that one, so
   * what rein keeps for the project is found from here, and the member sees no repository of the project.
   */
  project?: string;
  /** Folders outside it that its file tools may use: the board's and the specs'. */
  folders: readonly string[];
  /** The provider the member's model is on: the only one opencode may use. */
  provider: string;
  /** What rein saw. */
  env: NodeJS.ProcessEnv;
  lang?: string;
  platform?: NodeJS.Platform;
  /** The text of `/proc/mounts`, which says which folders are Windows'. */
  mounts?: string;
}

export interface MemberGuardOptions extends GuardOptions {
  /** The member and its run: its folder and what it sees of the run come from the record. */
  member: { run: TeamRun; member: RunMember };
  /** What a person runs, in a terminal outside any session, to be asked about working with less protection. */
  command: string;
  /** Why this system cannot hide the user's logins whole, instead of looking. */
  reasons?: () => Reason[];
  /** Writes a message of a member that has a channel, which cannot write the team's mail itself. */
  tell: (from: ChannelMember, to: string, text: string) => Promise<Told>;
}

/** An isolated member whose request came over its own channel: the name is a fact there. */
export interface ChannelMember {
  run: string;
  member: string;
  /** Brings the member's commits into the project before the message can speak of them; why not, when it cannot. */
  bringOver(): string | undefined;
}

const SERVER_KEYS = new Set(['$schema', 'providers']);
/** The settings of opencode's screen, which it writes there itself: taken without the plugins it would run. */
const SCREEN_FILE = 'cli.json';
const SCREEN_REFUSED = new Set(['plugin', 'plugins']);

/** opencode runs what a provider's or a model's `package` names, a path or a file's address too. These are its own. */
const OWN_PACKAGE = /^@opencode\/ai(?:\/[a-z0-9-]+)+$/;

/** The first `package` anywhere in `value` that is not one of opencode's own. */
function otherPackage(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [key, inner] of Object.entries(value)) {
    if (key === 'package' && !(typeof inner === 'string' && OWN_PACKAGE.test(inner))) return String(inner);
    const found = otherPackage(inner);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * opencode loads plugins, tool servers and a provider's own code from this folder, and a member can write it. Only
 * providers that run opencode's code are taken from it, so anything else there stops the start.
 */
export function checkSettingsFolder(dir: string, t: OpencodeTexts): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (!SERVER_FILES.includes(name) && name !== SCREEN_FILE) throw new RefusedError(t.settingsOther(path));
    let settings: unknown;
    try {
      settings = parseJsonc(readFileSync(path, 'utf8'));
    } catch (err) {
      throw new RefusedError(t.settingsUnreadable(path, (err as Error).message));
    }
    if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) throw new RefusedError(t.settingsUnreadable(path, 'not an object'));
    const other = Object.keys(settings).find((key) => (name === SCREEN_FILE ? SCREEN_REFUSED.has(key) : !SERVER_KEYS.has(key)));
    if (other !== undefined) throw new RefusedError(t.settingsKey(path, plain(other)));
    const code = SERVER_FILES.includes(name) ? otherPackage(settings) : undefined;
    if (code !== undefined) throw new RefusedError(t.settingsPackage(path, plain(code)));
  }
}

/** The path, without the folders that depend on the project and without Windows' own. */
function memberPath(path: string, mounts: string): string[] {
  return path.split(delimiter).filter((dir) => {
    // One on a Windows drive by its name is not looked at: that is slow there, and a WSL path often holds dozens.
    if (!dir.startsWith('/') || onWindowsDrive(dir, mounts)) return false;
    try {
      return !onWindowsDrive(realpathSync(dir), mounts);
    } catch {
      return true; // A folder that is not there holds nothing to run.
    }
  });
}

const CREDENTIAL_KEY = /^_|token|^(username|password|email|cert|key|certfile|keyfile|otp)$/i;
/** The setting a line of npm's names, without the registry it is for. */
const npmKey = (line: string): string => line.split('=')[0]!.trim().replaceAll(/^["']|["']$/g, '').replace(/^\/\/.*:/, '').replace(/\[\]$/, '');

/** npm's settings some give by variable instead of a file. None is a credential; without them a private name is asked of the public registry. */
const NPM_VARIABLE = /^npm_config_(?:registry|@[a-z0-9._-]+:registry|ignore_scripts|strict_ssl|cafile)$/i;

/** A user and password written into an address go; the address stays. */
const withoutUser = (text: string): string => text.replaceAll(/(?<![a-z0-9+.-])([0-9+.-]*[a-z][a-z0-9+.-]*:\/\/)[^/\s"']*@/gi, '$1');

/** The user's npm settings without tokens, passwords, user names, certificates and keys: the rest, the registry among it, stays. */
export function withoutNpmCredentials(text: string): string {
  const kept = text.split(/\r?\n/).filter((line) => {
    const trimmed = line.trim();
    // A comment can hold an old token.
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#')) return false;
    const key = npmKey(trimmed);
    // `withoutUser` needs a scheme to find the login of an address, and a proxy is also written without one.
    if (/proxy$/i.test(key) && trimmed.includes('@') && !trimmed.includes('://')) return false;
    return !CREDENTIAL_KEY.test(key);
  });
  return kept.map((line) => `${withoutUser(line)}\n`).join('');
}

const script = (path: string, body: string): void => {
  writeFileAtomic(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o700);
};

/** The addresses of the project's remotes as they are written, each to be rewritten by name. */
function remoteUrls(cwd: string, env: NodeJS.ProcessEnv): string[] {
  const found = runGit(cwd, ['config', '-z', '--get-regexp', String.raw`^remote\..*\.url$`], { env });
  return found.out.split('\0').flatMap((entry) => {
    const url = entry.slice(entry.indexOf('\n') + 1);
    return entry.includes('\n') && url ? [url] : [];
  });
}

/**
 * git's settings for a member: every push rewritten, and no credential helper. `stripped` names the project's remotes as
 * a member with a repository of its own has them, without their logins, since the member reads these.
 */
function gitSettings(cwd: string, env: NodeJS.ProcessEnv, stripped: boolean): [string, string][] {
  // The empty prefix takes every address; a remote's own address wins over a shorter rewrite of the user's.
  const urls = remoteUrls(cwd, env);
  const addresses = [...new Set(['', ...(stripped ? urls.map(withoutLogin) : urls)])];
  return [...addresses.map((address): [string, string] => [`url.${BLOCKED_PUSH}.pushInsteadOf`, address]), ['credential.helper', '']];
}

const gitQuoted = (value: string): string => {
  const escaped = value.replaceAll('\\', String.raw`\\`).replaceAll('"', String.raw`\"`).replaceAll('\n', String.raw`\n`);
  return `"${escaped}"`;
};

/** A settings file of rein's, which includes the user's. It holds when a tool sets its own `GIT_CONFIG_COUNT`. */
function gitConfigFile(seen: NodeJS.ProcessEnv, settings: readonly [string, string][]): string {
  const userHome = seen.HOME || home();
  const users = seen.GIT_CONFIG_GLOBAL ? [seen.GIT_CONFIG_GLOBAL] : [join(seen.XDG_CONFIG_HOME || join(userHome, '.config'), 'git', 'config'), join(userHome, '.gitconfig')];
  const paths = users.map((path) => `\tpath = ${gitQuoted(path)}\n`).join('');
  const include = `[include]\n${paths}`;
  const rewrites = settings.filter(([name]) => name.startsWith('url.')).map(([, address]) => `\tpushInsteadOf = ${gitQuoted(address)}\n`);
  // Of two rewrites of one length git takes the first it reads, so rein's come before the user's. The helpers are reset
  // after them.
  return `[url ${gitQuoted(BLOCKED_PUSH)}]\n${rewrites.join('')}${include}[credential]\n\thelper =\n`;
}

/**
 * An empty folder of rein's for the screen and the login to start in: there they find no plugin. The `.git` in it stops
 * the search for folders above, which in a home folder under git would reach the user's own.
 */
export function screenFolder(cwd: string, env: NodeJS.ProcessEnv): string {
  const dir = join(projectStateDir(cwd, env), 'screen');
  mkdirSync(join(dir, '.git'), { recursive: true, mode: 0o700 });
  rmSync(join(dir, '.opencode'), { recursive: true, force: true });
  return dir;
}

/** The variables of the user's that reach a member: the known names, those the project accepts, and npm's without logins. */
function takenVariables(seen: NodeJS.ProcessEnv, added: readonly string[], lang: string | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(seen)) {
    if (value === undefined) continue;
    if (ALLOWED.has(name) || added.includes(name) || name.startsWith('LC_')) {
      // Every command of the member would read it. Not cut out: the proxy would then refuse the model, and nothing would say why.
      if (hasSecret(name, value)) throw new RefusedError(textsFor(lang).variableHoldsSecret(name));
      env[name] = value;
    }
    else if (NPM_VARIABLE.test(name)) env[name] = withoutUser(value);
  }
  return env;
}

/**
 * The whole environment of a member's opencode, and so of every command it runs. Writes what it points to into the
 * project's private folder.
 */
export function memberEnvironment(options: GuardOptions): NodeJS.ProcessEnv {
  const { cwd, env: seen } = options;
  const platform = options.platform ?? process.platform;
  const project = options.project ?? cwd;
  const dir = projectStateDir(project, seen);
  const env = takenVariables(seen, acceptedNames(project, seen), options.lang);
  const at = (...parts: string[]): string => join(dir, ...parts);
  // One database and one data folder for each provider: a member reads the key it works with, and no other (section 6).
  // The name becomes part of a path, and the record that gives it can be written by a member.
  if (!PROVIDER_NAME.test(options.provider)) throw new RefusedError(textsFor(options.lang).badProvider(plain(options.provider)));
  const data = at('data', options.provider);
  const db = at('db', options.provider);
  for (const folder of [dir, at('bin'), data, db, at('tools'), at('tools', 'gh'), at('tools', 'docker'), settingsDir(seen)]) mkdirSync(folder, { recursive: true, mode: 0o700 });
  // Emptied at each start: what a member wrote there does not stay.
  for (const file of ['gh/hosts.yml', 'gh/config.yml', 'docker/config.json']) if (existsSync(at('tools', file))) writeFileAtomic(at('tools', file), '', 0o600);
  for (const file of ['aws-config', 'aws-credentials', 'kubeconfig']) writeFileAtomic(at('tools', file), '', 0o600);

  // `rein`, whatever the path holds, and what git runs for a blocked push, which says why.
  script(at('bin', 'rein'), `exec ${quoted(process.execPath)} ${quoted(fileURLToPath(new URL('../../cli.js', import.meta.url)))} "$@"`);
  script(at('bin', 'git-remote-rein-blocked'), `echo ${quoted(PUSH_REFUSAL)} >&2\nexit 1`);
  const mounts = options.mounts ?? (platform === 'linux' && existsSync('/proc/mounts') ? readFileSync('/proc/mounts', 'utf8') : '');
  env.PATH = [at('bin'), ...memberPath(env.PATH ?? '', mounts), dirname(process.execPath)].join(delimiter);

  // Both of npm's files that are not the project's: the user's, and the one beside node.
  for (const [copy, file] of [
    ['npmrc', seen.npm_config_userconfig || seen.NPM_CONFIG_USERCONFIG || join(seen.HOME || home(), '.npmrc')],
    ['npmrc-global', seen.npm_config_globalconfig || seen.NPM_CONFIG_GLOBALCONFIG || join(dirname(dirname(process.execPath)), 'etc', 'npmrc')],
  ] as const) {
    writeFileAtomic(at('tools', copy), existsSync(file) ? withoutNpmCredentials(readFileSync(file, 'utf8')) : '', 0o600);
  }

  const git = gitSettings(project, seen, options.project !== undefined);
  writeFileAtomic(at('tools', 'gitconfig'), gitConfigFile(seen, git), 0o600);
  env.GIT_CONFIG_GLOBAL = at('tools', 'gitconfig');
  env.GIT_CONFIG_COUNT = String(git.length);
  git.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  Object.assign(env, {
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: 'false',
    GIT_SSH_COMMAND: "sh -c 'echo \"rein: SSH is off for a member on opencode.\" >&2; exit 1' --",
    GIT_SSH_VARIANT: 'simple',
    NPM_CONFIG_USERCONFIG: at('tools', 'npmrc'),
    NPM_CONFIG_GLOBALCONFIG: at('tools', 'npmrc-global'),
    GH_CONFIG_DIR: at('tools', 'gh'),
    DOCKER_CONFIG: at('tools', 'docker'),
    AWS_CONFIG_FILE: at('tools', 'aws-config'),
    AWS_SHARED_CREDENTIALS_FILE: at('tools', 'aws-credentials'),
    AWS_EC2_METADATA_DISABLED: 'true',
    KUBECONFIG: at('tools', 'kubeconfig'),
    // gh and others also look for a login in the desktop's keyring.
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/dev/null',
    // The keychain of macOS cannot be closed by a variable; a token that is not one is used instead of what it holds.
    ...(platform === 'darwin' && !env.GH_TOKEN && !env.GITHUB_TOKEN ? { GH_TOKEN: 'rein-gives-no-token' } : {}),
    // Not the user's shell: zsh reads the user's startup file for every command, which may set the tokens again.
    SHELL: '/bin/bash',
    // Not the user's database, nor their data folder: opencode copies the logins of an older version from there.
    XDG_DATA_HOME: data,
    // In a folder of its own: opencode writes beside it, and the project's folder also holds what only a person decides.
    OPENCODE_DB: join(db, 'opencode.db'),
    OPENCODE_CONFIG_DIR: settingsDir(seen),
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_DISABLE_FREE_MODELS: '1',
  });
  return env;
}

/** opencode's settings for a member: only the accepted provider, and nothing that runs by itself or goes through a third company. */
export function memberPolicies(provider: string): Record<string, unknown> {
  return {
    update: 'disable',
    share: 'disabled',
    automations: false,
    websearch: false,
    // Its tools for other sessions and worktrees. A rule alone leaves the one that removes a worktree, which opencode files under editing.
    plugins: ['-opencode.tools'],
    policies: [
      { action: 'provider.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: provider, effect: 'allow' },
    ],
  };
}

/** opencode's rules for a member: everything but what is listed. A shell gets around the first ones; they give the reason. */
export function memberPermissions(folders: readonly string[]): PermissionRule[] {
  const deny = (action: string, resource = '*'): PermissionRule => ({ action, resource, effect: 'deny' });
  return [
    { action: '*', resource: '*', effect: 'allow' },
    ...['git push', 'git push *', 'npm publish', 'npm publish *', 'gh', 'gh *'].map((command) => deny('shell', command)),
    // The persona and context files of the project are the persona creator's to write (ADR 0017); the user's are outside it.
    deny('edit', '.rein/personas/*'),
    // The project's memory is the notes tool's and a review's (ADR 0026); the main checkout's is outside a worktree's member.
    deny('edit', '.rein/memory/*'),
    deny('external_directory'),
    ...folders.map((folder): PermissionRule => ({ action: 'external_directory', resource: `${folder}/*`, effect: 'allow' })),
    // Asking the person, the scheduler, the tools that reach other sessions, skills, web search and a browser.
    ...['question', 'automation_*', 'opencode_*', 'skill', 'websearch', 'browser'].map((action) => deny(action)),
  ];
}

/**
 * A push address that reaches no other machine: rein's, or a plain word, as the `no_push` many projects set, which can
 * only be a folder here.
 */
const goesNowhere = (url: string): boolean => url.startsWith(BLOCKED_PUSH) || !/[:/\\]/.test(url);

/** Why a push of the project would not be blocked for a command with `env`; undefined when every remote's is. */
export function unblockedPush(cwd: string, env: NodeJS.ProcessEnv, t: OpencodeTexts): string | undefined {
  const git = (...args: string[]) => runGit(cwd, args, { env: { ...env, LC_ALL: 'C' } });
  const remotes = git('remote');
  // Outside git there is nothing to push.
  if (!remotes.ok) return remotes.err.includes('not a git repository') ? undefined : t.remotesUnread(plain(remotes.err));
  for (const remote of remotes.out.split('\n').filter(Boolean)) {
    const urls = git('remote', 'get-url', '--push', '--all', remote);
    if (!urls.ok) {
      if (!urls.err.includes('No such remote')) return t.remotesUnread(plain(urls.err));
      // One that only the user's own settings name. Without a push address, what it pushes to is rewritten as any address
      // is; an explicit one is not, and `insteadOf` can turn a word of it into an address.
      const written = git('config', '--get-all', `remote.${remote}.pushurl`).out.split('\n').filter(Boolean);
      if (written.some((url) => !goesNowhere(git('ls-remote', '--get-url', '--', url).out.trim() || url))) return t.pushOpen(plain(remote));
      continue;
    }
    // The address is not said: it may hold a password.
    if (urls.out.split('\n').some((url) => url && !goesNowhere(url))) return t.pushOpen(plain(remote));
  }
  return undefined;
}

/**
 * The guards of one member, for its supervisor. It works where the user's logins cannot be seen; where the system cannot
 * do that, or only in part, it starts after a person accepted it for the project.
 */
export function opencodeGuards(options: MemberGuardOptions): MemberGuards {
  const t = textsFor(options.lang);
  const { run, member } = options.member;
  // A member with a repository of its own: the project's is not its to push from, and git outside does not open its folder.
  const own = member.worktree?.own === true;
  const project = own ? run.cwd : options.cwd;
  const guarded: GuardOptions = { ...options, ...(own ? { project } : {}) };
  const open = (env: NodeJS.ProcessEnv): string | undefined => (own ? undefined : unblockedPush(options.cwd, env, t));
  let env: NodeJS.ProcessEnv | undefined;
  /** The project's refs as the member last took them in. */
  let brought: string | undefined;
  /** Set once the guards' `ready` has passed: until then the member's way out refuses every address (ADR 0021, step 2a). */
  let checked = false;
  /** The folders of the member's socket files, which are in `/tmp`. */
  let sockets: MemberNetwork | undefined;
  const sync = ({ out, closed }: { out: boolean; closed?: boolean }): string | undefined => {
    try {
      const spec = ownSpecOf(run, member, options.env)!;
      const git = realGit(options.env);
      if (!closed) {
        const now = incoming(spec, git);
        // Noted whatever comes of it: a ref the member cannot take is not tried again until one moves.
        if (now !== brought) {
          brought = now;
          bring(spec, git, options.env);
        }
      }
      if (!out) return undefined;
      if (closed) removeLocks(spec, options.env);
      const done = syncRepository(spec, git, options.env, options.lang);
      return done.ok ? undefined : done.reason;
    } catch (err) {
      // Never ends the process that keeps the member.
      return plain((err as Error).message);
    }
  };
  /** Writes what the member asks over its channel, under its own name. */
  const serve = (folder: string): (() => void) => {
    const outside = { run: run.run, member: member.name, bringOver: () => sync({ out: true }) };
    return serveChannel(folder, {
      send: ({ send, text }) => options.tell(outside, send, text),
      say: printErr,
    });
  };
  /** The view the member is contained in, with the way out it gives. */
  const contain = (env: NodeJS.ProcessEnv, screenCwd: string): Isolation => {
    const state = projectStateDir(project, options.env);
    const mounts = options.mounts ?? (existsSync('/proc/mounts') ? readFileSync('/proc/mounts', 'utf8') : '');
    const folder = own ? channelFolder() : undefined;
    const channel = folder === undefined ? undefined : { folder, serve: () => serve(folder) };
    const opened = openedFor(project, options.provider, options.env);
    const made = memberNetwork(opened);
    sockets = made;
    const refusal = (target: string, address: string, canOpen: boolean): string => (canOpen ? t.refusedLocal(target, address) : t.refusedForGood(target, address));
    const network = {
      ...made,
      serve: () => {
        const stop = serveProxy(made.way, { opened, env: options.env, refusal, say: printErr, shut: () => (checked ? undefined : t.notOpenYet) });
        return () => {
          stop();
          made.remove();
        };
      },
    };
    try {
      return isolate({ env, seen: options.env, state, settings: settingsDir(options.env), screen: screenCwd, bin: findOpencode(env), member: options.member, mounts, lang: options.lang, channel, network });
    } catch (err) {
      made.remove();
      throw err;
    }
  };
  return {
    release: () => sockets?.remove(),
    prepare(): GuardedSettings {
      checkSettingsFolder(settingsDir(options.env), t);
      env = memberEnvironment(guarded);
      const why = open(env);
      if (why !== undefined) throw new RefusedError(why);
      const reasons = (options.reasons ?? isolationReasons)();
      // The member is in the run by now: a resume starts it, where the command that added it would add another.
      const late = unfinished(reasons, options.lang, `rein team resume ${run.run}`);
      if (late || !isAcceptedWith(run.cwd, reasons, options.env)) {
        throw new StartRefused(late ?? t.unisolatedNeedsTerminal(reasons.map((one) => t.reason[one]).join('; '), options.command), 'not-allowed');
      }
      // The folder was made for one of the two: a worktree's git is not there inside, and the other repository is only there.
      // With no folder of its own at all, building the view says so.
      if (member.worktree && own !== canIsolate(reasons)) throw new RefusedError(own ? t.repositoryNeedsIsolation(plain(member.name)) : t.needsRepository(plain(member.name)));
      const screenCwd = screenFolder(project, options.env);
      const isolation = canIsolate(reasons) ? contain(env, screenCwd) : undefined;
      return {
        env: isolation?.env ?? env,
        screenCwd,
        config: { ...memberPolicies(options.provider), shell: '/bin/bash' },
        permissions: memberPermissions(options.folders),
        ...(isolation ? { isolation, note: t.limits } : {}),
      };
    },
    async ready(api: Api): Promise<void> {
      await requireConsent(api, options.cwd, options.provider, options.env, t, project);
      checked = true;
    },
    check(): string | undefined {
      // Before a message, what is new in the project: the message may speak of it.
      if (own) this.sync!({ out: false });
      return open(env ?? memberEnvironment(guarded));
    },
    ...(own ? { sync } : {}),
  };
}
