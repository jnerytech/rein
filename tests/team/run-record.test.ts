import { mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { UsageError } from '../../src/args.js';
import { activeMembers, memberCwd, migrateRun, MIN_WRITTEN_VERSION, NewerRunError, RUN_SCHEMA_VERSION, type TeamRun } from '../../src/shared/run-record.js';
import { stopRun } from '../../src/team/commands.js';
import { claimRun, listRuns, readRun, resolveRun, stateDir, updateRun, writeRun } from '../../src/team/registry.js';
import { tmpDir } from '../fakes/tmp.js';

// `rein team stop` kills tmux sessions; never touch real ones.
const tmux = vi.hoisted(() => ({ killSession: vi.fn((_name: string) => true) }));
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
const v3 = (file: string): Record<string, unknown> => versioned(file, 3);
/** The same as rein writes it back: versions 2 to 4 are written at 5. */
const rewritten = (file: string): Record<string, unknown> => versioned(file, MIN_WRITTEN_VERSION);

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

  it('lists a record before version 2 under the new name, marked older: no migration (ADR 0004)', () => {
    expect(RUN_SCHEMA_VERSION).toBe(7);
    for (const file of V0) {
      const { coordinator, ...rest } = raw(file);
      const run = migrateRun(raw(file));
      expect(run, file).toEqual({ ...rest, lead: coordinator, stoppedAt: raw(file).stoppedAt ?? null, schemaVersion: 0, older: true });
      expect(run.newer, file).toBeUndefined();
    }
    const v1 = migrateRun({ ...raw('v0-0.12-static.json'), schemaVersion: 1 });
    expect([v1.schemaVersion, v1.older]).toEqual([1, true]);
  });

  it('reads a version 2 record as one without worktrees: every member works in the run\'s folder', () => {
    const record = versioned('v0-0.14-removed-revived.json', 2);
    const run = migrateRun(record);
    expect(run).toEqual({ ...record, stoppedAt: record.stoppedAt ?? null });
    expect([run.older, run.newer]).toEqual([undefined, undefined]);
    expect(run.members.map((m) => memberCwd(run, m))).toEqual(run.members.map(() => run.cwd));
  });

  it('reads the fields each older record carries, as far as listing goes', () => {
    const fixed = migrateRun(raw('v0-0.12-static.json'));
    expect(fixed.options.dynamic).toBeUndefined();
    expect(fixed.options.autocompact).toBeUndefined();
    const dynamic = migrateRun(raw('v0-0.13-dynamic.json'));
    expect(dynamic.options.dynamic?.max).toBe(8);
    expect(dynamic.resumedAt).toBeDefined();
    const revived = migrateRun(raw('v0-0.14-removed-revived.json'));
    expect(activeMembers(revived).length).toBe(revived.members.length - 1);
    expect(revived.members.some((m) => m.revivedAt)).toBe(true);
  });

  it('reads a version 3 record, with each member\'s worktree and the team\'s base', () => {
    const record = v3('v0-0.12-static.json');
    const worktree = { root: '/state/worktrees/app-forge-01/architect-01', cwd: '/state/worktrees/app-forge-01/architect-01/pkg', branch: 'rein/app-forge-01/architect-01' };
    const members = record.members as Record<string, unknown>[];
    const withWorktrees = {
      ...record,
      members: [{ ...members[0], worktree }, ...members.slice(1)],
      options: { ...(record.options as object), worktrees: { base: 'main' } },
    };
    const run = migrateRun(withWorktrees);
    expect(run).toEqual(withWorktrees);
    expect(run.members[0]!.worktree).toEqual(worktree);
    expect(run.options.worktrees).toEqual({ base: 'main' });
    expect(run.older).toBeUndefined();
  });

  it('reads a version 3 record without worktrees or a Claude Code folder: the team shares one folder', () => {
    const record = v3('v0-0.12-static.json');
    const run = migrateRun(record);
    expect(run).toEqual(record);
    expect(run.older).toBeUndefined();
    // No folder: the field says so, and not the version (ADR 0012).
    expect(run.options.profile).toBeUndefined();
  });

  it('keeps the proxies and certificates of the terminal (options.network): known, and still there after a change', () => {
    const network = { HTTPS_PROXY: 'http://px:1', https_proxy: 'http://px:1', NODE_EXTRA_CA_CERTS: '/c.pem' };
    const base = v3('v0-0.12-static.json');
    const run = migrateRun({ ...base, schemaVersion: 99, options: { ...(base.options as object), network } });
    expect(run.options.network).toEqual(network);
    const { dir, id, path } = stateHolding({ ...rewritten('v0-0.12-static.json'), options: { ...(raw('v0-0.12-static.json').options as object), network } });
    updateRun(id, () => {}, { dir });
    expect(JSON.parse(readFileSync(path, 'utf8')).options.network).toEqual(network);
    // A record without the field has none: the commands that need it say so.
    expect(migrateRun(v3('v0-0.12-static.json')).options.network).toBeUndefined();
  });

  it('reads a record from a newer rein leniently: known fields only, marked newer', () => {
    const base = v3('v0-0.14-removed-revived.json');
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
    const base = v3('v0-0.12-static.json');
    const worktree = { root: '/w', cwd: '/w/pkg', branch: 'rein/x/y', tip: 'abc' };
    const members = (base.members as Record<string, unknown>[]).map((m) => ({ ...m, worktree }));
    const newer = migrateRun({ ...base, schemaVersion: 99, members, options: { ...(base.options as object), worktrees: { base: 'main' } } });
    expect(newer.newer).toBe(true);
    expect(newer.members.every((m) => m.worktree?.cwd === '/w/pkg')).toBe(true);
    expect(newer.options.worktrees).toEqual({ base: 'main' });
  });

  it('writes a record with a member on another program at version 7, whatever it was made with', () => {
    const { dir, id, path } = stateHolding(versioned('v0-0.13-dynamic.json', 5));
    updateRun(id, () => {}, { dir });
    expect(JSON.parse(readFileSync(path, 'utf8')).schemaVersion).toBe(5);
    updateRun(id, (run) => {
      run.members[0]!.program = { name: 'opencode', session: 'ses_1' };
    }, { dir });
    expect(JSON.parse(readFileSync(path, 'utf8')).schemaVersion).toBe(7);
  });

  it('keeps the program of a member in a record from a newer rein: it is known', () => {
    const base = versioned('v0-0.12-static.json', 7);
    const program = { name: 'opencode', session: 'ses_1' };
    const members = (base.members as Record<string, unknown>[]).map((m) => ({ ...m, program }));
    const newer = migrateRun({ ...base, schemaVersion: 99, members });
    expect(newer.members.every((m) => m.program?.session === 'ses_1')).toBe(true);
  });

  it('refuses what is not a run record', () => {
    const base = v3('v0-0.12-static.json');
    const { lead: _lead, ...leaderless } = base;
    const older = raw('v0-0.12-static.json');
    const { coordinator: _coordinator, ...olderLeaderless } = older;
    for (const bad of [null, [], 'x', {}, { ...base, members: 'x' }, { ...base, options: undefined }, { ...base, startedAt: 3 }, leaderless, olderLeaderless]) {
      expect(() => migrateRun(bad)).toThrow(/Not a rein team run record/);
    }
    for (const schemaVersion of [-1, 1.5, '1']) {
      expect(() => migrateRun({ ...base, schemaVersion })).toThrow(/invalid schemaVersion/);
    }
  });
});

