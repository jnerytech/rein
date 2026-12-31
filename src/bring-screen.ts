/**
 * The first-start screen (ADR 0036, section 5): the first time a project starts isolated in a terminal, what comes into its sessions from
 * the person's own setup, what its texts name and what stays out, with one question. Enter brings the guards and nothing else, since a
 * repository can write any name in its texts.
 */
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { bringDir, isNamed, type BringKind } from './bring.js';
import { draftFor, takeCopy } from './bring-copy.js';
import { refusedWords } from './bring-draft.js';
import { foundFor, type Found, type ToBring } from './bring-found.js';
import { hasConnectors } from './own-servers.js';
import { multiselect } from './clack.js';
import { setProjectIsolated } from './isolation.js';
import { requireClaude } from './claude-bin.js';
import { forwardsFlag } from './command.js';
import { insideSession } from './connection.js';
import { contextDirs } from './context.js';
import { MenuCancelled } from './errors.js';
import { tildePath } from './file-place.js';
import { plain, safeRead } from './fs-util.js';
import { asLines, hookParts, shownAs, whenOf, whyBroken } from './guard-names.js';
import { repositoryRoot } from './locations.js';
import type { MenuTexts } from './menu-texts.js';
import { messageLines } from './message.js';
import { ALL_COMPLEMENT } from './personas.js';
import { lookupProject } from './project.js';
import { askStep, BACK, wordKeyHints } from './prompts.js';
import { askOnScreen, type Part } from './question-screen.js';
import { showMessage } from './terminal.js';
import { dropTypedInput } from './typed-input.js';
import { wrapWords } from './wrap.js';

export interface FirstStart {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  texts: MenuTexts;
  /** Whether someone can answer: by default, whether this is a terminal. */
  tty?: boolean;
  /** What the session gives claude: with `-p` nobody is asked. */
  passthrough?: string[];
  /** A conversation or a team that is resumed goes on isolated, so the person's whole setup is not offered. */
  resume?: boolean;
  /** Whether a member on opencode reads the instructions too. Asked only when the screen shows. */
  opencode?: () => boolean | Promise<boolean>;
}

/** After this many times with no answer, the screen does not come back. */
const MOST_TIMES = 3;

type Words = MenuTexts['bring']['screen'];

/** A thing as one phrase: its kind and the name it is shown by. */
const namedBy = (thing: Found, t: Words, gap = ' '): string => `${t.kinds[thing.kind]}${gap}${plain(shownAs(thing))}`;

/** When the hooks of a line run; '' for what is no hook. */
const whenOfLine = (line: readonly Found[], texts: MenuTexts): string => plain(whenOf(texts, line.map((thing) => thing.name)));

/** A thing as it is marked in the list: instructions by the persona they are for, with no file name. */
function labelOf(thing: Found, t: Words): string {
  if (thing.kind === 'claude-md') return t.count['claude-md'](1);
  if (thing.kind !== 'instructions') return namedBy(thing, t, '  ');
  const persona = thing.name.slice(0, -'.md'.length);
  return t.instructionsFor(persona === ALL_COMPLEMENT ? undefined : persona);
}

/**
 * The rows of "Choose one by one": each hook says in its name when it runs, since clack shows a hint on the marked rows alone,
 * and two that would still read the same say what they run for.
 */
function rowLabels(all: readonly Found[], texts: MenuTexts): string[] {
  const t = texts.bring.screen;
  const labels = all.map((thing) => [labelOf(thing, t), whenOfLine([thing], texts)].filter(Boolean).join(', '));
  return labels.map((label, at) => {
    const matcher = hookParts(all[at]!.name)?.matcher;
    return matcher && labels.indexOf(label) !== labels.lastIndexOf(label) ? `${label} (${plain(matcher)})` : label;
  });
}

/** What is said beside a line: why it does not work, when it runs, or what it is. */
function noteOf(line: readonly Found[], things: readonly Found[], texts: MenuTexts): string {
  const t = texts.bring.screen;
  const thing = line[0]!;
  if (thing.why) {
    const name = hookParts(thing.name)?.runs ?? thing.name;
    const server = thing.why === 'server' && things.some((one) => one.kind === 'server' && one.name === name);
    if (server) return t.markServer;
    return thing.why === 'server' ? t.serverStays : whyBroken(texts, thing.why, thing.missing);
  }
  return whenOfLine(line, texts) || (thing.runs ? texts.bring.state[thing.runs] : '');
}

