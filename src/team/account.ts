/**
 * The account of a team is its Claude Code folder (ADR 0012, section 10). A team takes its address and
 * credential only from the `settings.json` and the sign-in of that folder, never from the environment: its
 * members live longer than the terminal that started them, in a tmux server that may hold another account's
 * values. This module finds the folder, checks that it has a whole account, removes the account variables
 * from what a session of the team starts with, and asks once about the ones the terminal exports.
 */
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { byCode } from '../by-code.js';
import { LocalizedError } from '../errors.js';
import { claudeConfigDir } from '../claude-store.js';
import {
  ADDRESS_VAR,
  NOT_TEXT,
  hostOf,
  insideSession,
  isAccountVar,
  hasSecret,
  isModelVar,
  isNone,
  HARMLESS_SWITCHES,
  NETWORK_ENV,
  otherCase,
  PROVIDER_SWITCHES,
  PROXY_ENV,
  readSettingsFile,
  resolveConnection,
  settingsEnv,
  switchedOn,
} from '../connection.js';
import { home, realRoot } from '../locations.js';
import { textsFor, type AccountSource, type MenuTexts } from '../menu-texts.js';
import { acceptAccount, acceptedAccounts } from '../project-answers.js';
import type { RunProfile } from '../shared/run-record.js';
import type { TeamPorts } from './ports.js';
import type { TeamRun } from './registry.js';

/** The folder `~/.claude`, which a run records as `default`. */
function defaultFolder(): string {
  return realRoot(join(home(), '.claude'));
}

/** The Claude Code folder `env` points to, as the record keeps it: the real path, named `default` for `~/.claude`. */
export function teamFolder(env: NodeJS.ProcessEnv): RunProfile {
  return folderAt(realRoot(claudeConfigDir(env)));
}

/** The folder at the real path `dir`: named `default` when it is `~/.claude`. */
export function folderAt(dir: string): RunProfile {
  return dir === defaultFolder() ? { name: 'default', dir } : { dir };
}

/** `env` as a session of a team sees it: no account variable, and `CLAUDE_CONFIG_DIR` set to the folder (removed for `default`). */
export function folderEnv(env: NodeJS.ProcessEnv, folder: RunProfile): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => !isAccountVar(name) && !NETWORK_ENV.includes(name) && name !== 'CLAUDE_CONFIG_DIR'));
  return folder.name === 'default' ? kept : { ...kept, CLAUDE_CONFIG_DIR: folder.dir };
}

/**
 * The environment of a session's own process in tmux: its account is the folder the run records, never what the tmux
 * server holds (ADR 0012, section 10). Stops when the record has no folder or network, or the folder cannot be the
 * team's.
 */
export function sessionEnv(run: TeamRun, env: NodeJS.ProcessEnv): { folder: RunProfile; env: NodeJS.ProcessEnv } {
  const folder = run.options.profile;
  if (folder === undefined) throw new LocalizedError(`Team ${run.run} has no recorded Claude Code folder.`, (t) => t.connection.sessionNoFolder(run.run));
  const own = folderEnv(env, folder);
  // `default` is `~/.claude` of whoever runs this: the path the record has must be the one this process sees.
  const seen = teamFolder(own);
  if (folder.name === 'default' && seen.dir !== folder.dir) {
    throw new LocalizedError(`The ~/.claude of this process is not the recorded folder ${folder.dir}.`, (t) => t.connection.sessionHome(folder.dir, seen.dir));
  }
  // Read again here: the folder can change between the command and the start. `claude auth status` is not asked again.
  checkFolder(folder, undefined);
  // Nothing of this environment or of tmux's: the proxies and certificates are the folder's and the record's.
  if (run.options.network === undefined) throw new LocalizedError(`Team ${run.run} has no recorded proxies and certificates.`, (t) => t.connection.needsNetwork(run.run));
  return { folder, env: own };
}

/**
 * What to take out of, and put in, the environment of a `claude` of the team: each account variable of `env`, and each proxy and certificate
 * (they come from the folder and the record, and rein fixes them in `--settings`), is removed, and `CLAUDE_CONFIG_DIR` points to the folder or is removed for `default`. For `launch` and the hosts.
 */
