import { describe, expect, it } from 'vitest';
import { activeMemberCount, activeRuns, stoppedAtLimit } from '../../src/team/active-runs.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { fakePorts } from '../fakes/ports.js';
import { claimNewRun } from '../fakes/claim-run.js';

const NOW = new Date('2026-12-10T12:00:00Z');

describe('activeRuns', () => {
  it("lists the project's runs that are up, not stopped ones or another project's", () => {
    const ports = fakePorts(NOW);
    const up = claimNewRun(teamFromPersonas(['tester', 'reviewer']), 'live', '/repos/imgx', {}, ports);
    ports.host.start(up.members[0]!.host.id, { argv: ['claude'], cwd: '/repos/imgx', env: {} } as never);
    const stopped = claimNewRun(teamFromPersonas(['tester']), 'old', '/repos/imgx', {}, ports);
    ports.runs.update(stopped.run, (r) => {
      r.stoppedAt = NOW.toISOString();
    });
    const other = claimNewRun(teamFromPersonas(['tester']), 'elsewhere', '/repos/other', {}, ports);
    ports.host.start(other.members[0]!.host.id, { argv: ['claude'], cwd: '/repos/other', env: {} } as never);
    // Never started: its sessions are absent, so it is not up.
    claimNewRun(teamFromPersonas(['tester']), 'idle', '/repos/imgx', {}, ports);

    expect(activeRuns('/repos/imgx', ports)).toEqual([up.run]);
    expect(activeRuns('/repos/nothing', ports)).toEqual([]);
  });

  it('finds a team stopped at its usage limit only while it runs and has the limit', () => {
    const ports = fakePorts(NOW);
    const run = claimNewRun({ ...teamFromPersonas(['tester']), quota: { limits: { '5h': 80 } } }, 'live', '/repos/imgx', {}, ports);
    ports.runs.update(run.run, (r) => void (r.quotaState = { level: 'stopped', windows: {} }));
    // The team ended: the level it ended with stays in its record.
    expect(stoppedAtLimit([run.run, 'imgx-gone-01'], ports)).toBe(false);
    ports.host.start(run.members[0]!.host.id, { argv: ['claude'], cwd: '/repos/imgx', env: {} } as never);
    expect(stoppedAtLimit([run.run], ports)).toBe(true);
    ports.runs.update(run.run, (r) => void delete r.options.quota);
    expect(stoppedAtLimit([run.run], ports)).toBe(false);
  });

  it('counts the members that were not removed', () => {
    const ports = fakePorts(NOW);
    const run = claimNewRun(teamFromPersonas(['tester', 'reviewer']), 'live', '/repos/imgx', {}, ports);
    expect(activeMemberCount(run.run, ports)).toBe(2);
    ports.runs.update(run.run, (r) => {
      r.members[1]!.removedAt = NOW.toISOString();
    });
    expect(activeMemberCount(run.run, ports)).toBe(1);
  });

  it('counts none for a run whose record is not here', () => {
    expect(activeMemberCount('imgx-gone-01', fakePorts(NOW))).toBe(0);
  });
});
