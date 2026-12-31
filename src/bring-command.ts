/**
 * `rein bring` and the menu's "What comes in from outside" (ADR 0036, section 3): the list of what a project's isolated
 * sessions get from the person's own setup, and how to add to it or take from it. A session may read the list, and
 * changes nothing of it.
 */
import { homedir } from 'node:os';
import { insideSession } from './connection.js';
import { isProjectIsolated } from './isolation.js';
import { keptInRein } from './launch.js';
import { repoOnlySession } from './repo-only.js';
import { COPIED_KINDS, bringDir, isNamed, NAMED_KINDS, type BringKind } from './bring.js';
import { stillFrom, takeCopy } from './bring-copy.js';
import { bringCopy, editCopy, FOR_EVERYONE } from './bring-draft.js';
import { foundFor, type Found, type ToBring } from './bring-found.js';
import { hasConnectors } from './own-servers.js';
import { asLines, shownAs, whenOf, whyBroken } from './guard-names.js';
import { refuseContextWrite } from './context-command.js';
import { RefusedError } from './errors.js';
import { tildePath } from './file-place.js';
import { plain } from './fs-util.js';
import type { MenuTexts } from './menu-texts.js';
import { messageLines, type Message, type Row } from './message.js';
import { repositoryRoot } from './locations.js';
import { refused, badLine, saidIn } from './say.js';
import { refusal } from './secret-file.js';
import { showMessage } from './terminal.js';
import { ContextFileError } from './context.js';
import { describeProblem } from './rein-path.js';

type Texts = MenuTexts['bring'];

export interface BringContext {
  cwd: string;
  env: NodeJS.ProcessEnv;
  texts: MenuTexts;
  /** Whether a person types and reads: a change takes one. */
  terminal?: boolean;
  /** Whether the project has a member on opencode, so that another provider reads its instructions. */
  opencode?: boolean;
  /** Whether a team of the project runs: what runs keeps what it started with. */
  running?: boolean;
  /** How many personas of the person's own an isolated session does not have. */
  userPersonas?: number;
}

const KINDS: readonly string[] = [...NAMED_KINDS, ...COPIED_KINDS];
/** The texts that become instructions, which a member on another program gets as well (ADR 0036, section 3). */
const INSTRUCTIONS: ReadonlySet<BringKind> = new Set(['instructions', 'claude-md']);
/** What brings the person's variables with it. */
const HOOKED: ReadonlySet<BringKind> = new Set(['hook', 'plugin']);
const isIn = (thing: Found): boolean => thing.decision !== 'out';

/** What is said of one thing, after its kind and name. `opencode`: the project has a member on it. */
export function saidOf(thing: Found, texts: MenuTexts, opencode: boolean): string {
  const { state } = texts.bring;
  const guard = thing.decision === 'new' || thing.decision === 'unanswered' ? state.undecided : state.guard;
  return [
    thing.isGuard ? guard : undefined,
    thing.for === 'everyone' ? state.everyone : undefined,
    thing.runs ? state[thing.runs] : undefined,
    thing.count === undefined ? undefined : state.lines(thing.count),
    thing.changed ? state.changed : undefined,
    thing.gone ? state.gone : undefined,
    thing.why ? state.broken(whyBroken(texts, thing.why, thing.missing)) : undefined,
    opencode && INSTRUCTIONS.has(thing.kind) ? state.opencode : undefined,
    // The words of whoever wrote it.
    thing.about ? `"${thing.about}"` : undefined,
  ].filter(Boolean).join('; ');
}

/** The row of one thing, or of the hooks of one script or program. */
const row = (texts: MenuTexts, opencode: boolean) => (line: readonly [Found, ...Found[]]): Row => {
  const [thing] = line;
  const when = whenOf(texts, line.map(({ name }) => name));
  const files = [...new Set(line.flatMap(({ from }) => (from ? [plain(tildePath(from, homedir()))] : [])))];
  return { cells: [thing.kind, plain(shownAs(thing)), [when, saidOf(thing, texts, opencode)].filter(Boolean).join('; ')].filter(Boolean), piped: files };
};

const rows = (things: readonly Found[], texts: MenuTexts, opencode: boolean): Row[] =>
  asLines(things, (thing) => saidOf(thing, texts, opencode)).map(row(texts, opencode));

/** The names of the variables that pass with a hook or a plugin, where one of `things` is one. */
const passing = (things: readonly Found[], variables: readonly string[], t: Texts): string[] =>
  variables.length && things.some((thing) => HOOKED.has(thing.kind)) ? [t.variables(variables.map(plain).join(', '))] : [];