/** The files a repository and its user write for this project. */
function projectWords(cwd: string, env: NodeJS.ProcessEnv): string {
  const root = repositoryRoot(cwd) ?? cwd;
  const list = (folder: string): string[] => {
    try {
      return readdirSync(folder);
    } catch {
      return [];
    }
  };
  const instructions = contextDirs(root, lookupProject(cwd, env).key, env)
    .filter(([layer]) => layer !== 'global')
    .flatMap(([, folder]) => list(dirname(folder)).flatMap((lang) => list(join(dirname(folder), lang)).map((file) => join(dirname(folder), lang, file))));
  const files = [...['CLAUDE.md', join('.claude', 'CLAUDE.md'), 'README.md'].map((file) => join(root, file)), ...instructions.filter((file) => file.endsWith('.md'))];
  return files.map((file) => {
    const read = safeRead(file, 1024 * 1024);
    return 'text' in read ? read.text : '';
  }).join('\n');
}

/** Whether the words name `thing`: its exact name, a plugin's without its marketplace, and no part of a longer word. */
function isNamedIn(words: string, { kind, name }: Found): boolean {
  if (kind !== 'server' && kind !== 'plugin') return false;
  const own = kind === 'plugin' ? name.split('@')[0]! : name;
  const escaped = own.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(String.raw`(?<![\w-])${escaped}(?![\w-])`).test(words);
}

/** The order in which what stays out is counted. */
const COUNTED: BringKind[] = ['hook', 'plugin', 'server', 'skill', 'account-skill', 'agent', 'command', 'claude-md', 'instructions'];

/** What stays out, as one sentence of counts. */
function counts(rest: readonly Found[], t: Words): string {
  return COUNTED.flatMap((kind) => {
    const count = rest.filter((thing) => thing.kind === kind).length;
    return count ? [t.count[kind](count)] : [];
  }).join(', ');
}

/** What the person has for this project, sorted as the screen shows it. */
interface Sorted {
  /** The guards that come in until the person decides, those that do not work among them. */
  guards: Found[];
  /** What they brought before, and is no guard. */
  kept: Found[];
  /** What the project's texts name, and is out. */
  cited: Found[];
  rest: Found[];
}

function sorted(things: readonly Found[], words: string): Sorted {
  const guards = things.filter((thing) => thing.isGuard && thing.decision !== 'out');
  const kept = things.filter((thing) => !thing.isGuard && thing.decision === 'in');
  const cited = things.filter((thing) => !thing.isGuard && thing.decision !== 'in' && isNamedIn(words, thing));
  const rest = things.filter((thing) => ![...guards, ...kept, ...cited].includes(thing));
  return { guards, kept, cited, rest };
}

/** What the screen says beside the person's things. */
interface Around {
  things: readonly Found[];
  connectors: boolean;
  opencode: boolean;
}

const columns = (): number => process.stderr.columns || 80;

/** A group of the screen: its title and its lines, which can be printed above the question. */
function group(title: string, things: readonly Found[], note: (line: readonly Found[]) => string, texts: MenuTexts): { part: Part; headings: string[] } | undefined {
  if (things.length === 0) return undefined;
  const t = texts.bring.screen;
  const view = { width: columns() - 5, colour: false, unicode: true };
  const rows = asLines(things).map((line) => ({ cells: [t.kinds[line[0].kind] ?? line[0].kind, plain(shownAs(line[0])), note(line)].filter(Boolean) }));
  const headings = messageLines({ title }, view);
  return { part: { lines: [...headings, ...messageLines({ title, rows }, view).slice(headings.length).filter(Boolean)], above: t.above(title, rows.length) }, headings };
}

/** Whether the person's variables pass with `thing`. */
const isHooked = ({ kind }: Found): boolean => kind === 'hook' || kind === 'plugin';

/**
 * Says that the person's variables pass, where an answer lets them: any command of the session can read them, so no answer takes one
 * that the screen did not tell of. `comes`: what comes in on Enter has them. Else a plugin that the project names, in the second answer.
 */
function passingLines({ guards, kept, cited }: Sorted, variables: number, t: Words): { comes: boolean; lines: string[] } {
  const hooked = asLines([...guards, ...kept].filter(isHooked)).length;
  const named = cited.some(isHooked) ? t.passingNamed(variables) : '';
  const line = hooked ? t.passing(hooked, variables) : named;
  return { comes: hooked > 0, lines: variables && line ? wrapWords(line, columns() - 5, '  ', '  ', true) : [] };
}

