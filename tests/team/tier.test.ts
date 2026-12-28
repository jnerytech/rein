import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { parseTeamArgs } from '../../src/team/args.js';
import { printStatus } from '../../src/team/status-view.js';
import { findTeam, saveTeam, teamFromPersonas, validateTeam, type TeamDef } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fakePorts, type FakePorts, linesOf } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { systemPrompt } from '../fakes/prompt.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const personas = new Set(catalog.keys());
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');

/** A folder for a team, with its records on disk and everything else faked. */
function sandbox() {
  const base = realpathSync(tmpDir('rein-tier-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  const start = (def: TeamDef) => startTeam(def, 'team', catalog, { cwd }, ports);
  const run = () => ports.runs.read(RUN);
  const add = (persona: string) => addMember(run(), persona, {}, catalog, undefined, ports);
  /** `<model> <effort>` of a `claude` command line, `-` for a flag it leaves out. */
  const pair = (args: string[]) =>
    ['--model', '--effort'].map((flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : '-')).join(' ');
  /** What the command a member's process runs asks for. */
  const member = (name: string) => {
    fake.execs.length = 0;
    runMemberSession(RUN, name, catalog, undefined, ports);
    return pair(fake.execs[0]!.args);
  };
  const lead = () => pair(fake.execs[0]!.args);
  const leadPrompt = () => {
    const args = fake.execs[0]!.args;
    return systemPrompt(args)!;
  };
  return { cwd, env, fake, ports, start, run, add, member, lead, leadPrompt };
}

describe('the cost tier of a team', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('decides the model and effort of the lead, the members and the recruits', () => {
    for (const [tier, expected] of [
      ['low', { lead: 'sonnet high', developer: 'sonnet medium', writer: 'sonnet low', reviewer: 'sonnet high' }],
      ['high', { lead: 'opus high', developer: 'opus high', writer: 'sonnet high', reviewer: 'opus xhigh' }],
    ] as const) {
      const { start, lead, leadPrompt, add, member } = sandbox();
      start({ ...teamFromPersonas(['developer', 'tech-writer']), dynamic: {}, tier });
      expect(lead()).toBe(expected.lead);
      // The lead is told what a recruit would run with.
      expect(leadPrompt()).toContain(`- reviewer: en (${expected.reviewer.replace(' ', ', ')})`);
      expect(member('developer-01')).toBe(expected.developer);
      expect(member('tech-writer-01')).toBe(expected.writer);
      add('reviewer');
      expect(member('reviewer-01')).toBe(expected.reviewer);
    }
  });

  it('is medium without a choice: the same values as before tiers', () => {
    const medium = (def: Partial<TeamDef>) => {
      const { start, lead, member, run } = sandbox();
      start({ ...teamFromPersonas(['developer', 'reviewer']), ...def });
      return { sessions: [lead(), member('developer-01'), member('reviewer-01')], tier: run().options.tier };
    };
    const sessions = ['opus medium', 'sonnet high', 'opus medium'];
    expect(medium({})).toEqual({ sessions, tier: undefined });
    expect(medium({ tier: 'medium' })).toEqual({ sessions, tier: 'medium' });
  });

  it('gives way to an explicit model or effort, field by field', () => {
    const { start, lead, member, add } = sandbox();
    const def: TeamDef = { ...teamFromPersonas(['developer', 'tester']), tier: 'low', effort: 'max', lead: { model: 'fable' } };
    def.members[1] = { ...def.members[1]!, model: 'haiku', effort: 'xhigh' };
    def.dynamic = { model: 'opus' };
    start(def);
    expect(lead()).toBe('fable max');
    expect(member('developer-01')).toBe('sonnet max');
    expect(member('tester-01')).toBe('haiku xhigh');
    add('reviewer');
    expect(member('reviewer-01')).toBe('opus max');
  });

  it('stays on resume, refresh and for a member added later', () => {
    const { cwd, fake, ports, start, run, lead, member, add } = sandbox();
    start({ ...teamFromPersonas(['developer']), tier: 'high' });
    const session = run().members[0]!.session;
    fake.claude.save(cwd, session, 'its-conversation', NOW);
    fake.claude.live.set(session, 'idle');
    const stop = fake.host.stop.bind(fake.host);
    fake.host.stop = (id) => {
      fake.claude.live.delete(session);
      return stop(id);
    };

    refreshMembers(run(), ['developer-01'], {}, catalog, ports);
    expect(member('developer-01')).toBe('opus high');
    fake.execs.length = 0;
    resumeTeam(run(), catalog, { interactive: true }, ports);
    expect(lead()).toBe('opus high');
    add('tech-writer');
    expect(member('tech-writer-01')).toBe('sonnet high');
  });

  it('is saved in the team file and used when that team starts', () => {
    const { cwd, env, start, lead, member, run } = sandbox();
    const userDir = join(env.XDG_CONFIG_HOME!, 'rein', 'teams');
    saveTeam('mine', { ...teamFromPersonas(['developer']), tier: 'low' }, 'user', cwd, userDir);
    start(findTeam('mine', cwd, userDir)!.def);
    expect(lead()).toBe('sonnet high');
    expect(member('developer-01')).toBe('sonnet medium');
    expect(run().options.tier).toBe('low');
  });

  it('shows in rein team status, medium included', () => {
    const status = (def: Partial<TeamDef>) => {
      const { start, run, ports, fake } = sandbox();
      start({ ...teamFromPersonas(['developer']), ...def });
      fake.info.length = 0;
      printStatus(run(), ports);
      return linesOf(fake.info).find((line) => line.startsWith('  tier '));
    };
    expect(status({ tier: 'low' })).toBe('  tier low');
    expect(status({})).toBe('  tier medium');
    expect(status({ tier: 'high', dynamic: { max: 4 } })).toBe('  tier high · dynamic · 1/4 active members');
  });

  it('is refused when it is not low, medium or high, and nothing starts', () => {
    const { fake, ports, start } = sandbox();
    const message = 'Invalid tier "cheap". Use low, medium or high.';
    expect(() => start({ ...teamFromPersonas(['developer']), tier: 'cheap' as never })).toThrow(message);
    expect(ports.runs.list()).toEqual([]);
    expect(fake.host.starts).toEqual([]);
    expect(fake.execs).toEqual([]);
    expect(() => validateTeam({ ...teamFromPersonas(['developer']), tier: 'cheap' as never }, personas)).toThrow(message);

    expect(() => parseTeamArgs(['--members', 'developer', '--tier', 'cheap'], {})).toThrow(message);
    expect(parseTeamArgs(['--members', 'developer', '--tier=high'], {})).toMatchObject({ tier: 'high' });
  });
});
