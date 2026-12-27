/** `rein team stop` and `remove` end what a member on another program left running (ADR 0021, section 1). */
import { describe, expect, it } from 'vitest';
import { endLeftoverServers } from '../../src/team/leftovers.js';
import type { RunMember, TeamRun } from '../../src/team/registry.js';
import { fakePorts } from '../fakes/ports.js';

const members = [
  { name: 'developer-01', persona: 'developer', session: 'a' },
  { name: 'reviewer-01', persona: 'reviewer', session: 'b', host: { kind: 'tmux', id: 't-rev' }, program: { name: 'opencode', session: 'ses_1' } },
] as unknown as RunMember[];
const run = { run: 'shop-team-01', members, options: { lang: 'en' } } as TeamRun;

type Left = { ended: boolean; kept?: string; running?: boolean };

/** A program that answers each look with the next answer, and then with the last one. */
function program(...answers: Left[]) {
  const asked: string[] = [];
  return {
    asked,
    endLeftover: async (_run: TeamRun, member: RunMember): Promise<Left> => {
      asked.push(member.name);
      return answers.length > 1 ? answers.shift()! : answers[0]!;
    },
  };
}

const kept = { ended: false, kept: 'process 7 already keeps it', running: true };

describe('leftover servers', () => {
  it('are looked for only for members on another program, removed ones too', async () => {
    const fake = fakePorts();
    const other = program({ ended: true });
    await endLeftoverServers(run, run.members, fake, { program: other });
    expect(other.asked).toEqual(['reviewer-01']);
    expect(fake.warnings).toEqual([]);
  });

  it('that their own keeper runs are left to it, silently before the stop', async () => {
    const fake = fakePorts();
    fake.host.start('t-rev', { cwd: '/', argv: ['x'], env: {} });
    await endLeftoverServers(run, run.members, fake, { program: program(kept) });
    expect(fake.warnings).toEqual([]);
    expect(fake.sleeps).toEqual([]);
  });

  it('are waited for after a stop, until the keeper is gone', async () => {
    const fake = fakePorts();
    const other = program(kept, kept, { ended: false });
    await endLeftoverServers(run, run.members, fake, { program: other, waitMs: 10_000 });
    expect(other.asked).toHaveLength(3);
    expect(fake.warnings).toEqual([]);
  });

  it('are named when the keeper goes on, or what was found could not be ended', async () => {
    const fake = fakePorts();
    await endLeftoverServers(run, run.members, fake, { program: program(kept), waitMs: 400 });
    expect(fake.sleeps).toEqual([200, 200]);
    await endLeftoverServers(run, run.members, fake, { program: program({ ended: false, kept: 'process 9 cannot be shown to be its server' }) });
    expect(fake.warnings).toEqual(['rein: reviewer-01: process 7 already keeps it', 'rein: reviewer-01: process 9 cannot be shown to be its server']);
  });

  it('never stop the command when they cannot be looked for', async () => {
    const fake = fakePorts();
    const broken = { endLeftover: () => Promise.reject(new Error('no /proc here')) };
    await endLeftoverServers(run, run.members, fake, { program: broken });
    expect(fake.warnings).toEqual(['rein: reviewer-01: what it may have left running was not looked for: no /proc here']);
  });
});

describe('a keeper that goes on', () => {
  it('is not looked for again once the looks themselves have taken the time', async () => {
    const fake = fakePorts();
    let clock = 0;
    fake.now = () => new Date(clock);
    const slow = program(kept);
    const look = slow.endLeftover;
    slow.endLeftover = async (of, member) => ((clock += 10_000), look(of, member));
    await endLeftoverServers(run, run.members, fake, { program: slow, waitMs: 10_000 });
    expect(slow.asked).toEqual(['reviewer-01']);
    expect(fake.warnings).toEqual(['rein: reviewer-01: process 7 already keeps it']);
  });
});

describe('a member whose session is gone', () => {
  it('is told to the program as closed, and what is kept of it is said', async () => {
    const fake = fakePorts();
    const closed: (boolean | undefined)[] = [];
    const open: (boolean | undefined)[] = [];
    const told = { endLeftover: async (_run: TeamRun, _member: RunMember, _env: NodeJS.ProcessEnv, options?: { closed?: boolean; open?: boolean }): Promise<Left> => (closed.push(options?.closed), open.push(options?.open), kept) };
    fake.host.start('t-rev', { cwd: '/', argv: ['x'], env: {} });
    await endLeftoverServers(run, run.members, fake, { program: told });
    fake.host.stop('t-rev');
    await endLeftoverServers(run, run.members, fake, { program: told });
    expect(closed).toEqual([false, true]);
    // While its session runs, the process that keeps it is not waited for.
    expect(open).toEqual([true, false]);
    // A session that is still there keeps its member: only the second look is said.
    expect(fake.warnings).toEqual(['rein: reviewer-01: process 7 already keeps it']);
  });
});
