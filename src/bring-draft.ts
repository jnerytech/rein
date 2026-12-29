/**
 * Bringing a copy, and editing one (ADR 0036, section 3): what would be written is shown, with what everyone will see and what is lost,
 * and it is written on a yes. `bring-copy.ts` reads, checks and writes; this file has the screen and its words.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { type BroughtItem, bringDir, type BringKind, isNamed } from './bring.js';
import { copyPath, type CopyDraft, type CopyRefusal, draftFor } from './bring-copy.js';
import type { Found } from './bring-found.js';
import { openEditor } from './context-command.js';
import { MenuCancelled } from './errors.js';
import { tildePath } from './file-place.js';
import { plain, readRegular } from './fs-util.js';
import type { MenuTexts } from './menu-texts.js';
import type { Message } from './message.js';
import { askOnScreen, type Part, quoted, roomLeft, wrapped } from './question-screen.js';
import { refusal } from './secret-file.js';
import { showMessage } from './terminal.js';

export interface DraftContext {
  cwd: string;
  env: NodeJS.ProcessEnv;
  texts: MenuTexts;
}

type For = BroughtItem['for'];
type Words = MenuTexts['bring']['draft'];

/** The kinds that can go in the repository; the others go by name, for the person alone. */
export const FOR_EVERYONE: ReadonlySet<BringKind> = new Set(['skill', 'account-skill', 'agent', 'command', 'claude-md', 'server']);

const shownPath = (path: string): string => plain(tildePath(path, homedir()));