export function folderHooks(env: NodeJS.ProcessEnv, folder: RunProfile): Record<string, string | undefined> {
  const hooks: Record<string, string | undefined> = Object.fromEntries(Object.keys(env).filter((name) => isAccountVar(name) || NETWORK_ENV.includes(name)).map((name) => [name, undefined]));
  if (folder.name !== 'default') hooks.CLAUDE_CONFIG_DIR = folder.dir;
  else if (env.CLAUDE_CONFIG_DIR !== undefined) hooks.CLAUDE_CONFIG_DIR = undefined;
  return hooks;
}

/** The folder a run is recorded in, or the one `env` points to for a run that has none (printing a command only). */
export function runFolder(run: Pick<TeamRun, 'options'>, env: NodeJS.ProcessEnv): RunProfile {
  return run.options.profile ?? teamFolder(env);
}

/** A folder as the person reads it. */
export const folderLabel = (folder: RunProfile): string => (folder.name === 'default' ? '~/.claude' : folder.dir);

/** What a folder gives a team: its gateway's host (empty without one) and where the credential comes from. */
export interface FolderAccount {
  host: string;
  source: AccountSource;
}

const filled = (value: string | undefined): boolean => value !== undefined && value !== '';

/** Whether an `ANTHROPIC_CUSTOM_HEADERS` value sets the header that carries a key. */
function headerKey(value: string): boolean {
  return value === NOT_TEXT || /^[^\S\n\r\u2028\u2029]*(authorization|x-api-key)\s*:/im.test(value);
}

/** A switch rein does not know (`CLAUDE_CODE_USE_GATEWAY` among them) may change the account: the team does not guess it is claude.ai. */
function refuseUnknownSwitch(settings: Parameters<typeof switchedOn>[0], file: string): void {
  const unknown = Object.keys(settingsEnv(settings))
    .filter((name) => name.startsWith('CLAUDE_CODE_USE_') && !PROVIDER_SWITCHES.includes(name) && !HARMLESS_SWITCHES.includes(name) && switchedOn(settings, name))
    .toSorted(byCode);
  if (!unknown.length) return;
  const names = unknown.join(', ');
  throw new LocalizedError(`${file} switches on ${names}, which rein does not know.`, (t) => t.connection.folderUnknownSwitch(file, names));
}

/** The names in the folder's "env" that hold a key, which a team does not take. */
function keysIn(env: Record<string, string>, gateway: boolean): string[] {
  return [
    ...['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY'].filter((name) => filled(env[name])),
    ...(filled(env.ANTHROPIC_CUSTOM_HEADERS) && headerKey(env.ANTHROPIC_CUSTOM_HEADERS!) ? ['ANTHROPIC_CUSTOM_HEADERS'] : []),
    ...(gateway && filled(env.CLAUDE_CODE_OAUTH_TOKEN) ? ['CLAUDE_CODE_OAUTH_TOKEN'] : []),
  ];
}

/**
 * Looks at the folder before a session of the team starts, and stops (`LocalizedError`) when it lacks the
 * account the team needs. `signedIn` is the answer of `claude auth status` for it, asked only when this
 * has to know (the start of a command, not each session).
 */
export function checkFolder(folder: RunProfile, signedIn: ((dir: string) => boolean) | undefined): FolderAccount {
  const dir = folder.dir;
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new LocalizedError(`The Claude Code folder ${dir} does not exist.`, (t) => t.connection.folderMissing(dir));
  const file = join(dir, 'settings.json');
  const settings = readSettingsFile(file) ?? {};
  const env = settingsEnv(settings);
  const address = env[ADDRESS_VAR];
  const gateway = filled(address) ? address! : '';
  // The address and the one-off checks of a gateway are the ones a solo session does.
  resolveConnection({}, settings, undefined, { team: true });

  refuseUnknownSwitch(settings, file);

  const keys = keysIn(env, gateway !== '');
  if (keys.length) {
    const names = keys.join(', ');
    throw new LocalizedError(`${file} keeps a key in its "env" (${names}).`, (t) => t.connection.keyInFolder(file, dir, names));
  }

  const helper = typeof settings.apiKeyHelper === 'string' && settings.apiKeyHelper !== '';
  const host = gateway ? hostOf(gateway) || '?' : '';
  // A gateway comes first: only an apiKeyHelper gives its key, whatever else the folder sets, or the claude.ai login would go to it.
  if (gateway) {
    if (!helper) throw new LocalizedError(`The gateway ${host} of ${file} has no apiKeyHelper.`, (t) => t.connection.folderNoKey(dir, host));
    return { host, source: 'apiKeyHelper' };
  }
  if (PROVIDER_SWITCHES.some((name) => switchedOn(settings, name))) return { host, source: 'provider' };
  if (helper) return { host, source: 'apiKeyHelper' };
  if (filled(env.CLAUDE_CODE_OAUTH_TOKEN)) return { host, source: 'oauth-token' };
  if (signedIn?.(dir) === false) throw new LocalizedError(`${dir} has no account a team can use.`, (t) => t.connection.folderNoAccount(dir, folder.name !== 'default'));
  return { host, source: 'claude.ai' };
}

