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
import { errorOf } from '../say.js';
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
import { attention } from '../message.js';
import { acceptAccount, acceptedAccounts } from '../project-answers.js';
import type { AccountMark, RunProfile } from '../shared/run-record.js';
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
 * The Claude Code folder of a record. rein writes it in every record, with the team's proxies and certificates: one
 * without them was changed or is another rein's, and no account or network is guessed for it.
 */
function recordedFolder(run: TeamRun): RunProfile {
  const { profile, network } = run.options;
  if (profile === undefined || network === undefined) fail(`The record of team ${run.run} has no Claude Code folder or no proxies and certificates.`, (t) => t.connection.recordNoAccount(run.run));
  return profile;
}

/**
 * The environment of a session's own process in tmux: its account is the folder the run records, never what the tmux
 * server holds (ADR 0012, section 10). Stops when the record has no folder or network, or the folder cannot be the
 * team's.
 */
export function sessionEnv(run: TeamRun, env: NodeJS.ProcessEnv, session: { gateway?: string }): { folder: RunProfile; env: NodeJS.ProcessEnv } {
  const folder = recordedFolder(run);
  const own = folderEnv(env, folder);
  // `default` is `~/.claude` of whoever runs this: the path the record has must be the one this process sees.
  const seen = teamFolder(own);
  if (folder.name === 'default' && seen.dir !== folder.dir) {
    throw new LocalizedError(`The ~/.claude of this process is not the recorded folder ${folder.dir}.`, (t) => t.connection.sessionHome(folder.dir, seen.dir));
  }
  // Read again here: the folder can change between the command and the start. `claude auth status` is not asked again.
  const { mark } = checkFolder(folder, undefined);
  // A session with a profile takes nothing of the folder's account.
  const change = session.gateway === undefined ? changeSince(folder, mark) : 'none';
  if (change === 'other') failOtherAccount(mark, folder);
  if (change === 'moved') {
    const label = folderLabel(folder);
    fail(`The gateway of ${label} moved to ${mark.origin}.`, (x) => x.connection.memberGatewayMoved(label, folder.origin!, mark.origin));
  }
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

/** The folder has no account yet: signing in to Claude Code is all that is missing. */
export class NoAccountError extends LocalizedError {}

/** What a folder gives a team: its gateway's host (empty without one), where the credential comes from, and what is kept of both. */
export interface FolderAccount {
  host: string;
  source: AccountSource;
  mark: AccountMark;
}

/** `scheme://host:port` of an address: never its user, password, path or query. `?` for one that is no address. */
function addressOrigin(address: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return '?';
  }
  return `${url.protocol}//${url.hostname}:${url.port || (url.protocol === 'http:' ? '80' : '443')}`;
}

/** What the folder sets as the address of its cloud providers, in the order of the names; a Foundry resource by its name, and only by a name. */
function providerAddresses(env: Record<string, string>): string {
  return Object.keys(env)
    .filter((name) => /^ANTHROPIC_\w+_(BASE_URL|RESOURCE)$/.test(name) && filled(env[name]))
    .toSorted(byCode)
    .map((name) => (name.endsWith('_RESOURCE') && /^[\w-]+$/.test(env[name]!) ? env[name]! : addressOrigin(env[name]!)))
    .join(', ');
}

const filled = (value: string | undefined): boolean => value !== undefined && value !== '';

/** Whether an `ANTHROPIC_CUSTOM_HEADERS` value sets the header that carries a key. */
function headerKey(value: string): boolean {
  return value === NOT_TEXT || /^(?:(?![\n\r\u2028\u2029])\s)*(authorization|x-api-key)\s*:/im.test(value);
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
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    // Claude Code makes its own folder the first time it opens, by its plain name: given in `CLAUDE_CONFIG_DIR`, it keeps
    // the answers elsewhere. One that was named may be a typing mistake.
    if (folder.name === 'default') throw errorOf(NoAccountError, (t) => t.connection.folderNoAccount(dir, false));
    throw errorOf(LocalizedError, (t) => t.connection.folderMissing(dir));
  }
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
    return { host, source: 'apiKeyHelper', mark: { kind: 'gateway', origin: addressOrigin(gateway) } };
  }
  const switches = PROVIDER_SWITCHES.filter((name) => switchedOn(settings, name));
  if (switches.length) return { host, source: 'provider', mark: { kind: switches.join(', '), origin: providerAddresses(env) } };
  if (helper) return { host, source: 'apiKeyHelper', mark: { kind: 'apiKeyHelper', origin: '' } };
  // The sign-in and its token are one kind: a change between them goes on.
  const mark = { kind: 'claude.ai', origin: '' };
  if (filled(env.CLAUDE_CODE_OAUTH_TOKEN)) return { host, source: 'oauth-token', mark };
  if (signedIn?.(dir) === false) throw errorOf(NoAccountError, (t) => t.connection.folderNoAccount(dir, folder.name !== 'default'));
  return { host, source: 'claude.ai', mark };
}

