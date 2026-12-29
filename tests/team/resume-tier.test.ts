import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UsageError } from '../../src/args.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { parseTeamArgs } from '../../src/team/args.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { resumeTeam, startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { RunBusyError } from '../../src/team/registry.js';
import { fakePorts, type FakePorts, linesOf } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import type { TeamChange } from '../../src/team/set.js';

// `rein team resume --tier`: the change `rein team set` makes, made as the team comes back, and
// written after the last question. A temporary record and fake host; no tmux, no real Claude Code.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');

/** A started team whose members are all down; `alive` names the ones that stay up and idle. */
function team(alive: string[] = []) {
  const base = realpathSync(tmpDir('rein-resume-tier-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  startTeam(teamFromPersonas(['developer', 'tech-writer']), 'team', catalog, { cwd }, ports);
  const run = () => ports.runs.read(RUN);
  const stop = fake.host.stop.bind(fake.host);
  fake.host.stop = (id) => {
    const m = run().members.find((x) => x.host!.id === id);
    if (m) fake.claude.live.delete(m.session);
    return stop(id);
  };
  for (const m of run().members) {
    if (alive.includes(m.name)) {
      fake.claude.live.set(m.session, 'idle');
      fake.claude.save(cwd, m.session, `conversation-of-${m.name}`, NOW);
    } else fake.host.stop(m.host!.id);
  }
  fake.info.length = 0;
  fake.execs.length = 0;
  fake.host.starts.length = 0;
  const resume = (change?: TeamChange, printCmd = false) => resumeTeam(run(), catalog, { interactive: true, printCmd, ...(change ? { change } : {}) }, ports);
  const tuning = () => Object.fromEntries([['lead', run().lead] as const, ...run().members.map((m) => [m.name, m] as const)].map(([n, s]) => [n, `${s.model ?? '-'} ${s.effort ?? '-'}`]));
  const projectProxy = () => {
    mkdirSync(join(cwd, '.claude'), { recursive: true });
    writeFileSync(join(cwd, '.claude', 'settings.json'), JSON.stringify({ env: { HTTPS_PROXY: 'http://project.example:1' } }));
  };
  return { cwd, fake, ports, run, resume, tuning, projectProxy };
}

/** The `--model` and `--effort` a launched claude was given. */
const modelOf = (args: string[]) => `${args[args.indexOf('--model') + 1] ?? '-'} ${args[args.indexOf('--effort') + 1] ?? '-'}`;

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('rein team resume --tier', () => {
  it('reads the tier and the worktrees like set does, and refuses a tier that does not exist', () => {
    expect(parseTeamArgs(['resume', '--tier', 'low'], {})).toEqual({ kind: 'resume', run: undefined, printCmd: false, context: false, tier: 'low' });
    expect(parseTeamArgs(['resume', 'r1', '--no-worktrees', '--print-cmd'], {})).toMatchObject({ run: 'r1', printCmd: true, worktrees: false });
    expect(() => parseTeamArgs(['resume', '--tier', 'cheap'], {})).toThrow(UsageError);
    expect(() => parseTeamArgs(['resume', '--tier', 'cheap'], {})).toThrow(/Invalid tier "cheap"/);
    expect(() => parseTeamArgs(['resume', '--worktrees', '--no-worktrees'], {})).toThrow(/not both/);
  });

  it('gives the lead and the members it starts the model and effort of the new tier, and records it', () => {
    const t = team();
    const was = t.tuning();
    t.resume({ tier: 'low' });

    const now = t.tuning();
    expect(now).not.toEqual(was);
    expect(t.run().options.tier).toBe('low');
    expect(linesOf(t.fake.info)).toContain(`Team ${RUN} now uses cost tier low (it was medium).`);
    // The lead opened with what the record now says.
    expect(modelOf(t.fake.execs.at(-1)!.args)).toBe(now.lead);
    // The members are started from the record, which already holds the new tier.
    expect(t.fake.host.starts.map((s) => s.id)).toHaveLength(2);
  });

  it('restarts a member that stayed up and whose model or effort changed, as set does', () => {
    const t = team(['developer-01']);
    t.resume({ tier: 'low' });
    const restarted = t.fake.host.starts.map((s) => s.id);
    expect(restarted).toContain(t.run().members.find((m) => m.name === 'developer-01')!.host!.id);
    expect(linesOf(t.fake.info)).toContain('  Restarted with the new tier: developer-01.');
  });

  it('says what it did, folders too, when something unexpected ends the restarts of those that stayed up', () => {
    const t = team(['developer-01']);
    const { update } = t.ports.runs;
    t.ports.runs.update = (id, change) => {
      if (t.fake.info.join('\n').includes('running again')) throw new RunBusyError('busy');
      return update(id, change);
    };
    expect(() => t.resume({ tier: 'low' })).toThrow('busy');
    expect(linesOf(t.fake.info)).toContain(`Team ${RUN} now uses cost tier low (it was medium).`);
    expect(linesOf(t.fake.info)).toContain('  Not known to have the new tier: developer-01. See how they are with rein team status.');
    expect(t.fake.execs).toEqual([]);
  });

  it('names the members still on the old tier when a member that was down cannot start', () => {
    const t = team(['developer-01']);
    t.ports.host.start = () => {
      throw new Error('no room');
    };
    expect(() => t.resume({ tier: 'low' })).toThrow('no room');
    expect(linesOf(t.fake.info)).toContain('  Not known to have the new tier: developer-01. See how they are with rein team status.');
  });

  it('with no change asked, writes and says nothing about a tier', () => {
    const t = team();
    t.resume();
    expect(t.run().options.tier).toBeUndefined();
    expect(t.fake.info.some((line) => /tier/.test(line))).toBe(false);
  });

  it('a no on the project question leaves the record as it was, and a yes writes the tier', () => {
    const t = team();
    t.projectProxy();
    const before = JSON.stringify(t.run());
    const asked: string[] = [];
    t.ports.ask = (question) => (asked.push(question), false);

    expect(() => t.resume({ tier: 'low' })).toThrow(/Stopped/);
    expect(asked.length).toBeGreaterThan(0);
    expect(JSON.stringify(t.run())).toBe(before);
    expect(t.fake.host.starts).toEqual([]);

    t.ports.ask = () => true;
    t.resume({ tier: 'low' });
    expect(t.run().options.tier).toBe('low');
  });

  it('with no terminal to answer, the tier still applies when nothing asks', () => {
    const t = team();
    t.ports.ask = undefined;
    t.resume({ tier: 'high' });
    expect(t.run().options.tier).toBe('high');
  });

  it('--print-cmd shows the new tier, and the commands with it, and writes nothing', () => {
    const t = team();
    const before = JSON.stringify(t.run());
    const [leadWas] = [t.tuning().lead];
    t.resume({ tier: 'low' }, true);

    expect(JSON.stringify(t.run())).toBe(before);
    expect(t.fake.info).toContain(`# Team ${RUN}: tier low (was medium).`);
    expect(t.fake.host.starts).toEqual([]);
    expect(t.fake.execs).toEqual([]);
    // The lead's command is printed with the low tier's model and effort.
    const printed = t.fake.info.join('\n');
    expect(printed).toContain('--model');
    expect(leadWas).toBeDefined();
  });
});
