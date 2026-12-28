import { describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { printStatus } from '../../src/team/status-view.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { attachCommands } from '../../src/team/open-command.js';
import { fakePorts, linesOf } from '../fakes/ports.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const CWD = '/repos/imgx';
const NOW = new Date('2026-12-23T12:00:00Z');

function started() {
  const ports = fakePorts(NOW);
  startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: CWD }, ports);
  return { ports, run: ports.runs.read('imgx-team-01') };
}

describe('the command that opens a session of a team', () => {
  it('is the short one in the team\'s folder, and below it', () => {
    const { ports, run } = started();
    expect(attachCommands(run, ports, undefined, CWD)('tester-01')).toBe('rein team attach tester-01');
    expect(attachCommands(run, ports, undefined, `${CWD}/src`)('lead')).toBe('rein team attach lead');
  });

  it('names the team from another folder, and in a session of another team', () => {
    const { ports, run } = started();
    const named = 'rein team attach tester-01 --run imgx-team-01';
    expect(attachCommands(run, ports, undefined, '/repos/other')('tester-01')).toBe(named);
    ports.env.REIN_TEAM_RUN = 'other-team-01';
    expect(attachCommands(run, ports, undefined, CWD)('tester-01')).toBe(named);
  });

  it('names the team while another one runs in the folder, and not once that one is stopped', () => {
    const { ports, run } = started();
    startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: CWD }, ports);
    expect(attachCommands(run, ports, undefined, CWD)('tester-01')).toBe('rein team attach tester-01 --run imgx-team-01');
    ports.runs.update('imgx-team-02', (latest) => {
      latest.stoppedAt = NOW.toISOString();
    });
    expect(attachCommands(run, ports, undefined, CWD)('tester-01')).toBe('rein team attach tester-01');
  });

  it('is shown by status for a member with a session, and none for one without', () => {
    const { ports, run } = started();
    ports.host.sessions.delete(run.members[1]!.host.id);
    ports.info.length = 0;
    printStatus(run, ports);
    const line = (name: string) => linesOf(ports.info).find((l) => l.startsWith(`    ${name} `))!;
    expect(line('tester-01')).toContain('rein team attach tester-01');
    expect(line('reviewer-01')).not.toContain('attach');
  });
});
