/**
 * One call of a tool of a team (ADR 0022), in a process of its own that team-tools.ts starts and reads:
 * `node <this file> <tool> <pid of the session>`, with the arguments as JSON on standard input, and the answer as JSON on
 * standard output. The team comes from `REIN_TEAM_RUN`. The sender is the live Claude Code session of that process,
 * else the one `CLAUDE_CODE_SESSION_ID` names; like every sender of `tell`, it is a claim.
 */
import { readFileSync } from 'node:fs';
import { keepGitPlaces } from '../locations.js';
import { realPorts, type TeamPorts } from '../team/ports.js';
import { writeNote, type NoteRequest } from '../team/notes.js';
import { NoteRefusal } from '../memory/written-note.js';
import { tell, TellRefusal, UseSendMessage } from '../team/tell.js';
import { refusal, type TeamAnswer } from './team-tools.js';
import { clean } from './text.js';
import { callTool } from './tools.js';

/**
 * rein's ports for a call of the session whose process is `pid`. What rein would print of a team goes nowhere: standard
 * output carries the answer.
 */
function ports(pid: number): TeamPorts {
  const real = { ...realPorts(), out: { info: () => {}, warn: () => {}, notice: () => {}, show: () => {} } };
  // `/clear` gives the session a new id and does not start the server again, so the variable may name a session that is
  // gone. The process is still the same: whatever session it is now is the sender, in this team or not. The variable is
  // for when no live session is found there.
  const own = real.claude.liveSessions().find((session) => session.pid === pid)?.id;
  return own ? { ...real, env: { ...real.env, CLAUDE_CODE_SESSION_ID: own } } : real;
}

function sendMessage(to: string, text: string, pid: number): TeamAnswer {
  try {
    return { text: clean(tell(to, text, ports(pid)).line) };
  } catch (err) {
    // Not a failure: the sender has a quicker way, and this says which.
    if (err instanceof UseSendMessage) return { text: clean(err.message) };
    return refusal(err instanceof TellRefusal ? err.code : 'internal');
  }
}

function note(request: NoteRequest, pid: number): TeamAnswer {
  // This process writes one note and ends.
  keepGitPlaces();
  try {
    return { text: clean(writeNote(request, ports(pid))) };
  } catch (err) {
    return err instanceof NoteRefusal ? { text: clean(`${err.message} (${err.code})`), isError: true, code: err.code } : refusal('internal');
  }
}

/** `team_status` and `read_board` of `rein mcp`, for the session's own team. */
function ofOwnTeam(name: string, pid: number): TeamAnswer {
  const { result, error } = callTool(name, { team: process.env.REIN_TEAM_RUN }, { ports: ports(pid) });
  return error ? { text: `${error.message} (${error.code})`, isError: true, code: error.code } : { text: JSON.stringify(result) };
}

function answer(tool: string, pid: number): TeamAnswer {
  try {
    const args = JSON.parse(readFileSync(0, 'utf8')) as { to: string } & NoteRequest;
    if (tool === 'send_message') return sendMessage(args.to, args.text, pid);
    return tool === 'write_note' ? note(args, pid) : ofOwnTeam(tool, pid);
  } catch {
    return refusal('internal');
  }
}

// A message of rein's or of node may hold what a file holds: the server reads the answer alone.
for (const method of ['log', 'info', 'debug', 'warn', 'error'] as const) console[method] = () => {};
const [tool = '', pid = ''] = process.argv.slice(2);
process.stdout.write(JSON.stringify(answer(tool, Number(pid))));