/** What the list says of the project and the account beside the things themselves. */
export interface Around {
  /** A member on opencode reads the instructions too. */
  opencode?: boolean;
  connectors?: boolean;
  /** The person chose not to isolate the project. */
  open?: boolean;
  /** A team of the project runs, which keeps what it started with. */
  running?: boolean;
  /** Where sessions still get a thing that is not on the list. */
  still?: (thing: Found) => string | undefined;
  /** What `still` could not read, a line each, as it is found. */
  skipped?: ReadonlySet<string>;
}

/** How the list asks about what is off it. A file rein cannot read is named once, in the words of a session's start. */
function offList(cwd: string, env: NodeJS.ProcessEnv, { problems }: MenuTexts): Around {
  const words = problems.repoFile;
  const skipped = new Set<string>();
  const skip = (file: string, error: unknown): void => {
    const why = error instanceof ContextFileError ? describeProblem(error.problem, words) : (error as Error).message;
    skipped.add(words.skipping(plain(file), plain(why)));
  };
  return { skipped, still: (thing) => stillFrom(cwd, env, thing, skip) };
}

/** The list: what comes in, what stays out, and how to change it. */
export function listMessages(found: ToBring, project: string, texts: MenuTexts, around: Around = {}): Message[] {
  const t = texts.bring;
  const list = listed(found, project, texts, around);
  const skipped = [...(around.skipped ?? [])].map((title): Message => ({ mark: 'attention', title }));
  return [...(around.open ? [{ title: t.notIsolated }] : []), ...list, ...skipped, ...(around.running && found.things.length ? [{ title: t.running }] : [])];
}

/** The things, those that come in and those that stay out. */
function listed({ things, variables }: ToBring, project: string, texts: MenuTexts, { opencode = false, connectors = false, still }: Around): Message[] {
  const t = texts.bring;
  const stays = connectors ? [t.connectors] : [];
  if (things.length === 0) return [{ title: t.nothing(project), text: stays }];
  const [within, out] = [things.filter(isIn), things.filter((thing) => !isIn(thing))];
  // Off the list is not out where a copy stayed.
  const there = out.map((thing) => ({ thing, file: still?.(thing) }));
  const without = there.flatMap(({ thing, file }) => (file === undefined ? [thing] : []));
  const stayed = there.flatMap(({ thing, file }) => (file === undefined ? [] : [{ cells: [thing.kind, thing.name, plain(tildePath(file, homedir()))], piped: [] }]));
  const next = [
    ...(without.length ? [{ say: t.add, commands: ['rein bring add <kind> <name>', 'rein bring add <kind> <name> --everyone'] }] : []),
    ...(within.length ? [{ say: t.remove, commands: ['rein bring remove <kind> <name>'] }] : []),
  ];
  return [
    { title: within.length ? t.in(project) : t.nothingIn(project), rows: rows(within, texts, opencode), text: [...passing(within, variables, t), ...(without.length ? [] : stays)], ...(without.length ? {} : { next }) },
    ...(stayed.length ? [{ title: t.stayed, rows: stayed, text: [t.takeOutThere] }] : []),
    ...(without.length ? [{ title: t.out, rows: rows(without, texts, opencode), text: stays, next }] : []),
  ];
}

/**
 * What stays out of the isolated sessions, whole, as a first start says it: a later start at a terminal says only what is new
 * (ADR 0036, note of 2026-12-30), so here is where the rest is read.
 */
function stayingOut({ cwd, env, texts, userPersonas = 0 }: BringContext): Message[] {
  if (!isProjectIsolated(cwd, env)) return [];
  const { repoOnly: t } = texts;
  try {
    const lines = repoOnlySession(cwd, env).lines(texts, [], undefined, keptInRein(texts, cwd, userPersonas, env));
    return lines === undefined ? [] : [{ title: t.title, text: [...lines, t.noSandbox] }];
  } catch (err) {
    // Where isolation cannot be, the list says why as a start does.
    if (!(err instanceof RefusedError)) throw err;
    return [{ mark: 'attention', title: saidIn(err, texts) }];
  }
}

/** Takes `thing` out: a copy of the person's own goes with it, and another stays where it is, which is said. */
function takeOut(thing: Found, found: ToBring, { cwd, env, texts }: BringContext): Message {
  const t = texts.bring;
  const { kind } = thing;
  const name = plain(shownAs(thing));
  if (!isIn(thing)) return t.notIn(kind, name);
  const { stays, kept } = takeCopy(cwd, env, thing);
  if (!found.remove(thing)) throw refusal(({ bring }) => bring.notKept(plain(tildePath(bringDir(cwd, env), homedir()))));
  const said = stays === undefined ? t.removed(kind, name) : t.stillThere(kind, name, plain(tildePath(stays, homedir())));
  return { ...said, text: [...(kept === undefined ? [] : [t.keptCopy(plain(tildePath(kept, homedir())))]), ...(thing.isGuard ? [t.unprotected] : [])] };
}

