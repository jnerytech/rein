/**
 * What the person has outside a project that could come into its isolated sessions (ADR 0036, section 3), and what the project's list
 * says of each thing. What is shown holds no definition, value or secret, so that a screen and `rein setup facts` can show all of it;
 * the hashes stay inside, since one of a definition with a short secret could be guessed from.
 */
import { createHash } from 'node:crypto';
import { type Dirent, existsSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep, win32 } from 'node:path';
import { type BringKind, type BringList, type BroughtItem, guardDecision, isNamed, isSame, readBringList, type Thing, withItem, writeBringList } from './bring.js';
import { byCode } from './by-code.js';
import { claudeConfigDir, claudeGlobalConfigPath } from './claude-store.js';
import { RESERVED_SERVER } from './command.js';
import { contextFolder, lineCount } from './context.js';
import { HIDDEN, readRegular, safeRead } from './fs-util.js';
import { aboutLine, type BrokenWhy } from './guards.js';
import { checkoutRoot, reinConfigDir, repositoryRoot } from './locations.js';
import { ALL_COMPLEMENT, complementNames } from './personas.js';
import { ownThings } from './repo-only.js';

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

export interface Found extends Thing {
  /** Where the original is; '' where there is no one file. */
  from: string;
  /** What the thing says of itself, as one short line; '' when it says nothing. The person's words, or those of who wrote it. */
  about: string;
  /** A hook, or a plugin with one, that can stop or change an action. */
  isGuard: boolean;
  /** Why it would not work in an isolated session. */
  why?: BrokenWhy;
  /** What a server is: a program with the person's access, or an address the session talks to. */
  runs?: 'program' | 'address';
  /** The lines of a text, or how many connectors there are. */
  count?: number;
  /** `in` and `out` by the list. A guard with no answer, or one that came after it, comes in: `unanswered`, `new`. */
  decision: 'in' | 'out' | 'new' | 'unanswered';
  /** Who has it, once it is in. */
  for?: BroughtItem['for'];
  /** A copy was made of an original that is another one by now. */
  changed: boolean;
  /** It is in the list, and the original is not there any more. */
  gone: boolean;
}

export interface ToBring {
  answered: boolean;
  /** How many times the first-start screen was left with no answer. */
  asked: number;
  things: Found[];
  /**
   * The person's answer for this project: `picks`, of the kinds that go by name, come in for them alone, and every guard of `things`
   * that is not among them is left out. What was copied before stays. Each of these three gives false when the list cannot be kept.
   */
  answer: (picks: readonly Thing[]) => boolean;
  /** One thing in, by name, or once its copy is written. It decides nothing about the others. */
  add: (thing: Thing, who?: BroughtItem['for']) => boolean;
  /** One thing out. A guard is then left out, also with no answer for the rest. */
  remove: (thing: Thing) => boolean;
  /** The screen was left with no answer. */
  leave: () => boolean;
}

interface Original extends Pick<Found, 'kind' | 'name' | 'from' | 'about' | 'isGuard' | 'why' | 'runs' | 'count'> {
  hash: () => string;
}

const hashOf = (...parts: (string | Buffer)[]): string => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(String(Buffer.byteLength(part))).update('\0').update(part);
  return hash.digest('hex');
};

const MOST_OF_A_TEXT = 1024 * 1024;

/** A text of the person's, through a link of theirs too; undefined for what is not a regular file of a usual size. */
function textOf(file: string): string | undefined {
  try {
    const read = safeRead(file, MOST_OF_A_TEXT);
    if ('text' in read) return read.text;
    // Only then, since finding the real path takes longer than reading the file.
    const linked = read.unreadable === 'link' ? safeRead(realpathSync(file), MOST_OF_A_TEXT) : read;
    return 'text' in linked ? linked.text : undefined;
  } catch {
    return undefined;
  }
}

/** Far above the header of any skill. */
const MOST_OF_A_HEADER = 16 * 1024;

/** The `description` of a text's header, on one line or folded over the ones below it. */
function descriptionOf(text: string): string {
  const [first, ...lines] = text.slice(0, MOST_OF_A_HEADER).replace(/^\uFEFF/, '').split(/\r?\n/);
  const end = lines.indexOf('---');
  if (first !== '---' || end === -1) return '';
  const at = lines.findIndex((line, index) => index < end && line.startsWith('description:'));
  if (at === -1) return '';
  const own = lines[at]!.slice('description:'.length).trim();
  const below = lines.slice(at + 1, end);
  const next = below.findIndex((line) => /^\S/.test(line));
  const folded = below.slice(0, next === -1 ? undefined : next).map((line) => line.trim());
  const words = [/^[>|][+-]?$/.test(own) ? '' : own, ...folded].join(' ').trim();
  return aboutLine(/^(["']).*\1$/.test(words) ? words.slice(1, -1) : words);
}

function entriesOf(folder: string, recursive = false): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true, recursive });
  } catch {
    return [];
  }
}

