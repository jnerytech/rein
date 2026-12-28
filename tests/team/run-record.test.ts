import { mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { UsageError } from '../../src/args.js';
import { activeMembers, memberCwd, migrateRun, nameAndHost, NewerRunError, olderRunMessage, RUN_SCHEMA_VERSION, type TeamRun } from '../../src/shared/run-record.js';
import { commandWords } from '../../src/command-words.js';
import { textsFor } from '../../src/menu-texts.js';
import { stopRun } from '../../src/team/commands.js';
import { claimRun, listRuns, readRun, resolveRun, stateDir, updateRun, writeRun } from '../../src/team/registry.js';
import { tmpDir } from '../fakes/tmp.js';

// `rein team stop` kills tmux sessions; never touch real ones.
const tmux = vi.hoisted(() => ({
  killSessionId: vi.fn((_session: string) => true),
  sessionPanes: vi.fn((_id: string) => [] as { session: string; command: string }[]),
}));
vi.mock('../../src/team/tmux.js', async (original) => ({ ...(await original<object>()), ...tmux }));

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'runs');
/** Records written by rein 0.12 to 0.14 (version 0: no schemaVersion), anonymized. */
const V0 = readdirSync(FIXTURES).filter((f) => f.startsWith('v0-'));

function raw(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')) as Record<string, unknown>;
}

/** A record at the version of `schemaVersion` with a fixture's fields: `coordinator` renamed to `lead`. */
function versioned(file: string, schemaVersion: number): Record<string, unknown> {
  const { coordinator, ...rest } = raw(file);
  return { ...rest, lead: coordinator, schemaVersion };
}

/** A record at the current version. */
const current = (file: string): Record<string, unknown> => {
  const record = versioned(file, RUN_SCHEMA_VERSION);
  const members = (record.members as { tmux: string }[]).map(({ tmux, ...member }) => ({ ...member, host: { kind: 'tmux', id: tmux } }));
  return { ...record, members };
};

/** How an older record reads: enough to list and prune it, and no member or lead to act on. */
const stub = (record: Record<string, unknown>, schemaVersion: number) => ({
  run: record.run,
  team: '',
  cwd: record.cwd,
  startedAt: record.startedAt,
  stoppedAt: record.stoppedAt ?? null,
  lead: { persona: '', session: '', autocompact: 'off' },
  members: [],
  options: { lang: 'en', permission: 'default', workDir: '' },
  schemaVersion,
  older: true,
});

/** Versions 0 and 1 are resumed by no rein; 2 to 6 by 0.56.0, which the refusal says before it names prune. */
const refusal = (id: string, version: number): string =>
  version < 2
    ? `run ${id} is from an older rein (record version ${version}): close any tmux session it left by hand (tmux ls), then rein team prune ${id}`
    : `run ${id} is from an older rein (record version ${version}). Nothing is lost. To go on with this team: npm install -g @jnerytech/rein@0.56.0, then rein team resume ${id}. ` +
      `To move it to this version: https://github.com/jnerytech/rein/blob/main/docs/en/migrate-team.md. Only when you no longer need the team: close any tmux session it left by hand (tmux ls), then rein team prune ${id}, which deletes its record for good.`;

