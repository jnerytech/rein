import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callTool } from '../../src/mcp/tools.js';
import { NoteRefusal } from '../../src/memory/written-note.js';
import { writeNote } from '../../src/team/notes.js';
import { realPorts } from '../../src/team/ports.js';
import { tell, TellRefusal, UseSendMessage } from '../../src/team/tell.js';

// ADR 0022: the process of one call. It runs when it is imported, so each call imports it anew.

const given = vi.hoisted(() => ({ input: '' }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  // Descriptor 0 is the call's standard input.
  const readFileSync = (...args: Parameters<typeof fs.readFileSync>) => (args[0] === 0 ? given.input : fs.readFileSync(...args));
  return { ...fs, readFileSync };
});
vi.mock('../../src/team/ports.js', () => ({ realPorts: vi.fn() }));
vi.mock('../../src/team/tell.js', async (original) => ({ ...(await original<object>()), tell: vi.fn() }));
vi.mock('../../src/mcp/tools.js', () => ({ callTool: vi.fn() }));
// One class for the test and for the module it loads again.
vi.mock('../../src/memory/written-note.js', async (original) => ({ ...(await original<object>()) }));
vi.mock('../../src/team/notes.js', async (original) => ({ ...(await original<object>()), writeNote: vi.fn() }));

const methods = ['log', 'info', 'debug', 'warn', 'error'] as const;
const own = Object.fromEntries(methods.map((method) => [method, console[method]]));
const argv = process.argv;

/** What the call writes to standard output, started by the session of the process `pid`. */
async function call(tool: string, args: unknown, pid = 100): Promise<unknown> {
  given.input = typeof args === 'string' ? args : JSON.stringify(args);
  process.argv = ['node', 'team-call.js', tool, String(pid)];
  let out = '';
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((text) => ((out += String(text)), true));
  vi.resetModules();
  try {
    await import('../../src/mcp/team-call.js');
  } finally {
    write.mockRestore();
  }
  return JSON.parse(out);
}

const env = { REIN_TEAM_RUN: 'shop-team-01', CLAUDE_CODE_SESSION_ID: 'id-before-the-clear' };

beforeEach(() => {
  vi.stubEnv('REIN_TEAM_RUN', env.REIN_TEAM_RUN);
  vi.mocked(realPorts).mockReturnValue({ env, claude: { liveSessions: () => [{ pid: 100, id: 'id-now' }] } } as unknown as ReturnType<typeof realPorts>);
});
afterEach(() => {
  process.argv = argv;
  Object.assign(console, own);
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const portsUsed = () => vi.mocked(tell).mock.calls[0]![2];

describe('the process of one call of a tool', () => {
  it('sends as the session that process is now, and prints nothing but the answer', async () => {
    vi.mocked(tell).mockImplementation((_to, _text, ports) => {
      ports.out.info('MARKED');
      ports.out.warn('MARKED');
      ports.out.notice({} as never);
      console.log('MARKED');
      return { line: 'queued\u001b[2J' } as ReturnType<typeof tell>;
    });
    const answer = await call('send_message', { to: 'reviewer-01', text: 'as it is' });
    expect(answer).toEqual({ text: expect.stringMatching(/^queued/) });
    expect(JSON.stringify(answer)).not.toContain('\\u001b');
    expect(tell).toHaveBeenCalledWith('reviewer-01', 'as it is', expect.anything());
    expect(portsUsed().env).toEqual({ ...env, CLAUDE_CODE_SESSION_ID: 'id-now' });
  });

  it('falls back on the variable where no live session has that process', async () => {
    vi.mocked(tell).mockReturnValue({ line: 'delivered' } as ReturnType<typeof tell>);
    await call('send_message', { to: 'lead', text: 'hi' }, 999);
    expect(portsUsed().env).toEqual(env);
  });

  it.each([
    ['names the session to use between two Claude sessions', new UseSendMessage('use SendMessage'), { text: 'use SendMessage' }],
    ['gives the code of a refusal', new TellRefusal('no_receiver', 'MARKED'), expect.objectContaining({ code: 'no_receiver', isError: true })],
    ['says only that it could not answer on any other failure', new Error('MARKED'), expect.objectContaining({ code: 'internal', isError: true })],
  ])('%s', async (_what, thrown, expected) => {
    vi.mocked(tell).mockImplementation(() => {
      throw thrown;
    });
    const answer = await call('send_message', { to: 'developer-01', text: 'hi' });
    expect(answer).toEqual(expected);
    expect(JSON.stringify(answer)).not.toContain('MARKED');
  });

  it('writes a note as the session that process is now, and gives the code of a refusal', async () => {
    vi.mocked(writeNote).mockReturnValue('Saved\u001b[2J');
    const request = { description: 'd', text: 't', subject: 's' };
    expect(await call('write_note', request)).toEqual({ text: expect.stringMatching(/^Saved/) });
    expect(writeNote).toHaveBeenCalledWith(request, expect.objectContaining({ env: { ...env, CLAUDE_CODE_SESSION_ID: 'id-now' } }));
    vi.mocked(writeNote).mockImplementation(() => {
      throw new NoteRefusal('has_key', 'Line 2 looks like a key.');
    });
    expect(await call('write_note', request)).toEqual({ text: 'Line 2 looks like a key. (has_key)', isError: true, code: 'has_key' });
  });

  it.each(['team_status', 'read_board'])('asks %s of its own team alone', async (tool) => {
    vi.mocked(callTool).mockReturnValue({ result: { name: env.REIN_TEAM_RUN } });
    expect(await call(tool, {})).toEqual({ text: JSON.stringify({ name: env.REIN_TEAM_RUN }) });
    expect(callTool).toHaveBeenCalledWith(tool, { team: env.REIN_TEAM_RUN }, expect.anything());
  });

  it('passes on the refusal of a view', async () => {
    vi.mocked(callTool).mockReturnValue({ error: { code: 'internal', message: 'No.' } });
    expect(await call('read_board', {})).toEqual({ text: 'No. (internal)', isError: true, code: 'internal' });
  });

  it('answers even when its input is broken', async () => {
    expect(await call('send_message', '{"to":')).toMatchObject({ code: 'internal', isError: true });
    expect(tell).not.toHaveBeenCalled();
  });
});
