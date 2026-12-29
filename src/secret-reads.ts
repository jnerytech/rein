/**
 * Which `.env` files a tool call of a session would read or write over (ADR 0037). It reads a command as far as
 * accidents go: a program it does not know passes, and so does a name built in parts. Imports nothing.
 */

/** A part of a name that says the file holds no secret. */
const NO_SECRET = /^(?:example|sample|template|dist|defaults|schema)$/i;
/** `.env`, or `.env` and more, at the end of a path, an option (`--file=.env`), `@.env` or `HEAD:.env`. */
const ENV_END = /(?:^|[/\\=@:])\.env((?:[.*?[][^/\\]*)?)$/i;

/** Whether `word` names a file that holds passwords: `.env` or `.env.<anything>`, not an example of one. */
export function isEnvFile(word: string): boolean {
  const found = ENV_END.exec(word);
  return found !== null && !found[1]!.split('.').some((part) => NO_SECRET.test(part));
}

export interface Hit {
  /** The word that names the file, as the command has it. */
  word: string;
  /** The command writes over the file without reading it: it matters only where the file has values. */
  onto?: true;
}

const BACKSLASH = '\u005C';

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));

const READS = words(
  'cat tac nl less more head tail bat batcat sed awk gawk mawk grep egrep fgrep rg ag ugrep strings xxd od hexdump base64 base32 cut sort uniq diff comm paste fold rev tr dd jq yq column view vi vim nano emacs source . type get-content gc select-string sls',
);
/** Their first word that is no option is what to look for, not a file. */
const PATTERN_FIRST = /^(?:[efu]?grep|rg|ag|sed|[gm]?awk|jq|yq|select-string|sls)$/;
const COPIES = words('cp mv ln install rsync scp tar zip 7z curl wget copy move copy-item move-item cpi mi');
/** The last word of these is where the file goes, not one they read. */
const DESTINATION_LAST = words('cp mv ln install rsync scp copy move copy-item move-item cpi mi');
/** Programs that write over the files they are given, unless told to add to them. */
const WRITES = words('tee set-content out-file sc');
const WRAPPERS = words('sudo command builtin exec time nohup nice xargs env stdbuf timeout do then else');
const GIT_SHOWS = words('show diff grep cat-file hash-object blame log');
const SHELLS = /^(?:sh|bash|zsh|dash|pwsh|powershell)$/;
const RUNS_CODE = /^(?:node|bun|deno|python[\d.]*|ruby|perl|php|sh|bash|zsh|dash|pwsh|powershell)$/;
const CODE_FLAG = /^(?:-[a-z]*c|-e|-p|-pe|-ne|--eval|--print|-r|-command)$/i;
/** `.env` named in the text of a program. */
const NAMED_IN_CODE = /(?<![\w.-])\.env(?!\w)(?!\.(?:example|sample|template|dist|defaults|schema)\b)/i;

interface Segment {
  words: string[];
  /** The files `>` writes over. */
  over: string[];
  /** The files `<` reads. */
  from: string[];
  /** `||` stands before it. */
  otherwise: boolean;
}

interface Token {
  text?: string;
  operator?: string;
}

/** The text between the quote at `from` and the one that closes it, and where that one is. */
function quoted(command: string, from: number, escape: string): [string, number] {
  const quote = command[from]!;
  let text = '';
  let i = from + 1;
  for (; i < command.length && command[i] !== quote; i++) {
    if (quote === '"' && command[i] === escape && i + 1 < command.length) i++;
    text += command[i]!;
  }
  return [text, i];
}

/** The words of `command`, quotes taken out, and its operators one character at a time; a line break is `;`. */
function tokens(command: string, escape: string): Token[] {
  const found: Token[] = [];
  let word: string | undefined;
  const add = (text: string): void => {
    word = (word ?? '') + text;
  };
  const end = (): void => {
    if (word !== undefined) found.push({ text: word });
    word = undefined;
  };
  // A line that goes on is one line.
  const line = command.replaceAll(`${escape}\n`, '');
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === '"' || c === "'") {
      const [text, closed] = quoted(line, i, escape);
      add(text);
      i = closed;
    } else if (c === escape) add(line[++i] ?? '');
    else if (c === '\n' || '|;&()<>`'.includes(c)) {
      // `$(`, and the number of `2>`, are no words.
      const part = (c === '(' && word === '$') || ((c === '>' || c === '<') && /^\d$/.test(word ?? ''));
      if (part) word = undefined;
      end();
      found.push({ operator: c === '\n' ? ';' : c });
    } else if (/\s/.test(c)) end();
    else add(c);
  }
  end();
  return found;
}

/** Takes the redirection that begins at `from` into `into`, and answers where it ends. */
function redirect(list: readonly Token[], from: number, into: Segment): number {
  const reads = list[from]!.operator === '<';
  const more = reads ? ['<'] : ['>', '|', '&'];
  let last = from;
  while (more.includes(list[last + 1]?.operator ?? '')) last++;
  // `<<` is a text of the command itself, and `<<<` one of its words.
  const target = reads && last > from ? undefined : list[last + 1]?.text;
  if (target === undefined) return last;
  if (reads) into.from.push(target);
  // `>>` adds, and loses nothing.
  else if (list[from + 1]?.operator !== '>') into.over.push(target);
  return last + 1;
}

/** The commands of a line, one for each pipe or list, with their redirections apart. */
function segments(list: readonly Token[]): Segment[] {
  const found: Segment[] = [];
  let now: Segment = { words: [], over: [], from: [], otherwise: false };
  for (let i = 0; i < list.length; i++) {
    const { text, operator } = list[i]!;
    if (text !== undefined) now.words.push(text);
    else if (operator === '<' || operator === '>') i = redirect(list, i, now);
    else {
      const otherwise = operator === '|' && list[i + 1]?.operator === '|';
      if (otherwise) i++;
      found.push(now);
      now = { words: [], over: [], from: [], otherwise };
    }
  }
  found.push(now);
  return found;
}

