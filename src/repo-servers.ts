/**
 * The MCP servers of the repository under `--repo-only` (ADR 0028, section 4). Claude Code is told to read none
 * (`--strict-mcp-config`), and rein passes those whose whole definition the user said yes to. The answer is asked for by the
 * folder a team or a session starts in, checked by each session's own, and kept in rein's state folder, outside the repository.
 */
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { MCP_PRIVATE_PREFIX, RESERVED_SERVER } from './command.js';
import { isAccountVar, NETWORK_ENV, PROVIDER_ENV } from './connection.js';
import { isUnder } from './file-place.js';
import { readRegular, writeFileAtomic } from './fs-util.js';
import { checkoutRoot, physical, reinStateDir, repositoryRoot } from './locations.js';
import type { MenuTexts } from './menu-texts.js';
import { lookupProject } from './project.js';
import type { Ask } from './project-connection.js';
import { printErr, printErrWhole } from './terminal.js';

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

export interface RepoServer {
  name: string;
  /** As `.mcp.json` has it: the very value that is hashed, shown and passed. */
  definition: unknown;
}

/** Whether a session starts a server, and why it does not. */
export type ServerState = 'pass' | 'unanswered' | 'refused' | 'account' | 'tooLong' | 'reserved';

export interface JudgedServer extends RepoServer {
  state: ServerState;
}

/** `folder` and the folders above it. */
function upFrom(folder: string): string[] {
  const above = dirname(folder);
  return above === folder ? [folder] : [folder, ...upFrom(above)];
}

/** Far above any `.mcp.json` a person writes. */
const MOST_OF_A_SERVER_FILE = 1024 * 1024;

/** The servers of one `.mcp.json`; none when there is none, or one that Claude Code would not take either. */
function serversIn(folder: string): [string, unknown][] {
  try {
    // The repository may commit a link to a pipe or a device, which a plain read would wait on for ever.
    const text = readRegular(join(folder, '.mcp.json'), MOST_OF_A_SERVER_FILE).toString('utf8').replace(/^\uFEFF/, '');
    const { mcpServers } = JSON.parse(text) as { mcpServers?: unknown };
    return isRecord(mcpServers) ? Object.entries(mcpServers) : [];
  } catch {
    return [];
  }
}

/** The servers of the `.mcp.json` of `cwd` and of the folders above it up to `checkout`, each file read once; the nearest name wins. */
export function readRepositoryServers(cwd: string, checkout: string): RepoServer[] {
  const found = new Map<string, unknown>();
  for (const folder of upFrom(cwd).filter((one) => isUnder(checkout, one))) {
    for (const [name, definition] of serversIn(folder)) if (!found.has(name)) found.set(name, definition);
  }
  return [...found].map(([name, definition]) => ({ name, definition }));
}

/** What a yes is for: this name with exactly this definition. */
const answerOf = ({ name, definition }: RepoServer): string => `${createHash('sha256').update(JSON.stringify(definition) ?? '').digest('hex')} ${name}`;

/**
 * Text the repository wrote, as a terminal shows it: whatever is invisible or could redraw a line is written as `\uXXXX`, the
 * spaces but the plain one among them. `JSON.stringify` puts no line break inside a string, so one is its own.
 */
