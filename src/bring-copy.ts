/**
 * Copies of the person's own texts into a project (ADR 0036, section 3), for them alone or in the repository, where everyone sees
 * them. A draft says what would be written and writes nothing. It holds what it read, so what the person saw is what is written. In the
 * repository a key, or a value of the project's `.env`, refuses the copy; no check finds every secret, so the person is shown the main
 * text and the list of the other files first.
 */
import { randomUUID } from 'node:crypto';
import { type Dirent, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { bringDir, type BringKind, type BroughtItem, isNamed, isSame, readBringList, type Thing, writeBringList } from './bring.js';
import { foundFor } from './bring-found.js';
import { byCode } from './by-code.js';
import { contextFolder, readContextFile } from './context.js';
import { envSecretValues } from './egress-secrets.js';
import { isBelow } from './file-place.js';
import { readRegular, SECRET_NAME, writeFileAtomic, writeNewFile } from './fs-util.js';
import { checkoutRoot, runGit } from './locations.js';
import { gitWouldSee, ignoreRule, inWorkTree } from './storage.js';
import { personalLines, thisMachine } from './memory/checks.js';
import { keyLine } from './notes.js';
import { onlyTheirs, outOfTheRepository } from './own-file.js';
import { ownServers } from './own-servers.js';
import { projectPrivateDir, projectStorage } from './project.js';
import { hasValues, withoutValues } from './server-values.js';
import { MAX_CONTEXT_FILE_BYTES } from './shared/context-digest.js';

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

export type CopyRefusal =
  /** A key, or a file that by its name holds one. */
  | { why: 'key'; file: string; line?: number }
  /** A value of the project's `.env`. */
  | { why: 'value'; file: string }
  /** In bytes. */
  | { why: 'too-big'; most: number }
  | { why: 'too-many'; files: number }
  /** Something that rein did not bring has that place already. */
  | { why: 'there'; file: string }
  /** A link on the way: the copy would go elsewhere. */
  | { why: 'link'; file: string }
  /** git leaves that place out, so nobody else would get it. `not-shared`: the project's instructions, which git leaves or will leave out. */
  | { why: 'ignored'; file: string }
  /** `rule`: the ignore rule that is not rein's, as `file:line`, which no command of rein's takes away; '' where git does not say. */
  | { why: 'not-shared'; file: string; rule?: string }
  | { why: 'not-json'; file: string }
  /** The list cannot be kept where rein's folders are. */
  | { why: 'no-store' }
  /** This kind does not go there in this version. */
  | { why: 'kind' }
  | { why: 'gone' };

export interface CopyDraft {
  /** The folder or file it goes to. */
  to: string;
  /** The files to write, by their path in it. */
  /** `replaces`: another text is there now. */
  files: { path: string; bytes: number; replaces?: true }[];
  /** For everyone: the files of the person's private copy that the original has not, or has otherwise. That copy goes, and with it what they changed. */
  dropped: string[];
  /** What can be edited before: the text, a skill's `SKILL.md`, or a server's definition. */
  text: string;
  /** The text of the copy that is there from before, to show what changes. */
  before?: string;
  /** Left out: links and what is not a regular file, by their path, fields of a server that rein does not know, and those of an agent that do nothing in a copy for the person alone. */
  left: string[];
  /** The variables that each person sets for a server. */
  variables: string[];
  /** Where it holds something personal, such as a path of this machine: to show, not refused. */
  personal: { file: string; line: number; what: string }[];
  /** For the person alone, where a key is: to show, not refused. */
  keys: { file: string; line?: number }[];
  refused?: CopyRefusal;
  /** Writes it, with `text` as the person edited it, and puts it in the list. Checked again; what it returns is why not. */
  write: (text?: string) => CopyRefusal | undefined;
}

const MOST_BYTES = 5 * 1024 * 1024;
const MOST_FILES = 500;

/** One file to write. */
interface Piece {
  path: string;
  data: Buffer;
  runs: boolean;
}

interface Source {
  pieces: Piece[];
  /** Which of them is edited. */
  main: string;
  left: string[];
  refused?: CopyRefusal;
}

/** The regular files of `folder`, read once: a link in it could lead to anything of the person's. */
function readFolder(folder: string): Source {
  const source: Source = { pieces: [], main: 'SKILL.md', left: [] };
  let bytes = 0;
  const visit = (at: string): void => {
    for (const entry of (readdirSync(at, { withFileTypes: true }) as Dirent[]).toSorted((a, b) => byCode(a.name, b.name))) {
      if (source.refused) return;
      const file = join(at, entry.name);
      const path = relative(folder, file).replaceAll(sep, '/');
      if (entry.isDirectory() && entry.name !== '.git') visit(file);
      else if (!entry.isFile()) source.left.push(path);
      else {
        const stat = lstatSync(file);
        bytes += stat.size;
        if (bytes > MOST_BYTES) source.refused = { why: 'too-big', most: MOST_BYTES };
        else if (source.pieces.length === MOST_FILES) source.refused = { why: 'too-many', files: MOST_FILES };
        else source.pieces.push({ path, data: readRegular(file, MOST_BYTES), runs: (stat.mode & 0o111) !== 0 });
      }
    }
  };
  visit(folder);
  return source;
}

const readText = (file: string, path: string): Source => ({ pieces: [{ path, data: readRegular(realpathSync(file), MOST_BYTES), runs: false }], main: path, left: [] });

/** A context file with a header is not read as one, so the header of a rule is not copied. */
const withoutHeader = (text: string): string => text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim();

/** The fields in the header of an agent that Claude Code ignores when a plugin gives it, as the copies for the person alone are given. */
const NOT_FROM_A_PLUGIN = ['hooks', 'mcpServers', 'permissionMode'];

function ignoredFields(text: string): string[] {
  const [first, ...lines] = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const header = first === '---' ? lines.slice(0, Math.max(0, lines.indexOf('---'))) : [];
  return NOT_FROM_A_PLUGIN.filter((name) => header.some((line) => line.startsWith(`${name}:`)));
}

const FOLDER_OF: Partial<Record<BringKind, string>> = { skill: 'skills', 'account-skill': 'skills', agent: 'agents', command: 'commands' };

/** A link among the folders and files from `root` down to `path`. */
function linkOnTheWay(root: string, path: string): string | undefined {
  const parts = relative(root, path).split(sep);
  return parts.map((_, at) => join(root, ...parts.slice(0, at + 1))).find((part) => lstatSync(part, { throwIfNoEntry: false })?.isSymbolicLink());
}

/** Why `pieces` may not go in the repository. */
function secretIn(pieces: readonly Piece[], values: readonly string[]): CopyRefusal | undefined {
  for (const { path, data } of pieces) {
    // Without its zeros a text in UTF-16 reads as one in UTF-8.
    const text = data.toString('utf8').replaceAll('\0', '');
    const line = keyLine(text);
    if (line !== undefined || keyLine(path) !== undefined || SECRET_NAME.test(basename(path))) return { why: 'key', file: path, line };
    if (values.some((value) => text.includes(value))) return { why: 'value', file: path };
  }
  return undefined;
}

/** Where a copy goes, what is there, and how it is written. */
interface Target {
  /** The folder no part of the way may leave by a link. */
  root: string;
  to: string;
  /** The file or folder whose presence means that the place is taken. */
  isTaken: boolean;
  before?: string;
  /** What is at `path` of the copy now; undefined for nothing. */
  now: (path: string) => string | undefined;
  /** Why `pieces` do not fit there. */
  unfit?: (pieces: readonly Piece[]) => CopyRefusal | undefined;
  put: (pieces: readonly Piece[]) => void;
}

function writeFolder(to: string, pieces: readonly Piece[], isPrivate: boolean): void {
  mkdirSync(dirname(to), { recursive: true, ...(isPrivate ? { mode: 0o700 } : {}) });
  // Whole beside its place, then in it: a session that starts meanwhile has the old one or the new one.
  const beside = `${to}.${randomUUID()}`;
  try {
    for (const { path, data, runs } of pieces) {
      const file = join(beside, path);
      mkdirSync(dirname(file), { recursive: true, ...(isPrivate ? { mode: 0o700 } : {}) });
      const open = runs ? 0o755 : 0o644;
      writeNewFile(file, data, isPrivate ? open & 0o700 : open);
    }
    if (isPrivate) rmSync(to, { recursive: true, force: true });
    renameSync(beside, to);
  } finally {
    rmSync(beside, { recursive: true, force: true });
  }
}

/** Over the files of a folder of the repository: what others added to it stays. */
function writeOver(to: string, pieces: readonly Piece[]): void {
  for (const { path, data, runs } of pieces) writeFileAtomic(join(to, path), data, runs ? 0o755 : 0o644);
}

/** The text of a file below `root` that no link leads to. */
const textAt = (root: string, file: string): string | undefined =>
  linkOnTheWay(root, file) === undefined && lstatSync(file, { throwIfNoEntry: false })?.isFile() ? readRegular(file, MOST_BYTES).toString('utf8') : undefined;

/** A skill, an agent or a command: in the plugin folder of the person's copies, or in the repository's `.claude/`. */
function claudeTarget(thing: Thing, who: BroughtItem['for'], cwd: string, env: NodeJS.ProcessEnv): Target {
  const root = who === 'me' ? bringDir(cwd, env) : checkoutRoot(cwd);
  const base = who === 'me' ? join(root, 'mine') : join(root, '.claude');
  const isFolder = thing.kind === 'skill' || thing.kind === 'account-skill';
  const to = join(base, FOLDER_OF[thing.kind]!, isFolder ? thing.name : `${thing.name}.md`);
  const main = isFolder ? join(to, 'SKILL.md') : to;
  return {
    root,
    to,
    isTaken: lstatSync(to, { throwIfNoEntry: false }) !== undefined,
    // Read only when it is shown: where it is does not depend on what it holds.
    get before() {
      return textAt(root, main);
    },
    now: (path) => textAt(root, isFolder ? join(to, path) : to),
    put: (pieces) => {
      if (who === 'me') writeFileAtomic(join(base, '.claude-plugin', 'plugin.json'), `${JSON.stringify({ name: 'mine', description: 'What you brought to this project (rein bring)' }, null, 2)}\n`, 0o600);
      if (!isFolder) writeFileAtomic(to, pieces[0]!.data, who === 'me' ? 0o600 : 0o644);
      else if (who === 'everyone' && existsSync(to)) writeOver(to, pieces);
      else writeFolder(to, pieces, who === 'me');
    },
  };
}

/** A CLAUDE.md of the person's: at the end of the project's instructions for every persona. */
function instructionsTarget(who: BroughtItem['for'], cwd: string, env: NodeJS.ProcessEnv): Target {
  const root = who === 'me' ? projectPrivateDir(cwd, env) : checkoutRoot(cwd);
  const to = join(contextFolder(who === 'me' ? root : join(root, '.rein')), 'all.md');
  const joined = ([piece]: readonly Piece[]): string => {
    const [had, text] = [readContextFile(to), piece!.data.toString('utf8').trim()];
    // Taken off the list and brought again: the text is still there, and is not put in twice.
    return `${[had, had?.includes(text) ? '' : text].filter(Boolean).join('\n\n')}\n`;
  };
  return {
    root,
    to,
    isTaken: false,
    // Added at its end, whatever is there.
    now: () => undefined,
    // A larger one would stop every start after it.
    unfit: (pieces) => (Buffer.byteLength(joined(pieces)) > MAX_CONTEXT_FILE_BYTES ? { why: 'too-big', most: MAX_CONTEXT_FILE_BYTES } : undefined),
    put: (pieces) => {
      writeFileAtomic(to, joined(pieces), who === 'me' ? 0o600 : 0o644);
    },
  };
}

/** The servers of the repository's `.mcp.json`; undefined for a file that is not one. */
function repositoryServers(file: string): { all: Json; servers: Json; indent: string } | undefined {
  if (!existsSync(file)) return { all: {}, servers: {}, indent: '  ' };
  try {
    const text = readRegular(file).toString('utf8').replace(/^\uFEFF/, '');
    const all: unknown = JSON.parse(text);
    if (!isRecord(all) || (all.mcpServers !== undefined && !isRecord(all.mcpServers))) return undefined;
    return { all, servers: (all.mcpServers as Json | undefined) ?? {}, indent: /^[ \t]+(?=")/m.exec(text)?.[0] ?? '  ' };
  } catch {
    return undefined;
  }
}

function serverTarget(name: string, cwd: string): Target | CopyRefusal {
  const root = checkoutRoot(cwd);
  const to = join(root, '.mcp.json');
  const link = linkOnTheWay(root, to);
  if (link !== undefined) return { why: 'link', file: link };
  const there = repositoryServers(to);
  if (!there) return { why: 'not-json', file: to };
  const isTaken = Object.hasOwn(there.servers, name);
  return {
    root,
    to,
    isTaken,
    before: isTaken ? JSON.stringify(there.servers[name], null, 2) : undefined,
    now: () => (isTaken ? JSON.stringify(there.servers[name], null, 2) : undefined),
    put: ([piece]) => {
      const now = repositoryServers(to)!;
      writeFileAtomic(to, `${JSON.stringify({ ...now.all, mcpServers: { ...now.servers, [name]: JSON.parse(piece!.data.toString('utf8')) as unknown } }, null, now.indent)}\n`, 0o644);
    },
  };
}

const NOTHING: Omit<CopyDraft, 'write'> = { dropped: [], to: '', files: [], text: '', left: [], variables: [], personal: [], keys: [] };

const refusedDraft = (refused: CopyRefusal): CopyDraft => ({ ...NOTHING, refused, write: () => refused });

/** What there is to copy. `values` are those taken out of a server: they may not come back by an edit. */
function sourceOf(thing: Thing, from: string, cwd: string, env: NodeJS.ProcessEnv): Source & { variables: string[]; values: string[] } {
  if (thing.kind === 'server') {
    const { definition, variables, left, values } = withoutValues(thing.name, ownServers(cwd, env).get(thing.name));
    return { pieces: [{ path: '.mcp.json', data: Buffer.from(JSON.stringify(definition, null, 2)), runs: false }], main: '.mcp.json', left, variables, values };
  }
  if (thing.kind === 'skill' || thing.kind === 'account-skill') {
    const folder = readFolder(realpathSync(from));
    // The person's `SKILL.md` may be a link of theirs: its text is what they chose.
    if (!folder.refused && folder.left.includes(folder.main)) {
      folder.pieces.push(...readText(join(from, folder.main), folder.main).pieces);
      folder.left = folder.left.filter((path) => path !== folder.main);
    }
    return { ...folder, variables: [], values: [] };
  }
  const read = readText(from, basename(from));
  if (thing.kind !== 'claude-md') return { ...read, variables: [], values: [] };
  return { ...read, pieces: read.pieces.map((piece) => ({ ...piece, data: Buffer.from(withoutHeader(piece.data.toString('utf8'))) })), variables: [], values: [] };
}

function targetOf(thing: Thing, who: BroughtItem['for'], cwd: string, env: NodeJS.ProcessEnv): Target | CopyRefusal {
  if (thing.kind === 'server') return who === 'everyone' ? serverTarget(thing.name, cwd) : { why: 'kind' };
  if (thing.kind === 'claude-md') return instructionsTarget(who, cwd, env);
  return FOLDER_OF[thing.kind] === undefined ? { why: 'kind' } : claudeTarget(thing, who, cwd, env);
}

function jsonOf(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The text of the copy of `thing` that `who` has, to edit; undefined where there is none. */
export function copyPath(cwd: string, env: NodeJS.ProcessEnv, thing: Thing, who: BroughtItem['for']): string | undefined {
  const target = targetOf(thing, who, cwd, env);
  if ('why' in target) return undefined;
  const file = thing.kind === 'skill' || thing.kind === 'account-skill' ? join(target.to, 'SKILL.md') : target.to;
  return linkOnTheWay(target.root, file) === undefined && existsSync(file) ? file : undefined;
}

/**
 * Why git would not keep `to` for the others. The project's instructions are judged as they will be once a session has run: rein
 * then ignores `.rein/` by a file of its own, unless this machine has git track it.
 */
function notKeptByGit({ cwd, env }: { cwd: string; env: NodeJS.ProcessEnv }, thing: Thing, root: string, to: string, leftOut: ((to: string) => boolean) | undefined): CopyRefusal | undefined {
  if (thing.kind === 'claude-md' && inWorkTree(root)) {
    const { tracking } = projectStorage(cwd, env);
    if (!(leftOut ? leftOut(to) : !gitWouldSee(root, to, undefined, tracking))) return undefined;
    // With rein's own file gone, would git see it? If not, the command that takes that file away says no.
    return { why: 'not-shared', file: to, ...(gitWouldSee(root, to, false, tracking) ? {} : { rule: ignoreRule(root) }) };
  }
  return runGit(root, ['check-ignore', '-q', '--', relative(root, to)], { env }).ok ? { why: 'ignored', file: to } : undefined;
}

/**
 * What bringing `thing` as a copy would write, for the person alone or for everyone in the repository. `leftOut`: whether git will
 * leave the project's instructions out, where something is about to change that; else git is asked as things are.
 */
export function draftFor(cwd: string, env: NodeJS.ProcessEnv, thing: Thing, who: BroughtItem['for'], leftOut?: (to: string) => boolean): CopyDraft {
  // First, so that no name but one found on disk becomes a path.
  const found = foundFor(cwd, env).things.find((one) => isSame(one, thing));
  if (!found || found.gone) return refusedDraft({ why: 'gone' });
  const shown = targetOf(thing, who, cwd, env);
  if ('why' in shown) return refusedDraft(shown);
  const source = sourceOf(thing, found.from, cwd, env);
  const values = who === 'everyone' ? [...envSecretValues(checkoutRoot(cwd)), ...source.values] : [];

  /** Where a copy for `whom` is. */
  const targetFile = (whom: BroughtItem['for']): string => {
    const target = targetOf(thing, whom, cwd, env);
    return 'why' in target ? target.why : target.to;
  };
  const placeRefused = ({ root, to, isTaken }: Target): CopyRefusal | undefined => {
    if (who === 'me' && !outOfTheRepository(cwd, join(bringDir(cwd, env), 'list.json'))) return { why: 'no-store' };
    // Of a folder that is there, also below it.
    const isFolder = thing.kind === 'skill' || thing.kind === 'account-skill';
    const link = [to, ...(isFolder ? source.pieces.map(({ path }) => join(to, path)) : [])].map((path) => linkOnTheWay(root, path)).find((path) => path !== undefined);
    if (link !== undefined) return { why: 'link', file: link };
    if (!isBelow(root, to)) return { why: 'link', file: to };
    const unkept = who === 'everyone' ? notKeptByGit({ cwd, env }, thing, root, to, leftOut) : undefined;
    if (unkept) return unkept;
    const had = readBringList(cwd, env).items.find((item) => isSame(item, thing));
    // A second time, the text of a CLAUDE.md would be there twice: it is edited where it is.
    if (thing.kind === 'claude-md') return had ? { why: 'there', file: targetFile(had.for) } : undefined;
    if (isTaken && had?.for !== who) return { why: 'there', file: to };
    // One in the repository is everyone's by now, and a second one beside it would be another text of the same name.
    if (who === 'me' && had?.for === 'everyone' && existsSync(targetFile('everyone'))) return { why: 'there', file: targetFile('everyone') };
    return undefined;
  };
  const refusalOf = (pieces: readonly Piece[], target: Target): CopyRefusal | undefined => source.refused ?? placeRefused(target) ?? target.unfit?.(pieces) ?? (who === 'everyone' ? secretIn(pieces, values) : undefined);

  const there = new Map(source.pieces.map(({ path }) => [path, shown.now(path)]));
  const main = source.pieces.find(({ path }) => path === source.main);
  const textOf = ({ data }: Piece): string => data.toString('utf8');
  const machine = who === 'everyone' ? thisMachine(checkoutRoot(cwd)) : undefined;
  return {
    to: shown.to,
    files: source.pieces.map(({ path, data }) => ({ path, bytes: data.length, ...([undefined, data.toString('utf8')].includes(there.get(path)) ? {} : { replaces: true as const }) })),
    // A copy for the person alone is written over: what they added to theirs would go with nothing said.
    dropped: editedPrivate(cwd, env, thing, source.pieces).filter((path) => who === 'everyone' || source.pieces.every((piece) => piece.path !== path)),
    text: main ? textOf(main) : '',
    before: shown.before,
    left: [...source.left, ...(thing.kind === 'agent' && who === 'me' && main ? ignoredFields(textOf(main)) : [])],
    variables: source.variables,
    personal: machine ? source.pieces.flatMap((piece) => personalLines(textOf(piece), machine).map(({ line, what }) => ({ file: piece.path, line, what }))) : [],
    keys: source.pieces.flatMap((piece) => {
      const line = keyLine(textOf(piece));
      return line === undefined && !SECRET_NAME.test(basename(piece.path)) ? [] : [{ file: piece.path, line }];
    }),
    refused: refusalOf(source.pieces, shown),
    write: (text) => {
      const pieces = text === undefined ? source.pieces : source.pieces.map((piece) => (piece === main ? { ...piece, data: Buffer.from(text) } : piece));
      const wrong = thing.kind === 'server' && text !== undefined ? wrongServer(thing.name, text) : undefined;
      if (wrong) return wrong;
      // Looked at again: somebody may have written there while the person read the draft.
      const target = targetOf(thing, who, cwd, env);
      if ('why' in target) return target;
      const refused = refusalOf(pieces, target);
      if (refused) return refused;
      const changed = source.pieces.find(({ path }) => target.now(path) !== there.get(path));
      if (changed) return { why: 'there', file: thing.kind === 'skill' || thing.kind === 'account-skill' ? join(target.to, changed.path) : target.to };
      // The list first: a copy it does not name would never be brought, nor taken away.
      const before = readBringList(cwd, env);
      if (!foundFor(cwd, env).add(thing, who)) return { why: 'no-store' };
      try {
        target.put(pieces);
      } catch (err) {
        writeBringList(cwd, env, before);
        throw err;
      }
      // The private one would go on beside the repository's, with nothing that takes it out.
      if (who === 'everyone' && before.items.some((item) => isSame(item, thing) && item.for === 'me')) dropPrivate(cwd, env, thing);
      return undefined;
    },
  };
}

/** What is in the person's private copy of `thing` and not in `pieces`, or there with another content: also what they added, and links. */
function editedPrivate(cwd: string, env: NodeJS.ProcessEnv, thing: Thing, pieces: readonly Piece[]): string[] {
  if (FOLDER_OF[thing.kind] === undefined || !readBringList(cwd, env).items.some((item) => isSame(item, thing) && item.for === 'me')) return [];
  const { root, to } = claudeTarget(thing, 'me', cwd, env);
  const stat = linkOnTheWay(root, to) === undefined ? lstatSync(to, { throwIfNoEntry: false }) : undefined;
  if (!stat) return [];
  const original = new Map(pieces.map(({ path, data }) => [path, data]));
  const isAsWas = (file: string, data: Buffer | undefined): boolean => {
    const now = lstatSync(file);
    return data !== undefined && now.isFile() && now.size === data.length && readRegular(file, MOST_BYTES).equals(data);
  };
  // Named also with no original to compare with, or it would be taken for one that nothing changed.
  if (!stat.isDirectory()) return isAsWas(to, pieces[0]?.data) ? [] : [pieces[0]?.path ?? basename(to)];
  return readdirSync(to, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => ({ file: join(entry.parentPath, entry.name), path: relative(to, join(entry.parentPath, entry.name)).replaceAll(sep, '/') }))
    .filter(({ file, path }) => !isAsWas(file, original.get(path)))
    .map(({ path }) => path)
    .toSorted(byCode);
}

/** Why the edited definition of a server is not written. */
function wrongServer(name: string, text: string): CopyRefusal | undefined {
  const edited = jsonOf(text);
  if (!edited) return { why: 'not-json', file: '.mcp.json' };
  return hasValues(name, edited) ? { why: 'key', file: '.mcp.json' } : undefined;
}

/**
 * Takes the copy of `thing` away, when it is for the person alone and in a place of its own. `stays`: the file of one that stays, in
 * the repository or in the project's instructions, where sessions go on reading it. `kept`: a copy that is not as the original is
 * moved aside instead of deleted, to where no session reads it, since what the person changed in it is nowhere else.
 */
export function takeCopy(cwd: string, env: NodeJS.ProcessEnv, thing: Thing & { for?: BroughtItem['for']; from?: string }): { stays?: string; kept?: string } {
  const copied = !isNamed(thing.kind) || thing.for === 'everyone';
  const file = copied && thing.for !== undefined ? copyPath(cwd, env, thing, thing.for) : undefined;
  const isMine = readBringList(cwd, env).items.some((one) => isSame(one, thing) && one.for === 'me');
  if (isMine && FOLDER_OF[thing.kind] !== undefined) {
    // With the original gone, the copy is all there is of it.
    const pieces = thing.from && existsSync(thing.from) ? sourceOf(thing, thing.from, cwd, env).pieces : [];
    if (editedPrivate(cwd, env, thing, pieces).length) {
      const kept = setAside(cwd, env, thing);
      // Where rein does not move it, it is there still, and is not said to be out.
      return kept === undefined ? { stays: claudeTarget(thing, 'me', cwd, env).to } : { kept };
    }
  }
  return isMine && dropPrivate(cwd, env, thing) ? {} : { stays: file };
}

/**
 * Where sessions still get `thing`, which is not on the list: from the repository, or from the project's instructions that hold
 * its text. A server counts only while the repository's definition is the one rein would write. A file rein cannot read is taken
 * as not there, and `skipped` gets it, so that one such file never stops the list.
 */
export function stillFrom(cwd: string, env: NodeJS.ProcessEnv, thing: Thing & { from?: string; gone?: boolean }, skipped: (file: string, error: unknown) => void): string | undefined {
  const read = <T>(file: string, what: () => T): T | undefined => {
    try {
      return what();
    } catch (err) {
      skipped(file, err);
      return undefined;
    }
  };
  if (thing.kind === 'claude-md') {
    const { from, gone } = thing;
    const text = from && !gone ? read(from, () => sourceOf(thing, from, cwd, env).pieces[0]?.data.toString('utf8').trim()) : undefined;
    return text ? (['everyone', 'me'] as const).map((who) => instructionsTarget(who, cwd, env).to).find((file) => read(file, () => readContextFile(file))?.includes(text)) : undefined;
  }
  if (thing.kind !== 'server') return read(thing.name, () => copyPath(cwd, env, thing, 'everyone'));
  return read(thing.name, () => {
    const target = serverTarget(thing.name, cwd);
    if ('why' in target || target.before === undefined) return undefined;
    return target.before === JSON.stringify(withoutValues(thing.name, ownServers(cwd, env).get(thing.name)).definition, null, 2) ? target.to : undefined;
  });
}

/** Moves the person's own copy of `thing` out of the folder that sessions load; undefined where rein does not touch it. */
function setAside(cwd: string, env: NodeJS.ProcessEnv, thing: Thing): string | undefined {
  const { root, to } = claudeTarget(thing, 'me', cwd, env);
  const aside = join(root, 'removed', FOLDER_OF[thing.kind]!, `${Date.now()}-${basename(to)}`);
  if (!onlyTheirs(join(root, 'list.json')) || [to, aside].some((path) => linkOnTheWay(root, path) !== undefined) || !isBelow(join(root, 'mine'), to)) return undefined;
  mkdirSync(dirname(aside), { recursive: true, mode: 0o700 });
  renameSync(to, aside);
  return aside;
}

function dropPrivate(cwd: string, env: NodeJS.ProcessEnv, thing: Thing): boolean {
  if (FOLDER_OF[thing.kind] === undefined) return false;
  const { root, to } = claudeTarget(thing, 'me', cwd, env);
  if (!onlyTheirs(join(root, 'list.json')) || linkOnTheWay(root, to) !== undefined || !isBelow(join(root, 'mine'), to)) return false;
  rmSync(to, { recursive: true, force: true });
  return true;
}