/** The account variables of `env` that a team does not use, with a value and not set by the folder (inside a session, not with the same value either). */
export function exportedAccount(env: NodeJS.ProcessEnv, folder: RunProfile): { names: string[]; models: string[] } {
  const own = settingsEnv(readSettingsFile(join(folder.dir, 'settings.json')));
  const inside = insideSession(env);
  const names: string[] = [];
  const models: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (!isAccountVar(name) || !filled(value)) continue;
    if (own[name] !== undefined && !(inside && own[name] !== value)) continue;
    (isModelVar(name) ? models : names).push(name);
  }
  return { names: names.toSorted(byCode), models: models.toSorted(byCode) };
}

/**
 * The proxies and certificates of `env` that a new team started inside a session cannot take: they have a value, and the folder does not set that
 * value. They may be the project's, and the team's sessions all go through them (ADR 0012, section 10). A value of none counts as no value.
 */
export function insideNetwork(env: NodeJS.ProcessEnv, folder: RunProfile): string[] {
  const own = settingsEnv(readSettingsFile(join(folder.dir, 'settings.json')));
  // The folder's value counts in the other spelling too: rein fixes both.
  const same = (name: string): boolean => own[name] === env[name] || (PROXY_ENV.includes(name) && own[otherCase(name)] === env[name]);
  return NETWORK_ENV.filter((name) => env[name] && !isNone(name, env[name]) && !same(name)).toSorted(byCode);
}

/**
 * The proxies and certificates of a terminal that a team takes (ADR 0012, section 10): the ones with a value that the folder does not set (for a
 * proxy, in either case), as they go in the record. A proxy with a password is left out and named in `secrets`: it is never kept.
 */
export function terminalNetwork(env: NodeJS.ProcessEnv, folder: RunProfile): { network: Record<string, string>; secrets: string[] } {
  const own = settingsEnv(readSettingsFile(join(folder.dir, 'settings.json')));
  const network: Record<string, string> = {};
  const secrets: string[] = [];
  for (const name of NETWORK_ENV) {
    const value = env[name];
    if (!value || isNone(name, value)) continue;
    if ((PROXY_ENV.includes(name) ? [name, otherCase(name)] : [name]).some((spelling) => own[spelling] !== undefined)) continue;
    if (hasSecret(name, value)) secrets.push(name);
    else network[name] = value;
  }
  return { network, secrets };
}

/** What a team's proxy or certificates are, to say a change: the hosts of the proxies, or the names of the certificate variables; never a value. */
function networkSummary(network: Record<string, string>, proxies: boolean, t: MenuTexts["connection"]): string {
  const names = Object.keys(network).filter((name) => PROXY_ENV.includes(name) === proxies);
  const shown = proxies ? [...new Set(names.map((name) => hostOf(network[name]!) || t.networkSomeProxy))] : names;
  return shown.length ? shown.toSorted(byCode).join(', ') : t.networkNone;
}

/** The answer a "yes" is kept as: the folder, its host and source, and the names, never a value. */
function answerOf(folder: RunProfile, account: FolderAccount, names: string[]) {
  return { configDir: folder.dir, host: account.host, source: account.source, names };
}

/** Whether a kept "yes" still holds: the same folder, host and source, and no name that it did not have. */
function kept(cwd: string, env: NodeJS.ProcessEnv, folder: RunProfile, account: FolderAccount, names: string[]): boolean {
  return acceptedAccounts(cwd, env).some(
    (old) => old.configDir === folder.dir && old.host === account.host && old.source === account.source && names.every((name) => old.names.includes(name)),
  );
}

/** What a start of a team asks, from the command that starts it. */
export interface TeamStart {
  /** `new`: `rein team`. `resume`: asked once about an exported account. `other`: `add`, `refresh` and `set`, which ask nothing. */
  kind: 'new' | 'resume' | 'other';
  /** The project folder the answer is kept for. */
  cwd: string;
  lang: string;
  /** The run, for `resume` and `other`. */
  run?: TeamRun;
  /** `--print-cmd`: nothing is asked or written; what would be asked or stop is thrown as `WouldAsk` or `LocalizedError`. */
  dry?: boolean;
  /** `resume`: whether the team's lead runs in tmux. Asked only when the folder stops the command, to say how to open it. */
  leadRuns?: () => boolean;
}

