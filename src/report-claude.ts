/**
 * What `rein report --claude` takes of Claude Code's debug logs (ADR 0035): only lines of known kinds, and of those only
 * the kind, the time and numbers or words from a list. Nothing of a line's text is copied, since taking out what looks
 * secret from free text always misses something: what hooks print, paths, names and addresses stay behind.
 */
import { closeSync, fstatSync, readSync } from 'node:fs';
import { openPlain } from './fs-util.js';
import { debugFiles } from './log.js';

/** The end of each file that is read, and the most lines a report takes. */
const TAIL_BYTES = 5 * 1024 * 1024;
export const MOST_LINES = 1000;

const TOOLS = new Set(['Agent', 'Bash', 'Edit', 'Glob', 'Grep', 'NotebookEdit', 'PowerShell', 'Read', 'Skill', 'Task', 'WebFetch', 'WebSearch', 'Write']);
function tool(name: string): string {
  if (TOOLS.has(name)) return name;
  return name.startsWith('mcp__') ? 'mcp' : 'other';
}
const CODES = new Set(['EACCES', 'ECONNREFUSED', 'ECONNRESET', 'ENOENT', 'ENOTFOUND', 'EPERM', 'ETIMEDOUT', 'tool_error', 'tool_shell_error', 'tool_timeout_error']);
const code = (word: string | undefined): string => (word !== undefined && CODES.has(word) ? word : 'other');
const STALLS = new Set(['api_first_byte', 'api_stream', 'hook', 'tool_dispatch_end', 'tool_dispatch_start']);

const lasted = (ms: string | undefined): string => (ms === undefined ? '' : ` ms=${ms}`);

/** A known kind of line: what its message looks like, and what of it is said. */
const KINDS: readonly [RegExp, (found: RegExpExecArray) => string][] = [
  [/^API error \(attempt (\d{1,3})\/\d{1,3}\): (\d{3})\b/, ([, attempt, status]) => `api-error status=${status} attempt=${attempt}`],
  [/^MCP server "([^"]{0,200})" Connection failed(?: \(([A-Z]{2,20})\))?/, ([, name, why]) => `mcp-failed server=${name!.startsWith('rein-team') ? 'rein' : 'other'} code=${code(why)}`],
  [/^(\w{1,80}) tool error \((\d{1,9})ms\): code=(\w{1,40})\b/, ([, name, ms, why]) => `tool-error tool=${tool(name!)} code=${code(why)} ms=${ms}`],
  [/^\[Stall\] (\w{1,40}) (?:.*?durationMs=(\d{1,9}))?/, ([, what, ms]) => `stall at=${STALLS.has(what!) ? what : 'other'}${lasted(ms)}`],
  [/^(\w{1,80}) tool permission denied\b/, ([, name]) => `permission-denied tool=${tool(name!)}`],
  [/^\[server-classifier\].*\bserver_no_result\b/, () => 'classifier-no-result'],
  [/^No conversation found with session ID\b/, () => 'no-conversation'],
  [/^\[STARTUP\] Loading MCP configs\b/, () => 'start'],
];

const LINE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?Z \[(DEBUG|INFO|WARN|ERROR)\] (.*)$/;

/** What the report says of one line of a debug log, or undefined for a line of no known kind. */
export function claudeLine(raw: string): string | undefined {
  const [, time, level, message] = LINE.exec(raw.slice(0, 2000)) ?? [];
  if (message === undefined) return undefined;
  for (const [pattern, say] of KINDS) {
    const found = pattern.exec(message);
    if (found) return `${time}Z ${say(found)}`;
  }
  return level === 'ERROR' ? `${time}Z error` : undefined;
}

/** The last `TAIL_BYTES` of a file, or '' when it cannot be read. */
function tail(file: string): string {
  try {
    const fd = openPlain(file, 'read');
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) return '';
      const chunk = Buffer.alloc(Math.min(stat.size, TAIL_BYTES));
      const read = readSync(fd, chunk, 0, chunk.length, stat.size - chunk.length);
      return chunk.subarray(0, read).toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return '';
  }
}

/** The known lines of the debug logs in `dir` from the day `oldest` on, the latest ones, under a heading for each session. */
export function claudeLines(dir: string, oldest: string): { lines: string[]; sessions: number; count: number } {
  const lines: string[] = [];
  let sessions = 0;
  let count = 0;
  // The newest files first, so that what is left out is the oldest. A file is chosen by when it was last written, not
  // by the folder of the day its session started: a team runs for days.
  const since = Date.parse(oldest);
  for (const { file } of debugFiles(dir).filter((one) => one.written >= since).sort((a, b) => b.written - a.written)) {
    if (count >= MOST_LINES) break;
    const found = tail(file)
      .split('\n')
      .flatMap((raw) => claudeLine(raw) ?? [])
      // Each line starts with its own time.
      .filter((line) => line.slice(0, oldest.length) >= oldest)
      .slice(-(MOST_LINES - count));
    if (!found.length) continue;
    count += found.length;
    // A session is told by its number: the file's name has the member's.
    lines.push(`session ${++sessions}:`, ...found);
  }
  return { lines, sessions, count };
}