/** The folder's account that a `resume` is to keep; `unasked` when the record had none and nobody could be asked. */
export interface Accepted {
  mark: AccountMark;
  unasked: boolean;
}

/** Whether some session of the team takes its account from the folder: one with a profile takes it from the profile. */
const usesFolder = (run: TeamRun): boolean => [run.lead, ...run.members.filter((m) => !m.removedAt)].some((s) => s.gateway === undefined);

/**
 * How the folder's account differs from the one the team keeps: `moved` is a gateway at another address, which may be the
 * same one; `other` is another account, or a gateway that lost its encryption.
 */
function changeSince({ kind, origin = '' }: RunProfile, now: AccountMark): 'none' | 'unrecorded' | 'moved' | 'other' {
  if (kind === undefined) return 'unrecorded';
  if (kind === now.kind && origin === now.origin) return 'none';
  const moved = kind === 'gateway' && now.kind === 'gateway' && !(origin.startsWith('https:') && now.origin.startsWith('http:'));
  return moved ? 'moved' : 'other';
}

/** Stops unless the team's account is the folder's still (ADR 0012, decision 13). */
function failOtherAccount(now: AccountMark, folder: RunProfile): never {
  const label = folderLabel(folder);
  return fail(`The account of ${label} is not the one the team started in.`, (x) => x.connection.accountOther(label, x.connection.accountOf(folder.kind!, folder.origin ?? ''), x.connection.accountOf(now.kind, now.origin)));
}

/**
 * The account check of a command. Only `resume` asks: whether a gateway that moved is the same one, and, once, about a
 * record from before rein kept the account. Returns what `resume` writes, after its last question.
 */
function checkAccountKept(ports: TeamPorts, start: TeamStart, folder: RunProfile, mark: AccountMark): Accepted | undefined {
  const { run } = start;
  if (!run || !usesFolder(run)) return undefined;
  const change = changeSince(folder, mark);
  if (change === 'none') return undefined;
  if (change === 'other') failOtherAccount(mark, folder);
  const label = folderLabel(folder);
  const { origin = '' } = folder;
  if (start.kind !== 'resume') {
    // A record without the account is left to the next resume, which says what it finds.
    if (change === 'unrecorded') return undefined;
    fail(`The gateway of ${label} moved to ${mark.origin}.`, (x) => x.connection.gatewayMoved(label, origin, mark.origin));
  }
  const t = textsFor(start.lang).connection;
  const question = change === 'moved' ? t.movedQuestion(label, origin, mark.origin) : t.unrecordedQuestion(run.run, label, t.accountOf(mark.kind, mark.origin));
  if (start.dry) throw new WouldAskAccount(question);
  if (!ports.ask || insideSession(ports.env)) {
    if (change === 'moved') fail(`The gateway of ${label} moved to ${mark.origin}.`, (x) => x.connection.gatewayMoved(label, origin, mark.origin));
    // Nobody to ask: the resume goes on as before this check, keeps what it finds and says so when it writes.
    return { mark, unasked: true };
  } else if (!ports.ask(question, t.answerHint, t.yesAnswers)) {
    if (change === 'moved') fail('Stopped, as you answered no.', (x) => x.connection.movedDeclined(label, origin));
    fail('Stopped, as you answered no.', (x) => x.connection.unrecordedDeclined);
  }
  return { mark, unasked: false };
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
  constructor(readonly names: string[]) {
    super('rein would ask');
  }
}

