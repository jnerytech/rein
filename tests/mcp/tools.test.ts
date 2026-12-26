import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { callTool, parseOnly, TOOLS, type ToolContext } from '../../src/mcp/tools.js';
import { projectPaths } from '../../src/project.js';
import { realPorts } from '../../src/team/ports.js';
import { fakePorts } from '../fakes/ports.js';
import { git, sh } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0020, sections 1, 3 and 8: what the three queries of `rein mcp` answer, and what they refuse.

const NOW = new Date('2026-12-22T12:00:00Z');

// A loaded machine, Windows most of all, can need more than a query's 5 s for the programs it starts, and then the board is
// not shown. The limit has its own tests (deadline.test.ts, server.test.ts), so here it is stretched.
vi.mock('../../src/deadline.js', async (original) => {
  const real = await original<typeof import('../../src/deadline.js')>();
  return { ...real, answerWithin: (ms?: number) => real.answerWithin(ms === undefined ? undefined : ms * 12) };
});

afterEach(() => vi.restoreAllMocks());

/** Two projects, `shop` and `bank`, each a repository with one team and its board. */
function world() {
  const base = realpathSync(tmpDir('rein-tools-'));
  const env = { XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), HOME: base };
  const teams = join(env.XDG_STATE_HOME, 'rein', 'teams');
  mkdirSync(teams, { recursive: true });
  const project = (name: string) => {
    const cwd = join(base, name);
    mkdirSync(cwd);
    sh(cwd, 'init', '-q', '-b', 'main');
    return cwd;
  };
  const record = (run: string, cwd: string, options: Record<string, unknown> = {}) => {
    writeFileSync(join(teams, `${run}.json`), JSON.stringify({ schemaVersion: 7, run, team: 'team', cwd, startedAt: '2026-12-22T09:00:00.000Z', lead: { persona: 'lead', session: `${run}-lead-01` }, members: [], options: { lang: 'en', workDir: join(teams, run), ...options }, stoppedAt: null }));
  };
  /** A team whose board is in `.rein/runs/` of its project, holding `text`. */
  const team = (run: string, cwd: string, text: string) => {
    const dir = join(cwd, '.rein', 'runs', run);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'board.md'), text);
    record(run, cwd, { workDir: dir, board: join(dir, 'board.md') });
    return join(dir, 'board.md');
  };
  const shop = project('shop');
  const bank = project('bank');
  const boards = { shop: team('shop-team-01', shop, '# shop board\n'), bank: team('bank-team-01', bank, '# bank board\n') };
  const fake = fakePorts(NOW, env);
  const ports = { ...fake, runs: realPorts(env).runs, git };
  const context = (only?: string[]): ToolContext => ({ ports, ...(only ? { only: parseOnly(only) } : {}) });
  const call = (name: string, args: object = {}, only?: string[]) => callTool(name, args as Record<string, unknown>, context(only));
  const board = (run: string, only?: string[]) => call('read_board', { team: run }, only);
  return { base, env, teams, shop, bank, boards, project, record, team, call, board };
}

const names = (answer: { result?: unknown }) => (answer.result as { teams: { name: string }[] }).teams.map((t) => t.name).sort();

