/**
 * What rein keeps to know which conversations a run of the curator may read (ADR 0026, note of 2026-12-28, section 3):
 * at each session, who had seen what was said so far, and a mark of every prompt rein wrote. No text of a conversation
 * is kept here, and no name of an account: only that two records are of the same one.
 */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, mkdirSync, readSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeAccount, claudeConfigDir, CONVERSATION_ID, transcriptFolder } from '../claude-store.js';
import { managedSettingsFile, scriptHook } from '../claude-settings.js';
import { ADDRESS_VAR, CREDENTIAL_ENV, PROVIDER_SWITCHES, readSettingsFile, SESSION_PROFILE_ENV, switchedOn, userSettingsFile } from '../connection.js';
import { openPlain, safeRead, writeJsonAtomic } from '../fs-util.js';
import { lookupProject, projectKeyDir } from '../project.js';
import type { Conversation, Span } from './history.js';

const ANTHROPIC = 'https://api.anthropic.com';
/** The most of a file rein reads, from its end: some hundred thousand records. */
const MAX_BYTES = 16 * 1024 * 1024;

export const historyDir = (key: string, env: NodeJS.ProcessEnv): string => join(projectKeyDir(key, env), 'history');
export const recordsFile = (key: string, env: NodeJS.ProcessEnv): string => join(historyDir(key, env), 'records.jsonl');
const promptsFile = (key: string, env: NodeJS.ProcessEnv): string => join(historyDir(key, env), 'prompts');
const stateFile = (key: string, env: NodeJS.ProcessEnv): string => join(historyDir(key, env), 'state.json');

export interface HistoryState {
  /** When the person was told that conversations are read. Without it none is. */
  told?: number;
  /** The curator is off, so nothing is read for it. */
  off?: boolean;
  /** The person chose a curator that does not read their conversations. */
  without?: boolean;
}

/** How the `source` of what was written from the person's words begins. */
export const SAID_BY = 'said by the person';

/** Whether conversations are recorded and read: the person was told, and neither switch says no. */
export const isRead = ({ told, off, without }: HistoryState): boolean => told !== undefined && !off && !without;

export function historyState(key: string, env: NodeJS.ProcessEnv): HistoryState {
  const read = safeRead(stateFile(key, env));
  try {
    const { told, off, without } = JSON.parse('text' in read ? read.text : '{}') as HistoryState;
    return { ...(typeof told === 'number' ? { told } : {}), ...(off === true ? { off } : {}), ...(without === true ? { without } : {}) };
  } catch {
    // A file rein cannot read says that nobody was told.
    return {};
  }
}

export function writeHistoryState(key: string, env: NodeJS.ProcessEnv, state: HistoryState): void {
  mkdirSync(historyDir(key, env), { recursive: true, mode: 0o700 });
  // What was said while it was off must be in no stretch: turned on again, the records start anew.
  const before = historyState(key, env);
  if ((before.off || before.without) && !state.off && !state.without) rmSync(recordsFile(key, env), { force: true });
  writeJsonAtomic(stateFile(key, env), state);
}

function append(key: string, env: NodeJS.ProcessEnv, file: string, line: string): void {
  mkdirSync(historyDir(key, env), { recursive: true, mode: 0o700 });
  const fd = openPlain(file, 'append', 0o600);
  try {
    writeSync(fd, `${line}\n`);
  } finally {
    closeSync(fd);
  }
}

/** The last lines of a file that only grows: one past the ceiling loses its oldest, and no more. */
function linesOf(file: string): string[] {
  let fd: number;
  try {
    fd = openPlain(file, 'read');
  } catch {
    return [];
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return [];
    const from = Math.max(0, stat.size - MAX_BYTES);
    const buffer = Buffer.alloc(stat.size - from);
    const lines = buffer.toString('utf8', 0, readSync(fd, buffer, 0, buffer.length, from)).split('\n');
    // The first of a tail may be half a line.
    return (from ? lines.slice(1) : lines).filter(Boolean);
  } finally {
    closeSync(fd);
  }
}

export const promptHash = (text: string): string => createHash('sha256').update(text.replaceAll(/\s+/g, ' ').trim()).digest('hex');