/** Thrown in a dry run where the check would ask. */
export class WouldAsk extends Error {
  constructor(
    readonly names: string[],
    readonly folder: boolean,
  ) {
    super('rein would ask');
  }
}

function fail(message: string, localized: (t: MenuTexts) => string): never {
  throw new LocalizedError(message, localized);
}

/** Stops on what the terminal exports, saying why and the ways out. */
function failExported(reason: 'declined' | 'nobody' | 'inside', message: string, names: string[], folder: RunProfile): never {
  return fail(message, (x) => `${x.connection.exportedStop(reason, names)} ${x.connection.exportedWays(names, folderLabel(folder))}`);
}

/** Where a team's command runs from. */
interface Terminal {
  /** The Claude Code folder of this terminal. */
  folder: RunProfile;
  inside: boolean;
}

/** Refuses a record this command cannot go on with from this terminal. */
function refuseRecord(ports: TeamPorts, start: TeamStart, { folder, inside }: Terminal): void {
  const recorded = start.run?.options.profile;
  if (start.kind !== 'new' && recorded === undefined && (start.kind !== 'resume' || inside || (!ports.ask && !start.dry))) {
    const id = start.run!.run;
    fail(`Team ${id} has no recorded Claude Code folder.`, (x) => x.connection.needsResume(id));
  }
  if (recorded !== undefined && recorded.dir !== folder.dir) {
    const [a, b] = [folderLabel(recorded), folderLabel(folder)];
    const leadOf = start.leadRuns?.() ? start.run!.run : undefined;
    fail(`This team runs in ${a}, and this terminal uses ${b}.`, (x) => x.connection.folderOther(a, b, leadOf));
  }
  // A record from before `options.network` is read by no command but `resume` in a terminal, which writes it (ADR 0012, section 10).
  if (start.kind !== 'new' && start.run && start.run.options.network === undefined && (start.kind !== 'resume' || inside)) {
    const id = start.run.run;
    fail(`Team ${id} has no recorded proxies and certificates.`, (x) => x.connection.needsNetwork(id));
  }
}

/** What the terminal gives the team, for a new team and a `resume` outside a session; a proxy with a password is never kept. */
function takenNetwork(ports: TeamPorts, start: TeamStart, folder: RunProfile, inside: boolean): ReturnType<typeof terminalNetwork> | undefined {
  if (start.kind === 'new' && inside) {
    const network = insideNetwork(ports.env, folder);
    if (network.length) fail(`A new team started inside a session does not go on with ${network.join(', ')}.`, (x) => x.connection.networkInside(network));
  }
  if ((start.kind !== 'new' && start.kind !== 'resume') || inside) return undefined;
  const fromTerminal = terminalNetwork(ports.env, folder);
  const { secrets } = fromTerminal;
  if (secrets.length) fail(`This terminal has ${secrets.join(', ')} with a user or a password.`, (x) => x.connection.networkSecret(secrets));
  return fromTerminal;
}

/** Whether the user is asked about what the terminal exports: inside a session `resume` ignores it and asks nothing about it. */
function asksAboutExported(start: TeamStart, { names, holds, inside }: { names: string[]; holds: boolean; inside: boolean }): boolean {
  return names.length > 0 && !holds && !(start.kind === 'resume' && inside);
}

/** A run with no recorded folder takes this terminal's after a "yes". */
function confirmFolder(ports: TeamPorts, start: TeamStart, folder: RunProfile, what: string, exported: string[]): void {
  const t = textsFor(start.lang).connection;
  if (!ports.ask!(t.folderQuestion(start.run!.run, folderLabel(folder), what, exported), t.answerHint, t.yesAnswers)) fail('Stopped, as you answered no.', (x) => x.connection.folderDeclined);
}