describe('the queries', () => {
  it('are these five, each only reading', () => {
    expect(TOOLS.map((t) => t.name)).toEqual(['list_teams', 'team_status', 'read_board', 'list_personas', 'read_persona']);
  });

  it('list every team, give one team, and read its board as text of agents', () => {
    const w = world();
    expect(names(w.call('list_teams'))).toEqual(['bank-team-01', 'shop-team-01']);
    expect(w.call('team_status', { team: 'shop-team-01' }).result).toMatchObject({ name: 'shop-team-01', project: 'shop', sessions: [{ name: 'lead' }] });
    expect(w.board('shop-team-01').result).toEqual({ team: 'shop-team-01', writtenByAgents: { board: '# shop board\n' } });
  });

  it('clean the board, and cut it at 40,000 characters of the answer', () => {
    const w = world();
    writeFileSync(w.boards.shop, `a\u202e\u{e0069}\u001b[31mb\n${'"x'.repeat(40_000)}`);
    const answer = w.board('shop-team-01').result as { writtenByAgents: { board: string }; cut: boolean };
    expect(answer.writtenByAgents.board.startsWith('ab\n"x')).toBe(true);
    expect(answer.cut).toBe(true);
    expect(JSON.stringify(answer).length).toBeLessThanOrEqual(40_000);
    expect(JSON.stringify(answer).length).toBeGreaterThan(39_900);
  });

  it('with --only, hide a team whose folder only starts like the one named', () => {
    const w = world();
    w.team('shop-old-team-01', w.project('shop-old'), '# old board\n');
    expect(names(w.call('list_teams', {}, [w.shop]))).toEqual(['shop-team-01']);
    expect(w.board('shop-old-team-01', [w.shop]).error).toMatchObject({ code: 'no_team' });
  });

  it('cut a list too long for one answer', () => {
    const w = world();
    for (let i = 0; i < 400; i++) w.record(`shop-team-${1000 + i}`, w.shop);
    const answer = w.call('list_teams').result as { teams: unknown[]; cut: boolean };
    expect(answer.cut).toBe(true);
    expect(JSON.stringify(answer).length).toBeLessThanOrEqual(40_000);
  });

  it.each([{}, { team: 7 }, { team: '../shop-team-01' }, { team: 'no-team-01' }])('say there is no such team for %j', (args) => {
    for (const tool of ['team_status', 'read_board']) expect(world().call(tool, args).error).toEqual({ code: 'no_team', message: 'No team with that name.' });
  });

  it('say a record that names another run cannot be read', () => {
    const w = world();
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    w.record('a-team-01', w.shop);
    copyFileSync(join(w.teams, 'a-team-01.json'), join(w.teams, 'shop-team-01.json'));
    for (const tool of ['team_status', 'read_board']) expect(w.call(tool, { team: 'shop-team-01' }).error?.code).toBe('record_unreadable');
  });

  it('say a broken record cannot be read, without its content', () => {
    const w = world();
    const said = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    writeFileSync(join(w.teams, 'shop-team-01.json'), '{"run":"shop-team-01","secretmarker');
    for (const tool of ['team_status', 'read_board']) {
      expect(w.call(tool, { team: 'shop-team-01' }).error?.code).toBe('record_unreadable');
      // Under --only, nothing tells its project: as a team that is not there.
      expect(w.call(tool, { team: 'shop-team-01' }, [w.shop]).error?.code).toBe('no_team');
    }
    expect(said.mock.calls.join()).not.toContain('secretmarker');
  });
});

describe('a named pipe in the place of a record', () => {
  it.skipIf(process.platform === 'win32')('stops no query of the other teams', () => {
    const w = world();
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(spawnSync('mkfifo', [join(w.teams, 'pipe-team-01.json')]).status).toBe(0);
    expect(names(w.call('list_teams'))).toEqual(['bank-team-01', 'shop-team-01']);
    expect(w.call('team_status', { team: 'pipe-team-01' }).error?.code).toBe('record_unreadable');
    expect(w.board('shop-team-01', [w.shop]).result).toBeDefined();
  });
});