/** Keeps the mark of a prompt rein writes for a session of the project of `cwd`: it carries the person's mark and is not theirs. */
export function noteOwnPrompt(text: string, cwd: string, env: NodeJS.ProcessEnv = process.env): void {
  try {
    const { key } = lookupProject(cwd, env);
    // Of a command, what is read back from the conversation is what follows its name.
    const args = /^\/\S+\s+(\S[\s\S]*)$/.exec(text)?.[1];
    const kept = ownPrompts(key, env);
    for (const hash of [text, ...(args ? [args] : [])].map(promptHash)) {
      // The same words are typed again and again, as those that wake a member.
      if (!kept.has(hash)) append(key, env, promptsFile(key, env), hash);
    }
  } catch {
    // The session starts all the same. Its conversation may then give the curator a sentence of rein's own.
  }
}

export const ownPrompts = (key: string, env: NodeJS.ProcessEnv): Set<string> => new Set(linesOf(promptsFile(key, env)));

const hashOf = (parts: readonly string[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

/** The gateway of a session with a profile; undefined unless its address is one rein can hold another run to. */
function gatewayAccount(env: NodeJS.ProcessEnv, profile: string, address: URL | undefined): string | undefined {
  const [name, origin] = JSON.parse(profile) as [string, string];
  // A profile of Anthropic's own address signs in with a key or a token, and whose those are rein cannot tell.
  if (!origin || origin === ANTHROPIC) return undefined;
  // The profile's address, or this machine's where rein translates for it.
  return address?.origin === origin || address?.hostname === '127.0.0.1' ? hashOf([claudeConfigDir(env), 'gateway', name, origin]) : undefined;
}

export interface AccountOptions {
  /** Settings the session or the call has besides the files. */
  settings?: readonly object[];
  managed?: string;
}

/**
 * Who has seen what is said in a session with this environment in `cwd`, as a code that two records or a run are compared
 * by: the Claude Code folder with a claude.ai account and its organization, or with a gateway profile and its address.
 * Undefined where rein cannot tell, as with a key, a token or a cloud: what is said there is never read.
 */
export function accountOf(env: NodeJS.ProcessEnv, cwd: string, { settings = [], managed = managedSettingsFile() }: AccountOptions = {}): string | undefined {
  try {
    if (PROVIDER_SWITCHES.some((name) => switchedOn({ env }, name))) return undefined;
    const address = env[ADDRESS_VAR] ? new URL(env[ADDRESS_VAR]) : undefined;
    const profile = env[SESSION_PROFILE_ENV];
    if (profile) return gatewayAccount(env, profile, address);
    if ((address && address.origin !== ANTHROPIC) || CREDENTIAL_ENV.some((name) => env[name])) return undefined;
    // A key helper wins over the account that is signed in.
    const files = [userSettingsFile(env), join(cwd, '.claude', 'settings.json'), join(cwd, '.claude', 'settings.local.json'), managed];
    const all = [...settings, ...files.map((file) => (file ? readSettingsFile(file) : undefined))];
    if (all.some((one) => (one as { apiKeyHelper?: unknown } | undefined)?.apiKeyHelper)) return undefined;
    const { primaryApiKey, oauthAccount = {} } = claudeAccount(env);
    const who = [oauthAccount.emailAddress, oauthAccount.accountUuid, oauthAccount.organizationUuid];
    if (primaryApiKey || !who.every((one) => typeof one === 'string' && one !== '')) return undefined;
    return hashOf([claudeConfigDir(env), 'claude.ai', ...(who as string[])]);
  } catch {
    return undefined;
  }
}

export interface SessionRecord {
  session: string;
  /** The folder the session was started in. */
  cwd: string;
  at: number;
  account: string | null;
  /** The session opened here: it closes no stretch, as `claude` may have gone on with it outside rein since. */
  start?: true;
}

/** What Claude Code gives its hooks on standard input. */
export interface HookInput {
  hook_event_name?: unknown;
  session_id?: unknown;
  transcript_path?: unknown;
  source?: unknown;
}

/** One record of a session of the project `key`, at its start, after each answer and at its end. */
export function recordSession(key: string, input: HookInput, env: NodeJS.ProcessEnv, now: number = Date.now()): void {
  // Nothing before the person was told. And the words given to `claude -p` may be a script's.
  if (!isRead(historyState(key, env)) || env.CLAUDE_CODE_ENTRYPOINT === 'sdk-cli') return;
  const { session_id: session, transcript_path: file } = input;
  const cwd = env.CLAUDE_PROJECT_DIR;
  if (typeof session !== 'string' || !CONVERSATION_ID.test(session) || !cwd || lookupProject(cwd, env).key !== key) return;
  if (file !== join(transcriptFolder(claudeConfigDir(env), cwd), `${session}.jsonl`)) return;
  const source = input.hook_event_name === 'SessionStart' ? input.source : undefined;
  // A conversation that begins here has all of it from this session on.
  const begins = source === 'startup' || source === 'clear';
  const record: SessionRecord = { session, cwd, at: begins ? 0 : now, account: accountOf(env, cwd) ?? null, ...(begins || source === 'resume' ? { start: true } : {}) };
  append(key, env, recordsFile(key, env), JSON.stringify(record));
}

/** The accounts each recorded conversation was had with, by its id: for what `rein memory status` counts. */
export function recordedAccounts(key: string, env: NodeJS.ProcessEnv): Map<string, Set<string>> {
  const sessions = new Map<string, Set<string>>();
  for (const { session, account } of readRecords(key, env)) {
    const accounts = sessions.get(session) ?? new Set();
    if (account) accounts.add(account);
    sessions.set(session, accounts);
  }
  return sessions;
}

function readRecords(key: string, env: NodeJS.ProcessEnv): SessionRecord[] {
  return linesOf(recordsFile(key, env)).flatMap((line) => {
    try {
      const one = JSON.parse(line) as SessionRecord;
      return typeof one.cwd === 'string' && CONVERSATION_ID.test(one.session) && typeof one.at === 'number' ? [one] : [];
    } catch {
      return [];
    }
  });
}

/** The stretches between two records that follow one another and agree on `account`, joined where they touch. */
function spansOf(records: readonly SessionRecord[], account: string): Span[] {
  const spans: Span[] = [];
  let open: SessionRecord | undefined;
  for (const record of records) {
    if (!record.start && open?.account === account && record.account === account) {
      const last = spans.at(-1);
      if (last?.to === open.at) last.to = record.at;
      else spans.push({ from: open.at, to: record.at });
    }
    open = record;
  }
  return spans;
}

/**
 * The conversations of the project that a run of `account` may read, and where. Each file is found from the Claude Code
 * folder of the run itself and the session's folder, never taken from a record.
 */
export function conversationsOf(key: string, account: string, env: NodeJS.ProcessEnv): Conversation[] {
  const sessions = new Map<string, SessionRecord[]>();
  for (const record of readRecords(key, env)) {
    const file = join(transcriptFolder(claudeConfigDir(env), record.cwd), `${record.session}.jsonl`);
    sessions.set(file, [...(sessions.get(file) ?? []), record]);
  }
  return [...sessions].flatMap(([file, records]) => {
    const { cwd } = records[0]!;
    // A folder that is there and is another project's. One that is gone, as a member's worktree, was checked when recorded.
    if (existsSync(cwd) && lookupProject(cwd, env).key !== key) return [];
    const spans = spansOf(records, account);
    return spans.length ? [{ file, folder: transcriptFolder(claudeConfigDir(env), cwd), spans }] : [];
  });
}

/** The hooks of a session rein starts with a persona: the record at its start, after each answer, with no wait, and at its end. */
export function historyHooks(
  key: string,
  { node, platform, hook = fileURLToPath(new URL('../hooks/history-record.js', import.meta.url)) }: { node?: string; platform?: NodeJS.Platform; hook?: string } = {},
): { SessionStart: object[]; Stop: object[]; SessionEnd: object[] } {
  const run = scriptHook([hook, key], { node, platform });
  return { SessionStart: [{ hooks: [run] }], Stop: [{ hooks: [{ ...run, async: true }] }], SessionEnd: [{ hooks: [run] }] };
}
