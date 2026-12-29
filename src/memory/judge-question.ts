/** The screen of one candidate a review left for the person (ADR 0026, note of 2026-12-28). */
import type { MenuTexts } from '../menu-texts.js';
import { keyLine, MAX_NOTE_BYTES } from '../notes.js';
import { personalLine, personalLines, type Personal } from './checks.js';
import type { Question, Shown } from './judge.js';
import { named } from './fact-question.js';
import { askOnScreen, explained, quoted, wrapped, type Part } from '../question-screen.js';

type Texts = MenuTexts['memory'];
type Judge = Texts['judge'];

export interface JudgeAsked {
  question: Question;
  index: number;
  total: number;
  who: Personal;
  /** git sees the facts' folder, so a personal line kept can be published. */
  seen: boolean;
}

/** `keep` is offered only where rein can write the file; `delete` only for one with a key. */
export type JudgeAnswer = 'keep' | 'discard' | 'delete' | 'later' | 'leave' | 'cancel';

/** A quoted part under its heading, or nothing without a text. */
function part(t: Judge, heading: string, text: string | undefined, what: keyof Judge['aboveParts'], marked?: ReadonlySet<number>): Part[] {
  if (!text) return [];
  const lines = quoted(text, t.empties, marked);
  return [...(heading ? [heading] : []), { lines, above: t.above(t.aboveParts[what], lines.length) }];
}

/** What is personal in the file, by the line of the text or else the field, and the lines of the text to mark. */
function personal(t: Judge, { note, body }: Shown, who: Personal): { found: string[]; lines: Set<number> } {
  const inText = personalLines(body, who);
  const fields = {
    description: note.description,
    source: note.source,
    paths: note.paths?.join('\n'),
    check: note.check ? `${note.check.file}\n${note.check.text}` : undefined,
  };
  const found = [
    ...inText.map((one) => t.why.holds(t.why.line(one.line), t.why.what(one.what))),
    ...Object.entries(fields).flatMap(([field, text]) => {
      const one = text === undefined ? undefined : personalLine(text, who);
      return one ? [t.why.holds(t.why.fields[field as keyof typeof fields], t.why.what(one.what))] : [];
    }),
  ];
  return { found, lines: new Set(inText.map((one) => one.line)) };
}

/** Why it is here, in the person's language, and the review's own words quoted. */
function reason(t: Judge, { kind, why, against }: Question, found: readonly string[]): Part[] {
  // Its reason is the curator's alone.
  if (kind === 'drop') return [];
  // What rein cannot write says what rein holds against it, unless that is its size.
  if (kind === 'refused' && why.code !== 'long') return [t.why.refused(against?.why ?? why.code)];
  switch (why.code) {
    case 'personal':
      return found.length ? [t.why.leftToYou(found.join('; '))] : [t.why.silent];
    case 'old':
      return [t.why.leftToYou(t.why.old)];
    case 'said':
      return part(t, t.why.said, why.words, 'said');
    case 'known':
      return [t.why.known(named(why.fact))];
    case 'unchecked':
      return [t.why.unchecked(named(why.file))];
    case 'program':
      return [t.why.program(named(why.program))];
    case 'long':
      return [t.why.long(against?.bytes ?? 0, MAX_NOTE_BYTES)];
    case 'discard':
    case 'change':
    case 'silent':
    case 'unfit':
    case 'heard':
      return [t.why[why.code]];
    default:
      // A key has a screen of its own, and `twice` is asked as `unfit`.
      return [];
  }
}

/** The person's own words a candidate was taken from, to read beside it, and what keeping it can publish. */
function theirWords(t: Judge, { heard }: Question, seen: boolean): Part[] {
  if (!heard) return [];
  return [
    ...(heard.words === undefined ? wrapped(t.wordsGone) : part(t, t.youSaid, heard.words, 'yours')),
    ...(seen ? wrapped(t.privateToGit) : []),
  ];
}

