import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { stopRun } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { closeMemberSession, isMemberSession, isMemberThere } from '../../src/team/member-session.js';
import { type TeamRun } from '../../src/team/registry.js';
import { FakeHost } from '../fakes/fake-host.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// A member's session is told from a session that only took its name; no scenario reaches real tmux.
vi.mock('../../src/team/tmux.js', () => {
  const reached = () => {
    throw new Error('a scenario reached tmux');
  };
  const names = ['hasTmux', 'requireTmux', 'hasSession', 'newSessionArgs', 'remainOnExitArgs', 'newDetachedSession', 'isPaneDead', 'killSession', 'killSessionId', 'sessionPanes', 'attachSession'];
  return { ...Object.fromEntries(names.map((n) => [n, reached])), attachCommand: (name: string) => `tmux attach -t ${name}` };
});
vi.mock('../../src/claude-store.js', async (original) => ({
  ...(await original<object>()),
  fsClaudeStore: () => {
    throw new Error("a scenario reached Claude Code's files");
  },
}));

const CWD = '/repos/imgx';
const NOW = new Date('2026-12-10T12:00:00Z');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
let home = '';

beforeAll(() => {
  home = tmpDir('rein-member-session-');
  vi.stubEnv('HOME', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(home, 'state'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'claude'));
});
afterAll(() => vi.unstubAllEnvs());

/** A command of a member's session, as the host records it. */
const memberArgv = (run: string, member: string, tail: string[] = []): string[] => ['/usr/bin/node', '/opt/rein/cli.js', 'team', 'member', run, member, ...tail];

describe('isMemberSession', () => {
  it('matches the member command, with or without flags after it', () => {
    expect(isMemberSession('imgx-team-01', 'tester-01', [memberArgv('imgx-team-01', 'tester-01').join(' ')])).toBe(true);
    expect(isMemberSession('imgx-team-01', 'tester-01', [memberArgv('imgx-team-01', 'tester-01', ['--files', '/a', '/b']).join(' ')])).toBe(true);
  });

  it('rejects another member, another run, or another command', () => {
    expect(isMemberSession('imgx-team-01', 'tester-01', [memberArgv('imgx-team-01', 'reviewer-01').join(' ')])).toBe(false);
    expect(isMemberSession('imgx-team-01', 'tester-01', [memberArgv('other-team-01', 'tester-01').join(' ')])).toBe(false);
    expect(isMemberSession('imgx-team-01', 'tester-01', ['/bin/sh -c "while true; do :; done"'])).toBe(false);
    expect(isMemberSession('imgx-team-01', 'tester-01', [])).toBe(false);
  });

  it('reads the run and member as literal text, not as a pattern', () => {
    expect(isMemberSession('a.b-01', 'm.x', [memberArgv('a.b-01', 'm.x').join(' ')])).toBe(true);
    // A dot in the name must not stand for any character.
    expect(isMemberSession('a.b-01', 'm.x', [memberArgv('aXb-01', 'mYx').join(' ')])).toBe(false);
  });
});

describe('closeMemberSession', () => {
  const id = 'rein-imgx-team-01-tester-01';

  it("closes the member's own session", () => {
    const host = new FakeHost();
    host.start(id, { cwd: CWD, argv: memberArgv('imgx-team-01', 'tester-01'), env: {} });
    expect(closeMemberSession('imgx-team-01', 'tester-01', id, host)).toBe('closed');
    expect(host.probe(id)).toBe('absent');
  });

  it('leaves a session of the name that runs something else', () => {
    const host = new FakeHost();
    host.start(id, { cwd: CWD, argv: ['intruder', '--shell'], env: {} });
    expect(closeMemberSession('imgx-team-01', 'tester-01', id, host)).toBe('other');
    expect(host.probe(id)).toBe('running');
  });

  it('answers absent when there is no session', () => {
    expect(closeMemberSession('imgx-team-01', 'tester-01', id, new FakeHost())).toBe('absent');
  });

  it('isMemberThere agrees with the session it finds', () => {
    const host = new FakeHost();
    host.start(id, { cwd: CWD, argv: memberArgv('imgx-team-01', 'tester-01'), env: {} });
    expect(isMemberThere('imgx-team-01', 'tester-01', id, host)).toBe(true);
    expect(isMemberThere('imgx-team-01', 'reviewer-01', 'rein-imgx-team-01-reviewer-01', host)).toBe(false);
  });
});

describe('stop leaves a look-alike session and says so', () => {
  function started(personas: string[], ports: FakePorts = fakePorts(NOW)): { ports: FakePorts; run: TeamRun } {
    startTeam(teamFromPersonas(personas), 'team', catalog, { cwd: CWD }, ports);
    return { ports, run: ports.runs.read('imgx-team-01') };
  }

  it('stopRun closes the real member but not a session that only took its name', () => {
    const { ports, run } = started(['tester', 'reviewer']);
    const [impostorTaken, real] = run.members;
    // A session took the first member's name but runs something else.
    ports.host.sessions.set(impostorTaken!.host.id, { spec: { cwd: CWD, argv: ['someone-elses', 'session'], env: {} }, state: 'running' });

    const stopped = stopRun(ports.runs.read(run.run), ports);

    expect(ports.host.probe(impostorTaken!.host.id)).toBe('running'); // left as it is
    expect(ports.host.probe(real!.host.id)).toBe('absent'); // the real member was closed
    expect(stopped).toBe(1);
    expect(ports.warnings.join('\n')).toContain(impostorTaken!.name);
    expect(ports.warnings.join('\n')).toMatch(/left it running|deixou a rodando|deixou rodando/);
  });
});