/** A state dir holding `record` as `<run>.json`, with an old mtime. */
function stateHolding(record: Record<string, unknown>): { dir: string; id: string; path: string } {
  const dir = tmpDir('rein-state-');
  const id = record.run as string;
  const path = join(dir, `${id}.json`);
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
  utimesSync(path, new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'));
  return { dir, id, path };
}

function snapshot(path: string): { text: string; mtimeMs: number } {
  return { text: readFileSync(path, 'utf8'), mtimeMs: statSync(path).mtimeMs };
}

describe('run record versions', () => {
  it('has fixtures from 0.12, 0.13 and 0.14 without a version', () => {
    expect(V0).toEqual(['v0-0.12-static.json', 'v0-0.13-dynamic.json', 'v0-0.14-removed-revived.json']);
    for (const file of V0) expect(raw(file), file).not.toHaveProperty('schemaVersion');
  });

  it('reads a record below this version as a stub: no other field of it is looked at (ADR 0008)', () => {
    expect(RUN_SCHEMA_VERSION).toBe(7);
    for (const file of V0) expect(migrateRun(raw(file)), file).toEqual(stub(raw(file), 0));
    for (let version = 1; version < RUN_SCHEMA_VERSION; version++) {
      const record = versioned('v0-0.14-removed-revived.json', version);
      expect(migrateRun(record), String(version)).toEqual(stub(record, version));
    }
    // What a newer shape would refuse is not looked at either.
    expect(migrateRun({ run: 'a-team-01', startedAt: '2026-01-01', schemaVersion: 6 }).older).toBe(true);
  });

  it('reads every field of a record at this version, each member\'s worktree among them', () => {
    const record = current('v0-0.12-static.json');
    const worktree = { root: '/state/worktrees/app-forge-01/architect-01', cwd: '/state/worktrees/app-forge-01/architect-01/pkg', branch: 'rein/app-forge-01/architect-01' };
    const members = record.members as Record<string, unknown>[];
    const withWorktrees = {
      ...record,
      members: [{ ...members[0], worktree }, ...members.slice(1)],
      options: { ...(record.options as object), worktrees: { base: 'main' } },
    };
    const run = migrateRun(withWorktrees);
    expect(run).toEqual({ ...withWorktrees, stoppedAt: null });
    expect([run.older, run.newer]).toEqual([undefined, undefined]);
    expect(run.members[0]!.worktree).toEqual(worktree);
    const revived = migrateRun(current('v0-0.14-removed-revived.json'));
    expect(activeMembers(revived)).toHaveLength(revived.members.length - 1);
    expect(revived.members.some((m) => m.revivedAt)).toBe(true);
    expect(migrateRun(current('v0-0.13-dynamic.json')).options.dynamic?.max).toBe(8);
  });

  it('keeps the proxies and certificates of the terminal (options.network): known, and still there after a change', () => {
    const network = { HTTPS_PROXY: 'http://px:1', https_proxy: 'http://px:1', NODE_EXTRA_CA_CERTS: '/c.pem' };
    const base = current('v0-0.12-static.json');
    const run = migrateRun({ ...base, schemaVersion: 99, options: { ...(base.options as object), network } });
    expect(run.options.network).toEqual(network);
    const { dir, id, path } = stateHolding({ ...current('v0-0.12-static.json'), options: { ...(raw('v0-0.12-static.json').options as object), network } });
    updateRun(id, () => {}, { dir });
    expect(JSON.parse(readFileSync(path, 'utf8')).options.network).toEqual(network);
    // A record without the field has none: the commands that need it say so.
    expect(migrateRun(current('v0-0.12-static.json')).options.network).toBeUndefined();
  });

  it('reads a record from a newer rein leniently: known fields only, marked newer', () => {
    const base = current('v0-0.14-removed-revived.json');
    const members = base.members as Record<string, unknown>[];
    const newer = migrateRun({
      ...base,
      schemaVersion: 99,
      host: { kind: 'other' },
      members: members.map((m) => ({ ...m, board: '/b' })),
      options: { ...(base.options as object), cloud: true },
    });
    expect(newer.newer).toBe(true);
    expect(newer.schemaVersion).toBe(99);
    expect(newer).not.toHaveProperty('host');
    expect(newer.members[0]).not.toHaveProperty('board');
    expect(newer.options).not.toHaveProperty('cloud');
    expect(newer.members).toEqual(members);
    expect(newer.options).toEqual(base.options);
    expect(newer.lead).toEqual(base.lead);
  });

  it('keeps the worktree fields of a record from a newer rein: they are known', () => {
    const base = current('v0-0.12-static.json');
    const worktree = { root: '/w', cwd: '/w/pkg', branch: 'rein/x/y', tip: 'abc' };
    const members = (base.members as Record<string, unknown>[]).map((m) => ({ ...m, worktree }));
    const newer = migrateRun({ ...base, schemaVersion: 99, members, options: { ...(base.options as object), worktrees: { base: 'main' } } });
    expect(newer.newer).toBe(true);
    expect(newer.members.every((m) => m.worktree?.cwd === '/w/pkg')).toBe(true);
    expect(newer.options.worktrees).toEqual({ base: 'main' });
  });

  it('keeps the program of a member in a record from a newer rein: it is known', () => {
    const base = current('v0-0.12-static.json');
    const program = { name: 'opencode', session: 'ses_1' };
    const members = (base.members as Record<string, unknown>[]).map((m) => ({ ...m, program }));
    const newer = migrateRun({ ...base, schemaVersion: 99, members });
    expect(newer.members.every((m) => m.program?.session === 'ses_1')).toBe(true);
  });

  it('refuses what is not a run record', () => {
    const base = current('v0-0.12-static.json');
    const { lead: _lead, ...leaderless } = base;
    const older = raw('v0-0.12-static.json');
    for (const bad of [null, [], 'x', {}, { ...base, members: 'x' }, { ...base, options: undefined }, { ...base, startedAt: 3 }, leaderless, { ...older, run: 3 }, { ...older, startedAt: undefined }]) {
      expect(() => migrateRun(bad)).toThrow(/Not a rein team run record/);
    }
    for (const schemaVersion of [-1, 1.5, '1']) {
      expect(() => migrateRun({ ...base, schemaVersion })).toThrow(/invalid schemaVersion/);
    }
  });
});

describe('what the refusal of an older record says to do', () => {
  const run = 'imgx-old-01';

  it('gives a team of version 5 the way back and the guide, and names prune last, with what it deletes', () => {
    const said = olderRunMessage(run, 5);
    expect(said).toBe(refusal(run, 5));
    expect(said.indexOf('rein team resume')).toBeLessThan(said.indexOf('rein team prune'));
    expect(textsFor('pt-BR').teamErrors.olderRun(run, 5)).toBe(
      `a run ${run} é de um rein mais antigo (registro na versão 5). Nada se perdeu. Para continuar com esta equipe: npm install -g @jnerytech/rein@0.56.0 e depois rein team resume ${run}. ` +
        `Para passá-la para esta versão: https://github.com/jnerytech/rein/blob/main/docs/pt-BR/migrate-team.md. Só quando não precisar mais da equipe: feche à mão a sessão tmux que ela tiver deixado (tmux ls) e rode rein team prune ${run}, que apaga o registro de vez.`,
    );
  });

  it('only tells one of version 1, which no rein resumes, to prune it', () => {
    expect(olderRunMessage(run, 1)).toBe(refusal(run, 1));
    expect(textsFor('pt-BR').teamErrors.olderRun(run, 1)).toBe(`a run ${run} é de um rein mais antigo (registro na versão 1): feche à mão a sessão tmux que ela tiver deixado (tmux ls) e depois rein team prune ${run}`);
  });

  it('never breaks a command of it at the end of a line', () => {
    const commands = ['npm install -g @jnerytech/rein@0.56.0', `rein team resume ${run}`, `rein team prune ${run}`];
    for (const said of [olderRunMessage(run, 5), textsFor('pt-BR').teamErrors.olderRun(run, 5)]) {
      const words = said.split(' ');
      const taken = words.map((_, at) => words.slice(at, at + commandWords(words, at)).join(' ').replace(/[.,;]$/, ''));
      expect(taken).toEqual(expect.arrayContaining(commands));
    }
  });
});

describe('registry and record versions', () => {
  it('lists a record below this version but refuses to change it, leaving the file alone', () => {
    for (const [record, version] of [[raw('v0-0.12-static.json'), 0], [versioned('v0-0.13-dynamic.json', 6), 6]] as const) {
      const { dir, id, path } = stateHolding(record);
      const before = snapshot(path);
      expect(listRuns(dir).map((r) => [r.run, r.older])).toEqual([[id, true]]);
      const change = vi.fn();
      expect(() => updateRun(id, change, { dir })).toThrow(UsageError);
      expect(() => updateRun(id, change, { dir })).toThrow(refusal(id, version));
      expect(change).not.toHaveBeenCalled();
      expect(() => writeRun(readRun(id, dir), dir)).toThrow(refusal(id, version));
      expect(snapshot(path)).toEqual(before);
    }
  });

  it('writes the current version in new records', () => {
    const dir = tmpDir('rein-state-');
    const run = { ...migrateRun(current('v0-0.12-static.json')), run: 'app-forge-02' };
    delete (run as { schemaVersion?: number }).schemaVersion;
    expect(claimRun(run, dir)).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, 'app-forge-02.json'), 'utf8')).schemaVersion).toBe(RUN_SCHEMA_VERSION);
    const other = { ...run, run: 'app-forge-03', schemaVersion: undefined };
    writeRun(other, dir);
    expect(JSON.parse(readFileSync(join(dir, 'app-forge-03.json'), 'utf8')).schemaVersion).toBe(RUN_SCHEMA_VERSION);
  });

  it('lists a record from a newer rein but refuses to change it, leaving the file alone', () => {
    const { dir, id, path } = stateHolding({ ...current('v0-0.13-dynamic.json'), schemaVersion: 99, host: 'x' });
    const before = snapshot(path);
    expect(listRuns(dir).map((r) => [r.run, r.newer])).toEqual([[id, true]]);
    expect(resolveRun(id, '/elsewhere', () => true, dir).run).toBe(id);
    const change = vi.fn();
    expect(() => updateRun(id, change, { dir })).toThrow(UsageError);
    expect(() => updateRun(id, change, { dir })).toThrow(`run ${id} was written by a newer rein; upgrade rein`);
    expect(change).not.toHaveBeenCalled();
    expect(() => writeRun(readRun(id, dir), dir)).toThrow(NewerRunError);
    expect(snapshot(path)).toEqual(before);
    expect(readdirSync(dir)).toEqual([`${id}.json`]);
  });

  it('still skips files that are not readable run records', () => {
    const { dir, id } = stateHolding(current('v0-0.12-static.json'));
    writeFileSync(join(dir, 'half.json'), '{"run": "half", ');
    writeFileSync(join(dir, 'foreign.json'), '{"name": "something else"}');
    writeFileSync(join(dir, 'odd.json'), JSON.stringify({ ...current('v0-0.12-static.json'), run: 'odd', schemaVersion: 'x' }));
    expect(listRuns(dir).map((r) => r.run)).toEqual([id]);
  });

  /** A state folder of the process holding `record`, for the commands that look there themselves. */
  function ownState(record: Record<string, unknown>): { dir: string; path: string } {
    vi.stubEnv('XDG_STATE_HOME', tmpDir('rein-xdg-'));
    const dir = stateDir();
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${record.run as string}.json`);
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
    utimesSync(path, new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'));
    return { dir, path };
  }

  it('stops the sessions of a record from a newer rein without writing it', () => {
    const record = { ...current('v0-0.14-removed-revived.json'), schemaVersion: 99 };
    const { dir, path } = ownState(record);
    const before = snapshot(path);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    tmux.killSessionId.mockClear();
    try {
      const run = readRun((record as unknown as TeamRun).run);
      tmux.sessionPanes.mockImplementation((id) => {
        const m = run.members.find((mm) => mm.host.id === id);
        return m ? [{ session: id, command: `node /opt/rein/cli.js team member ${run.run} ${m.name}` }] : [];
      });
      expect(stopRun(run)).toBe(run.members.length);
      expect(tmux.killSessionId.mock.calls.map(([session]) => session)).toEqual(run.members.map((m) => m.host.id));
      // In the team's language: this record's is pt-BR.
      expect(errors).toHaveBeenCalledWith(`rein: a equipe ${run.run} foi gravada por um rein mais novo; as sessões dela foram paradas sem atualizar o registro`);
      expect(snapshot(path)).toEqual(before);
      expect(readdirSync(dir)).toEqual([`${run.run}.json`]);
    } finally {
      errors.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('refuses to stop a run from an older rein, whose sessions it no longer knows (ADR 0008)', () => {
    const record = raw('v0-0.14-removed-revived.json');
    const { dir, path } = ownState(record);
    const before = snapshot(path);
    tmux.killSessionId.mockClear();
    try {
      const run = readRun(record.run as string);
      expect(() => stopRun(run)).toThrow(refusal(run.run, 0));
      expect(tmux.killSessionId).not.toHaveBeenCalled();
      expect(snapshot(path)).toEqual(before);
      expect(readdirSync(dir)).toEqual([`${run.run}.json`]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('memberCwd', () => {
  const run = migrateRun(current('v0-0.12-static.json')) as TeamRun;
  const worktree = { root: '/state/worktrees/r/dev', cwd: '/state/worktrees/r/dev/pkg', branch: 'rein/r/dev' };

  it('is the member\'s worktree folder, else the run\'s', () => {
    const [first, second] = run.members;
    expect(memberCwd(run, { ...first!, worktree })).toBe('/state/worktrees/r/dev/pkg');
    expect(memberCwd(run, second!)).toBe(run.cwd);
    expect(memberCwd(run, { ...second!, worktree: undefined })).toBe(run.cwd);
  });

  it('is the run\'s folder for the lead, which never has a worktree', () => {
    expect(memberCwd(run, run.lead)).toBe(run.cwd);
  });
});

describe('nameAndHost', () => {
  it.each([
    ['https://user:se@cret@host.example:8443/v1?key=abc#top', 'work (host.example:8443)'],
    ['host.example', 'work (host.example)'],
    ['https://host.example\n/path', 'work (host.example)'],
    [undefined, 'work'],
  ])('keeps the host alone of %s', (origin, shown) => {
    expect(nameAndHost('work', origin)).toBe(shown);
  });
});