/** Brings `thing` in by its name, or takes it out, and says what that did. A copy comes in by `bringCopy`. */
export function change(word: 'add' | 'remove', thing: Found, found: ToBring, context: BringContext): Message {
  const { cwd, env, texts } = context;
  const t = texts.bring;
  const { kind } = thing;
  const name = plain(shownAs(thing));
  if (word === 'remove') return takeOut(thing, found, context);
  // A guard with no answer is on, and only an answer says so for good.
  if (thing.decision === 'in') return t.already(kind, name);
  if (!found.add(thing)) throw refusal(({ bring }) => bring.notKept(plain(tildePath(bringDir(cwd, env), homedir()))));
  return { ...t.added(kind, name), text: [...(thing.why ? [t.broken(whyBroken(texts, thing.why, thing.missing))] : []), ...passing([thing], found.variables, t)] };
}

/** Brings `thing` in for `who`: a server of the person's own goes by name, and what else can be brought by a copy. */
async function add(thing: Found, who: 'me' | 'everyone', found: ToBring, context: BringContext): Promise<Message> {
  if (who === 'me' && isNamed(thing.kind)) return change('add', thing, found, context);
  const { kind, name } = thing;
  if (who === 'everyone' && !FOR_EVERYONE.has(kind)) throw refusal(({ bring }) => ({ mark: 'failed', title: bring.onlyForMe(kind) }));
  // Again where the original changed: the draft shows the difference. A CLAUDE.md is added once, and edited where it is.
  if (thing.decision === 'in' && thing.for === who && (!thing.changed || kind === 'claude-md')) return context.texts.bring.already(kind, name);
  return bringCopy(thing, who, context);
}

/** `change` of the hooks that one name stands for, said once. */
function changeAll(word: 'add' | 'remove', things: readonly [Found, ...Found[]], found: ToBring, context: BringContext): Message {
  const due = things.filter((thing) => (word === 'add' ? thing.decision !== 'in' : isIn(thing)));
  const said = (due.length ? due : [things[0]]).map((thing) => change(word, thing, found, context));
  // Each thing's own warnings, once: that one stops protecting is said whichever of them comes first.
  return { ...said[0]!, text: [...new Set(said.flatMap(({ text = [] }) => text))] };
}

/**
 * The things that `add` or `remove` names: by the name the list shows, which the hooks of one script or program share, or by
 * the whole name of one. A name with blanks may stand without quotes.
 */
function asked(found: ToBring, [kind, ...words]: readonly string[], t: Texts): [Found, ...Found[]] {
  const name = words.join(' ');
  if (kind === undefined || name === '') throw badLine(t.usage);
  if (!KINDS.includes(kind)) throw badLine(t.badKind(plain(kind), KINDS));
  const ofKind = found.things.filter((one) => one.kind === (kind as BringKind));
  const whole = ofKind.filter((one) => one.name === name);
  const [first, ...more] = whole.length ? whole : ofKind.filter((one) => shownAs(one) === name);
  if (!first) throw refusal(({ bring }) => bring.unknown(kind, plain(name)));
  return [first, ...more];
}

const projectOf = (cwd: string): string => plain(tildePath(repositoryRoot(cwd) ?? cwd, homedir()));

/** A pick takes out what the list has in; a guard with no answer is brought in, which says so for good. */
const picking = (thing: Found): 'add' | 'remove' => (isIn(thing) && thing.decision === 'in' ? 'remove' : 'add');

type Pick = 'me' | 'everyone' | 'remove' | 'edit' | 'again';

/** What can be done with a thing that was picked in the menu; with one answer, nothing more is asked. */
export function ways(thing: Found, texts: MenuTexts): { value: Pick; label: string }[] {
  const t = texts.bring.menuWays;
  if (picking(thing) === 'remove') {
    return [
      { value: 'remove', label: t.remove },
      ...(isNamed(thing.kind) ? [] : [{ value: 'edit' as const, label: t.edit }]),
      ...(thing.changed && !thing.gone && thing.kind !== 'claude-md' ? [{ value: 'again' as const, label: t.again }] : []),
    ];
  }
  return [{ value: 'me', label: t.me }, ...(FOR_EVERYONE.has(thing.kind) ? [{ value: 'everyone' as const, label: t.everyone }] : [])];
}

