/**
 * The four tools of the memory curator (ADR 0026, note of 2026-12-28), which has no other: two look at the committed files,
 * two write down a proposal. Nothing here changes the memory. What is proposed goes to a file of rein's, and rein makes
 * candidates of it after the run (curator.ts). The ceilings are held here, not by the model.
 */
import { appendFileSync } from 'node:fs';
import { safeRead } from '../fs-util.js';
import { MAX_DESCRIPTION, MAX_NOTE_BYTES, NOTE_NAME, oneLine } from '../notes.js';
import { holdsEnvValue, splitsEnvValue } from '../secret-env.js';
import { clean } from '../shared/clean-text.js';
import { SAID_BY } from './history-record.js';
import { committedCheck, committedLines, committedText, hasPrivateKey, personalLine, repositoryPath, type Personal } from './checks.js';
import { looksLikeKey, MAX_PROPOSALS } from './curator-items.js';
import { MAX_RULE, ruleLine } from './preferences.js';
import { NoteRefusal, originOf, type Origin } from './written-note.js';

/** The name of its server in the run's settings. */
export const CURATOR_SERVER = 'curator';
/** The most looks at the code, counted apart from the proposals: what they took never leaves an item without its answer. */
export const MAX_LOOKS = 40;
/** Every call, refused ones too: a run that goes on asking in vain ends here. */
const MAX_CALLS = 80;
const MAX_FOUND = 40;
const MAX_LINES = 150;
const MAX_LINE = 300;
const MAX_REASON = 200;
const MAX_LOG_BYTES = 4 << 20;

/** What the tools of one run need to know: written by rein, read by the server. */
export interface Job {
  /** The repository, whose committed files are all that is read. */
  root: string;
  /** The names of the items the curator was given. */
  items: string[];
  /** The random part of the marks around text of others. */
  tag: string;
  /** Where each call is written down, one JSON a line. */
  log: string;
}

export type Proposal =
  /** `name` and `quote` are of one made from what the person said: the fact's own, and their words. */
  | ({ kind: 'rewrite'; item: string; description: string; text: string; name?: string; quote?: string } & Origin)
  | { kind: 'drop'; item: string; reason: string }
  | { kind: 'preference'; item: string; name: string; rule: string; quote?: string };

/** An item that is something the person said, not a text of the memory. */
export const SAID = 'said:';
/** The least of their words that is taken as theirs: fewer are in any sentence. */
export const MIN_QUOTE = 20;
const MAX_QUOTE = 500;

/** A line of the run's file. */
export interface Logged {
  tool: string;
  proposal?: Proposal;
}

const written = (description: string) => ({ type: 'string', description });
const ITEM = written('The id of the item it is about, as given.');
const QUOTE = written(`Only for a \`${SAID}\` item: the person's words exactly, at least ${MIN_QUOTE} characters, from their message and never from an answer.`);

