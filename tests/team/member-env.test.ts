import { describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { removeMember } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { FORWARDED_ENV } from '../../src/team/session-args.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';

// A member's tmux session gets the tmux server's environment for every variable it is not told
// about. So each way to start a member names all of FORWARDED_ENV, and the member's own process
// then removes the empty ones, so claude sees them unset (an empty CLAUDE_CONFIG_DIR is "unset").

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const CWD = '/repos/imgx';
const RUN = 'imgx-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');
const LATER = new Date('2026-12-11T13:00:00Z');
const ENV = { REIN_LANG: 'en', PATH: '/usr/bin:/bin' };

const sent = (ports: FakePorts) => ports.host.starts.map((s) => s.spec.env);

/** Every variable named, those unset here empty: what tmux then passes in place of the server's. */
function expectAllNamed(envs: Record<string, string>[]) {
  expect(envs.length).toBeGreaterThan(0);
  for (const env of envs) {
    expect(Object.keys(env)).toEqual(FORWARDED_ENV);
    expect(env.CLAUDE_CONFIG_DIR).toBe('');
    expect(env.REIN_LANG).toBe('en');
  }
}

describe('the environment a member starts with', () => {
  it('start: names every forwarded variable, empty when unset', () => {
    const ports = fakePorts(NOW, ENV);
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD }, ports);
    expectAllNamed(sent(ports));
  });

  it('add: names every forwarded variable, empty when unset', () => {
    const ports = fakePorts(NOW, ENV);
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD }, ports);
    ports.host.starts.length = 0;
    addMember(ports.runs.read(RUN), 'reviewer', {}, catalog, LATER, ports);
    expectAllNamed(sent(ports));
  });

  it('resume: names every forwarded variable, empty when unset', () => {
    const ports = fakePorts(NOW, ENV);
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD }, ports);
    for (const { tmux } of ports.runs.read(RUN).members) ports.host.exit(tmux);
    ports.host.starts.length = 0;
    resumeTeam(ports.runs.read(RUN), catalog, { interactive: true }, ports);
    expectAllNamed(sent(ports));
  });

  it('refresh: names every forwarded variable, empty when unset', () => {
    const ports = fakePorts(NOW, ENV);
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD }, ports);
    const member = ports.runs.read(RUN).members[0]!;
    ports.claude.live.set(member.session, 'idle');
    const stop = ports.host.stop.bind(ports.host);
    ports.host.stop = (id) => (ports.claude.live.delete(member.session), stop(id));
    ports.claude.save(CWD, member.session, 'conversation', NOW);
    ports.host.starts.length = 0;
    refreshMembers(ports.runs.read(RUN), [member.name], {}, catalog, ports);
    expectAllNamed(sent(ports));
  });

  it("the member's own process removes the forwarded variables that are empty, and keeps the others", () => {
    const ports = fakePorts(NOW, { ...ENV, XDG_STATE_HOME: '/state' });
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: CWD }, ports);
    runMemberSession(RUN, 'tester-01', catalog, undefined, ports);
    const { env } = ports.execs.at(-1)!.hooks!;
    // `undefined` removes a variable from the process environment: the tmux server's value goes with it.
    expect(env).toMatchObject({ CLAUDE_CONFIG_DIR: undefined, REIN_AUTOCOMPACT: undefined, XDG_CONFIG_HOME: undefined });
    expect(Object.keys(env!)).toEqual(expect.arrayContaining(['CLAUDE_CONFIG_DIR', 'REIN_AUTOCOMPACT']));
    for (const key of ['REIN_LANG', 'PATH', 'XDG_STATE_HOME']) expect(env).not.toHaveProperty(key);
  });
});
