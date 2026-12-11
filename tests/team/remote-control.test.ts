import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');

/** A started team of one developer, with its records on disk and everything else faked. */
function startedTeam() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-rc-')));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd }, ports);
  const run = () => ports.runs.read(RUN);
  const lead = fake.execs[0]!.args;
  /** The command a member's process runs. */
  const member = (name: string, event?: Parameters<typeof runMemberSession>[3]) => {
    fake.execs.length = 0;
    runMemberSession(RUN, name, catalog, event, ports);
    return fake.execs[0]!.args;
  };
  return { cwd, fake, ports, run, lead, member };
}

describe('Remote Control in a team', () => {
  beforeEach(() => {
    vi.stubEnv('REIN_REMOTE_CONTROL', '');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('is on for the lead only, when a team starts and when a member is added', () => {
    const { run, ports, lead, member } = startedTeam();
    expect(lead).toContain('--remote-control');
    expect(member('developer-01')).not.toContain('--remote-control');
    addMember(run(), 'reviewer', {}, catalog, undefined, ports);
    expect(member('reviewer-01')).not.toContain('--remote-control');
  });

  it('stays so when members are refreshed and the team is resumed', () => {
    const { cwd, fake, ports, run, member } = startedTeam();
    const session = run().members[0]!.session;
    fake.claude.save(cwd, session, 'its-conversation', NOW);
    fake.claude.live.set(session, 'idle');
    const stop = fake.host.stop.bind(fake.host);
    fake.host.stop = (id) => {
      fake.claude.live.delete(session);
      return stop(id);
    };

    refreshMembers(run(), ['developer-01'], {}, catalog, ports);
    const refreshed = member('developer-01', { refreshed: true });
    expect(refreshed).toContain('its-conversation');
    expect(refreshed).not.toContain('--remote-control');

    fake.execs.length = 0;
    resumeTeam(run(), catalog, { interactive: true }, ports);
    expect(fake.execs[0]!.args).toContain('--remote-control');
    const resumed = member('developer-01');
    expect(resumed).toContain('its-conversation');
    expect(resumed).not.toContain('--remote-control');
  });

  it('is off for the lead too with REIN_REMOTE_CONTROL=off', () => {
    vi.stubEnv('REIN_REMOTE_CONTROL', 'off');
    expect(startedTeam().lead).not.toContain('--remote-control');
  });
});