function groupsOf(what: Sorted, variables: number, { things, connectors, opencode }: Around, texts: MenuTexts): { parts: Part[]; headings: string[] } {
  const { guards, kept, cited, rest } = what;
  const t = texts.bring.screen;
  const note = (line: readonly Found[]): string => noteOf(line, things, texts);
  const broken = [...guards, ...cited].filter((thing) => thing.why);
  const working = group(t.guards, guards.filter((thing) => !thing.why), note, texts);
  const brought = group(t.kept, kept, note, texts);
  const inTexts = group(t.cited, cited.filter((thing) => !thing.why), note, texts);
  const groups = [group(t.broken, broken, note, texts), working, brought, inTexts].filter((one) => one !== undefined);
  const counted = counts(rest, t);
  const left = [
    ...(counted && opencode && rest.some((thing) => thing.kind === 'instructions') ? [`${counted} (${texts.bring.state.opencode})`] : [counted]),
    connectors ? t.connectors : '',
    things.some((thing) => thing.hasServers) ? t.pluginServers : '',
  ].filter(Boolean);
  if (left.length) {
    const lines = [t.rest, ...left.flatMap((line) => wrapWords(line, columns() - 5, '    ', '    ', true))];
    groups.push({ part: { lines, above: t.above(t.rest, asLines(rest).length) }, headings: [t.rest] });
  }
  // Under the group it is about, apart from its lines: it is not printed above with them, and is read beside the question.
  const passing = passingLines(what, variables, t);
  const under = (passing.comes ? (working ?? brought) : inTexts) ?? groups[0];
  const parts = groups.flatMap((one): Part[] => (one === under && passing.lines.length ? [one.part, ...passing.lines, ''] : [one.part, '']));
  return { parts, headings: groups.flatMap(({ headings }) => headings) };
}

type Answer = 'guards' | 'cited' | 'choose' | 'own';

function answers({ guards, kept, cited }: Sorted, resume: boolean, t: Words): { value: Answer; label: string }[] {
  const names = cited.map((thing) => plain(thing.name));
  return [
    { value: 'guards', label: t.onlyGuards(asLines(guards).length, asLines(kept).length) },
    ...(cited.length ? [{ value: 'cited' as const, label: t.withCited(asLines(guards).length, names) }] : []),
    { value: 'choose', label: t.choose },
    ...(resume ? [] : [{ value: 'own' as const, label: t.own }]),
  ];
}

/** Every thing of theirs, to mark: the guards first, then what the project names. `BACK` for Esc. */
async function chooseOneByOne({ guards, kept, cited, rest }: Sorted, things: readonly Found[], variables: readonly string[], opencode: boolean, texts: MenuTexts): Promise<Found[] | typeof BACK> {
  const t = texts.bring.screen;
  const all = [...guards, ...kept, ...cited, ...rest];
  // Once above the list: clack repeats a row's hint on every row that is marked.
  const passes = variables.length && all.some((thing) => thing.kind === 'hook' || thing.kind === 'plugin') ? t.passes(variables.map(plain).join(', ')) : '';
  const message = [t.mark, guards.length ? t.unmarking : '', passes].filter(Boolean).join('\n');
  const labels = rowLabels(all, texts);
  const options = all.map((thing, at) => {
    const note = noteOf([thing], things, texts);
    const hint = [note === whenOfLine([thing], texts) ? '' : note, opencode && (thing.kind === 'instructions' || thing.kind === 'claude-md') ? texts.bring.state.opencode : ''].filter(Boolean).join('; ');
    return { value: thing, label: labels[at]!, ...(hint ? { hint } : {}) };
  });
  await dropTypedInput();
  wordKeyHints(texts, true);
  return askStep(multiselect<Found>({ message, options, initialValues: [...guards, ...kept], required: false, input: process.stdin, output: process.stderr }), texts);
}

/** One line of rein's, said at the start it belongs to. */
const sayLine = (title: string): void => showMessage({ title });

/** What the screen is drawn from and keeps to. */
interface Due extends Around {
  found: ToBring;
  variables: readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  texts: MenuTexts;
}

/** With nothing of their own, a person with connectors is told once that they stay out. `asked` counts that line as the screen left. */
function sayConnectors(found: ToBring, connectors: boolean, t: Words): void {
  if (!connectors || found.asked > 0) return;
  sayLine(t.noConnectors);
  found.leave();
}

/** A list that cannot be kept is said, and nothing else is. */
function saidKept(kept: boolean, { cwd, env, texts }: Due): boolean {
  if (!kept) showMessage(texts.bring.notKept(plain(tildePath(bringDir(cwd, env), homedir()))));
  return kept;
}

/** Copies `thing` for the person alone, as it is: the list they marked is the yes. What rein does not write, or leaves out, is said. */
function copy(thing: Found, { cwd, env, texts }: Due): void {
  const t = texts.bring;
  const draft = draftFor(cwd, env, thing, 'me');
  const refused = draft.refused ?? draft.write();
  const said = (title: string): void => sayLine(`${namedBy(thing, t.screen)}: ${title}`);
  if (refused) return said(refusedWords(refused, t));
  if (draft.keys.length) said(t.draft.keys(draft.keys.map(({ file, line }) => (line === undefined ? plain(file) : `${plain(file)}:${line}`)).join(', ')));
  if (draft.left.length) said(t.draft.left(draft.left.map(plain).join(', ')));
}