export const spelledOut = (text: string): string =>
  text.replaceAll(/[\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/gu, (found) => (found === ' ' || found === '\n' ? found : codes(found)));

/** A character as the `\uXXXX` of each of its UTF-16 units. */
const codes = (char: string): string => char.split('').map((unit) => String.raw`\u${unit.codePointAt(0)!.toString(16).padStart(4, '0')}`).join('');

/** Text of the repository's inside a line of rein's: spelled out, its line breaks too, so it cannot write a line of its own. */
const inLine = (text: string): string => spelledOut(text).replaceAll('\n', codes('\n'));

/** A repository writes these names, so a line cannot grow without end: the first few, each cut, and the rest as a number. */
const MOST_NAMED = 10;
const LONGEST_NAME = 60;

const cut = (name: string): string => ([...name].length > LONGEST_NAME ? `${[...name].slice(0, LONGEST_NAME).join('')}…` : name);

/**
 * A server's name as it stands between rein's quotes: a quote of its own is escaped, so it cannot close them, and a
 * backslash of its own too, or it would undo that.
 */
const escapedName = (name: string): string => inLine(name.replaceAll(/[\\"]/g, String.raw`\$&`));

/** `names` for a line of rein's, with `unsure` more that are not to be named; undefined when there is neither. */
export function namedSome(t: MenuTexts, names: readonly string[], unsure = 0, show = (name: string): string => cut(inLine(name))): string | undefined {
  const shown = names.slice(0, MOST_NAMED).map(show);
  const rest = names.length - shown.length + unsure;
  const all = [...shown, ...(rest > 0 ? [t.repoOnly.unnamed(rest)] : [])];
  return all.length > 0 ? all.join(', ') : undefined;
}

/** `namedSome` of servers of a repository: each name between quotes, as the question has it. */
export const namedServers = (t: MenuTexts, names: readonly string[]): string | undefined => namedSome(t, names, 0, (name) => `"${cut(escapedName(name))}"`);

/** A definition as the question shows it, whole. */
export const shownDefinition = (definition: unknown): string => spelledOut(JSON.stringify(definition, null, 2) ?? '');

/** The most a question shows of one server: past it nobody reads, so the server is left out unasked. */
const MOST_ROWS = 100;
const MOST_BYTES = 8192;
/** What stands before each line of a definition. */
const INDENT = 2;

/** The rows `text` takes on a terminal `width` wide. A character outside ASCII is counted as two, which it may take. */
export function rowsOf(text: string, width: number): number {
  const columns = (line: string): number => INDENT + [...line].reduce((sum, char) => sum + (char.codePointAt(0)! < 127 ? 1 : 2), 0);
  return text.split('\n').reduce((sum, line) => sum + Math.ceil(columns(line) / Math.max(width, 20)), 0);
}

const tooLong = (server: RepoServer, width: number): boolean => {
  const shown = `${spelledOut(server.name)}\n${shownDefinition(server.definition)}`;
  return Buffer.byteLength(shown) > MOST_BYTES || rowsOf(shown, width) > MOST_ROWS;
};

/** The variables a definition reads with `${NAME}`. Windows takes a name in any case, so they are all upper case here. */
const variablesOf = (text: string): string[] => [...new Set(Array.from(text.matchAll(/\$\{\s*([A-Za-z_]\w*)/g), (match) => match[1]!.toUpperCase()))];

export interface ServerRules {
  /** The names a settings file refuses (`disabledMcpjsonServers`). */
  refused: ReadonlySet<string>;
  /** The proxy and certificate variables that hold a secret, in upper case. */
  secretNetwork: ReadonlySet<string>;
  /** The answers kept for this project. */
  answers: ReadonlySet<string>;
  /** The terminal's width, by which a definition is too long. */
  width: number;
}

const NETWORK_NAMES = new Set(NETWORK_ENV.map((name) => name.toUpperCase()));

/** A name as Claude Code writes it in the name of a server's tools: what rein's permission rules and a refusal are about. */
const written = (name: string): string => name.replaceAll(/[^A-Za-z0-9_-]/g, '_');

function stateOf(server: RepoServer, rules: ServerRules): ServerState {
  if (RESERVED_SERVER.test(written(server.name).toLowerCase())) return 'reserved';
  // As Claude Code 2.1.358 compares `disabledMcpjsonServers`: by the written name, capitals apart.
  if ([...rules.refused].some((name) => written(name) === written(server.name))) return 'refused';
  const ofTheAccount = (name: string): boolean => isAccountVar(name) || PROVIDER_ENV.test(name) || (NETWORK_NAMES.has(name) && rules.secretNetwork.has(name));
  if (variablesOf(JSON.stringify(server.definition) ?? '').some(ofTheAccount)) return 'account';
  if (rules.answers.has(answerOf(server))) return 'pass';
  return tooLong(server, rules.width) ? 'tooLong' : 'unanswered';
}

export const judgeServers = (servers: readonly RepoServer[], rules: ServerRules): JudgedServer[] => servers.map((server) => ({ ...server, state: stateOf(server, rules) }));

interface Answers {
  version: 1;
  /** The project's folder, so that a key that was linked to another one carries no answer to it. */
  project: string;
  yes: { name: string; hash: string }[];
}

/** Where the answers for the project of `cwd` are kept, with that project's folder. */
function store(cwd: string, env: NodeJS.ProcessEnv): { file: string; project: string } {
  const { key, root } = lookupProject(cwd, env);
  return { file: join(reinStateDir(env), 'mcp-servers', key, 'answers.json'), project: physical(root) };
}

/** Whether no part of `file`, as written or with links followed, is inside the repository: it could bring an answer with it. */
function outOfTheRepository(cwd: string, file: string): boolean {
  const checkouts = [checkoutRoot(cwd), repositoryRoot(cwd) ?? checkoutRoot(cwd)];
  return checkouts.every((checkout) => [resolve(file), physical(file)].every((path) => !isUnder(checkout, path) && !isUnder(physical(checkout), path)));
}

/** Whether only the user could have written and can read `file`. Windows has no such bits: there the place alone is checked. */
function onlyTheirs(file: string): boolean {
  const own = lstatSync(file);
  if (!own.isFile()) return false;
  if (process.platform === 'win32') return true;
  const folder = statSync(dirname(file));
  const user = process.getuid!();
  return own.uid === user && folder.uid === user && (own.mode & 0o077) === 0 && (folder.mode & 0o022) === 0;
}

/** The yeses kept for the project of `cwd`; none from a file that is missing, not rein's, or one somebody else could have written. */
function readAnswers(cwd: string, env: NodeJS.ProcessEnv): Answers['yes'] {
  const { file, project } = store(cwd, env);
  try {
    if (!outOfTheRepository(cwd, file) || !onlyTheirs(file)) return [];
    const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<Answers>;
    if (data.version !== 1 || data.project !== project || !Array.isArray(data.yes)) return [];
    return data.yes.filter((one) => typeof one?.name === 'string' && typeof one.hash === 'string');
  } catch {
    return [];
  }
}

export const keptAnswers = (cwd: string, env: NodeJS.ProcessEnv): Set<string> => new Set(readAnswers(cwd, env).map((one) => `${one.hash} ${one.name}`));

function keepYes(cwd: string, env: NodeJS.ProcessEnv, server: RepoServer): void {
  const { file, project } = store(cwd, env);
  const hash = answerOf(server).slice(0, 64);
  const before = readAnswers(cwd, env).filter((one) => one.name !== server.name || one.hash !== hash);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileAtomic(file, `${JSON.stringify({ version: 1, project, yes: [...before, { name: server.name, hash }] } satisfies Answers, null, 2)}\n`, 0o600);
}

/** A name of a key, or of a header, whose value is likely a credential. */
const SECRET_KEY = /KEY|TOKEN|SECRET|PASSWORD|AUTHORIZATION|COOKIE|CREDENTIAL/i;
const URL_WITH_SECRET = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#\s]*@|[^?#\s]*\?)/i;

/** Where a definition holds what looks like a secret written out, such as `env.API_KEY`. */
function secretsIn(value: unknown, path: string[] = []): string[] {
  const key = path.at(-1) ?? '';
  if (typeof value === 'string') {
    const written = value !== '' && !value.includes('${');
    return written && (SECRET_KEY.test(key) || URL_WITH_SECRET.test(value)) ? [path.join('.')] : [];
  }
  // A list's entries are keyed by their place.
  const entries: [string, unknown][] = Array.isArray(value) || isRecord(value) ? Object.entries(value) : [];
  return entries.flatMap(([name, one]) => secretsIn(one, [...path, name]));
}

/** What rein says of one definition before it asks: what a yes lets happen, and what it does not cover. */
function warnings({ definition }: RepoServer, t: MenuTexts): string[] {
  const of = isRecord(definition) ? definition : {};
  const sent = variablesOf(JSON.stringify([of.url, of.headers]) ?? '');
  const secrets = secretsIn(definition);
  return [
    ...(of.command !== undefined || of.headersHelper !== undefined ? [t.repoOnly.serverRuns] : []),
    ...(of.url !== undefined && sent.length > 0 ? [t.repoOnly.serverSends(namedSome(t, sent)!)] : []),
    ...(secrets.length > 0 ? [t.repoOnly.serverSecrets(namedSome(t, secrets)!)] : []),
    t.repoOnly.serverNotCovered,
  ];
}

export interface AskAbout {
  env: NodeJS.ProcessEnv;
  ask: Ask;
  texts: MenuTexts;
  width: number;
  /** Throws away what was typed before a question, so it cannot answer it. */
  drop?: () => Promise<void>;
}

/** The most questions of one start: a repository writes the file, and past this nobody reads them. */
const MOST_ASKED = 20;

/** Asks about each server of `cwd` that has no answer, one at a time, and keeps a yes. Enter alone is a no, which is not kept. */
export async function askServers(cwd: string, servers: readonly JudgedServer[], about: AskAbout): Promise<void> {
  const { env, ask, texts, width } = about;
  const say = (line: string): void => printErr(`rein: ${line}`);
  const pending = servers.filter((server) => server.state === 'unanswered');
  if (pending.length === 0) return;
  // A yes kept inside the repository would not be believed, so it is not asked for.
  if (!outOfTheRepository(cwd, store(cwd, env).file)) {
    say(texts.repoOnly.serversNoStore);
    return;
  }
  if (pending.length > MOST_ASKED) say(texts.repoOnly.serversMore(MOST_ASKED, pending.length - MOST_ASKED));
  for (const server of pending.slice(0, MOST_ASKED)) {
    // Whole above its definition, and cut in the question below it, which the definition would scroll away from.
    const name = escapedName(server.name);
    const shown = shownDefinition(server.definition);
    const rows = rowsOf(shown, width);
    say(texts.repoOnly.serverHead(name, rows));
    // As it is, not fitted to the width: it is the very text that would be passed.
    for (const line of shown.split('\n')) printErrWhole(`  ${line}`);
    for (const line of warnings(server, texts)) say(line);
    await about.drop?.();
    if (ask(texts.repoOnly.serverQuestion(cut(name), rows), texts.connection.answerHint, texts.connection.yesAnswers)) keepYes(cwd, env, server);
  }
}

/** rein's `--mcp-config` with the repository's approved servers beside it, marked to go in a file: a definition may hold a key. */
export function withRepositoryServers(mcpConfig: string | undefined, servers: readonly JudgedServer[]): string | undefined {
  const passed = servers.filter((server) => server.state === 'pass').map((server): [string, unknown] => [server.name, server.definition]);
  if (passed.length === 0) return mcpConfig;
  const own = mcpConfig === undefined ? [] : Object.entries((JSON.parse(mcpConfig) as { mcpServers: Json }).mcpServers);
  return MCP_PRIVATE_PREFIX + JSON.stringify({ mcpServers: Object.fromEntries([...passed, ...own]) });
}
