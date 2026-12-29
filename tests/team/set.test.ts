import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RefusedError } from '../../src/args.js';
import { textsFor } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { parseTeamArgs } from '../../src/team/args.js';
import { removeMember, stopRun } from '../../src/team/commands.js';
import { printStatus } from '../../src/team/status-view.js';
import { teamFromPersonas, type TeamDef } from '../../src/team/definition.js';
import { addMember, startTeam } from '../../src/team/launch.js';
import { memberPreamble, teamDescription } from '../../src/team/member.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { RunBusyError } from '../../src/team/registry.js';
import { setTeam, type TeamSetting } from '../../src/team/set.js';
import { realGit } from '../../src/git-port.js';
import { stubHome } from '../fakes/machine.js';
import { fakePorts, type FakePorts, linesOf } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { GIT_ENV, sh } from '../fakes/repo.js';

// ADR 0010: `rein team set` on a running team. The host and Claude Code are fakes; git is real when
// the folder is a repository.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');

/** A started team whose members are idle, each with a saved conversation. */
function team(def: TeamDef, { repo = false } = {}) {
  const base = realpathSync(tmpDir('rein-set-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  stubHome(base);
  mkdirSync(join(base, '.claude'));
  const env: NodeJS.ProcessEnv = { ...GIT_ENV, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  if (repo) {
    sh(cwd, 'init', '-q', '-b', 'main');
    writeFileSync(join(cwd, 'a.txt'), 'a');
    sh(cwd, 'add', '.');
    sh(cwd, 'commit', '-q', '-m', 'a');
    ports.git = realGit(env);
  }
  startTeam(def, 'team', catalog, { cwd }, ports);
  const run = () => ports.runs.read(RUN);
  const member = (name: string) => run().members.find((m) => m.name === name)!;
  const idle = (name: string, status = 'idle') => {
    const m = member(name);
    fake.claude.live.set(m.session, status);
    fake.claude.save(m.worktree?.cwd ?? cwd, m.session, `conversation-of-${name}`, NOW);
  };
  for (const { name } of run().members) idle(name);
  fake.claude.live.set(run().lead.session, 'idle');
  const stop = fake.host.stop.bind(fake.host);
  fake.host.stop = (id) => {
    const m = run().members.find((x) => x.host!.id === id);
    if (m) fake.claude.live.delete(m.session);
    return stop(id);
  };
  fake.info.length = 0;
  fake.host.starts.length = 0;
  const set = (change: TeamSetting) => setTeam(run(), change, catalog, ports);
  const add = (persona: string) => addMember(run(), persona, {}, catalog, undefined, ports);
  const tuning = () =>
    Object.fromEntries([['lead', run().lead] as const, ...run().members.map((m) => [m.name, m] as const)].map(([n, s]) => [n, `${s.model ?? '-'} ${s.effort ?? '-'}`]));
  const restarted = () => fake.host.starts.map((s) => s.id.replace(`rein-${RUN}-`, ''));
  return { cwd, fake, ports, run, member, idle, set, add, tuning, restarted };
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const said = (t: ReturnType<typeof team>): string => t.fake.info.join('\n');

describe('rein team set --tier', () => {
  it('resolves every session again, keeps what was set by hand and restarts the members that changed', () => {
    const def: TeamDef = teamFromPersonas(['developer', 'tech-writer']);
    def.members[1] = { ...def.members[1]!, model: 'opus', effort: 'max' };
    const t = team(def);

    t.set({ tier: 'low' });
    expect(t.tuning()).toEqual({ lead: 'sonnet high', 'developer-01': 'sonnet medium', 'tech-writer-01': 'opus max' });
    expect(t.run().options.tier).toBe('low');
    expect(t.restarted()).toEqual(['developer-01']);
    expect(t.fake.info).toEqual([
      [
        `Team ${RUN} now uses cost tier low (it was medium).`,
        '',
        '  Restarted with the new tier: developer-01.',
        '',
        '  The lead takes its new model and effort when it starts again. Type /exit in it and run:',
        `    rein team resume ${RUN}`,
      ].join('\n'),
    ]);
    t.add('tester');
    expect(t.tuning()['tester-01']).toBe('sonnet medium');

    t.set({ tier: 'medium' });
    expect(t.run().options.tier).toBeUndefined();
    expect(t.tuning()['developer-01']).toBe('sonnet high');
  });

  it('leaves a busy member running and says how to restart it', () => {
    const t = team(teamFromPersonas(['developer', 'tester']));
    t.idle('tester-01', 'busy');
    t.set({ tier: 'low' });
    expect(t.restarted()).toEqual(['developer-01']);
    expect(t.tuning()['tester-01']).toBe('sonnet medium');
    expect(said(t)).toContain(
      '  Busy, so not restarted: tester-01. When they are idle, run:\n    rein team refresh tester-01 --run shop-team-01\n\n  Or, to restart them now and interrupt their work:\n    rein team refresh tester-01 --run shop-team-01 --force\n',
    );
  });

  it('resolves a removed member too, without starting it, and keeps one whose persona is gone', () => {
    const t = team(teamFromPersonas(['developer', 'tester']));
    removeMember(t.run(), 'developer-01', undefined, {}, undefined, t.ports);
    t.ports.runs.update(RUN, (run) => {
      run.members[1]!.persona = 'gone';
    });
    t.fake.info.length = 0;
    t.set({ tier: 'low' });
    expect(t.tuning()).toMatchObject({ 'developer-01': 'sonnet medium', 'tester-01': 'sonnet high' });
    expect(t.restarted()).toEqual([]);
    expect(said(t)).toContain('Their persona was not found, so model and effort stay as they were: tester-01.');
    expect(said(t)).toContain('Not running, so the new tier waits for their next start: developer-01.');
  });

  it('says what was done, and whom it did not get to, when something unexpected ends the restarts', () => {
    const t = team(teamFromPersonas(['developer', 'developer', 'developer']));
    const { update } = t.ports.runs;
    t.ports.runs.update = (id, change) => {
      if (t.restarted().length === 1) throw new RunBusyError('busy');
      return update(id, change);
    };
    expect(() => t.set({ tier: 'low' })).toThrow('busy');
    expect(said(t)).toContain(`Team ${RUN} now uses cost tier low (it was medium).`);
    expect(said(t)).toContain('Restarted with the new tier: developer-01.');
    expect(said(t)).toContain('Not known to have the new tier: developer-02, developer-03.');
  });

  it('does not tell a lead that is not running to end its session', () => {
    const t = team(teamFromPersonas(['developer']));
    t.fake.claude.live.delete(t.run().lead.session);
    t.set({ tier: 'low' });
    expect(said(t)).toContain('The lead is not running. To start it again:');
    expect(said(t)).not.toContain('/exit');
  });

  it('lists the stopped and the removed members, which take the tier when they start', () => {
    const t = team({ ...teamFromPersonas(['developer', 'developer', 'tester']), lang: 'pt-BR' });
    removeMember(t.run(), 'tester-01', undefined, {}, undefined, t.ports);
    t.ports.host.stop(t.member('developer-02').host!.id);
    t.fake.info.length = 0;
    t.set({ tier: 'low' });
    expect(t.restarted()).toEqual(['developer-01']);
    expect(said(t)).toContain('Não estão rodando, então o tier novo vale quando abrirem: developer-02, tester-01.');
  });

  it('says when nothing changes because every value was set by hand', () => {
    const t = team({ ...teamFromPersonas(['developer']), model: 'opus', effort: 'low' });
    t.set({ tier: 'high' });
    expect(t.restarted()).toEqual([]);
    expect(said(t)).toContain('No session changes model or effort: their values were set by hand.');
  });

  it('follows the new tier in a record from before `pinned`', () => {
    const t = team({ ...teamFromPersonas(['developer']), model: 'opus' });
    t.ports.runs.update(RUN, (run) => {
      for (const s of [run.lead, ...run.members]) delete s.pinned;
      delete run.options.model;
    });
    t.set({ tier: 'low' });
    expect(t.tuning()['developer-01']).toBe('sonnet medium');
  });

  it('words what it did in the language of the run, and refuses a stopped one', () => {
    const t = team({ ...teamFromPersonas(['developer']), lang: 'pt-BR' });
    t.set({ tier: 'high' });
    expect(said(t)).toContain(`A equipe ${RUN} agora usa o tier de custo high (era medium).\n`);
    stopRun(t.run(), t.ports);
    expect(() => t.set({ tier: 'low' })).toThrow(/is stopped/);
    expect(t.run().options.tier).toBe('high');
  });
});

describe('rein team set --worktrees', () => {
  it('off: current members keep their worktrees, new ones get none, and stop still sweeps', () => {
    const t = team(teamFromPersonas(['developer']), { repo: true });
    const path = t.member('developer-01').worktree!.root;
    t.set({ worktrees: false });
    expect(t.run().options.worktrees).toEqual({ base: 'main', dir: dirname(path), mount: expect.any(String), newMembers: false });
    expect(t.fake.info).toEqual([
      [
        `From now on, new members of team ${RUN} work directly in ${t.cwd}.`,
        '',
        '  developer-01 keeps its own folder until it leaves the team.',
        '',
        '  The lead still has its old instructions. Tell it what changed, or type /exit in it and run:',
        `    rein team resume ${RUN}`,
      ].join('\n'),
    ]);
    expect(t.restarted()).toEqual([]);
    t.add('tester');
    expect(t.member('tester-01').worktree).toBeUndefined();
    expect(t.member('developer-01').worktree!.root).toBe(path);

    t.fake.info.length = 0;
    printStatus(t.run(), t.ports);
    expect(linesOf(t.fake.info)).toContain('  worktrees: 1 (base main) · new members share the team\'s folder');
    stopRun(t.run(), t.ports);
    // This lead is open outside rein's tmux, so the stop's message asks for attention.
    expect(t.fake.warnings.join('\n')).toContain('1 folder whose work is already in main was removed.');
  });

  it('tells the lead and each member where work happens once the team is mixed', () => {
    const t = team(teamFromPersonas(['developer', 'reviewer']), { repo: true });
    const describe = () => teamDescription(t.run(), catalog, '/board.md');
    const preamble = (name: string) => memberPreamble(t.run(), t.member(name), catalog, '/board.md');
    expect(describe()).not.toContain('the others share');
    t.set({ worktrees: false });
    t.add('tester');
    expect(describe()).toContain(`the others share ${t.cwd}. New members get no worktree.`);
    expect(preamble('tester-01')).toContain('You work in the main checkout.');
    expect(preamble('tester-01')).toContain('Before editing a file another member may be editing');
    expect(preamble('reviewer-01')).not.toContain('Before editing a file another member may be editing');
    // Both kinds of handoff id, for the authors and for whoever verifies them.
    for (const text of [describe(), preamble('tester-01'), preamble('reviewer-01')]) {
      expect(text).toContain('Your id is the commit hash of your branch');
      expect(text).toContain('Your id is a fingerprint of your diff');
    }
  });

  it('on, for a team that never had them: the base is the branch, and only new members get one', () => {
    const t = team({ ...teamFromPersonas(['developer']), worktrees: false }, { repo: true });
    t.set({ worktrees: true });
    expect(t.run().options.worktrees).toEqual({ base: 'main', dir: expect.any(String), mount: expect.any(String) });
    expect(t.fake.info[0]).toContain(`From now on, new members of team ${RUN} that write code get their own folder (git worktree), made from main.\n\n  Current members stay where they are.\n`);
    expect(t.member('developer-01').worktree).toBeUndefined();
    t.add('tester');
    expect(t.member('tester-01').worktree!.branch).toBe(`rein/${RUN}/tester-01`);
    expect(teamDescription(t.run(), catalog, '/board.md')).toContain('New members that write code each get their own worktree.');
  });

  it('on again, after off', () => {
    const t = team(teamFromPersonas(['developer']), { repo: true });
    t.set({ worktrees: false });
    t.set({ worktrees: true });
    expect(t.run().options.worktrees).toEqual({ base: 'main', dir: expect.any(String), mount: expect.any(String) });
  });

  it('is refused outside git, and then the tier is not changed either', () => {
    const t = team(teamFromPersonas(['developer']));
    expect(() => t.set({ worktrees: true, tier: 'low' })).toThrow(RefusedError);
    expect(() => t.set({ worktrees: true })).toThrow(`${t.cwd} is not in a git repository`);
    expect(t.run().options.tier).toBeUndefined();
    expect(t.run().options.worktrees).toBeUndefined();
  });
});

describe('rein team set --max', () => {
  const dynamic = (limit: number, personas = ['developer']) => {
    const t = team({ ...teamFromPersonas(personas), dynamic: { max: limit } });
    t.fake.warnings.length = 0;
    /** The user's own terminal: no Claude Code session, and someone to answer. */
    const atTerminal = () => {
      delete t.ports.env.CLAUDECODE;
      t.ports.ask = () => true;
    };
    const inSession = () => {
      t.ports.env.CLAUDECODE = '1';
      t.ports.ask = () => true;
    };
    const max = () => t.run().options.dynamic!.max;
    return { ...t, atTerminal, inSession, max };
  };

  it('raises the limit at a terminal: status shows it and the next add succeeds, with no restart', () => {
    const t = dynamic(1);
    expect(() => t.add('tester')).toThrow(
      `Team ${RUN} already has 1 active members (its limit). Remove one with rein team remove <member> first. The user can also raise the limit, in a terminal outside Claude Code: rein team set --max <n> --run ${RUN}`,
    );
    t.atTerminal();
    t.set({ max: 2 });
    expect(t.max()).toBe(2);
    expect(t.restarted()).toEqual([]);
    expect(t.fake.info).toHaveLength(1);
    expect(said(t)).toContain(`Team ${RUN} can now have up to 2 members at once (it was 1).\n\n  The lead still has its old instructions.`);
    t.fake.info.length = 0;
    printStatus(t.run(), t.ports);
    expect(t.fake.info.join('\n')).toContain('dynamic · 1/2 active members');
    t.add('tester');
    expect(t.member('tester-01').persona).toBe('tester');
  });

  it('refuses a raise inside a session and without a terminal, and then changes nothing', () => {
    const t = dynamic(2);
    const command = `run it yourself in a terminal outside Claude Code: rein team set --max 3 --run ${RUN}`;
    t.inSession();
    expect(() => t.set({ max: 3 })).toThrow(RefusedError);
    expect(() => t.set({ max: 3, tier: 'low' })).toThrow(`rein team set --max 3 --tier low --run ${RUN}`);
    delete t.ports.env.CLAUDECODE;
    t.ports.ask = undefined;
    expect(() => t.set({ max: 3 })).toThrow(command);
    expect(t.max()).toBe(2);
    expect(t.run().options.tier).toBeUndefined();
    expect(t.restarted()).toEqual([]);
    expect(t.fake.info).toEqual([]);
  });

  it('keeps every option asked for in the command of a refusal', () => {
    const t = dynamic(2);
    t.inSession();
    expect(() => t.set({ max: 6, tier: 'low', worktrees: false })).toThrow(`rein team set --max 6 --tier low --no-worktrees --run ${RUN}. Nothing was changed.`);
    expect(() => t.set({ max: 6, worktrees: true })).toThrow(`rein team set --max 6 --worktrees --run ${RUN}.`);
  });

  it('warns of the cost, as a start does, when the limit is raised above 8', () => {
    const t = dynamic(2);
    t.atTerminal();
    t.set({ max: 8 });
    expect(t.fake.warnings).toEqual([]);
    t.set({ max: 12 });
    expect(t.fake.warnings).toEqual([`rein: ${textsFor('en').problems.highLimit(12)}`]);
    t.set({ max: 12 });
    t.set({ max: 10 });
    expect(t.fake.warnings).toHaveLength(1);
  });

  it('lets a session lower the limit or keep it, alone or with another change', () => {
    const t = dynamic(5);
    t.inSession();
    t.set({ max: 5 });
    t.set({ max: 3, tier: 'low' });
    expect(t.max()).toBe(3);
    expect(t.run().options.tier).toBe('low');
    expect(said(t)).toContain(`Team ${RUN} now uses cost tier low (it was medium).\n\n  Team ${RUN} can now have up to 3 members at once (it was 5).\n`);
    expect(() => t.set({ max: 4 })).toThrow(RefusedError);
  });

  it('takes a limit under the active members: nobody is removed, and add waits until there is room', () => {
    const t = dynamic(3, ['developer', 'tester', 'reviewer']);
    t.inSession();
    t.set({ max: 2 });
    expect(t.run().members.filter((m) => !m.removedAt)).toHaveLength(3);
    expect(said(t)).toContain('3 members are active, over the new limit of 2. Nobody is removed, and nobody is added until there are fewer than 2.');
    expect(() => t.add('security')).toThrow(`Team ${RUN} has 3 active members, more than its limit of 2.`);
    removeMember(t.run(), 'tester-01', undefined, {}, undefined, t.ports);
    expect(() => t.add('security')).toThrow('already has 2 active members (its limit)');
    removeMember(t.run(), 'reviewer-01', undefined, {}, undefined, t.ports);
    t.add('security');
  });

  it('does not let a session change a limit it cannot compare', () => {
    const t = dynamic(2);
    t.ports.runs.update(RUN, (run) => {
      run.options.dynamic!.max = null as unknown as number;
    });
    t.inSession();
    expect(() => t.set({ max: 1 })).toThrow(RefusedError);
    t.atTerminal();
    t.set({ max: 4 });
    expect(t.max()).toBe(4);
  });

  it('is refused for a team that is not dynamic, in the language of the run', () => {
    const t = team({ ...teamFromPersonas(['developer']), lang: 'pt-BR' });
    expect(() => t.set({ max: 3, tier: 'low' })).toThrow(`A equipe ${RUN} não é dinâmica, então não tem limite de membros`);
    expect(t.run().options.dynamic).toBeUndefined();
    expect(t.run().options.tier).toBeUndefined();
  });
});

describe('rein team set arguments', () => {
  it('reads the tier, the worktrees switch and the run', () => {
    expect(parseTeamArgs(['set', '--tier', 'high', '--no-worktrees', '--run', 'x-01'], {})).toEqual({ kind: 'set', run: 'x-01', tier: 'high', worktrees: false });
    expect(parseTeamArgs(['set', '--worktrees'], {})).toEqual({ kind: 'set', run: undefined, worktrees: true });
  });

  it('reads --max as a start does, alone or with the others, and resume has none', () => {
    expect(parseTeamArgs(['set', '--max', '12', '--run', 'x-01'], {})).toEqual({ kind: 'set', run: 'x-01', max: 12 });
    expect(parseTeamArgs(['set', '--max=3', '--tier', 'low'], {})).toEqual({ kind: 'set', run: undefined, max: 3, tier: 'low' });
    for (const bad of ['0', '-1', '2.5', 'many', '9'.repeat(400)]) {
      expect(() => parseTeamArgs(['set', `--max=${bad}`], {})).toThrow('--max must be a whole number of at least 1');
      expect(() => parseTeamArgs(['--dynamic', `--max=${bad}`], {})).toThrow('--max must be a whole number of at least 1');
    }
    expect(() => parseTeamArgs(['resume', '--max', '3'], {})).toThrow('Unknown option --max');
  });

  it('asks for a change, a known tier and one worktrees switch', () => {
    expect(() => parseTeamArgs(['set'], {})).toThrow(/Nothing to change. Usage: rein team set/);
    expect(() => parseTeamArgs(['set', '--tier', 'best'], {})).toThrow(/Invalid tier/);
    expect(() => parseTeamArgs(['set', '--worktrees', '--no-worktrees'], {})).toThrow(/not both/);
    expect(() => parseTeamArgs(['set', 'feature', '--tier', 'low'], {})).toThrow(/Too many arguments/);
  });
});