/** `command` without the text of each here-document that no shell reads; its `$(…)` still runs, and is kept. */
function withoutHeredocs(command: string): string {
  const kept: string[] = [];
  const waiting: { end: string; expands: boolean }[] = [];
  for (const line of command.split('\n')) {
    const [now] = waiting;
    if (now) {
      if (line.trim() === now.end) waiting.shift();
      else if (now.expands) kept.push(...[...line.matchAll(/\$\([^()]*\)|`[^`]*`/g)].map((found) => found[0]));
      continue;
    }
    kept.push(line);
    if (/\b(?:sh|bash|zsh|dash|ssh|pwsh|powershell)\b/.test(line)) continue;
    for (const [, quote, end] of line.matchAll(/(?<!<)<<-?\s*(["']?)([A-Za-z_]\w*)\1/g)) waiting.push({ end: end!, expands: !quote });
  }
  return kept.join('\n');
}

/** The program a segment runs and its arguments, past assignments and wrappers such as `sudo` and `timeout 5`. */
function programOf(list: readonly string[]): { program: string; args: string[] } {
  let i = 0;
  while (i < list.length && (/^\w+=/.test(list[i]!) || WRAPPERS.has(list[i]!) || (i > 0 && WRAPPERS.has(list[i - 1]!) && /^[-\d]/.test(list[i]!)))) i++;
  const program = (list[i] ?? '').split(/[/\\]/).at(-1)!.toLowerCase() || (list[i] ?? '');
  return { program: program.replace(/\.exe$/, ''), args: list.slice(i + 1) };
}

const hits = (list: readonly string[]): Hit[] => list.filter(isEnvFile).map((word) => ({ word }));
const written = (list: readonly string[]): Hit[] => list.filter(isEnvFile).map((word) => ({ word, onto: true }));

/** `args` without what an option of `tar`, `zip` or `rsync` leaves out of the copy. */
function copied(args: readonly string[]): string[] {
  const left = new Set(['--exclude', '-x', '-exclude']);
  return args.filter((arg, i) => !arg.startsWith('--exclude') && !left.has(args[i - 1]?.toLowerCase() ?? ''));
}

function copies(program: string, args: readonly string[]): Hit[] {
  const list = copied(args);
  if (!DESTINATION_LAST.has(program)) return hits(list);
  const plain = list.filter((arg) => !arg.startsWith('-'));
  const keeps = list.some((arg) => arg === '--no-clobber' || /^-[a-zA-Z]*n/.test(arg));
  const forced = program !== 'ln' || list.some((arg) => arg === '--force' || /^-[a-zA-Z]*f/.test(arg));
  return [...hits(plain.slice(0, -1)), ...(plain.length < 2 || keeps || !forced ? [] : written(plain.slice(-1)))];
}

/** A program given text to run: a shell's is read as a command, another's is searched for the name. */
function inCode(program: string, args: readonly string[]): Hit[] {
  const at = args.findIndex((arg) => CODE_FLAG.test(arg));
  const text = at < 0 || !RUNS_CODE.test(program) ? undefined : args[at + 1];
  if (text === undefined) return [];
  if (SHELLS.test(program)) return commandHits(text, program);
  const named = NAMED_IN_CODE.exec(text);
  return named ? [{ word: '.env' }] : [];
}

function segmentHits({ words: list, over, from }: Segment): Hit[] {
  const { program, args } = programOf(list);
  const found = [...hits(from), ...written(over)];
  if (program === 'eval') return [...found, ...commandHits(args.join(' '))];
  if (program === 'git') {
    const sub = args.find((arg) => !arg.startsWith('-'));
    return sub !== undefined && GIT_SHOWS.has(sub) ? [...found, ...hits(args)] : found;
  }
  if (COPIES.has(program)) return [...found, ...copies(program, args)];
  if (WRITES.has(program)) return [...found, ...(args.some((arg) => /^(?:-a|--append|-append)$/i.test(arg)) ? [] : written(args))];
  if (READS.has(program)) {
    const pattern = PATTERN_FIRST.test(program) && !args.some((arg) => /^(?:-e|-f|--regexp|--file)/.test(arg)) ? args.findIndex((arg) => !arg.startsWith('-')) : -1;
    return [...found, ...hits(args.filter((_, i) => i !== pattern))];
  }
  return [...found, ...inCode(program, args)];
}

/** Whether `before` asks if `word` is there, so that what follows `||` runs only when it is not. */
function asksFor(before: Segment | undefined, word: string): boolean {
  const [program, ...args] = before?.words ?? [];
  return (program === '[' || program === '[[' || program === 'test') && args.some((arg, i) => (arg === '-f' || arg === '-e' || arg === '-s') && args[i + 1] === word);
}

/** The files of passwords a command would read or write over. `shell`: PowerShell's backslash is part of a path. */
export function commandHits(command: string, shell = 'bash'): Hit[] {
  // `$(…)` inside quotes still runs.
  const inside = [...command.matchAll(/"((?:[^"\\]|\\.)*)"/g)].flatMap(([, quoted]) => [...quoted!.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)].flatMap((found) => commandHits(found[1] ?? found[2]!, shell)));
  const list = segments(tokens(withoutHeredocs(command), /^(?:pwsh|powershell)$/i.test(shell) ? '`' : BACKSLASH));
  return [...inside, ...list.flatMap((segment, i) => segmentHits(segment).filter((hit) => !(hit.onto && segment.otherwise && asksFor(list[i - 1], hit.word))))];
}
