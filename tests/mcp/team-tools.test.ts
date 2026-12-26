import { execFile } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALL_MS, callTeamTool } from '../../src/mcp/team-tools.js';
import { LOCK_MS } from '../../src/team/notes.js';

// ADR 0022: how a call of a tool is refused, and what comes back from the process it runs in.

vi.mock('node:child_process', () => ({ execFile: vi.fn() }));

type Done = (err: (Error & { killed?: boolean }) | null, stdout: string) => void;
const stdin = { on: vi.fn(), end: vi.fn() };

/** The process of the next call ends like this. */
function childEnds(err: Parameters<Done>[0], stdout = ''): void {
  vi.mocked(execFile).mockImplementation(((_file: string, _args: string[], _options: object, done: Done) => {
    queueMicrotask(() => done(err, stdout));
    return { stdin };
  }) as unknown as typeof execFile);
}

let said: string[];
beforeEach(() => {
  vi.stubEnv('REIN_TEAM_RUN', 'shop-team-01');
  said = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((text) => (said.push(String(text)), true));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('a call of a tool of a team', () => {
  it.each([
    ['a tool it does not have', 'list_teams', {}, 'no_tool'],
    ['arguments that are no object', 'team_status', 'all', 'bad_argument'],
    ['arguments that are a list', 'team_status', [], 'bad_argument'],
    ['arguments that are nothing but null', 'send_message', null, 'bad_argument'],
    ['an argument it does not name', 'send_message', { to: 'lead', text: 'hi', from: 'developer-01' }, 'bad_argument'],
    ['an argument that is no text', 'send_message', { to: 'lead', text: 1 }, 'bad_argument'],
  ])('refuses %s without starting a process', async (_what, name, args, code) => {
    expect(await callTeamTool(name, args)).toMatchObject({ isError: true, code });
    expect(execFile).not.toHaveBeenCalled();
    expect(said).toEqual([`rein-team: ${code === 'no_tool' ? 'unknown tool' : name}: ${code}\n`]);
  });

  // Its process waits for the project's lock: killed while it waits, the session is not told that nothing was written.
  it('gives a process longer than a note waits for its turn', () => {
    expect(CALL_MS).toBeGreaterThanOrEqual(LOCK_MS + 30_000);
  });

  it('has nothing to call outside a team', async () => {
    vi.stubEnv('REIN_TEAM_RUN', '');
    expect(await callTeamTool('team_status', undefined)).toMatchObject({ code: 'no_team_session' });
    expect(execFile).not.toHaveBeenCalled();
  });

  it('runs it in a process that gets the tool, the session that asks and the arguments, and gives its answer', async () => {
    childEnds(null, '{"text":"delivered"}');
    expect(await callTeamTool('send_message', { to: 'lead', text: 'do not log me' })).toEqual({ text: 'delivered' });
    expect(vi.mocked(execFile).mock.calls[0]!.slice(0, 2)).toEqual([process.execPath, [expect.stringMatching(/team-call\.js$/), 'send_message', String(process.ppid)]]);
    expect(stdin.end).toHaveBeenCalledWith('{"to":"lead","text":"do not log me"}');
    // A child that ended before reading its input is told by its end, not by the pipe.
    const [event, onError] = stdin.on.mock.calls[0]!;
    expect(event).toBe('error');
    expect(() => (onError as () => void)()).not.toThrow();
    expect(said).toEqual([]);
  });

  it.each([
    ['took too long', Object.assign(new Error('timeout'), { killed: true }), '', 'no_answer'],
    ['failed', new Error('exit 1'), 'MARKED', 'internal'],
    ['wrote no answer', null, 'MARKED', 'internal'],
  ])('refuses when the process %s, with nothing of what it wrote', async (_what, err, stdout, code) => {
    childEnds(err, stdout);
    const answer = await callTeamTool('read_board', {});
    expect(answer).toMatchObject({ isError: true, code });
    expect(answer.text + said.join('')).not.toContain('MARKED');
    expect(said).toEqual([`rein-team: read_board: ${code}\n`]);
  });
});