/** The questions of a team's command, asked at most once, and the folder written in the record after a "yes". */
function askAccount(ports: TeamPorts, start: TeamStart, { folder, account, names, holds, inside }: { folder: RunProfile; account: FolderAccount; names: string[]; holds: boolean; inside: boolean }): TeamRun | undefined {
  const t = textsFor(start.lang).connection;
  const askExported = asksAboutExported(start, { names, holds, inside });
  const askFolder = start.run?.options.profile === undefined && start.kind === 'resume';
  if (start.dry && (askExported || askFolder)) throw new WouldAsk(askExported ? names : [], askFolder);
  if (askExported && !ports.ask) failExported('nobody', `This terminal exports ${names.join(', ')}.`, names, folder);

  const what = t.account(account.host, account.source);
  // One question when the terminal also exports something: the "yes" is the answer about both.
  if (askFolder) confirmFolder(ports, start, folder, what, askExported ? names : []);
  else if (askExported && !ports.ask!(t.exportedQuestion(folderLabel(folder), what, names), t.answerHint, t.yesAnswers)) {
    failExported('declined', 'Stopped, as you answered no.', names, folder);
  }
  if (askExported) acceptAccount(start.cwd, answerOf(folder, account, names), ports.env);
  if (!askFolder || !start.run) return start.run;
  return ports.runs.update(start.run.run, (latest) => {
    latest.options.profile = folder;
  }).run;
}

/**
 * A change of the network asks nothing, but says so, since the members would otherwise lose it unnoticed. It goes to the record in `network`:
 * the caller writes it after its last question (the project's files), so a "no" leaves the record as it was.
 */
function changedNetwork(ports: TeamPorts, run: TeamRun, now: Record<string, string>, lang: string): { run: TeamRun; network?: Record<string, string> } {
  const t = textsFor(lang).connection;
  const before = run.options.network;
  if (before !== undefined) {
    const part = (network: Record<string, string>, proxies: boolean): string => JSON.stringify(Object.entries(network).filter(([name]) => PROXY_ENV.includes(name) === proxies));
    for (const [kind, proxies] of [['proxy', true], ['certificates', false]] as const) {
      if (part(before, proxies) !== part(now, proxies)) ports.out.warn(`rein: ${t.networkChanged(kind, networkSummary(before, proxies, t), networkSummary(now, proxies, t))}`);
    }
  }
  if (JSON.stringify(before) === JSON.stringify(now)) return { run };
  return { run: { ...run, options: { ...run.options, network: now } }, network: now };
}

/**
 * Everything a team's command checks before a session starts or anything changes. Returns the folder and the run
 * (the same one, or with the folder recorded after a "yes"). Throws `LocalizedError` where rein must not go on.
 */
export function checkTeamAccount(ports: TeamPorts, start: TeamStart): { folder: RunProfile; account: FolderAccount; run?: TeamRun; /** The new network of a `resume`, in `run` but not yet in the record. */ network?: Record<string, string> } {
  const t = textsFor(start.lang).connection;
  const env = ports.env;
  const terminal = teamFolder(env);
  const inside = insideSession(env);
  refuseRecord(ports, start, { folder: terminal, inside });
  const folder = start.run?.options.profile ?? terminal;
  const account = checkFolder(folder, (dir) => ports.signedIn(dir));
  const { names, models } = start.kind === 'other' ? { names: [], models: [] } : exportedAccount(env, folder);
  if (models.length && !start.dry) ports.out.warn(`rein: ${t.modelsRemoved(models)}`);

  const holds = names.length > 0 && kept(start.cwd, env, folder, account, names);
  const fromTerminal = takenNetwork(ports, start, folder, inside);
  if (names.length && start.kind === 'new' && inside) failExported('inside', `A new team started inside a session does not go on with ${names.join(', ')}.`, names, folder);
  if (holds && !start.dry) ports.out.warn(`rein: ${t.accountKept(folderLabel(folder), t.account(account.host, account.source), names)}`);
  const run = askAccount(ports, start, { folder, account, names, holds, inside });
  if (start.kind !== 'resume' || !fromTerminal || !run || start.dry) return { folder, account, run, network: undefined };
  return { folder, account, network: undefined, ...changedNetwork(ports, run, fromTerminal.network, start.lang) };
}

/** The line `--print-cmd` shows when a command would ask or stop for the account; undefined when it would do neither. */
export function describeTeamAccount(ports: TeamPorts, start: Omit<TeamStart, 'dry'>): string | undefined {
  const texts = textsFor('en');
  try {
    checkTeamAccount(ports, { ...start, dry: true });
    return undefined;
  } catch (err) {
    if (err instanceof WouldAsk) return err.names.length ? texts.connection.willAskExported(err.names) : texts.connection.willAskFolder(start.run?.run ?? '');
    if (err instanceof LocalizedError) return texts.connection.willStop(err.localized(texts));
    throw err;
  }
}
