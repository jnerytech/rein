import { isProblem, messageLines, type Words } from '../../src/message.js';
import { mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { LocalizedError } from '../../src/errors.js';
import type { BypassWarning } from '../../src/claude-settings.js';
import type { LaunchHooks } from '../../src/launch.js';
import { noticeText } from '../../src/team/closing-notice.js';
import type { TeamPorts, RestartFrom } from '../../src/team/ports.js';
import { FakeClaudeStore } from './fake-claude-store.js';
import { FakeHost } from './fake-host.js';
import { FakeRunStore } from './fake-run-store.js';

/** `TeamPorts` made only of fakes, plus what they recorded. */
export interface FakePorts extends TeamPorts {
  runs: FakeRunStore;
  claude: FakeClaudeStore;
  host: FakeHost;
  /** Every `exec`, in order (the lead or a member's claude). */
  execs: { bin: string; args: string[]; hooks?: LaunchHooks }[];
  /** Every time a lead was to open again. */
  restarts: RestartFrom[];
  chdirs: string[];
  /** Every `mkdir`, in order. */
  mkdirs: string[];
  /** Every `writeNew`, in order; nothing is written. */
  writes: { file: string; text: string }[];
  /** Every `sessions.record`, as `<run> <session>`. */
  records: string[];
  /** The sessions whose last record says they can work with a member on another program. */
  marked: Set<string>;
  /** Sessions whose project context changed since they started. */
  outdated: Set<string>;
  info: string[];
  warnings: string[];
  /** Every `sleep`, in order; the fakes never wait. */
  sleeps: number[];
  /** Flags the fake `claude` lacks; every other one it takes. */
  unsupported: Set<string>;
  /** True: the fake `claude` does not run, so nothing is known of its flags. */
  isUnrunnable: boolean;
  /** `claude` is not installed. */
  isClaudeMissing: boolean;
  /** Whether `claude auth status` answers a claude.ai sign-in for a folder. */
  login: boolean;
  /** What a session that skips the permission checks meets. */
  bypass: BypassWarning;
  /** Every folder asked about. */
  asked: string[];
}

export function fakePorts(now: Date = new Date('2026-12-10T12:00:00Z'), env: NodeJS.ProcessEnv = {}): FakePorts {
  const execs: FakePorts['execs'] = [];
  const restarts: RestartFrom[] = [];
  const chdirs: string[] = [];
  const mkdirs: string[] = [];
  const writes: { file: string; text: string }[] = [];
  const records: string[] = [];
  const marked = new Set<string>();
  const outdated = new Set<string>();
  const info: string[] = [];
  const warnings: string[] = [];
  const sleeps: number[] = [];
  const unsupported = new Set<string>();
  const asked: string[] = [];
  // The team's default Claude Code folder is the test home's `~/.claude`: it exists, so a team can start in it.
  mkdirSync(join(homedir(), '.claude'), { recursive: true });
  return {
    runs: new FakeRunStore(),
    claude: new FakeClaudeStore(),
    host: new FakeHost(),
    // The host is tmux's, so the team runs on a system that has it. A test of native Windows sets its own.
    platform: 'linux',
    // The machine's own file of a company's MCP servers is not the test's.
    managedMcp: '/nonexistent/managed-mcp.json',
    // And such a system's folders keep the mode they are given, which NTFS does not: without this, no ignored file is copied there.
    ...(process.platform === 'win32' ? { machine: { keepsMode: () => true } } : {}),
    sessions: {
      record: (run, session, otherPrograms) => {
        records.push(`${run} ${session}`);
        if (otherPrograms) marked.add(`${run} ${session}`);
        else marked.delete(`${run} ${session}`);
      },
      takesOtherPrograms: (run, session) => marked.has(`${run} ${session}`),
      isContextOutOfDate: (_run, session) => outdated.has(session),
    },
    exec: (bin, args, hooks) => execs.push({ bin, args, hooks }),
    restart: (from) => void restarts.push(from),
    waits: () => false,
    chdir: (dir) => chdirs.push(dir),
    typedIn: process.cwd(),
    mkdir: (dir) => mkdirs.push(dir),
    writeNew: (file, text) => void writes.push({ file, text }),
    // A notice is recorded as a terminal of no width would show it: plain.
    // A message is recorded as a pipe would get it, one text for each.
    out: {
      info: (line) => info.push(line),
      warn: (line) => warnings.push(line),
      notice: (notice) => info.push(noticeText(notice, undefined, env)),
      // Through `info` and `warn` as they are now, so a test that replaces one gets the messages too.
      show(message) {
        this[isProblem(message) ? 'warn' : 'info'](messageLines(message, { width: undefined, colour: false, unicode: true }).join('\n'));
      },
    },
    requireClaude() {
      if (this.isClaudeMissing) throw new LocalizedError('"claude" not found.', (t) => t.claudeBin.notFound('claude'));
    },
    claudeSupports(flag) {
      return this.isUnrunnable ? undefined : !unsupported.has(flag);
    },
    // No git: a team in a fake folder shares it. A test of worktrees gives `realGit()` and a real repository.
    git: () => ({ ok: false, out: '', err: 'no git in this test' }),
    deviceOf: (path) => statSync(path).dev,
    // The projects of most tests are fake paths; a test of a folder that is gone says so.
    folderExists: () => true,
    signedIn(dir) {
      asked.push(dir);
      return this.login;
    },
    bypassWarnings() {
      return new Set([this.bypass]);
    },
    now: () => now,
    sleep: (ms) => sleeps.push(ms),
    env,
    execs,
    restarts,
    chdirs,
    mkdirs,
    writes,
    records,
    marked,
    outdated,
    info,
    warnings,
    sleeps,
    unsupported,
    isClaudeMissing: false,
    isUnrunnable: false,
    login: true,
    bypass: 'settled',
    asked,
  };
}

/** What was printed, a line each: a message in parts is one entry of `info` or `warnings`. */
export const linesOf = (printed: readonly string[]): string[] => printed.flatMap((text) => text.split('\n'));

/** The words a pipe gets of a part of a message. */
export const inPipe = (words: Words | undefined): string | undefined => (typeof words === 'object' ? words.piped : words);