describe('--only', () => {
  it('shows only the teams of its folders, through links and ..', () => {
    const w = world();
    symlinkSync(w.shop, join(w.base, 'link-to-shop'), 'junction');
    for (const only of [[w.shop], [join(w.base, 'link-to-shop')], [join(w.bank, '..', 'shop')], [`${w.shop}/`]]) {
      expect(names(w.call('list_teams', {}, only))).toEqual(['shop-team-01']);
      expect(w.board('shop-team-01', only).result).toMatchObject({ writtenByAgents: { board: '# shop board\n' } });
    }
    expect(names(w.call('list_teams', {}, [w.base]))).toEqual(['bank-team-01', 'shop-team-01']);
    expect(names(w.call('list_teams', {}, [w.shop, w.bank]))).toEqual(['bank-team-01', 'shop-team-01']);
  });

  it.runIf(process.platform === 'win32')('takes a folder written in another case', () => {
    const w = world();
    expect(names(w.call('list_teams', {}, [w.shop.toUpperCase()]))).toEqual(['shop-team-01']);
  });

  it('hides a team whose folder cannot be resolved again, and shows the others', () => {
    const w = world();
    const only = parseOnly([w.base]);
    const native = realpathSync.native;
    vi.spyOn(realpathSync, 'native').mockImplementation(((path: string) => {
      if (path === w.bank) throw new Error('gone');
      return native(path);
    }) as typeof realpathSync.native);
    const fake = fakePorts(NOW, w.env);
    const ports = { ...fake, runs: realPorts(w.env).runs, git };
    expect(names(callTool('list_teams', {}, { ports, only }))).toEqual(['shop-team-01']);
  });

  it('gives a hidden team the answer of a missing one', () => {
    const w = world();
    for (const tool of ['team_status', 'read_board']) expect(w.call(tool, { team: 'bank-team-01' }, [w.shop])).toEqual(w.call(tool, { team: 'none-team-01' }, [w.shop]));
  });

  it('is not passed by a folder that only starts with its name, or by a link out of it', () => {
    const w = world();
    const other = join(w.base, 'shop-private');
    mkdirSync(other);
    w.team('shop-private-team-01', other, 'x');
    symlinkSync(w.bank, join(w.shop, 'out'), 'junction');
    w.record('out-team-01', join(w.shop, 'out'));
    w.record('dots-team-01', join(w.shop, '..', 'bank'));
    w.record('gone-team-01', join(w.shop, 'gone'));
    expect(names(w.call('list_teams', {}, [w.shop]))).toEqual(['shop-team-01']);
  });

  it.each([
    ['an empty value', ''],
    ['a relative path', 'shop'],
    ['a folder that does not exist', '/no/such/folder'],
  ])('refuses %s', (_what, value) => {
    expect(() => parseOnly([value])).toThrow(/--only/);
    expect(() => parseOnly([world().shop, value])).toThrow(/--only/);
  });

  it('refuses a file', () => {
    expect(() => parseOnly([world().boards.shop])).toThrow(/--only/);
  });
});

