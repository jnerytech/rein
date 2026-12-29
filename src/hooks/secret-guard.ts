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
import { parseEnv, soughtIn } from '../secret-env.js';
import { matched, nameMatches, searchedByGlob } from '../secret-glob.js';
import { commandHits, couldName, globParts, isEnvFile, type Hit } from '../secret-reads.js';

/** What a file of a command, an address or a key holds, when asked: a bigger one is not looked into. */
const MAX_BYTES = 64 * 1024;

const COMMAND_TOOLS = new Set(['Bash', 'PowerShell', 'Monitor']);

export interface HookInput {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: { command?: unknown; file_path?: unknown; notebook_path?: unknown; path?: unknown; glob?: unknown; output_mode?: unknown };
  prompt?: unknown;
  cwd?: string;
}

/** The files the call names: what it would read, or write over. */
function toolHits({ tool_name: tool = '', tool_input: input = {} }: HookInput): Hit[] {
  if (COMMAND_TOOLS.has(tool)) {
    const shell = tool === 'PowerShell' ? 'powershell' : 'bash';
    return typeof input.command === 'string' ? commandHits(input.command, shell) : [];
  }
  const named = [input.file_path, input.notebook_path, input.path].filter((word): word is string => typeof word === 'string' && isEnvFile(word));
  const hits: Hit[] = named.map((word) => (tool === 'Write' ? { word, onto: true } : { word }));
  if (typeof input.glob !== 'string') return hits;
  const from = typeof input.path === 'string' ? { from: input.path } : {};
  return [...hits, ...globHits(input.glob, input.output_mode === 'content').map((hit) => ({ ...hit, ...from }))];
}

/** Names a `.env` may have: a glob that matches one of them may reach such a file. */
const ENV_NAMES = ['.env', '.env.local', '.env.development', '.env.production', '.env.test', '.env.staging'];

/**
 * The parts of the Grep tool's `glob` to look up. A broad one such as `*` counts only where the search shows lines:
 * it is no way of asking for `.env`, and its list of names says no value.
 */
function globHits(glob: string, content: boolean): Hit[] {
  return globParts(glob).flatMap((part): Hit[] => {
    const hit: Hit = { word: part, pattern: true, glob: true };
    const last = part.split('/').at(-1)!;
    if (isEnvFile(part) || (last.startsWith('.') && couldName(part, false))) return [hit];
    return content && !last.startsWith('.') && ENV_NAMES.some((name) => nameMatches(last, name)) ? [{ ...hit, broad: true }] : [];
  });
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

/** Whether reading `file`, or writing over it, is refused. A folder of that name, such as a Python environment, is not. */
async function guarded(file: string, onto: boolean): Promise<boolean> {
  if (statSync(file, { throwIfNoEntry: false })?.isDirectory()) return false;
  if (onto && !parseEnv(textOf(file)).some(({ value }) => value !== '')) return false;
  // Git takes a `*` for a pattern of its own, so it is not asked about a name that has one.
  return /[*?[]/.test(basename(file)) || !(await tracked(file));
}

/**
 * What the files a pattern matches say of it, or undefined when it matches none. After a `cd` it is compared in that
 * folder and in the session's: a subshell, `cd -` or `popd` may have left it, and rein does not follow the shell.
 */
async function patternRefused({ word, onto, from, glob }: Hit, cwd: string, powershell: boolean): Promise<boolean | undefined> {
  const folder = from === undefined ? cwd : at(cwd, from);
  const search = { join: at, wanted: isEnvFile };
  const found = glob ? [searchedByGlob(word, folder, search)] : [...new Set([folder, cwd])].map((one) => matched(word, powershell, one, search));
  if (found.every((files) => files === undefined)) return undefined;
  for (const file of found.flatMap((files) => files ?? [])) if (await guarded(file, onto === true)) return true;
  return false;
}

/** The first hit that is refused: `onto` only where there are values to lose. */
async function refusedHit(hits: readonly Hit[], cwd: string, powershell: boolean): Promise<Hit | undefined> {
  for (const hit of hits) {
    const byFiles = hit.pattern ? await patternRefused(hit, cwd, powershell) : undefined;
    if (byFiles === true) return hit;
    if (byFiles === false) continue;
    // Past what stands before the path: an option (`--env-file=`, `-F file=`), `@`, or `HEAD:` and `host:`.
    const word = hit.word.replace(/^(?:[\w-]+=|@|[\w.-]{2,}:)+/, '');
    // A pattern that matches nothing here may stand for a file elsewhere: the word says so, or it goes.
    if (hit.pattern && !isEnvFile(word)) continue;
    if (await guarded(at(cwd, word), hit.onto === true)) return hit;
  }
  return undefined;
}

/** Why it was refused, where the call does not say so itself. */
function because({ onto, broad }: Hit): string[] {
  if (broad) return ['That glob searches .env too: narrow it, as with *.ts, or leave it out.'];
  return onto ? ['Writing over that file would lose them. To add a line, use >>.'] : [];
}

/** What a session reads when a tool call is refused: English, as every text of a session. */
const refusal = (hit: Hit): Message => ({
  mark: 'failed',
  title: 'The values of .env stay with the person.',
  text: because(hit),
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
  const hit = await refusedHit(toolHits(input), input.cwd ?? process.cwd(), input.tool_name === 'PowerShell');
  return hit ? written(refusal(hit)) : undefined;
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
