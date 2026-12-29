/**
 * `rein bring` and the menu's "What comes in from outside" (ADR 0036, section 3): the list of what a project's isolated
 * sessions get from the person's own setup, and how to add to it or take from it. A session may read the list, and
 * changes nothing of it.
 */
import { homedir } from 'node:os';
import { insideSession } from './connection.js';
import { COPIED_KINDS, bringDir, isNamed, NAMED_KINDS, type BringKind } from './bring.js';
import { foundFor, type Found, type ToBring } from './bring-found.js';
import { refuseContextWrite } from './context-command.js';
import { tildePath } from './file-place.js';
import { plain } from './fs-util.js';
import type { MenuTexts } from './menu-texts.js';
import { globalConfig } from './own-servers.js';
import { messageLines, type Message, type Row } from './message.js';
import { repositoryRoot } from './locations.js';
import { badLine } from './say.js';
import { refusal } from './secret-file.js';
import { showMessage } from './terminal.js';

type Texts = MenuTexts['bring'];

export interface BringContext {
  cwd: string;
  env: NodeJS.ProcessEnv;
  texts: MenuTexts;
  /** Whether a person types and reads: a change takes one. */
  terminal?: boolean;
  /** Whether the project has a member on opencode, so that another provider reads its instructions. */
  opencode?: boolean;
}

const KINDS: readonly string[] = [...NAMED_KINDS, ...COPIED_KINDS];
/** The texts that become instructions, which a member on another program gets as well (ADR 0036, section 3). */
const INSTRUCTIONS: ReadonlySet<BringKind> = new Set(['instructions', 'claude-md']);
/** What brings the person's variables with it. */
const HOOKED: ReadonlySet<BringKind> = new Set(['hook', 'plugin']);
const isIn = (thing: Found): boolean => thing.decision !== 'out';

/** What is said of one thing, after its kind and name. `opencode`: the project has a member on it. */
function said(thing: Found, { bring: t, repoOnly }: MenuTexts, opencode: boolean): string {
  const { state } = t;
  const guard = thing.decision === 'new' || thing.decision === 'unanswered' ? state.undecided : state.guard;
  return [
    thing.isGuard ? guard : undefined,
    thing.for === 'everyone' ? state.everyone : undefined,
    thing.runs ? state[thing.runs] : undefined,
    thing.count === undefined ? undefined : state.lines(thing.count),
    thing.changed ? state.changed : undefined,
    thing.gone ? state.gone : undefined,
    thing.why ? state.broken(repoOnly.guardWhy[thing.why]) : undefined,
    opencode && INSTRUCTIONS.has(thing.kind) ? state.opencode : undefined,
    // The words of whoever wrote it.
    thing.about ? `"${thing.about}"` : undefined,
  ].filter(Boolean).join('; ');
}

const row = (texts: MenuTexts, opencode: boolean) => (thing: Found): Row => ({
  cells: [thing.kind, thing.name, said(thing, texts, opencode)].filter(Boolean),
  piped: thing.from ? [plain(tildePath(thing.from, homedir()))] : [],
});

/** The names of the variables that pass with a hook or a plugin, where one of `things` is one. */
const passing = (things: readonly Found[], variables: readonly string[], t: Texts): string[] =>
  variables.length && things.some((thing) => HOOKED.has(thing.kind)) ? [t.variables(variables.map(plain).join(', '))] : [];

/** Whether the account has connectors, which no isolated session gets: it takes only the servers rein passes. */
function hasConnectors(env: NodeJS.ProcessEnv): boolean {
  const connected = globalConfig(env).claudeAiMcpEverConnected;
  return Array.isArray(connected) && connected.length > 0;
}

/** What the list says of the project and the account beside the things themselves. */
export interface Around {
  /** A member on opencode reads the instructions too. */
  opencode?: boolean;
  connectors?: boolean;
}

/** The list: what comes in, what stays out, and how to change it. */
export function listMessages({ things, variables }: ToBring, project: string, texts: MenuTexts, { opencode = false, connectors = false }: Around = {}): Message[] {
  const t = texts.bring;
  const stays = connectors ? [t.connectors] : [];
  if (things.length === 0) return [{ title: t.nothing(project), text: stays }];
  const [within, without] = [things.filter(isIn), things.filter((thing) => !isIn(thing))];
  const next = [
    ...(without.length ? [{ say: t.add, commands: ['rein bring add <kind> <name>'] }] : []),
    ...(within.length ? [{ say: t.remove, commands: ['rein bring remove <kind> <name>'] }] : []),
  ];
  return [
    { title: within.length ? t.in(project) : t.nothingIn(project), rows: within.map(row(texts, opencode)), text: [...passing(within, variables, t), ...(without.length ? [] : stays)], ...(without.length ? {} : { next }) },
    ...(without.length ? [{ title: t.out, rows: without.map(row(texts, opencode)), text: stays, next }] : []),
  ];
}