describe('the board of a record a member wrote', () => {
  const refused = (w: ReturnType<typeof world>, run = 'shop-team-01') => {
    for (const only of [undefined, [w.shop]]) expect(w.board(run, only).error?.code).toBe('board_unavailable');
  };
  const own = (w: ReturnType<typeof world>) => join(w.shop, '.rein', 'runs', 'shop-team-01');

  it('is not a file of a profile', () => {
    const w = world();
    const profile = join(w.shop, '.env.gateway');
    writeFileSync(profile, 'ANTHROPIC_API_KEY=secretmarker');
    w.record('shop-team-01', w.shop, { board: profile });
    refused(w);
    w.record('shop-team-01', w.shop, { board: profile, workDir: w.shop });
    refused(w);
  });

  it('is not the board of another project, however the record names it', () => {
    const w = world();
    w.record('shop-team-01', w.shop, { board: w.boards.bank });
    refused(w);
    w.record('shop-team-01', w.shop, { workDir: dirname(w.boards.bank), board: w.boards.bank });
    refused(w);
    // A folder of this run's name, but in another project.
    const planted = join(w.bank, '.rein', 'runs', 'shop-team-01');
    mkdirSync(planted, { recursive: true });
    writeFileSync(join(planted, 'board.md'), 'bank secret');
    w.record('shop-team-01', w.shop, { workDir: planted, board: join(planted, 'board.md') });
    refused(w);
  });

  // A link to a file takes a privilege on Windows.
  it.skipIf(process.platform === 'win32')('is not a link', () => {
    const w = world();
    rmSync(w.boards.shop);
    symlinkSync(w.boards.bank, w.boards.shop);
    refused(w);
  });

  it('is not reached through a link', () => {
    const w = world();
    rmSync(own(w), { recursive: true });
    symlinkSync(dirname(w.boards.bank), own(w), 'junction');
    refused(w);
    rmSync(join(w.shop, '.rein'), { recursive: true });
    mkdirSync(join(w.shop, '.rein'));
    symlinkSync(join(w.bank, '.rein', 'runs'), join(w.shop, '.rein', 'runs'), 'junction');
    mkdirSync(join(w.bank, '.rein', 'runs', 'shop-team-01'));
    writeFileSync(join(w.bank, '.rein', 'runs', 'shop-team-01', 'board.md'), 'bank');
    refused(w);
  });

  it('is not a folder, a missing file or a huge one', () => {
    const w = world();
    rmSync(w.boards.shop);
    refused(w);
    mkdirSync(w.boards.shop);
    refused(w);
    rmSync(w.boards.shop, { recursive: true });
    writeFileSync(w.boards.shop, 'x'.repeat(2_000_000));
    expect(w.board('shop-team-01').error?.code).toBe('board_too_large');
  });

  it('is of the record read once: a change during the call does not mix two projects', () => {
    const w = world();
    const ports = realPorts(w.env);
    let reads = 0;
    const context: ToolContext = {
      ports: { ...fakePorts(NOW, w.env), git, runs: { ...ports.runs, read: (id) => {
        const run = ports.runs.read(id);
        // What a member does as soon as the record was read.
        if (++reads === 1) w.record('shop-team-01', w.bank, { workDir: dirname(w.boards.bank), board: w.boards.bank });
        return run;
      } } },
      only: parseOnly([w.shop]),
    };
    expect(callTool('read_board', { team: 'shop-team-01' }, context).result).toMatchObject({ writtenByAgents: { board: '# shop board\n' } });
    expect(reads).toBe(1);
  });

  it('may be in the folder of the run, in the state folder', () => {
    const w = world();
    const dir = join(w.teams, 'shop-team-01');
    mkdirSync(dir);
    writeFileSync(join(dir, 'board.md'), 'state board');
    w.record('shop-team-01', w.shop);
    expect(w.board('shop-team-01').result).toMatchObject({ writtenByAgents: { board: 'state board' } });
    w.record('shop-team-01', w.shop, { board: join(dir, 'board.md') });
    expect(w.board('shop-team-01').result).toMatchObject({ writtenByAgents: { board: 'state board' } });
  });

  it('may be the one the project shares', () => {
    const w = world();
    const board = projectPaths(w.shop, w.env, () => {}).projectBoard;
    mkdirSync(dirname(board), { recursive: true });
    writeFileSync(board, 'project board');
    w.record('shop-team-01', w.shop, { board });
    expect(w.board('shop-team-01', [w.shop]).result).toMatchObject({ writtenByAgents: { board: 'project board' } });
    // Not the one of another project, and not through a link to its folder.
    w.record('bank-team-01', w.bank, { board });
    expect(w.board('bank-team-01').error?.code).toBe('board_unavailable');
    renameSync(dirname(board), join(w.base, 'kept'));
    symlinkSync(join(w.base, 'kept'), dirname(board), 'junction');
    expect(w.board('shop-team-01').error?.code).toBe('board_unavailable');
  });
});

describe('an unexpected failure', () => {
  it('gives the code to the client, and to standard error the code and the place in rein, never the message', () => {
    const w = world();
    const said: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      said.push(String(chunk));
      return true;
    });
    const fake = fakePorts(NOW, w.env);
    fake.claude.liveStates = () => {
      throw new Error('secretmarker /home/me/.env');
    };
    const answer = callTool('list_teams', {}, { ports: { ...fake, runs: realPorts(w.env).runs } });
    expect(answer.error).toEqual({ code: 'internal', message: 'rein could not answer.' });
    expect(said.join('')).toMatch(/^rein mcp: list_teams: internal \(.*view\.[tj]s:\d+\)\n$/);
    expect(said.join('')).not.toMatch(/secretmarker|\.env|\/home/);
  });
});