/** Thrown in a dry run where the check would ask about the folder's account. */
class WouldAskAccount extends Error {
  constructor(readonly question: string) {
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

/** Refuses a record this command cannot go on with from this terminal, whose Claude Code folder is `terminal`. */
function refuseRecord(start: TeamStart, terminal: RunProfile): void {
  if (start.kind === 'new' || !start.run) return;
  const recorded = recordedFolder(start.run);
  if (recorded.dir === terminal.dir) return;
  const [a, b] = [folderLabel(recorded), folderLabel(terminal)];
  const leadOf = start.leadRuns?.() ? start.run.run : undefined;
  fail(`This team runs in ${a}, and this terminal uses ${b}.`, (x) => x.connection.folderOther(a, b, leadOf));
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

/** The question about what the terminal exports, asked at most once, and the "yes" kept for the project. */
function askAccount(ports: TeamPorts, start: TeamStart, { folder, account, names, holds, inside }: { folder: RunProfile; account: FolderAccount; names: string[]; holds: boolean; inside: boolean }): void {
  if (!asksAboutExported(start, { names, holds, inside })) return;
  if (start.dry) throw new WouldAsk(names);
  if (!ports.ask) failExported('nobody', `This terminal exports ${names.join(', ')}.`, names, folder);
  const t = textsFor(start.lang).connection;
  if (!ports.ask(t.exportedQuestion(folderLabel(folder), t.account(account.host, account.source), names), t.answerHint, t.yesAnswers)) {
    failExported('declined', 'Stopped, as you answered no.', names, folder);
  }
  acceptAccount(start.cwd, answerOf(folder, account, names), ports.env);
}

/**
 * A change of the network asks nothing, but says so, since the members would otherwise lose it unnoticed. It goes to the record in `network`:
 * the caller writes it after its last question (the project's files), so a "no" leaves the record as it was.
 */
function changedNetwork(ports: TeamPorts, run: TeamRun, now: Record<string, string>, lang: string): { run: TeamRun; network?: Record<string, string> } {
  const t = textsFor(lang).connection;
  // `refuseRecord` stopped a record without one.
  const before = run.options.network!;
  const part = (network: Record<string, string>, proxies: boolean): string => JSON.stringify(Object.entries(network).filter(([name]) => PROXY_ENV.includes(name) === proxies));
  for (const [kind, proxies] of [['proxy', true], ['certificates', false]] as const) {
    if (part(before, proxies) !== part(now, proxies)) ports.out.show(attention(t.networkChanged(kind, networkSummary(before, proxies, t), networkSummary(now, proxies, t))));
  }
  if (JSON.stringify(before) === JSON.stringify(now)) return { run };
  return { run: { ...run, options: { ...run.options, network: now } }, network: now };
}

/**
 * Everything a team's command checks before a session starts or anything changes. Returns the folder and the run
 * (the same one, or with the new network of a `resume`). Throws `LocalizedError` where rein must not go on.
 */
export function checkTeamAccount(ports: TeamPorts, start: TeamStart): {
  folder: RunProfile;
  account: FolderAccount;
  run?: TeamRun;
  /** The new network of a `resume`, in `run` but not yet in the record. */
  network?: Record<string, string>;
  /** The account a `resume` accepted, not yet in the record either. */
  accepted?: Accepted;
} {
  // First: without it nothing is made, and no account is asked for.
  ports.requireClaude();
  const t = textsFor(start.lang).connection;
  const env = ports.env;
  const terminal = teamFolder(env);
  const inside = insideSession(env);
  refuseRecord(start, terminal);
  const folder = start.run?.options.profile ?? terminal;
  const account = checkFolder(folder, (dir) => ports.signedIn(dir));
  const { names, models } = start.kind === 'other' ? { names: [], models: [] } : exportedAccount(env, folder);
  if (models.length && !start.dry) ports.out.show(attention(t.modelsRemoved(models)));

  const holds = names.length > 0 && kept(start.cwd, env, folder, account, names);
  const fromTerminal = takenNetwork(ports, start, folder, inside);
  if (names.length && start.kind === 'new' && inside) failExported('inside', `A new team started inside a session does not go on with ${names.join(', ')}.`, names, folder);
  if (holds && !start.dry) ports.out.show(attention(t.accountKept(folderLabel(folder), t.account(account.host, account.source), names)));
  // Before the exported account, whose "yes" is kept at once: a "no" here must leave nothing written.
  const accepted = checkAccountKept(ports, start, folder, account.mark);
  askAccount(ports, start, { folder, account, names, holds, inside });
  const { run } = start;
  if (start.kind !== 'resume' || !fromTerminal || !run || start.dry) return { folder, account, run, network: undefined, accepted };
  return { folder, account, network: undefined, accepted, ...changedNetwork(ports, run, fromTerminal.network, start.lang) };
}

/** The line `--print-cmd` shows when a command would ask or stop for the account; undefined when it would do neither. */
export function describeTeamAccount(ports: TeamPorts, start: Omit<TeamStart, 'dry'>): string | undefined {
  const texts = textsFor('en');
  try {
    checkTeamAccount(ports, { ...start, dry: true });
    return undefined;
  } catch (err) {
    if (err instanceof WouldAsk) return texts.connection.willAskExported(err.names);
    if (err instanceof WouldAskAccount) return texts.connection.willAskAccount(err.question);
    if (err instanceof LocalizedError) return texts.connection.willStop(err.localized(texts));
    throw err;
  }
}