/** The most files of a folder that tell whether it changed. */
const MOST_FILES = 2000;

/** A hash of the regular files of `folder`, by their names and what is in them. */
function folderHash(folder: string): string {
  const files = entriesOf(folder, true).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).toSorted(byCode).slice(0, MOST_FILES);
  const contentOf = (file: string): string | Buffer => {
    try {
      return readRegular(file);
    } catch {
      return 'cannot be read';
    }
  };
  return hashOf(...files.flatMap((file) => [relative(folder, file), contentOf(file)]));
}

const text = (kind: BringKind, name: string, file: string): Original[] => {
  const words = textOf(file);
  if (words === undefined || words.trim() === '') return [];
  return [{ kind, name, from: file, about: descriptionOf(words), isGuard: false, count: lineCount(words.trim()), hash: () => hashOf(words) }];
};

/** The skills in `folder`; one that is a plugin is named with the plugins. */
const skillsIn = (kind: BringKind, folder: string): Original[] =>
  entriesOf(folder).filter(({ name }) => !existsSync(join(folder, name, '.claude-plugin', 'plugin.json'))).flatMap(({ name }) =>
    text(kind, name, join(folder, name, 'SKILL.md')).map((skill) => ({ ...skill, from: join(folder, name), hash: () => folderHash(realpathSync(join(folder, name))) })));

/** The Markdown files below `folder`, each by its path there without the ending. */
const textsIn = (kind: BringKind, folder: string, named = (path: string): string => path.slice(0, -'.md'.length)): Original[] =>
  entriesOf(folder, true).filter(({ name }) => name.endsWith('.md')).flatMap((entry) => {
    const file = join(entry.parentPath, entry.name);
    return text(kind, named(relative(folder, file).replaceAll(sep, '/')), file);
  });

