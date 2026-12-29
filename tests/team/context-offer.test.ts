import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RefusedError } from '../../src/args.js';
import type { ContextSessionResult } from '../../src/context-session.js';
import { textsFor } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { clearDeclineAfter } from '../../src/context-session.js';
import { projectStorage } from '../../src/project.js';
import { contextTarget, pendingSetup } from '../../src/context-command.js';
import { offerSetup, offerUpdate, type OfferDeps } from '../../src/team/context-offer.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const personas = new Set(catalog.keys());
const NOW = new Date('2026-12-11T12:00:00Z');
const t = textsFor('en').contextOffer;

/** The terminal's answers, in order; `undefined` for no terminal at all. */
function answers(list: boolean[] | undefined) {
  const asked: string[] = [];
  return { asked, ask: list && ((question: string) => (asked.push(question), list.shift() ?? false)) };
}

/** A guided session that is a fake: it keeps what it is told to write and says how it ended. */
function fakeSession(where: { cwd: string; env: NodeJS.ProcessEnv }, opts: { writes?: Record<string, string>; end?: ContextSessionResult['end']; kept?: ContextSessionResult['kept'] } = {}) {
  const calls: string[][] = [];
  const session = async (names: string[]): Promise<ContextSessionResult> => {
    calls.push(names);
    for (const [name, text] of Object.entries(opts.writes ?? {})) {
      const { path } = contextTarget(where.cwd, name, undefined, where.env);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    return { end: opts.end ?? { code: 0 }, kept: opts.kept ?? [] };
  };
  return { calls, session };
}

/** A repository in a config home of its own, entered, so the code that asks the folder finds it. */
function sandbox() {
  const base = realpathSync(tmpDir('rein-offer-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  execFileSync('git', ['-C', cwd, 'init', '--quiet']);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  return { base, cwd, env };
}

/** A repository that tracks `.rein/`, unasked on this machine, has rein keep what it writes outside it. */
function keptOutside(cwd: string): void {
  mkdirSync(join(cwd, '.rein'), { recursive: true });
  writeFileSync(join(cwd, '.rein', 'note'), 'x\n');
  execFileSync('git', ['-C', cwd, 'add', '-f', '.rein']);
}

describe('the offer to set a project up when a team starts', () => {
  function setup(list: boolean[] | undefined) {
    const { cwd, env } = sandbox();
    const terminal = answers(list);
    const fake = fakePorts(NOW, env);
    const ports: TeamPorts = { ...fake, ask: terminal.ask };
    const deps = (session: OfferDeps['session']): OfferDeps => ({ catalog, lang: 'en', session, cwd });
    return { cwd, env, fake, ports, terminal, deps };
  }

  it('asks nothing without a terminal, and nothing when the project has context', async () => {
    const s = setup(undefined);
    const never = fakeSession(s);
    expect(await offerSetup(['lead', 'developer'], s.deps(never.session), s.ports)).toBeUndefined();
    expect(never.calls).toEqual([]);

    const own = setup([true]);
    mkdirSync(join(own.cwd, '.rein', 'personas', 'en'), { recursive: true });
    writeFileSync(join(own.cwd, '.rein', 'personas', 'en', 'all.md'), 'Use pnpm.\n');
    expect(await offerSetup(['lead'], own.deps(never.session), own.ports)).toBeUndefined();
    expect(own.terminal.asked).toEqual([]);
  });

  it('offers a team of --repo-only no setup whose files it would not read', async () => {
    const s = setup([true]);
    keptOutside(s.cwd);
    const never = fakeSession(s);
    expect(await offerSetup(['lead'], { ...s.deps(never.session), repoOnly: true }, s.ports)).toBeUndefined();
    expect([s.terminal.asked, never.calls, pendingSetup(s.cwd, personas, s.env) !== undefined]).toEqual([[], [], true]);
  });

  it('asks nothing inside a Claude Code session, even with a terminal', async () => {
    const s = setup([true]);
    const never = fakeSession(s);
    expect(await offerSetup(['lead'], s.deps(never.session), { ...s.ports, env: { ...s.ports.env, CLAUDECODE: '1' } })).toBeUndefined();
    expect(s.terminal.asked).toEqual([]);
    expect(never.calls).toEqual([]);
  });

  it('records a no as a decline, says how to undo it, and starts without asking next time', async () => {
    const s = setup([false]);
    const never = fakeSession(s);
    expect(await offerSetup(['lead', 'developer'], s.deps(never.session), s.ports)).toBeUndefined();
    expect(s.terminal.asked).toEqual([t.setup]);
    // The line that says what a yes does comes before the question.
    expect(s.fake.info).toEqual([t.about, t.declined]);
    expect(never.calls).toEqual([]);
    expect(pendingSetup(s.cwd, personas, s.env)).toBeUndefined();
    const again = answers([true]);
    await offerSetup(['lead'], s.deps(never.session), { ...s.ports, ask: again.ask });
    expect(again.asked).toEqual([]);
  });

  it('takes a decline back once a session ended well and kept something, and not otherwise', async () => {
    const s = setup([false]);
    await offerSetup(['lead'], s.deps(fakeSession(s).session), s.ports);
    expect(pendingSetup(s.cwd, personas, s.env)).toBeUndefined();
    const some = [{ layer: 'repo' as const, name: 'all' }];
    clearDeclineAfter({ code: 1 }, some, s.cwd, s.env);
    clearDeclineAfter({ signal: 'SIGINT' }, some, s.cwd, s.env);
    clearDeclineAfter({ code: 0 }, [], s.cwd, s.env);
    expect(pendingSetup(s.cwd, personas, s.env)).toBeUndefined();
    clearDeclineAfter({ code: 0 }, some, s.cwd, s.env);
    expect(pendingSetup(s.cwd, personas, s.env)).toBeDefined();
  });

  it('on a yes asks about git, then runs one session for all and the team personas, and keeps the offer closed once something is kept', async () => {
    const s = setup([true, false]);
    const session = fakeSession(s, { writes: { all: 'Use pnpm.\n' } });
    expect(await offerSetup(['lead', 'developer', 'developer', 'ghost'], s.deps(session.session), s.ports)).toBeUndefined();
    expect(s.terminal.asked).toEqual([t.setup, t.git]);
    expect(session.calls).toEqual([['all', 'lead', 'developer']]);
    expect(s.fake.info).toEqual([t.about]);
    expect(projectStorage(s.cwd, s.env).tracking).toBe(false);
  });

  it('has git track .rein/ when the answer to the git question is yes', async () => {
    const s = setup([true, true]);
    await offerSetup(['lead'], s.deps(fakeSession(s, { writes: { all: 'x\n' } }).session), s.ports);
    expect(projectStorage(s.cwd, s.env).tracking).toBe(true);
    expect(s.fake.info).toContain(t.gitDone);
  });

  it('counts a session that keeps nothing as a decline, and says so', async () => {
    const s = setup([true, false]);
    const session = fakeSession(s);
    expect(await offerSetup(['lead'], s.deps(session.session), s.ports)).toBeUndefined();
    expect(s.fake.info).toEqual([t.about, t.nothingKept]);
    expect(pendingSetup(s.cwd, personas, s.env)).toBeUndefined();
  });

  it('does not start the team after a session that failed, or was ended by a signal, and does not record a decline', async () => {
    for (const end of [{ code: 1 }, { signal: 'SIGTERM' as const }]) {
      const s = setup([true, false]);
      expect(await offerSetup(['lead'], s.deps(fakeSession(s, { end }).session), s.ports)).toEqual(end);
      expect(s.fake.warnings).toEqual([t.sessionEnded]);
      expect(pendingSetup(s.cwd, personas, s.env)).toBeDefined();
    }
  });
});

describe('rein team resume --context', () => {
  /** A started team of two members in a real folder, all up and idle. */
  function team() {
    const { cwd, env } = sandbox();
    const fake: FakePorts = fakePorts(NOW, env);
    const { runs, sessions } = realPorts(env);
    const terminal = answers([]);
    const ports: TeamPorts = { ...fake, runs, sessions, ask: terminal.ask };
    startTeam(teamFromPersonas(['developer', 'reviewer']), 'team', catalog, { cwd }, ports);
    // What the start said is not what the offer says.
    fake.warnings.length = 0;
    const run = () => ports.runs.read('shop-team-01');
    for (const m of run().members) {
      fake.claude.live.set(m.session, 'idle');
      fake.claude.save(cwd, m.session, `conversation-of-${m.name}`, NOW);
    }
    const stop = fake.host.stop.bind(fake.host);
    fake.host.stop = (id) => {
      const member = run().members.find((m) => m.host!.id === id);
      if (member) fake.claude.live.delete(member.session);
      return stop(id);
    };
    fake.info.length = 0;
    fake.host.starts.length = 0;
    const down = () => {
      for (const m of run().members) {
        fake.host.stop(m.host!.id);
        fake.claude.live.delete(m.session);
      }
    };
    return { cwd, env, fake, ports, terminal, run, down };
  }
  const deps = (session: OfferDeps['session'], cwd: string): OfferDeps => ({ catalog, lang: 'en', session, cwd });
  const kept = (...names: string[]): ContextSessionResult['kept'] => names.map((name) => ({ layer: 'repo' as const, name }));

  it('runs no session for a team of --repo-only whose project keeps its context outside the repository', async () => {
    const s = team();
    const never = fakeSession(s);
    keptOutside(s.cwd);
    const run = s.run();
    run.options.repoOnly = true;
    expect(await offerUpdate(run, deps(never.session, s.cwd), s.ports)).toBeUndefined();
    expect([never.calls, s.fake.info]).toEqual([[], [t.outOfReach(run.run)]]);
  });

  it('refuses without a terminal, before any session', async () => {
    const s = team();
    const never = fakeSession(s);
    await expect(offerUpdate(s.run(), deps(never.session, s.cwd), { ...s.ports, ask: undefined })).rejects.toThrow(RefusedError);
    expect(never.calls).toEqual([]);
  });

  it('refuses a team of another folder before any session', async () => {
    const s = team();
    const never = fakeSession(s);
    await expect(offerUpdate(s.run(), deps(never.session, sandbox().cwd), s.ports)).rejects.toThrow('belongs to');
    expect(never.calls).toEqual([]);
  });

  it('refuses in words, not with a system error, when the folder of the run is gone', async () => {
    const s = team();
    const never = fakeSession(s);
    await expect(offerUpdate({ ...s.run(), cwd: join(s.cwd, 'gone') }, deps(never.session, s.cwd), s.ports)).rejects.toThrow('belongs to');
    expect(never.calls).toEqual([]);
  });

  it('refuses inside a Claude Code session, even with a terminal', async () => {
    const s = team();
    const inside = { ...s.ports, env: { ...s.ports.env, CLAUDECODE: '1' } };
    const never = fakeSession(s);
    await expect(offerUpdate(s.run(), deps(never.session, s.cwd), inside)).rejects.toThrow('outside any Claude Code session');
    expect(s.terminal.asked).toEqual([]);
    expect(never.calls).toEqual([]);
  });

  it('drops what was typed ahead before each question', async () => {
    const s = team();
    let drops = 0;
    await offerUpdate(s.run(), { ...deps(fakeSession(s, { kept: kept('all') }).session, s.cwd), drop: async () => void drops++ }, s.ports);
    expect(drops).toBe(1);
  });

  it('asks for the lead and the personas of the team, and says when nothing was kept', async () => {
    const s = team();
    const session = fakeSession(s);
    expect(await offerUpdate(s.run(), deps(session.session, s.cwd), s.ports)).toBeUndefined();
    expect(session.calls).toEqual([['all', 'lead', 'developer', 'reviewer']]);
    expect(s.fake.info).toEqual([t.keptNothing('shop-team-01')]);
  });

  it('with the team down, says what was kept and that the resume goes on with it, and asks nothing', async () => {
    const s = team();
    s.down();
    s.terminal.asked.length = 0;
    const session = fakeSession(s, { kept: kept('all', 'developer', 'lead') });
    await offerUpdate(s.run(), deps(session.session, s.cwd), s.ports);
    expect(s.fake.info).toEqual([t.keptDown('all, developer, and lead', 'shop-team-01')]);
    expect(s.terminal.asked).toEqual([]);
  });

  it('with members up, asks once and restarts the idle ones; a busy one is told how to refresh later', async () => {
    const s = team();
    const [first, second] = s.run().members;
    s.fake.claude.live.set(second!.session, 'busy');
    const yes = answers([true]);
    const session = fakeSession(s, { kept: kept('all') });
    await offerUpdate(s.run(), deps(session.session, s.cwd), { ...s.ports, ask: yes.ask });
    expect(yes.asked).toEqual([t.restart]);
    expect(s.fake.info.join('\n')).toContain(`1 member restarted with the current context.\n\n    ${first!.name}  its conversation goes on`);
    expect(s.fake.warnings).toEqual([t.busy(second!.name)]);
    expect(s.fake.host.starts.map((start) => start.id)).toEqual([first!.host!.id]);
  });

  it('leaves the members up alone on a no', async () => {
    const s = team();
    const no = answers([false]);
    await offerUpdate(s.run(), deps(fakeSession(s, { kept: kept('all') }).session, s.cwd), { ...s.ports, ask: no.ask });
    expect(s.fake.host.starts).toEqual([]);
  });

  it('tells that the lead takes it when its terminal is closed and the team resumed, when the lead is open elsewhere', async () => {
    const s = team();
    s.down();
    s.fake.claude.live.set(s.run().lead.session, 'idle');
    await offerUpdate(s.run(), deps(fakeSession(s, { kept: kept('all') }).session, s.cwd), s.ports);
    expect(s.fake.info).toEqual([t.leadOpen]);
  });

  it('does not go on after a session that failed', async () => {
    const s = team();
    expect(await offerUpdate(s.run(), deps(fakeSession(s, { end: { code: 2 }, kept: kept('all') }).session, s.cwd), s.ports)).toEqual({ code: 2 });
    expect(s.fake.warnings).toEqual([t.sessionEnded]);
    expect(s.fake.info).toEqual([]);
  });
});
