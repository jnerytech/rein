/**
 * Claude Code hook of every session rein starts with a persona (ADR 0037), so that the passwords of `.env` do not reach
 * the model by accident. `PreToolUse`: refuses a tool call that reads such a file or writes over its values, with exit 2
 * and what to do in its place. `UserPromptSubmit`: refuses a message that would send the file or one of its secrets.
 * On any failure it lets through: a broken guard must not stop all work. Its argument is the session's language.
 */
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Message } from '../message.js';
import { parseEnv, passwordForms, secretParts } from '../secret-env.js';
import { commandHits, isEnvFile, type Hit } from '../secret-reads.js';

/** What a file of a command, an address or a key holds, when asked: a bigger one is not looked into. */
const MAX_BYTES = 64 * 1024;

const COMMAND_TOOLS = new Set(['Bash', 'PowerShell', 'Monitor']);

export interface HookInput {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: { command?: unknown; file_path?: unknown; notebook_path?: unknown; path?: unknown; glob?: unknown };
  prompt?: unknown;
  cwd?: string;
}

/** The files the call names: what it would read, or write over. */
function toolHits({ tool_name: tool = '', tool_input: input = {} }: HookInput): Hit[] {
  if (COMMAND_TOOLS.has(tool)) {
    const shell = tool === 'PowerShell' ? 'powershell' : 'bash';
    return typeof input.command === 'string' ? commandHits(input.command, shell) : [];
  }
  const named = [input.file_path, input.notebook_path, input.path, input.glob].filter((word): word is string => typeof word === 'string' && isEnvFile(word));
  return named.map((word) => (tool === 'Write' ? { word, onto: true } : { word }));
}

const at = (cwd: string, word: string): string => resolve(cwd, word.replace(/^~(?=$|[/\\])/, homedir()));

/** The text of a regular file of at most `MAX_BYTES`; `''` when there is none. A pipe in its place is not waited on. */
function textOf(file: string): string {
  const stat = statSync(file, { throwIfNoEntry: false });
  return stat?.isFile() && stat.size <= MAX_BYTES ? readFileSync(file, 'utf8') : '';
}

/** A file git tracks is no secret: projects keep defaults there. Asked only when about to refuse. */
async function tracked(file: string): Promise<boolean> {
  const { runGit } = await import('../locations.js');
  return runGit(dirname(file), ['ls-files', '--error-unmatch', '--', basename(file)], { timeout: 3000 }).status === 0;
}