export const CURATOR_TOOLS = [
  {
    name: 'find_in_code',
    description: `The lines of the committed files that hold a text, taken as it is (no pattern), as file:line: text. At most ${MAX_FOUND} lines.`,
    input: {
      type: 'object',
      properties: { text: written('A plain text of one line.'), path: written("A file or folder from the repository's root, to look only there.") },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_code',
    description: `Lines of one committed file, at most ${MAX_LINES} in a call.`,
    input: {
      type: 'object',
      properties: { file: written("The file, from the repository's root."), from: { type: 'integer', description: 'The first line, from 1. Default 1.' }, lines: { type: 'integer', description: 'How many. Default 60.' } },
      required: ['file'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose',
    description:
      'Propose a new text for one item, or to drop it. A new text needs description, text and source, and a check when a committed file shows it. To drop the item give only `drop`. One proposal for each item; another call decides.',
    input: {
      type: 'object',
      properties: {
        item: ITEM,
        drop: written('Only to drop it: why, in one sentence.'),
        description: written(`One line of at most ${MAX_DESCRIPTION} characters: when a later session should open the fact, or what it says.`),
        text: written('The whole new text, in Markdown.'),
        source: written('What shows it, one line of at most 100 characters.'),
        type: written('decision, learning (to check after 90 days; the default) or reference (after 180).'),
        paths: written('Files or folders between commas: a commit that changes one marks the fact to check.'),
        check_file: written('A committed file that holds check_text.'),
        check_text: written('One line of it, or a part of one, exactly as it is there: it must be gone once the fact is no longer true.'),
        name: written(`Only for a \`${SAID}\` item: the new fact's name, small letters, digits and hyphens.`),
        quote: QUOTE,
      },
      required: ['item'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_preference',
    description: "Propose a preference of the person's, only when an item gives it as their own words or decision. It waits for their yes.",
    input: {
      type: 'object',
      properties: { item: ITEM, name: written('Small letters, digits and hyphens.'), rule: written(`One line of at most ${MAX_RULE} characters.`), quote: QUOTE },
      required: ['item', 'name', 'rule'],
      additionalProperties: false,
    },
  },
] as const;

/** A refusal the curator reads and can act on. */
class Refusal extends Error {}
const refuse = (why: string): never => {
  throw new Refusal(why);
};

/** One line of a file as the curator sees it: the key and .env checks are on the whole line, before it is cut. */
function seen(line: string, values: readonly string[]): string {
  if (looksLikeKey(line)) return '[a line that looks like a key was left out]';
  if (holdsEnvValue(line, values)) return '[a line that holds a project secret was left out]';
  return clean(line).slice(0, MAX_LINE);
}

type Args = Record<string, unknown>;
const textOf = (args: Args, name: string): string => (typeof args[name] === 'string' ? args[name] : '');

/** The line the server writes in the run's file as it starts: a run without its tools is told from one that used none. */
export const STARTED = '{"started":true}\n';

function linesOf(file: string): object[] {
  const read = safeRead(file, MAX_LOG_BYTES);
  if (!('text' in read)) return [];
  return read.text.split('\n').flatMap((line) => {
    try {
      return line ? [JSON.parse(line) as object] : [];
    } catch {
      return [];
    }
  });
}

/** The calls of the run's file. */
export const readLog = (file: string): Logged[] => linesOf(file).filter((line): line is Logged => 'tool' in line);

export const serverStarted = (file: string): boolean => linesOf(file).some((line) => 'started' in line);

function findInCode({ root, tag }: Job, args: Args, values: readonly string[]): string {
  const text = textOf(args, 'text');
  if (!text.trim() || /[\0\n\r]/.test(text) || text.length > MAX_LINE) return refuse(`\`text\` is a plain text of one line, at most ${MAX_LINE} characters.`);
  const path = args.path === undefined ? undefined : pathOf(args, 'path');
  const found = committedLines(root, text, path) ?? refuse('git did not answer.');
  if (!found.length) return 'No committed file rein reads has that text there.';
  // A file whose whole committed text splits a project .env value across lines is left out entirely, as read_code does:
  // the per-line `seen` check only hides a value whole on one line, so a half from each of two narrow searches would
  // reach the model reassembled. Judged on the whole file once (cached), with no hint of why a match is missing. A file
  // rein cannot read whole (over the ceiling, or git did not answer) is left out too, as read_code refuses it: git grep
  // still finds its lines, so trusting it would show a half. With no values there is nothing to hide, and no file read.
  const splits = new Map<string, boolean>();
  const splitsFile = (file: string): boolean => {
    if (!values.length) return false;
    if (!splits.has(file)) {
      const whole = committedText(root, file);
      splits.set(file, whole === undefined || splitsEnvValue(whole, values));
    }
    return splits.get(file)!;
  };
  // Fill the window from matches whose file does not split a value, judging each file's whole text once: so only the
  // files that might be shown are read, not one per match of a common text.
  const shownFound: typeof found = [];
  let scanned = 0;
  for (; scanned < found.length && shownFound.length < MAX_FOUND; scanned++) {
    const one = found[scanned]!;
    if (!splitsFile(one.file)) shownFound.push(one);
  }
  if (!shownFound.length) return 'No committed file rein reads has that text there.';
  const rest = found.length - scanned;
  const more = rest > 0 ? `\n${rest} more: look in one folder, or for a longer text.` : '';
  const lines = shownFound.map((one) => `${clean(one.file)}:${one.line}: ${seen(one.text, values)}`);
  return `<code-${tag}>\n${lines.join('\n')}\n</code-${tag}>${more}`;
}

const pathOf = (args: Args, name: string): string => repositoryPath(textOf(args, name)) ?? refuse(`\`${name}\` is a path from the root of the repository, without "..".`);

function readCode({ root, tag }: Job, args: Args, values: readonly string[]): string {
  const file = pathOf(args, 'file');
  const text = committedText(root, file);
  // splitsEnvValue judges the whole file, as hasPrivateKey does: a value broken over lines is refused for the whole
  // file, so no narrower range can show a half of it. The message gives no hint of how the read was turned down.
  if (text === undefined || text.includes('\0') || hasPrivateKey(text) || splitsEnvValue(text, values)) return refuse('No committed text file of that name that rein reads: it is not there, is not committed, is a link, is too large, or may hold a secret.');
  const whole = (value: unknown, usual: number): number => (Number.isInteger(value) && (value as number) > 0 ? (value as number) : usual);
  const lines = text.replace(/\n$/, '').split('\n');
  const from = whole(args.from, 1);
  const shown = lines.slice(from - 1, from - 1 + Math.min(MAX_LINES, whole(args.lines, 60)));
  if (!shown.length) return refuse(`The file has ${lines.length} lines.`);
  const numbered = shown.map((line, i) => `${from + i}: ${seen(line, values)}`);
  return `<code-${tag}>\n${numbered.join('\n')}\n</code-${tag}>\n${lines.length} lines in the file.`;
}

/** Refuses a text rein would not write: what the model read may be in it. */
function refuseUnfit(text: string, who: Personal): void {
  if (looksLikeKey(text)) refuse('It holds what looks like a key: take it out.');
  const personal = personalLine(text, who);
  if (personal) refuse(`Line ${personal.line} holds ${personal.what}: write it without that.`);
}

function rewriteOf(job: Job, item: string, args: Args, who: Personal): Proposal {
  const description = oneLine(textOf(args, 'description'));
  const text = clean(textOf(args, 'text')).trim();
  if (!description || [...description].length > MAX_DESCRIPTION) refuse(`\`description\` is one line of 1 to ${MAX_DESCRIPTION} characters.`);
  if (!text || Buffer.byteLength(text) > MAX_NOTE_BYTES) refuse(`\`text\` is from 1 to ${MAX_NOTE_BYTES} bytes.`);
  const origin = originOf(args);
  refuseUnfit(text, who);
  refuseUnfit([description, origin.source, ...(origin.paths ?? []), origin.check?.file, origin.check?.text].filter(Boolean).join('\n'), who);
  if (origin.check && !committedCheck(job.root, origin.check)?.found) refuse('The check does not hold: no committed file of that name has that text on one line. Copy it exactly from the file, without the line number.');
  return { kind: 'rewrite', item, description, text, ...origin };
}

function newName(args: Args): string {
  const name = textOf(args, 'name');
  if (!NOTE_NAME.test(name) || name.includes('_') || name.length > 64) refuse('`name` is at most 64 small letters, digits and hyphens.');
  return name;
}

/** The person's words a proposal stands on. rein looks for them in what it read once the run ends. */
function quoteOf(args: Args, who: Personal): string {
  const quote = oneLine(textOf(args, 'quote'));
  if ([...quote].length < MIN_QUOTE || [...quote].length > MAX_QUOTE) refuse(`\`quote\` is the person's words exactly, ${MIN_QUOTE} to ${MAX_QUOTE} characters.`);
  refuseUnfit(quote, who);
  return quote;
}

/** A new fact from what the person said: rein says itself where it is from. */
function heardOf(job: Job, item: string, args: Args, who: Personal): Proposal {
  if (args.drop !== undefined) refuse('There is nothing to drop in what the person said: propose a fact or a preference, or leave it.');
  const name = newName(args);
  const quote = quoteOf(args, who);
  return { ...(rewriteOf(job, item, { ...args, source: SAID_BY }, who) as Extract<Proposal, { kind: 'rewrite' }>), name, quote };
}

function proposalOf(job: Job, tool: string, args: Args, who: Personal): Proposal {
  const item = job.items.find((one) => one === args.item) ?? refuse('`item` is not the id of an item you were given.');
  const said = item.startsWith(SAID);
  if (tool === 'propose_preference') {
    const name = newName(args);
    const rule = ruleLine(textOf(args, 'rule'));
    if (!rule || [...rule].length > MAX_RULE) refuse(`\`rule\` is one line of 1 to ${MAX_RULE} characters.`);
    refuseUnfit(rule, who);
    return { kind: 'preference', item, name, rule, ...(said ? { quote: quoteOf(args, who) } : {}) };
  }
  if (said) return heardOf(job, item, args, who);
  if (args.name !== undefined || args.quote !== undefined) refuse(`\`name\` and \`quote\` are for a \`${SAID}\` item.`);
  if (args.drop === undefined) return rewriteOf(job, item, args, who);
  if (args.text !== undefined) refuse('Give a new text or `drop`, not both.');
  const reason = oneLine(textOf(args, 'drop')).slice(0, MAX_REASON);
  if (!reason) refuse('`drop` says why, in one sentence.');
  refuseUnfit(reason, who);
  return { kind: 'drop', item, reason };
}

function propose(job: Job, tool: string, args: Args, who: Personal, before: readonly Logged[]): Proposal {
  const made = before.flatMap((one) => one.proposal ?? []);
  if (made.length >= MAX_PROPOSALS) refuse(`${MAX_PROPOSALS} proposals were made, which is the most of a run: end with your report.`);
  const proposal = proposalOf(job, tool, args, who);
  // One thing the person said may hold two facts.
  const nameOf = (one: Proposal): string => (one.item.startsWith(SAID) && 'name' in one ? (one.name ?? '') : '');
  const same = (one: Proposal): boolean => one.item === proposal.item && (one.kind === 'preference') === (proposal.kind === 'preference') && nameOf(one) === nameOf(proposal);
  if (made.some(same)) refuse('You already proposed something for this item.');
  return proposal;
}

const isLook = (tool: string): boolean => tool === 'find_in_code' || tool === 'read_code';
const looksLeft = (before: number): string => `\n${MAX_LOOKS - before - 1} looks left.`;

/** The answer to one call. Every call counts, a refused one too. */
export function callCuratorTool(job: Job, name: unknown, given: unknown, who: Personal, values: readonly string[] = []): { text: string; isError?: true } {
  const tool = CURATOR_TOOLS.find((one) => one.name === name);
  if (!tool) return { text: 'No tool with that name.', isError: true };
  // Counted in the file, so a server that is started again goes on from there.
  const before = readLog(job.log);
  if (before.length >= MAX_CALLS) return { text: `${MAX_CALLS} calls were made, which is the most of a run: end with your report.`, isError: true };
  const looks = before.filter((one) => isLook(one.tool)).length;
  if (isLook(tool.name) && looks >= MAX_LOOKS) return { text: `You have no look at the code left (${MAX_LOOKS} in a run). \`propose\` still works: decide each item by what you saw, and leave the ones you could not tell.`, isError: true };
  const logged: Logged = { tool: tool.name };
  try {
    const args = (given ?? {}) as Args;
    if (typeof args !== 'object' || Object.keys(args).some((key) => !Object.hasOwn(tool.input.properties, key))) refuse('This tool does not take these arguments.');
    if (tool.name === 'find_in_code') return { text: findInCode(job, args, values) + looksLeft(looks) };
    if (tool.name === 'read_code') return { text: readCode(job, args, values) + looksLeft(looks) };
    logged.proposal = propose(job, tool.name, args, who, before);
    return { text: 'Written down.' };
  } catch (err) {
    // Another error may hold what a file holds.
    const said = err instanceof Refusal || err instanceof NoteRefusal ? err.message : 'rein could not answer.';
    return { text: said, isError: true };
  } finally {
    appendFileSync(job.log, `${JSON.stringify(logged)}\n`, { mode: 0o600 });
  }
}
