/**
 * The list of what comes into a project's isolated sessions from the person's own setup (ADR 0036, section 3): one file in rein's
 * private folder of the project. It holds names, places and hashes, and no definition or value. A list that cannot be believed, or
 * that was made for another repository in the same place, counts as not answered.
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { safeRead, writeFileAtomic } from './fs-util.js';
import { physical, runGit } from './locations.js';
import { onlyTheirs, outOfTheRepository } from './own-file.js';
import { lookupProject, originRemote, projectKeyDir } from './project.js';

/** Programs and rein's own instructions: read from where the person has them at each start. */
export const NAMED_KINDS = ['hook', 'plugin', 'server', 'instructions'] as const;
/** Texts: the project gets a copy, which can be edited for it. `account-skill` is one of the claude.ai account. */
export const COPIED_KINDS = ['skill', 'account-skill', 'agent', 'command', 'claude-md'] as const;
export type NamedKind = (typeof NAMED_KINDS)[number];
export type CopiedKind = (typeof COPIED_KINDS)[number];
export type BringKind = NamedKind | CopiedKind;

export const isNamed = (kind: BringKind): kind is NamedKind => (NAMED_KINDS as readonly string[]).includes(kind);
const isKind = (kind: unknown): kind is BringKind => [...NAMED_KINDS, ...COPIED_KINDS].includes(kind as BringKind);

/** One thing: a kind has each name once. */
export interface Thing {
  kind: BringKind;
  name: string;
}

export interface BroughtItem extends Thing {
  /** Where the original is. */
  from: string;
  for: 'me' | 'everyone';
  /** When, as an ISO date. */
  at: string;
  /** Of the original as it was then. */
  hash: string;
}

export interface BringList {
  /** Whether the person decided for this project. Until then their guards come in, and nothing else. */
  answered: boolean;
  /** How many times the first-start screen was left with no answer. */
  asked: number;
  items: BroughtItem[];
  /** The guards the person was shown and left out. One that changed since is not that one. */
  left: (Thing & { hash: string })[];
  /** The person's variables that were there, by name, when they answered: one added since does not pass by itself. */
  variables: string[];
  /** The person chose to start this project's sessions with their own setup (`src/isolation.ts`). */
  notIsolated?: true;
}

const EMPTY: BringList = { answered: false, asked: 0, items: [], left: [], variables: [] };

interface Stored extends BringList {
  version: 1;
  /** The project's folder, so that a key that was linked to another one carries no answer to it. */
  project: string;
  remote?: string;
  /** Its first commit; another repository cloned later in the same place has another. */
  first?: string;
}

const MOST_OF_A_LIST = 1024 * 1024;
const COMMIT = /^[0-9a-f]{40,64}$/;

/** The folder of what was brought to the project of `cwd`; copies for the person alone are in it too. */
export const bringDir = (cwd: string, env: NodeJS.ProcessEnv): string => join(projectKeyDir(lookupProject(cwd, env).key, env), 'bring');

function store(cwd: string, env: NodeJS.ProcessEnv): { file: string; root: string } {
  const { key, root } = lookupProject(cwd, env);
  return { file: join(projectKeyDir(key, env), 'bring', 'list.json'), root: physical(root) };
}

const hasCommit = (root: string): boolean => runGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).ok;

/** Read at each start, so it asks for the one commit the list names, and walks no history. */
function isSameRepository(root: string, { remote, first }: Stored): boolean {
  if (originRemote(root) !== remote) return false;
  if (first === undefined) return !hasCommit(root);
  return COMMIT.test(first) && runGit(root, ['cat-file', '-e', `${first}^{commit}`]).ok;
}

function firstCommit(root: string): string | undefined {
  if (!hasCommit(root)) return undefined;
  const roots = runGit(root, ['rev-list', '--max-parents=0', 'HEAD', '--']);
  const oldest = roots.ok ? roots.out.trim().split('\n').at(-1) : undefined;
  // Any commit of its own tells it from another repository.
  return oldest ?? runGit(root, ['rev-parse', 'HEAD']).out.trim();
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isThing = (one: unknown): one is Thing & { hash: string } => isRecord(one) && isKind(one.kind) && typeof one.name === 'string' && typeof one.hash === 'string';
const isItem = (one: unknown): one is BroughtItem => isThing(one) && 'from' in one && typeof one.from === 'string' && 'at' in one && typeof one.at === 'string' && 'for' in one && (one.for === 'me' || one.for === 'everyone');

/** The list of the project of `cwd`; an empty one, not answered, where there is none that can be believed. */
export function readBringList(cwd: string, env: NodeJS.ProcessEnv): BringList {
  const { file, root } = store(cwd, env);
  try {
    if (!outOfTheRepository(cwd, file) || !onlyTheirs(file)) return EMPTY;
    const read = safeRead(file, MOST_OF_A_LIST);
    if (!('text' in read)) return EMPTY;
    const data = JSON.parse(read.text) as Partial<Stored>;
    // One entry that is not rein's is enough: nothing in it is taken for an answer.
    if (data.version !== 1 || data.project !== root || !Array.isArray(data.items) || !data.items.every(isItem) || !Array.isArray(data.left) || !data.left.every(isThing)) return EMPTY;
    if (!Array.isArray(data.variables) || !data.variables.every((name) => typeof name === 'string')) return EMPTY;
    if (!isSameRepository(root, data as Stored)) return EMPTY;
    return { answered: data.answered === true, asked: typeof data.asked === 'number' ? data.asked : 0, items: data.items, left: data.left, variables: data.variables, ...(data.notIsolated === true ? { notIsolated: true as const } : {}) };
  } catch {
    return EMPTY;
  }
}

/** Keeps `list` for the project of `cwd`. False when it would not be believed where it is, and then the caller says that it was not kept. */
export function writeBringList(cwd: string, env: NodeJS.ProcessEnv, list: BringList): boolean {
  const { file, root } = store(cwd, env);
  if (!outOfTheRepository(cwd, file)) return false;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const stored: Stored = { version: 1, project: root, remote: originRemote(root), first: firstCommit(root), ...list };
  writeFileAtomic(file, `${JSON.stringify(stored, null, 2)}\n`, 0o600);
  return onlyTheirs(file);
}

export const isSame = (one: Thing, other: Thing): boolean => one.kind === other.kind && one.name === other.name;

/** `list` with `item` in it, in place of an older one of the same name. */
export const withItem = (list: BringList, item: BroughtItem): BringList => ({
  ...list,
  items: [...list.items.filter((one) => !isSame(one, item)), item],
  left: list.left.filter((one) => !isSame(one, item)),
});

/** The names of `kind` in the list. */
export const namesOf = (list: BringList, kind: BringKind): Set<string> => new Set(list.items.filter((item) => item.kind === kind).map(({ name }) => name));

/** The files of the person's instructions for every project that a session in `cwd` takes: all of them, or in an isolated one those of the list. */
export const globalInstructions = (repoOnly: boolean | undefined, cwd: string, env: NodeJS.ProcessEnv): ReadonlySet<string> | undefined =>
  repoOnly ? namesOf(readBringList(cwd, env), 'instructions') : undefined;

/**
 * What the list says of a guard. `unanswered` and `new` (it came after the answer, or changed since it was left out) come in and are
 * named, so that no protection goes quietly.
 */
export function guardDecision(list: BringList, guard: Thing & { hash: string }): 'in' | 'out' | 'new' | 'unanswered' {
  if (list.items.some((one) => isSame(one, guard))) return 'in';
  if (list.left.some((one) => isSame(one, guard) && one.hash === guard.hash)) return 'out';
  return list.answered ? 'new' : 'unanswered';
}