function globalConfig(env: NodeJS.ProcessEnv): Json {
  try {
    const value: unknown = JSON.parse(readRegular(claudeGlobalConfigPath(env)).toString('utf8'));
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * The person's own MCP servers by name, each with its definition: those of every project, and those they added for this one, which
 * stand over the others. A definition may hold a key, so none is shown.
 */
export function ownServers(cwd: string, env: NodeJS.ProcessEnv, config: Json = globalConfig(env)): Map<string, unknown> {
  const projects = isRecord(config.projects) ? config.projects : {};
  const checkout = checkoutRoot(cwd);
  // Claude Code writes a path of Windows with `/` there.
  const folders = [repositoryRoot(cwd) ?? checkout, checkout, cwd].flatMap((folder) => [folder, folder.replaceAll(win32.sep, '/')]);
  const places = [config, ...folders.map((folder) => projects[folder])].filter(isRecord);
  const servers = places.flatMap(({ mcpServers }) => (isRecord(mcpServers) ? Object.entries(mcpServers) : []));
  return new Map(servers.filter(([name]) => !RESERVED_SERVER.test(name)));
}

function serversFound(cwd: string, env: NodeJS.ProcessEnv, config: Json): Original[] {
  return [...ownServers(cwd, env, config)].filter(([, definition]) => isRecord(definition)).map(([name, definition]): Original => {
    const { command, url } = definition as Json;
    const isProgram = typeof command === 'string' || url === undefined;
    // One path, spaces and all, and no line of a shell as a hook's is.
    const why = typeof command === 'string' && isAbsolute(command) && !existsSync(command) ? 'program' : undefined;
    return { kind: 'server', name, from: claudeGlobalConfigPath(env), about: '', isGuard: false, runs: isProgram ? 'program' : 'address', why, hash: () => hashOf(JSON.stringify(definition)) };
  });
}

/** The connectors of the claude.ai account come all or none: one item, with how many Claude Code has connected to. */
function connectors(config: Json): Original[] {
  const list = config.claudeAiMcpEverConnected;
  if (!Array.isArray(list) || list.length === 0) return [];
  return [{ kind: 'connectors', name: 'claude.ai', from: '', about: '', isGuard: false, count: list.length, hash: () => hashOf('connectors') }];
}

/** What the person wrote in rein for every project: one file for all personas and one for each of rein's own. */
const instructions = (env: NodeJS.ProcessEnv): Original[] =>
  [ALL_COMPLEMENT, ...complementNames()].flatMap((name) => text('instructions', `${name}.md`, join(contextFolder(reinConfigDir(env)), `${name}.md`)));

function originals(cwd: string, env: NodeJS.ProcessEnv): Original[] {
  const claudeDir = claudeConfigDir(env);
  const config = globalConfig(env);
  const synced = join(claudeDir, 'skills', 'synced');
  const all = [
    ...ownThings(cwd, env).map(({ hash, ...thing }): Original => ({ ...thing, hash: () => hash })),
    ...serversFound(cwd, env, config),
    ...instructions(env),
    ...skillsIn('skill', join(claudeDir, 'skills')),
    ...textsIn('agent', join(claudeDir, 'agents')),
    ...textsIn('command', join(claudeDir, 'commands')),
    ...text('claude-md', 'CLAUDE.md', join(claudeDir, 'CLAUDE.md')),
    ...textsIn('claude-md', join(claudeDir, 'rules'), (path) => `rules/${path}`),
    ...entriesOf(synced).flatMap(({ name }) => skillsIn('account-skill', join(synced, name))),
    ...connectors(config),
  ];
  // A name with a line break or an invisible character is not one a person types or can tell from another.
  const shown = all.filter(({ name }) => !HIDDEN.test(name));
  return shown.filter((one, index) => shown.findIndex((other) => isSame(one, other)) === index);
}

function asFound({ hash, ...shown }: Original, list: BringList): Found {
  const item = list.items.find((one) => isSame(one, shown));
  const listed = item ? 'in' : 'out';
  return {
    ...shown,
    decision: shown.isGuard ? guardDecision(list, { kind: shown.kind, name: shown.name, hash: hash() }) : listed,
    for: item?.for,
    changed: item !== undefined && !isNamed(item.kind) && item.hash !== hash(),
    gone: false,
  };
}

const goneFrom = (list: BringList, there: readonly Original[]): Found[] =>
  list.items.filter((item) => !there.some((one) => isSame(one, item))).map(({ kind, name, from, for: who }) => ({ kind, name, from, about: '', isGuard: false, decision: 'in', for: who, changed: false, gone: true }));

/**
 * All of it for a session in `cwd`. Throws as an isolated start does: for a settings file that is not JSON, and in a folder whose
 * `.claude/` is the person's own.
 */
export function foundFor(cwd: string, env: NodeJS.ProcessEnv): ToBring {
  const there = originals(cwd, env);
  const list = readBringList(cwd, env);
  const itemOf = (thing: Thing, who: BroughtItem['for']): BroughtItem => {
    const one = there.find((other) => isSame(other, thing));
    if (!one) throw new Error(`there is no ${thing.kind} ${thing.name} to bring`);
    return { kind: one.kind, name: one.name, from: one.from, for: who, at: new Date().toISOString(), hash: one.hash() };
  };
  const leftOut = (guard: Original): BringList['left'][number] => ({ kind: guard.kind, name: guard.name, hash: guard.hash() });
  // Read again before each change, since a screen may have been open for long.
  const change = (changed: (now: BringList) => BringList): boolean => writeBringList(cwd, env, changed(readBringList(cwd, env)));
  return {
    answered: list.answered,
    asked: list.asked,
    things: [...there.map((one) => asFound(one, list)), ...goneFrom(list, there)],
    answer: (picks) => {
      if (!picks.every(({ kind }) => isNamed(kind))) throw new Error('a text comes in by its copy');
      const left = there.filter((one) => one.isGuard && !picks.some((pick) => isSame(pick, one))).map(leftOut);
      return change((now) => picks.reduce<BringList>((all, pick) => withItem(all, itemOf(pick, 'me')), { ...now, answered: true, items: now.items.filter(({ kind }) => !isNamed(kind)), left }));
    },
    add: (thing, who = 'me') => change((now) => withItem(now, itemOf(thing, who))),
    remove: (thing) => change((now) => {
      const guard = there.find((one) => one.isGuard && isSame(one, thing));
      return { ...now, items: now.items.filter((one) => !isSame(one, thing)), left: [...now.left.filter((one) => !isSame(one, thing)), ...(guard ? [leftOut(guard)] : [])] };
    }),
    leave: () => change((now) => ({ ...now, asked: now.asked + 1 })),
  };
}