describe('registry and record versions', () => {
  it('lists a record before version 2 but refuses to change it, leaving the file alone', () => {
    for (const record of [raw('v0-0.12-static.json'), { ...raw('v0-0.13-dynamic.json'), schemaVersion: 1 }]) {
      const { dir, id, path } = stateHolding(record);
      const before = snapshot(path);
      expect(listRuns(dir).map((r) => [r.run, r.older])).toEqual([[id, true]]);
      const change = vi.fn();
      expect(() => updateRun(id, change, { dir })).toThrow(UsageError);
      expect(() => updateRun(id, change, { dir })).toThrow(`run ${id} is from an older rein; start a new team`);
      expect(change).not.toHaveBeenCalled();
      expect(() => writeRun(readRun(id, dir), dir)).toThrow('start a new team');
      expect(snapshot(path)).toEqual(before);
    }
  });

  it('changes a version 2 record and writes it at version 5, keeping the other fields', () => {
    const { dir, id, path } = stateHolding(versioned('v0-0.14-removed-revived.json', 2));
    updateRun(id, () => {}, { dir });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(rewritten('v0-0.14-removed-revived.json'));
  });

  it('writes a version 3 record at version 5 when it is changed, keeping the other fields and adding no folder', () => {
    const { dir, id, path } = stateHolding(v3('v0-0.14-removed-revived.json'));
    updateRun(id, () => {}, { dir });
    const written = JSON.parse(readFileSync(path, 'utf8'));
    expect(written).toEqual(rewritten('v0-0.14-removed-revived.json'));
    expect(written.options).not.toHaveProperty('profile');
  });

  it('writes the current version in new records', () => {
    const dir = tmpDir('rein-state-');
    const run = { ...migrateRun(v3('v0-0.12-static.json')), run: 'app-forge-02' };
    delete (run as { schemaVersion?: number }).schemaVersion;
    expect(claimRun(run, dir)).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, 'app-forge-02.json'), 'utf8')).schemaVersion).toBe(RUN_SCHEMA_VERSION);
    const other = { ...run, run: 'app-forge-03', schemaVersion: undefined };
    writeRun(other, dir);
    expect(JSON.parse(readFileSync(join(dir, 'app-forge-03.json'), 'utf8')).schemaVersion).toBe(RUN_SCHEMA_VERSION);
  });

  it('lists a record from a newer rein but refuses to change it, leaving the file alone', () => {
    const { dir, id, path } = stateHolding({ ...v3('v0-0.13-dynamic.json'), schemaVersion: 99, host: 'x' });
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
    const { dir, id } = stateHolding(v3('v0-0.12-static.json'));
    writeFileSync(join(dir, 'half.json'), '{"run": "half", ');
    writeFileSync(join(dir, 'foreign.json'), '{"name": "something else"}');
    writeFileSync(join(dir, 'odd.json'), JSON.stringify({ ...v3('v0-0.12-static.json'), run: 'odd', schemaVersion: 'x' }));
    expect(listRuns(dir).map((r) => r.run)).toEqual([id]);
  });

  it.each([
    ['a newer', (f: Record<string, unknown>) => ({ ...f, lead: f.coordinator, coordinator: undefined, schemaVersion: 99 })],
    ['an older', (f: Record<string, unknown>) => f],
  ])('stops the sessions of a record from %s rein without writing it', (which, record) => {
    vi.stubEnv('XDG_STATE_HOME', tmpDir('rein-xdg-'));
    const dir = stateDir();
    mkdirSync(dir, { recursive: true });
    const fixture = raw('v0-0.14-removed-revived.json');
    const path = join(dir, `${fixture.run as string}.json`);
    writeFileSync(path, `${JSON.stringify(record(fixture), null, 2)}\n`);
    utimesSync(path, new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'));
    const before = snapshot(path);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    tmux.killSession.mockClear();
    try {
      const run = readRun(fixture.run as string);
      expect(stopRun(run)).toBe(run.members.length);
      expect(tmux.killSession.mock.calls.map(([name]) => name)).toEqual(run.members.map((m) => m.tmux));
      expect(errors).toHaveBeenCalledWith(
        `rein: run ${run.run} was written by ${which} rein; stopped its sessions without updating the record`,
      );
      expect(snapshot(path)).toEqual(before);
      expect(readdirSync(dir)).toEqual([`${run.run}.json`]);
    } finally {
      errors.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});

describe('memberCwd', () => {
  const run = migrateRun(v3('v0-0.12-static.json')) as TeamRun;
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