/** A text comes in by its copy, and one that was unmarked goes with it. What rein cannot take away is said. */
function copyMarked(picks: readonly Found[], kept: readonly Found[], due: Due): void {
  const isText = (thing: Found): boolean => !isNamed(thing.kind);
  for (const thing of picks.filter((one) => isText(one) && one.decision !== 'in')) copy(thing, due);
  // The answer leaves what is in for everyone, so an unmarked server of the repository is taken off here too.
  for (const thing of kept.filter((one) => !picks.includes(one) && (isText(one) || one.for === 'everyone'))) {
    const { stays, kept: aside } = takeCopy(due.cwd, due.env, thing);
    if (!saidKept(due.found.remove(thing), due)) continue;
    if (stays !== undefined) showMessage(due.texts.bring.stillThere(thing.kind, plain(thing.name), plain(tildePath(stays, homedir()))));
    if (aside !== undefined) sayLine(`${namedBy(thing, due.texts.bring.screen)}: ${due.texts.bring.keptCopy(plain(tildePath(aside, homedir())))}`);
  }
}

/** Keeps what was picked. Only a list can leave a guard out, and which one is said as it happens. */
function keep(picks: readonly Found[], { guards, kept }: Sorted, due: Due): void {
  const t = due.texts.bring.screen;
  if (!saidKept(due.found.answer(picks.filter((thing) => isNamed(thing.kind))), due)) return;
  copyMarked(picks, kept, due);
  const unprotected = guards.filter((guard) => !picks.includes(guard));
  // By when it runs too, since the same script may stay for another moment.
  const named = asLines(unprotected).map((line) => {
    const when = whenOfLine(line, due.texts);
    return when ? `${namedBy(line[0], t)} (${when})` : namedBy(line[0], t);
  });
  if (named.length) sayLine(t.unprotected(named.join(', ')));
}

/** Esc keeps nothing; the third time says that the screen does not come back. */
function leave(due: Due): undefined {
  const last = due.found.asked + 1 >= MOST_TIMES;
  if (saidKept(due.found.leave(), due) && last) sayLine(due.texts.bring.screen.lastTime);
  return undefined;
}

/** Kept for the project, as the setting "Isolated" is; `rein bring` says so from then on. */
function keepOwn(due: Due): void {
  if (saidKept(setProjectIsolated(due.cwd, due.env, false), due)) sayLine(due.texts.bring.screen.ownKept);
}

/** The question, until it is answered or left. */
async function askWhatComesIn(what: Sorted, due: Due, resume: boolean): Promise<'own' | undefined> {
  const { things, variables, opencode, texts } = due;
  const t = texts.bring.screen;
  const { parts, headings } = groupsOf(what, variables.length, due, texts);
  for (;;) {
    const answer = await askOnScreen<Answer>({
      about: 'bring',
      parts: [t.title, '', ...parts, t.question, t.later],
      headings,
      options: answers(what, resume, t),
      initialValue: 'guards',
      keys: { ...texts.keys, back: t.escape },
    });
    if (answer === 'cancel') throw new MenuCancelled();
    if (answer === 'leave') return leave(due);
    if (answer === 'own') {
      keepOwn(due);
      return 'own';
    }
    const picks = answer === 'choose' ? await chooseOneByOne(what, things, variables, opencode, texts) : [...what.guards, ...what.kept, ...(answer === 'cited' ? what.cited : [])];
    if (picks === BACK) continue;
    keep(picks, what, due);
    return undefined;
  }
}

/**
 * Shows the screen where it is due: in a terminal, once the person has something to bring and has not answered for this project.
 * 'own' when they chose their whole setup, which the project keeps. Ctrl+C cancels the start.
 */
export async function firstStart(start: FirstStart): Promise<'own' | undefined> {
  const { cwd, env = process.env, texts, tty = Boolean(process.stdin.isTTY && process.stdout.isTTY), passthrough = [], resume = false, opencode } = start;
  if (!tty || insideSession(env) || forwardsFlag(passthrough, '-p', '--print')) return undefined;
  const found = foundFor(cwd, env);
  if (found.answered || found.asked >= MOST_TIMES) return undefined;
  const things = found.things.filter((thing) => !thing.gone);
  const connectors = hasConnectors(env);
  if (things.length === 0) {
    sayConnectors(found, connectors, texts.bring.screen);
    return undefined;
  }
  requireClaude(env);
  const due: Due = { found, things, connectors, opencode: (await opencode?.()) ?? false, variables: found.variables, cwd, env, texts };
  return askWhatComesIn(sorted(things, projectWords(cwd, env)), due, resume);
}
