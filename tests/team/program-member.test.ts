/** A member that runs on another program (ADR 0021) is not started again yet: no path runs `claude` in its place. */
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { removeMember } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, memberArgs, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { WorktreeError } from '../../src/team/workspace.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-23T12:00:00Z');
const REFUSED = 'developer-01 runs on another program than Claude Code and is not started from here: `rein team refresh developer-01` restarts it.';

/** A started team whose `developer-01` the record says runs on opencode. Its members are idle. */
function team() {
  const base = realpathSync(tmpDir('rein-program-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  startTeam({ ...teamFromPersonas(['developer', 'devops']), lang: 'en' }, 'team', catalog, { cwd }, ports);
  // As a real host: a stopped member's Claude Code leaves the live sessions.
  const stop = fake.host.stop.bind(fake.host);
  fake.host.stop = (hostId) => {
    const member = runs.read(RUN).members.find((m) => m.host!.id === hostId);
    if (member) fake.claude.live.delete(member.session);
    return stop(hostId);
  };
  runs.update(RUN, (latest) => {
    latest.members[0]!.program = { name: 'opencode', session: 'ses_1' };
  });
  const run = () => runs.read(RUN);
  for (const member of run().members) fake.claude.live.set(member.session, 'idle');
  const [developer, devops] = run().members.map((m) => m.host!.id);
  fake.info.length = 0;
  fake.execs.length = 0;
  fake.host.starts.length = 0;
  return { fake, ports, run, developer: developer!, devops: devops! };
}

describe('a member that runs on another program', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('has a process that starts no claude, whatever keeps it from starting', async () => {
    const { fake, ports } = team();
    ports.runs.update(RUN, (latest) => {
      latest.members[0]!.model = 'nvidia/nemotron';
    });
    // Its guards are asked first: the environment of the test finds no git, so a push cannot be shown to be blocked.
    await expect(runMemberSession(RUN, 'developer-01', catalog, undefined, ports)).rejects.toThrow('rein cannot tell where git would push');
    expect(fake.execs).toEqual([]);
  });

  it('is not stopped by refresh, and the others are restarted', () => {
    const { fake, ports, run, developer, devops } = team();
    expect(() => refreshMembers(run(), [], { all: true }, catalog, ports)).toThrow(REFUSED);
    expect(fake.host.probe(developer)).toBe('running');
    expect(fake.host.starts.map((s) => s.id)).toEqual([devops]);
  });

  it('stays down on resume, which says so and brings the others back', () => {
    const { fake, ports, run, developer, devops } = team();
    fake.host.stop(developer);
    fake.host.stop(devops);
    const before = run().members[0];
    resumeTeam(run(), catalog, { interactive: false }, ports);
    expect(fake.host.starts.map((s) => s.id)).toEqual([devops]);
    expect(run().members[0]).toEqual(before);
    expect(fake.warnings).toContain('rein: developer-01 stays down: it was not checked for this resume. Run `rein team resume` again.');
    expect(fake.info.join('\n')).not.toContain('messages of');
    expect(fake.warnings.join('\n')).not.toContain('The hub is off');
  });

  it('is said on resume not to follow the permission mode, when the mode is not yolo', () => {
    const { fake, ports, run } = team();
    const line = 'rein: The Claude Code sessions run in auto mode. A member on opencode does not follow it: it runs without asking, within the limits rein sets for it.';
    resumeTeam(run(), catalog, { interactive: false }, ports);
    expect(fake.warnings).not.toContain(line);
    ports.runs.update(RUN, (latest) => {
      latest.options.permission = 'auto';
    });
    // Also when the member is up: it runs by rein's rules either way.
    resumeTeam(run(), catalog, { interactive: false }, ports);
    expect(fake.warnings.filter((w) => w === line)).toHaveLength(1);
    fake.info.length = 0;
    resumeTeam(run(), catalog, { printCmd: true }, ports);
    expect(fake.info.join('\n')).toContain('# The Claude Code sessions run in auto mode.');
  });

  it('is told of on a resume without the hub, where nobody delivers what such a member writes', () => {
    vi.stubEnv('REIN_HUB', 'off');
    const { fake, ports, run, developer } = team();
    fake.host.stop(developer);
    fake.claude.live.delete(run().lead.session);
    resumeTeam(run(), catalog, { interactive: true }, ports);
    expect(fake.warnings).toContain('rein: The hub is off: what a member on opencode writes waits until the lead runs with it.');
    vi.unstubAllEnvs();
  });

  it('stays removed when add would bring it back', () => {
    const { fake, ports, run } = team();
    removeMember(run(), 'developer-01', undefined, {}, NOW, ports);
    fake.host.starts.length = 0;
    expect(() => addMember(run(), 'developer-01', {}, catalog, NOW, ports)).toThrow(REFUSED);
    expect(run().members[0]!.removedAt).toBeDefined();
    expect(fake.host.starts).toEqual([]);
  });

  it('is not started in a folder that is not its worktree', async () => {
    const { fake, ports, run } = team();
    ports.runs.update(RUN, (latest) => {
      latest.options.worktrees = { base: 'main' };
      latest.members[0]!.worktree = { root: run().cwd, cwd: run().cwd, branch: 'rein/x' };
    });
    await expect(runMemberSession(RUN, 'developer-01', catalog, undefined, ports)).rejects.toThrow(WorktreeError);
    expect(fake.execs).toEqual([]);
  });

  it('has no claude command line at all', () => {
    const { ports, run } = team();
    expect(() => memberArgs(run(), run().members[0]!, catalog, undefined, undefined, ports)).toThrow(REFUSED);
  });

  it('is refused before its profile is read or recorded, when add would bring it back', () => {
    const { ports, run } = team();
    removeMember(run(), 'developer-01', undefined, {}, NOW, ports);
    ports.runs.update(RUN, (latest) => {
      latest.members[0]!.gateway = 'no-such-profile';
    });
    expect(() => addMember(run(), 'developer-01', {}, catalog, NOW, ports)).toThrow(REFUSED);
  });

  it('is refused whatever the record says about the program', async () => {
    const { fake, ports } = team();
    ports.runs.update(RUN, (latest) => {
      (latest.members[0] as { program?: unknown }).program = null;
    });
    await expect(runMemberSession(RUN, 'developer-01', catalog, undefined, ports)).rejects.toThrow('developer-01 has no usable opencode session in the record.');
    expect(fake.execs).toEqual([]);
  });
});