const size = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${Math.round(bytes / 1024 / 1024)} MB`;
};

/** Why nothing was written, in the person's words. `changed`: the draft was fine, and the place is another by now. */
export function refusedWords(refused: CopyRefusal, t: MenuTexts['bring'], changed = false): string {
  const words = t.draft.refused;
  if (changed && refused.why === 'there') return words.changed(shownPath(refused.file));
  if (refused.why === 'too-big') return words.tooBig(size(refused.most));
  if (refused.why === 'too-many') return words.tooMany(refused.files);
  if (refused.why === 'no-store' || refused.why === 'kind' || refused.why === 'gone') return words[refused.why];
  const file = shownPath(refused.file);
  if (refused.why === 'not-shared' && refused.rule !== undefined) return words.otherRule(file, plain(refused.rule));
  if (refused.why === 'key') return words.key(refused.line === undefined ? file : `${file}:${refused.line}`);
  return words[refused.why](file);
}

const refuse = (refused: CopyRefusal, changed = false): never => {
  throw refusal(({ bring }) => ({ mark: 'failed', title: bring.draft.nothingWritten, text: [refusedWords(refused, bring, changed)] }));
};

/** The lines of `before` that `after` does not have, then those it has that `before` did not. */
function changes(before: string, after: string): string[] {
  const only = (from: string, other: string): string[] => {
    const left = new Map<string, number>();
    for (const line of other.split('\n')) left.set(line, (left.get(line) ?? 0) + 1);
    return from.split('\n').filter((line) => {
      const count = left.get(line) ?? 0;
      left.set(line, count - 1);
      return count <= 0;
    });
  };
  return [...only(before, after).map((line) => `- ${line}`), ...only(after, before).map((line) => `+ ${line}`)];
}

const block = (lines: string[], above: string): Part => ({ lines, above });

const emptiesOf = (t: Words) => (count: number): string => t.empties(count);
const quotedBlock = (title: string, body: string, t: Words): Part[] => {
  const lines = quoted(body, emptiesOf(t));
  return [title, block(lines, t.above(lines.length))];
};

/** The files of a copy, each with its size. */
export function filesOf({ files }: Pick<CopyDraft, 'files'>, t: Words): string[] {
  const replaced = `  ${t.replaces}`;
  return files.flatMap(({ path, bytes, replaces }) => wrapped(`  ${plain(path)}  ${size(bytes)}${replaces ? replaced : ''}`));
}

/** What looks personal in a copy, a line each with its place. */
export const personalOf = ({ personal }: Pick<CopyDraft, 'personal'>, texts: MenuTexts): string[] =>
  personal.flatMap(({ file, line, what }) => wrapped(`  ${plain(file)}:${line}  ${texts.memory.judge.why.what(what)}`));

/** The main file of a text where the person has it: of a skill, which is a folder, its `SKILL.md`. */
export const sourceFile = ({ kind, from }: Pick<Found, 'kind' | 'from'>): string => (kind === 'skill' || kind === 'account-skill' ? join(from, 'SKILL.md') : from);

/**
 * What everyone gets, before the yes: the definition of a server whole, and a text as far as the screen holds it, with where to read
 * the rest. rein finds no password in plain words, and says so (ADR 0036, section 3).
 */
function everyoneGets(thing: Found, text: string, above: readonly Part[], t: Words): Part[] {
  if (thing.kind === 'server') return [...quotedBlock(t.definition, text, t), ...wrapped(t.looksOnly)];
  const lines = quoted(text, emptiesOf(t));
  const after = wrapped(t.looksOnly);
  const room = roomLeft([...above, t.asWritten, ...after], 3);
  if (lines.length <= room) return [t.asWritten, ...lines, ...after];
  const shown = Math.max(3, room - 3);
  return [t.asWritten, ...lines.slice(0, shown), ...wrapped(t.more(lines.length - shown, shownPath(sourceFile(thing)))), ...after];
}

/** What a draft says of itself, as the lines of the question. */
function draftParts(thing: Found, who: For, draft: CopyDraft, text: string, texts: MenuTexts): Part[] {
  const t = texts.bring.draft;
  const everyone = who === 'everyone';
  const files = filesOf(draft, t);
  const personal = personalOf(draft, texts);
  const keys = draft.keys.map(({ file, line }) => (line === undefined ? plain(file) : `${plain(file)}:${line}`)).join(', ');
  const before = draft.before !== undefined && draft.before !== text && thing.kind !== 'claude-md' ? changes(draft.before, text) : [];
  const parts: Part[] = [
    (everyone ? t.forEveryone : t.forMe)(thing.kind, plain(thing.name)),
    '',
    t.to(shownPath(draft.to)),
    block(files, t.above(files.length)),
    ...(everyone ? [t.everyone] : []),
    ...(draft.dropped.length ? [(everyone ? t.dropped : t.droppedMine)(draft.dropped.map(plain).join(', '))] : []),
    ...(draft.left.length ? [t.left(draft.left.map(plain).join(', '))] : []),
    ...(draft.variables.length ? [t.variables(draft.variables.map(plain).join(', '))] : []),
    ...(personal.length ? [t.personal, block(personal, t.above(personal.length))] : []),
    ...(keys && !everyone ? [t.keys(keys)] : []),
    ...(before.length ? quotedBlock(t.changes, before.join('\n'), t) : []),
  ];
  return everyone ? [...parts, ...everyoneGets(thing, text, parts, t)] : parts;
}

/** `text` after the person's editor, from a file of their own that goes again. */
function edited(text: string, name: string, { cwd, env }: DraftContext): string {
  const folder = bringDir(cwd, env);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const own = mkdtempSync(join(folder, 'edit-'));
  try {
    const file = join(own, name);
    writeFileSync(file, text, { mode: 0o600 });
    openEditor(file, env);
    return readRegular(file).toString('utf8');
  } finally {
    rmSync(own, { recursive: true, force: true });
  }
}

/** The name the editor sees, so that it knows what it edits. */
function editedName(thing: Found): string {
  if (thing.kind === 'server') return 'server.json';
  if (thing.kind === 'skill' || thing.kind === 'account-skill') return 'SKILL.md';
  return `${basename(thing.name, '.md')}.md`;
}

/** What is said once it is written. */
function written(thing: Found, who: For, to: string, t: Words): Message {
  const { kind, name } = thing;
  const text = [
    ...(who === 'everyone' ? [t.commit(shownPath(to))] : []),
    // A copy of the person's own is a plugin's, and so is its command.
    ...(who === 'me' && (kind === 'skill' || kind === 'account-skill' || kind === 'command') ? [t.command(plain(name))] : []),
  ];
  const typed = name.includes(' ') ? `"${name}"` : name;
  return { mark: 'done', title: t.written(kind, plain(name)), text, next: [{ say: t.editLater, commands: [`rein bring edit ${kind} ${typed}`] }] };
}

/** The draft of bringing `thing` for `who`; throws where rein would not write it. */
function draftToShow(thing: Found, who: For, { cwd, env }: DraftContext): CopyDraft {
  const draft = draftFor(cwd, env, thing, who);
  const { refused } = draft;
  // A copy of rein's own is there: the words for what others put in that place would be wrong.
  const has = thing.for === 'everyone' || (thing.for !== undefined && thing.kind === 'claude-md');
  if (refused?.why === 'there' && has) {
    throw refusal(({ bring }) => ({ mark: 'failed', title: bring.draft.nothingWritten, text: [bring.draft.broughtAlready(shownPath(refused.file))] }));
  }
  if (refused) refuse(refused);
  return draft;
}

/**
 * Shows what bringing `thing` for `who` would write, and writes it on a yes. Gives what to say of it; throws where rein does not write
 * it, and `MenuCancelled` on Ctrl+C.
 */
export async function bringCopy(thing: Found, who: For, context: DraftContext): Promise<Message> {
  const { texts } = context;
  const t = texts.bring.draft;
  const draft = draftToShow(thing, who, context);
  let text: string | undefined;
  let refusedText = false;
  // A copy of the person's own is what they asked for, and `remove` takes it out; what goes to everyone, or deletes a file, takes a choice.
  const first = who === 'me' && draft.dropped.length === 0 ? 'yes' : 'no';
  for (;;) {
    const answer = await askOnScreen<'yes' | 'edit' | 'no'>({
      about: 'bring',
      parts: draftParts(thing, who, draft, text ?? draft.text, texts),
      options: [{ value: 'yes', label: t.yes }, { value: 'edit', label: t.edit }, { value: 'no', label: t.no }],
      initialValue: refusedText ? 'edit' : first,
      keys: { ...texts.keys, back: t.escape },
    });
    if (answer === 'cancel') throw new MenuCancelled();
    if (answer === 'edit') {
      text = edited(text ?? draft.text, editedName(thing), context);
      continue;
    }
    if (answer !== 'yes') return { title: t.nothingWritten };
    const wrong = draft.write(text);
    if (!wrong) return written(thing, who, draft.to, t);
    if (text === undefined) refuse(wrong, true);
    // What they wrote in their editor is not thrown away: the reason, and the question again with their text.
    showMessage({ mark: 'failed', title: t.nothingWritten, text: [refusedWords(wrong, texts.bring, true)] });
    refusedText = true;
  }
}

/** Opens the copy of `thing` that a session takes, in the person's editor. */
export function editCopy(thing: Found, { cwd, env, texts }: DraftContext): Message {
  const t = texts.bring.draft;
  const file = thing.for === undefined ? undefined : copyPath(cwd, env, thing, thing.for);
  // A program, and rein's instructions, are read from where the person has them.
  if (file === undefined) return { title: thing.from && isNamed(thing.kind) ? t.readFromThere(thing.kind, shownPath(thing.from)) : t.noCopy(thing.kind, plain(thing.name)) };
  openEditor(file, env);
  return { mark: 'done', title: t.edited(shownPath(file)) };
}