/** That no model read the text, or that rein does not know. */
function unread(t: Judge, { why, read }: Question): string[] {
  if (why.code === 'old') return [t.unknownModel];
  // A model wrote it from the person's words, which the reason says: "none read it" would mislead.
  if (why.code === 'heard') return [];
  return read ? [] : [t.noModel];
}

/** The screen's parts for a file that is shown. */
function shownParts(t: Judge, { question, who, seen }: JudgeAsked, file: Shown): Part[] {
  const { note, body } = file;
  const { found, lines } = personal(t, file, who);
  // A field that holds something personal has the mark of the text on that line.
  const field = (heading: string, value: string | undefined, what: keyof Judge['aboveParts']): Part[] =>
    part(t, heading, value, what, new Set(personalLines(value ?? '', who).map((one) => one.line)));
  const { old, change } = question;
  // What was left for another reason still says what is personal in it.
  const also = question.why.code !== 'personal' && found.length ? [t.why.leftToYou(found.join('; '))] : [];
  const changed: Part[] = change
    ? [...part(t, t.changes, change.find, 'change'), ...part(t, t.to, change.put, 'change'), ...part(t, t.after, body, 'after', lines)]
    : part(t, t.replaces, old?.body, 'old');
  return [
    ...(change ? [] : part(t, '', body, 'text', lines)),
    '',
    ...wrapped(t.name(file.name, note.author === undefined ? undefined : named(note.author))),
    ...field(t.description, note.description, 'description'),
    ...field(t.source, note.source, 'source'),
    ...field(t.paths, note.paths?.join('\n'), 'paths'),
    ...field(t.check, note.check ? `${note.check.file}: ${note.check.text}` : undefined, 'check'),
    '',
    ...theirWords(t, question, seen),
    ...changed,
    ...[
      ...reason(t, question, found),
      ...part(t, question.kind === 'drop' ? t.why.drops : t.why.look, question.look, 'said'),
      // Whatever it was left for, that a program wrote it is said.
      ...(note.program === undefined || question.why.code === 'program' ? [] : [t.why.program(named(note.program))]),
      ...also,
      ...unread(t, question),
    ].flatMap<Part>((said) => (typeof said === 'string' ? wrapped(said) : [said])),
    ...(found.length ? [t.marked] : []),
    ...(question.removed ? [t.hidden(question.removed)] : []),
    ...(found.length && seen ? [t.gitSees] : []),
    ...(question.targetChanged ? [t.targetChanged] : []),
  ];
}

/** Asks about one candidate. Enter alone decides nothing: the choice starts on "later". */
export function askJudgeTerminal(texts: Texts, asked: JudgeAsked): Promise<JudgeAnswer> {
  const t = texts.judge;
  const { question, index, total } = asked;
  const titles = { offer: t.title, refused: t.refusedTitle, drop: t.dropTitle };
  const drop = question.kind === 'drop';
  // All in one column, those of the other screens too.
  const all = explained([
    { value: 'keep' as const, label: t.keep, hint: drop ? t.staysHint : t.keepHint },
    { value: 'discard' as const, label: drop ? t.takeOut : t.discard, hint: drop ? t.takeOutHint : t.discardHint },
    { value: 'delete' as const, label: t.delete, hint: t.deleteHint },
    { value: 'later' as const, label: t.later, hint: t.laterHint },
  ]);
  const options = (...values: ('keep' | 'discard' | 'delete' | 'later')[]) => all.filter((option) => values.includes(option.value));
  const screen =
    question.kind === 'key'
      ? {
          parts: [t.keyTitle(index, total), '', t.holdsKey(keyLine(question.id) === undefined ? question.id : t.noName), t.revoke],
          options: options('delete', 'later'),
        }
      : {
          parts: [titles[question.kind](index, total), '', ...shownParts(t, asked, question.file!)],
          options: question.kind === 'refused' ? options('discard', 'later') : options('keep', 'discard', 'later'),
        };
  return askOnScreen<'keep' | 'discard' | 'delete' | 'later'>({ about: 'judge', ...screen, initialValue: 'later', keys: t.keys });
}