/** Does what was picked for `thing`. */
async function carryOut(way: Pick, thing: Found, found: ToBring, context: BringContext): Promise<Message> {
  if (way === 'remove') return change('remove', thing, found, context);
  if (way === 'edit') return editCopy(thing, context);
  return add(thing, way === 'again' ? thing.for! : way, found, context);
}

/** The rows of the menu's list, each saying what picking it does. */
export const pickOptions = (things: readonly Found[], texts: MenuTexts, opencode = false): { value: Found; label: string; hint: string }[] =>
  things.map((thing) => ({ value: thing, label: `${thing.kind} ${shownAs(thing)}`, hint: [texts.bring.does[picking(thing)], whenOf(texts, [thing.name]), saidOf(thing, texts, opencode)].filter(Boolean).join('; ') }));

/** What was done, as the menu's note says it. What rein does not write is said too, and the menu goes on. */
async function outcome(act: () => Promise<Message>, texts: MenuTexts, lines: (messages: readonly Message[]) => string): Promise<string> {
  try {
    return lines([await act()]);
  } catch (err) {
    if (!(err instanceof RefusedError)) throw err;
    return err.drawn ? lines([err.drawn(texts)]) : saidIn(err, texts);
  }
}

/** The menu's screen: the list, then one thing at a time to bring in or take out, until Esc. */
export async function bringMenu({ cwd, env, texts, terminal = true, opencode = false, running = false, userPersonas }: BringContext): Promise<void> {
  const [{ note, select }, { askStep, BACK, wordKeyHints }] = await Promise.all([import('./clack.js'), import('./prompts.js')]);
  const t = texts.bring;
  const context = { cwd, env, texts, terminal };
  // The box of a note takes three columns on each side.
  const width = process.stdout.columns ? process.stdout.columns - 6 : undefined;
  const lines = (messages: readonly Message[]): string => messages.map((message) => messageLines(message, { width, colour: false, unicode: true }).join('\n')).join('\n\n');
  for (;;) {
    const found = foundFor(cwd, env);
    // The commands to type are not for the menu, where the same is picked.
    const list = listMessages(found, projectOf(cwd), texts, { opencode, connectors: hasConnectors(env), open: !isProjectIsolated(cwd, env), running, ...offList(cwd, env, texts) });
    note(lines([...list.map(({ next: _, ...shown }) => shown), ...stayingOut({ cwd, env, texts, userPersonas })]), t.menu);
    // A session reads the list, and changes nothing.
    if (found.things.length === 0 || insideSession(env)) return;
    wordKeyHints(texts, true);
    const picked = await askStep(select<Found>({ message: t.pick, options: pickOptions(found.things, texts, opencode) }), texts);
    if (picked === BACK) return;
    const options = ways(picked, texts);
    const way = options.length === 1 ? options[0]!.value : await askStep(select<Pick>({ message: `${picked.kind} ${plain(shownAs(picked))}`, options }), texts);
    if (way === BACK) continue;
    note(await outcome(() => carryOut(way, picked, found, context), texts, lines), t.menu);
  }
}

export async function runBring([word, ...rest]: readonly string[], context: BringContext): Promise<void> {
  const { cwd, env, texts, terminal = false, opencode } = context;
  if (word === undefined) {
    const around = { opencode, connectors: hasConnectors(env), open: !isProjectIsolated(cwd, env), running: context.running, ...offList(cwd, env, texts) };
    for (const message of [...listMessages(foundFor(cwd, env), projectOf(cwd), texts, around), ...stayingOut(context)]) showMessage(message);
    return;
  }
  if (word !== 'add' && word !== 'remove' && word !== 'edit') throw badLine(texts.bring.usage);
  // Not the words of the other commands, which say that rein asks first: taking out and editing ask nothing.
  if (!terminal && !insideSession(env)) throw refused((all) => all.bring.needsTerminal(word));
  refuseContextWrite(`bring ${word}`, env, terminal);
  const found = foundFor(cwd, env);
  const words = rest.filter((one) => one !== '--everyone');
  if (word !== 'add' && words.length !== rest.length) throw badLine(texts.bring.usage);
  const things = asked(found, words, texts.bring);
  const who = words.length === rest.length ? 'me' : 'everyone';
  if (word === 'edit') showMessage(editCopy(things[0], context));
  // Hooks alone share a name, and they come in as they are, for the person alone.
  else if (word === 'remove' || (who === 'me' && things.length > 1)) showMessage(changeAll(word, things, found, context));
  else showMessage(await add(things[0], who, found, context));
}