/** Brings `thing` in, by its name, or takes it out, and says what that did. */
export function change(word: 'add' | 'remove', thing: Found, found: ToBring, { cwd, env, texts }: BringContext): Message {
  const t = texts.bring;
  const { kind, name } = thing;
  // A text comes in by a copy of it, and leaves with it.
  if (!isNamed(kind)) throw refusal(({ bring }) => ({ mark: 'failed', title: bring.copy(kind) }));
  // A guard with no answer is on, and only an answer says so for good.
  if (word === 'add' && thing.decision === 'in') return t.already(kind, name);
  if (word === 'remove' && !isIn(thing)) return t.notIn(kind, name);
  if (!(word === 'add' ? found.add(thing) : found.remove(thing))) throw refusal(({ bring }) => bring.notKept(plain(tildePath(bringDir(cwd, env), homedir()))));
  if (word === 'add') return { ...t.added(kind, name), text: [...(thing.why ? [t.broken(texts.repoOnly.guardWhy[thing.why])] : []), ...passing([thing], found.variables, t)] };
  return { ...t.removed(kind, name), text: thing.isGuard ? [t.unprotected] : [] };
}

/** The thing that `add` or `remove` names; a name with blanks may stand without quotes. */
function asked(found: ToBring, [kind, ...words]: readonly string[], t: Texts): Found {
  const name = words.join(' ');
  if (kind === undefined || name === '') throw badLine(t.usage);
  if (!KINDS.includes(kind)) throw badLine(t.badKind(plain(kind), KINDS));
  const thing = found.things.find((one) => one.kind === (kind as BringKind) && one.name === name);
  if (!thing) throw refusal(({ bring }) => bring.unknown(kind, plain(name)));
  return thing;
}

const projectOf = (cwd: string): string => plain(tildePath(repositoryRoot(cwd) ?? cwd, homedir()));

/** A pick takes out what the list has in; a guard with no answer is brought in, which says so for good. */
const picking = (thing: Found): 'add' | 'remove' => (isIn(thing) && thing.decision === 'in' ? 'remove' : 'add');

/** The rows of the menu's list, each saying what picking it does. */
export const pickOptions = (things: readonly Found[], texts: MenuTexts, opencode = false): { value: Found; label: string; hint: string }[] =>
  things.map((thing) => ({ value: thing, label: `${thing.kind} ${thing.name}`, hint: [texts.bring.does[picking(thing)], said(thing, texts, opencode)].filter(Boolean).join('; ') }));

/** The menu's screen: the list, then one thing at a time to bring in or take out, until Esc. */
export async function bringMenu({ cwd, env, texts, terminal = true, opencode = false }: BringContext): Promise<void> {
  const [{ note, select }, { askStep, BACK, wordKeyHints }] = await Promise.all([import('./clack.js'), import('./prompts.js')]);
  const t = texts.bring;
  const context = { cwd, env, texts, terminal };
  // The box of a note takes three columns on each side.
  const width = process.stdout.columns ? process.stdout.columns - 6 : undefined;
  const lines = (messages: readonly Message[]): string => messages.map((message) => messageLines(message, { width, colour: false, unicode: true }).join('\n')).join('\n\n');
  for (;;) {
    const found = foundFor(cwd, env);
    // The commands to type are not for the menu, where the same is picked.
    note(lines(listMessages(found, projectOf(cwd), texts, { opencode, connectors: hasConnectors(env) }).map(({ next: _, ...shown }) => shown)), t.menu);
    const named = found.things.filter((thing) => isNamed(thing.kind));
    // A session reads the list, and changes nothing.
    if (named.length === 0 || insideSession(env)) return;
    wordKeyHints(texts, true);
    const picked = await askStep(select<Found>({ message: t.pick, options: pickOptions(named, texts, opencode) }), texts);
    if (picked === BACK) return;
    note(lines([change(picking(picked), picked, found, context)]), t.menu);
  }
}

export function runBring([word, ...rest]: readonly string[], context: BringContext): void {
  const { cwd, env, texts, terminal = false, opencode } = context;
  if (word === undefined) {
    for (const message of listMessages(foundFor(cwd, env), projectOf(cwd), texts, { opencode, connectors: hasConnectors(env) })) showMessage(message);
    return;
  }
  if (word !== 'add' && word !== 'remove') throw badLine(texts.bring.usage);
  refuseContextWrite(`bring ${word}`, env, terminal);
  const found = foundFor(cwd, env);
  showMessage(change(word, asked(found, rest, texts.bring), found, context));
}