/** The first hit that is refused: `onto` only where there are values to lose. */
async function refusedHit(hits: readonly Hit[], cwd: string): Promise<Hit | undefined> {
  for (const hit of hits) {
    // Past what stands before the path: an option (`--env-file=`, `-F file=`), `@`, or `HEAD:` and `host:`.
    const word = hit.word.replace(/^(?:[\w-]+=|@|[\w.-]{2,}:)+/, '');
    const file = at(cwd, word);
    // A folder of that name, such as a Python environment, is no file of passwords.
    if (statSync(file, { throwIfNoEntry: false })?.isDirectory()) continue;
    if (hit.onto && !parseEnv(textOf(file)).some(({ value }) => value !== '')) continue;
    if (/[*?[]/.test(word) || !(await tracked(file))) return hit;
  }
  return undefined;
}

/** What a session reads when a tool call is refused: English, as every text of a session. */
const refusal = (onto: boolean): Message => ({
  mark: 'failed',
  title: 'The values of .env stay with the person.',
  text: onto ? ['Writing over that file would lose them. To add a line, use >>.'] : [],
  next: [
    { say: 'See the names:', commands: ['rein secret list'] },
    { say: 'Ask for one, which the person fills in:', commands: ['rein secret add <NAME> --for "<why>"'] },
    { say: 'Use them:', commands: ['rein secret run <NAME> -- <command>'] },
  ],
});

async function written(message: Message): Promise<string> {
  const { messageLines } = await import('../message.js');
  return messageLines(message, { width: undefined, colour: false, unicode: false }).join('\n');
}

/** Why the tool call is refused, or undefined when it may run. */
export async function toolRefusal(input: HookInput): Promise<string | undefined> {
  const hit = await refusedHit(toolHits(input), input.cwd ?? process.cwd());
  return hit ? written(refusal(hit.onto === true)) : undefined;
}

/**
 * A message of another session or of a background task, which the hook gets as well (seen with Claude Code 2.1.358):
 * `@` attaches nothing there, so one that only names `.env` would be lost.
 */
const NOT_TYPED = /^\s*<(?:cross-session-message|teammate-message|task-notification)/;

/** `word` without what a sentence puts after it. */
function unpunctuated(word: string): string {
  let end = word.length;
  while (end > 0 && '.,;:!)]}\'`'.includes(word[end - 1]!)) end--;
  return word.slice(0, end);
}

/** The first file of passwords that `@` would attach to the message. */
async function attached(prompt: string, cwd: string): Promise<string | undefined> {
  if (NOT_TYPED.test(prompt)) return undefined;
  for (const [, quoted, bare] of prompt.matchAll(/(?<![\w.@-])@(?:"([^"\n]+)"|([^\s"]+))/g)) {
    const word = unpunctuated((quoted ?? bare)!.replace(/#L\d+(?:-\d+)?/, ''));
    if (!isEnvFile(word)) continue;
    const file = at(cwd, word);
    if (statSync(file, { throwIfNoEntry: false })?.isFile() && !(await tracked(file))) return word;
  }
  return undefined;
}

/** A part of a name, between `_`, that ends like one of these says the value is a secret; `AUTHOR` and `KEYCLOAK` do not. */
const SECRET_ENDS = ['pass', 'password', 'passwd', 'pwd', 'secret', 'token', 'key', 'cred', 'creds', 'credential', 'credentials', 'auth', 'salt', 'dsn', 'conn', 'connection'];
/** A name whose last part is one of these says what its value is, not that it is secret. */
const SAYS_WHAT = new Set('user username name email mail domain host hostname server url uri endpoint realm id issuer audience region port path file dir type mode scope prefix algorithm'.split(' '));
/** A word such as `postgres`, also where it is a password of development: never looked for. */
const PLAIN_WORD = /^[a-z]+$/i;
/** A plain word, a path, an address with no password, an e-mail address or a host name: a message says these. */
const ORDINARY = [PLAIN_WORD, /^(?:\.{0,2}|~)\//, /^[a-z][a-z0-9+.-]{0,20}:\/\/[^@]*$/i, /^[^\s@]+@[\w-]+(?:\.[\w-]+)+$/, /^(?:[a-z\d-]+\.)+[a-z]{2,24}(?::\d+)?$/i];

function saysSecret(name: string): boolean {
  const parts = name.toLowerCase().split('_');
  if (SAYS_WHAT.has(parts.at(-1)!)) return false;
  // `PGPASS2` ends like `pass`.
  return parts.map((part) => part.replace(/\d{1,9}$/, '')).some((part) => part === 'pw' || SECRET_ENDS.some((end) => part.endsWith(end)));
}

/**
 * A value that looks made by a machine, whatever its name: 16 or more letters and digits with nothing between them, both
 * cases, and digits in more than one place. A region, a model, an id of a tenant or an ordinary name is none of this.
 */
const madeByMachine = (value: string): boolean =>
  value.length >= 16 && /^[A-Za-z\d+=]+$/.test(value) && /[a-z]/.test(value) && /[A-Z]/.test(value) && (value.match(/\d+/g)?.length ?? 0) > 1;

/**
 * What of a value is looked for in a message: from 8 characters, the password of an address, a key of a known form, a
 * value made by a machine, and the value of a name that says it is secret, unless it is one a message says anyway. A
 * message is never refused for saying `development` or `localhost`.
 */
function soughtIn(name: string, value: string, keys: readonly RegExp[]): string[] {
  const inAddress = new Set(passwordForms(value));
  const known = secretParts(value).filter((part) => inAddress.has(part) || madeByMachine(part) || keys.some((key) => key.test(part)));
  const named = saysSecret(name) && !ORDINARY.some((pattern) => pattern.test(value));
  return [...known, ...(named ? secretParts(value) : [])].filter((part) => [...part].length >= 8 && !PLAIN_WORD.test(part));
}

/** The name and file of the first secret of the project's files that the message holds, as it is or as an address spells it. */
async function held(prompt: string, cwd: string): Promise<{ name: string; file: string } | undefined> {
  const [{ readSecrets }, { KEYS }] = await Promise.all([import('../secret-entries.js'), import('../fs-util.js')]);
  for (const { name, value, also, file } of readSecrets(cwd).entries) {
    const sought = [value, ...also].flatMap((one) => soughtIn(name, one, KEYS));
    if (sought.some((part) => prompt.includes(part) || prompt.includes(encodeURIComponent(part.toWellFormed()))) && !(await tracked(file))) return { name, file };
  }
  return undefined;
}

/** Why the message is not sent, or undefined when it goes. In the language of the session: a person reads it. */
export async function promptRefusal(input: HookInput, lang: string): Promise<string | undefined> {
  const { prompt, cwd = process.cwd() } = input;
  if (typeof prompt !== 'string') return undefined;
  const file = await attached(prompt, cwd);
  const value = file === undefined ? await held(prompt, cwd) : undefined;
  if (file === undefined && !value) return undefined;
  const { textsFor } = await import('../menu-texts.js');
  const texts = textsFor(lang).secret;
  return written(value ? texts.promptValue(value.name, basename(value.file)) : texts.promptFile(file!));
}

async function main(): Promise<void> {
  const input = JSON.parse(readFileSync(0, 'utf8')) as HookInput;
  if (input.hook_event_name === 'UserPromptSubmit') {
    const reason = await promptRefusal(input, process.argv[2] ?? 'en');
    // Without the flag Claude Code writes the stopped message, value and all, into the session's record on this machine.
    const hookSpecificOutput = { hookEventName: 'UserPromptSubmit', suppressOriginalPrompt: true };
    if (reason) process.stdout.write(JSON.stringify({ decision: 'block', reason, hookSpecificOutput }));
    return;
  }
  const why = await toolRefusal(input);
  if (why) {
    process.stderr.write(`${why}\n`);
    process.exitCode = 2;
  }
}

// Any failure lets the call or the message go: the exit code stays 0.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main().catch(() => {});
