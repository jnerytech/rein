import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { removeCommand, removeMember } from '../../src/team/commands.js';
import { printStatus } from '../../src/team/status-view.js';
import { memberState } from '../../src/team/run-state.js';
import { alreadyUp, createRun, newMember, planResume, recordAdd, resolveAddTarget } from '../../src/team/launch.js';
import { memberPreamble, teamDescription } from '../../src/team/member.js';
import {
  activeMembers,
  readRun,
  runDir,
  sessionNameFor,
  tmuxNameFor,
  updateRun,
  withRunLock,
  findMember,
  writeRun,
  type TeamRun,
} from '../../src/team/registry.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { waitingMail, writeMail } from '../../src/team/mail.js';
import { fakePorts } from '../fakes/ports.js';
import { fakeMemberArgv } from '../fakes/fake-host.js';
import { tmpDir } from '../fakes/tmp.js';
import { claimNewRun } from '../fakes/claim-run.js';

const BOARD = '/state/rein/teams/imgx-team-01/board.md';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

function makeRun(members: [string, string][], dynamic?: TeamRun['options']['dynamic']): TeamRun {
  const id = 'imgx-team-01';
  return {
    run: id,
    team: 'team',
    cwd: '/repos/imgx',
    startedAt: '2026-12-09T00:00:00Z',
    lead: { persona: 'lead', autocompact: 'off', session: sessionNameFor(id, 'lead-01') },
    members: members.map(([name, persona]) => ({
      name,
      persona,
      session: sessionNameFor(id, name),
      host: { kind: 'tmux', id: tmuxNameFor(id, name) },
      addedAt: '2026-12-09T00:00:00Z', autocompact: 'off',
    })),
    options: { lang: 'en', permission: 'yolo', workDir: runDir(id), model: 'opus', effort: 'high', ...(dynamic ? { dynamic } : {}) },
    stoppedAt: null,
  };
}

describe('rein team remove', () => {
  it('writes the record before killing the session', () => {
    const dir = tmpDir('rein-state-');
    const run = makeRun([['architect-01', 'architect'], ['tester-01', 'tester']]);
    writeRun(run, dir);
    const events: string[] = [];
    const member = removeMember(
      run,
      'architect',
      (tmux) => events.push(`kill ${tmux}, recorded ${readRun(run.run, dir).members[0]!.removedAt}`),
      { dir },
      new Date('2026-12-10T12:00:00Z'),
    );
    expect(member.name).toBe('architect-01');
    expect(events).toEqual(['kill rein-imgx-team-01-architect-01, recorded 2026-12-10T12:00:00.000Z']);
    const saved = readRun(run.run, dir);
    expect(activeMembers(saved).map((m) => m.name)).toEqual(['tester-01']);
    // Kept in the record, so the name is never reused.
    expect(saved.members).toHaveLength(2);
    expect(memberState(saved.members[0]!)).toBe('removed');
  });

  /** A team whose tester-01 the record says is removed, its session as a removal that died left it: running. */
  function cutShort() {
    const base = tmpDir('rein-state-');
    const env = { XDG_STATE_HOME: base, HOME: base };
    const ports = fakePorts(new Date('2026-12-23T12:00:00Z'), env);
    const run = makeRun([['tester-01', 'tester'], ['reviewer-01', 'reviewer']]);
    run.members[0]!.removedAt = '2026-12-23T11:00:00.000Z';
    ports.runs.put(run);
    const host = run.members[0]!.host.id;
    ports.host.start(host, { cwd: run.cwd, argv: fakeMemberArgv(run.run, 'tester-01'), env: {} });
    const remove = (discard?: boolean) => removeCommand(run, 'tester-01', discard, ports);
    return { env, ports, run, host, remove };
  }

  it.each([undefined, true])('run again, stops the session a removal that died left running (--discard: %s)', (discard) => {
    const t = cutShort();
    // What it wrote and nobody took is counted now: the removal that died never counted it.
    writeMail(t.run.run, 'lead', { id: `${Date.parse('2026-12-23T11:00:01Z')}-0123456789ab`, at: 1, from: { member: 'tester-01' }, text: 'still going' }, t.env);

    t.remove(discard);
    expect(t.ports.host.probe(t.host)).toBe('absent');
    expect(t.ports.info).toContain('tester-01 had been removed from team imgx-team-01, and its session was still running: stopped.');
    expect(t.ports.runs.read(t.run.run).members[0]!.removedAt).toBe('2026-12-23T11:00:00.000Z');
    expect(waitingMail(t.run.run, 'lead', t.env)).toHaveLength(1);
    expect(readFileSync(join(runDir(t.run.run, t.env), 'mail', 'lead', `${waitingMail(t.run.run, 'lead', t.env)[0]}.json`), 'utf8')).toContain('messages-dropped');
  });

  it('run again, refuses a removed member whose session is gone, or ended', () => {
    const t = cutShort();
    t.ports.host.exit(t.host);
    expect(() => t.remove()).toThrow(/already removed/);
    t.ports.host.stop(t.host);
    expect(() => t.remove()).toThrow(/already removed/);
  });

  it('refuses unknown, removed, ambiguous and lead names', () => {
    const dir = tmpDir('rein-state-');
    const run = makeRun([['tester-01', 'tester'], ['tester-02', 'tester']]);
    writeRun(run, dir);
    const noop = () => {};
    expect(() => removeMember(run, 'nobody', noop, { dir })).toThrow(/has no member "nobody"/);
    expect(() => removeMember(run, 'tester', noop, { dir })).toThrow(/matches tester-01, tester-02/);
    expect(() => removeMember(run, 'lead-01', noop, { dir })).toThrow(/rein team stop/);
    removeMember(run, 'tester-01', noop, { dir });
    // The stale in-memory run does not know; the record on disk does.
    expect(() => removeMember(run, 'tester-01', noop, { dir })).toThrow(/already removed/);
    expect(findMember(readRun(run.run, dir), 'tester').name).toBe('tester-02');
  });

  it('is left out of resume, the team prompt and the preamble', () => {
    const run = makeRun([['architect-01', 'architect'], ['tester-01', 'tester']]);
    run.members[0]!.removedAt = '2026-12-10T12:00:00Z';
    const plan = planResume(run, { member: () => 'stopped', lead: () => undefined });
    expect(plan.members.map((p) => p.member.name)).toEqual(['tester-01']);
    expect(teamDescription(run, catalog, BOARD)).not.toContain('architect-01');
    expect(teamDescription(run, catalog, BOARD)).toContain('Members (1)');
    expect(memberPreamble(run, run.members[1]!, catalog, BOARD)).not.toContain('architect-01');
  });

  it('never gives a new member the name of a removed one', () => {
    const run = makeRun([['architect-01', 'architect']]);
    run.members[0]!.removedAt = '2026-12-10T12:00:00Z';
    expect(newMember(run, 'architect').name).toBe('architect-02');
    expect(() => newMember(run, 'architect', 'architect-01')).toThrow(/already in team/);
  });
});

describe('dynamic teams', () => {
  it('enforce the limit on active members in add', () => {
    const run = makeRun([['developer-01', 'developer'], ['tester-01', 'tester']], { max: 2 });
    expect(() => newMember(run, 'reviewer')).toThrow(
      'Team imgx-team-01 already has 2 active members (its limit). Remove one with rein team remove <member> first.',
    );
    run.members[1]!.removedAt = '2026-12-10T12:00:00Z';
    expect(newMember(run, 'reviewer').name).toBe('reviewer-01');
  });

  it('enforce the allowed personas', () => {
    const run = makeRun([], { max: 4, allow: ['developer', 'reviewer'] });
    expect(() => newMember(run, 'architect')).toThrow('Persona "architect" is not allowed in team imgx-team-01. Allowed: developer, reviewer.');
    expect(newMember(run, 'developer').persona).toBe('developer');
  });

  it('give recruits the team model and effort, or the recruit ones', () => {
    expect(newMember(makeRun([], { max: 4 }), 'developer')).toMatchObject({ model: 'opus', effort: 'high' });
    expect(newMember(makeRun([], { max: 4, model: 'sonnet', effort: 'low' }), 'developer')).toMatchObject({
      model: 'sonnet',
      effort: 'low',
    });
    // Fixed teams record the team's model and effort too.
    expect(newMember(makeRun([]), 'developer')).toMatchObject({ model: 'opus', effort: 'high' });
  });

  it('record recruit, then team, then persona values, field by field', () => {
    const tuningOf = (persona: string) => (persona === 'developer' ? { model: 'sonnet', effort: 'high' } : {});
    const bare = (dynamic?: TeamRun['options']['dynamic']) => {
      const run = makeRun([], dynamic);
      run.options = { ...run.options, model: undefined, effort: undefined };
      return run;
    };
    const now = new Date();
    // Dynamic: the recruit model wins over the team's, which wins over the persona's; effort apart.
    const run = makeRun([], { max: 4, model: 'haiku' });
    run.options.effort = undefined;
    expect(newMember(run, 'developer', undefined, now, tuningOf)).toMatchObject({ model: 'haiku', effort: 'high' });
    expect(newMember(bare({ max: 4 }), 'developer', undefined, now, tuningOf)).toMatchObject({ model: 'sonnet', effort: 'high' });
    expect(newMember(makeRun([], { max: 4 }), 'developer', undefined, now, tuningOf)).toMatchObject({ model: 'opus', effort: 'high' });
    // `team add` in a fixed team applies the persona as well.
    expect(newMember(bare(), 'developer', undefined, now, tuningOf)).toMatchObject({ model: 'sonnet', effort: 'high' });
    // A persona that declares nothing records nothing: Claude Code decides.
    const plain = newMember(bare(), 'tester', undefined, now, tuningOf);
    expect(plain.model).toBeUndefined();
    expect(plain.effort).toBeUndefined();
  });

  it('tell the lead the policy and the limits', () => {
    const run = makeRun([], { max: 3, allow: ['developer', 'reviewer'], model: 'sonnet' });
    const team = teamDescription(run, catalog, BOARD);
    expect(team).toContain('No members yet.');
    expect(team).toContain('This is a dynamic team');
    expect(team).toContain('at most 3 active members at once');
    expect(team).toContain('allowed personas: developer, reviewer');
    expect(team).toContain('recruits run with model sonnet and effort high');
    expect(team).toContain('`rein team status` is the source of truth');
    // The phases moved to the team workflow, which a static team gets too: it is in the prompt once.
    expect(team).not.toContain('Lifecycle');
    expect(team.match(/# Team workflow/g)).toHaveLength(1);
    expect(team).toContain('Bring back before recruiting new');
    expect(team).toContain('you may never remove anyone');
    expect(teamDescription(makeRun([], { max: 4 }), catalog, BOARD)).toContain('allowed personas: any persona');
    expect(teamDescription(makeRun([['tester-01', 'tester']]), catalog, BOARD)).not.toContain('dynamic team');
  });

  it('tell a lead of a pt-BR team the policy in English (ADR 0016)', () => {
    const run = makeRun([], { max: 8 });
    run.options = { ...run.options, lang: 'pt-BR', model: undefined, effort: undefined };
    const team = teamDescription(run, catalog, BOARD);
    expect(team).toContain('This is a dynamic team');
    expect(team).toContain('at most 8 active members');
    expect(team.match(/# Team workflow/g)).toHaveLength(1);
  });

  describe('createRun', () => {
    const saved = process.env.XDG_STATE_HOME;
    beforeEach(() => {
      process.env.XDG_STATE_HOME = tmpDir('rein-state-');
    });
    afterEach(() => {
      process.env.XDG_STATE_HOME = saved;
    });

    it('copies the policy with the default limit', () => {
      const run = createRun({ ...teamFromPersonas([]), dynamic: { allow: ['tester'] } }, 'dynamic', '/repos/imgx');
      expect(run.run).toBe('imgx-dynamic-01');
      expect(run.members).toEqual([]);
      expect(run.options.dynamic).toEqual({ max: 8, allow: ['tester'] });
      expect(createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx').options.dynamic).toBeUndefined();
    });

    it('reserves a new run id, moving past ids another start took', () => {
      const dir = process.env.XDG_STATE_HOME!;
      const def = { ...teamFromPersonas([]), dynamic: {} };
      const first = claimNewRun(def, 'dynamic', '/repos/imgx', { dir });
      expect(first.run).toBe('imgx-dynamic-01');
      expect(readRun(first.run, dir).run).toBe('imgx-dynamic-01');
      // A second start in the same folder never overwrites the first one's record.
      expect(claimNewRun(def, 'dynamic', '/repos/imgx', { dir }).run).toBe('imgx-dynamic-02');
      // A file the registry cannot read still holds its id: the start moves on instead of looping.
      writeFileSync(join(dir, 'imgx-other-01.json'), '');
      const next = claimNewRun(def, 'other', '/repos/imgx', { dir });
      expect(next.run).toBe('imgx-other-02');
      expect(next.lead.session).toBe('imgx-other-02-lead-01');
    });
  });
});

describe('run lock', () => {
  const recruit = (persona: string) => (latest: TeamRun) => {
    const added = newMember(latest, persona);
    latest.members.push(added);
    return added;
  };

  it('makes two adds from stale copies see each other, so the limit holds', () => {
    const dir = tmpDir('rein-state-');
    writeRun(makeRun([['developer-01', 'developer']], { max: 2 }), dir);
    // Both commands read the run before either wrote it.
    const first = readRun('imgx-team-01', dir);
    const second = readRun('imgx-team-01', dir);
    updateRun(first.run, recruit('tester'), { dir });
    expect(() => updateRun(second.run, recruit('reviewer'), { dir })).toThrow(/already has 2 active members/);
    expect(readRun('imgx-team-01', dir).members.map((m) => m.name)).toEqual(['developer-01', 'tester-01']);
    expect(existsSync(join(dir, 'imgx-team-01.lock'))).toBe(false);
  });

  it('keeps a removal made after the add read the run', () => {
    const dir = tmpDir('rein-state-');
    writeRun(makeRun([['architect-01', 'architect']], { max: 2 }), dir);
    const stale = readRun('imgx-team-01', dir);
    removeMember(stale, 'architect-01', () => {}, { dir });
    updateRun(stale.run, recruit('tester'), { dir });
    const saved = readRun('imgx-team-01', dir);
    expect(saved.members[0]!.removedAt).toBeDefined();
    expect(saved.members.map((m) => m.name)).toEqual(['architect-01', 'tester-01']);
  });

  it('takes over a lock left by a dead process and waits for a live one', () => {
    const dir = tmpDir('rein-state-');
    writeFileSync(join(dir, 'r1.lock'), '4242');
    expect(withRunLock('r1', () => 'ran', { dir, alive: () => false })).toBe('ran');
    expect(existsSync(join(dir, 'r1.lock'))).toBe(false);

    writeFileSync(join(dir, 'r1.lock'), String(process.pid));
    expect(() => withRunLock('r1', () => 'ran', { dir, timeoutMs: 120 })).toThrow(/Team r1 is busy/);
  });

  it('writes nothing when the change throws, and releases the lock', () => {
    const dir = tmpDir('rein-state-');
    writeRun(makeRun([]), dir);
    expect(() =>
      updateRun('imgx-team-01', (r) => {
        r.stoppedAt = 'x';
        throw new Error('no');
      }, { dir }),
    ).toThrow('no');
    expect(readRun('imgx-team-01', dir).stoppedAt).toBeNull();
    expect(existsSync(join(dir, 'imgx-team-01.lock'))).toBe(false);
  });
});

describe('bringing a member back', () => {
  const personas = new Set(catalog.keys());
  const now = new Date('2026-12-10T12:00:00Z');
  function withRemoved(dynamic?: TeamRun['options']['dynamic']): TeamRun {
    const run = makeRun([['architect-01', 'architect'], ['architect-02', 'architect'], ['tester-01', 'tester'], ['developer-01', 'developer']], dynamic);
    run.members[0]!.removedAt = '2026-12-10T09:00:00Z';
    run.members[2]!.removedAt = '2026-12-10T11:50:00Z';
    return run;
  }

  it('resolves the target: member name first, then a persona with 0, 1 or several removed', () => {
    const run = withRemoved();
    const target = (t: string, opts = {}) => resolveAddTarget(run, t, opts, personas, () => 'idle', now);
    expect(target('architect-01')).toMatchObject({ kind: 'revive', member: { name: 'architect-01' } });
    expect(() => target('architect-02')).toThrow('architect-02 is already in team imgx-team-01 (idle).');
    // A session with a command of its own running is told as idle, as `rein team status` shows it.
    expect(() => resolveAddTarget(run, 'architect-02', {}, personas, () => 'shell', now)).toThrow('(idle).');
    expect(() => target('architect-01', { fresh: true })).toThrow(
      '--new starts a new member; pass a persona (rein team add architect --new), not the member architect-01.',
    );
    expect(() => target('architect-01', { name: 'x' })).toThrow(/--name names a new member/);
    expect(target('tester')).toMatchObject({ kind: 'revive', member: { name: 'tester-01' } });
    expect(target('architect')).toMatchObject({ kind: 'revive', member: { name: 'architect-01' } });
    expect(target('reviewer')).toEqual({ kind: 'new', persona: 'reviewer' });
    expect(target('tester', { fresh: true })).toEqual({ kind: 'new', persona: 'tester' });
    expect(target('tester', { name: 'qa' })).toEqual({ kind: 'new', persona: 'tester' });
    expect(() => target('nope')).toThrow(/Unknown persona or member "nope"/);

    run.members[1]!.removedAt = '2026-12-10T11:00:00Z';
    expect(() => target('architect')).toThrow(
      'Team imgx-team-01 has several removed architect members: architect-01 (removed 3 h ago), architect-02 (removed 1 h ago). ' +
        'Bring one back with rein team add <name>, or start a new one with rein team add architect --new.',
    );
    expect(target('architect', { fresh: true })).toEqual({ kind: 'new', persona: 'architect' });
  });

  it('records the return: active again, revivedAt set, the limit kept, the allowed personas ignored', () => {
    const run = withRemoved({ max: 3, allow: ['developer'] });
    const result = recordAdd(run, 'architect', {}, personas, now);
    expect(result).toMatchObject({ revived: true, removedAt: '2026-12-10T09:00:00Z', member: { name: 'architect-01' } });
    expect(run.members[0]).toMatchObject({ revivedAt: '2026-12-10T12:00:00.000Z' });
    expect(run.members[0]!.removedAt).toBeUndefined();
    expect(activeMembers(run)).toHaveLength(3);
    // Full: the next return is refused with the usual limit message.
    expect(() => recordAdd(run, 'tester', {}, personas, now)).toThrow('already has 3 active members (its limit)');
    // --new still goes through newMember, with the allowed personas.
    expect(() => recordAdd(withRemoved({ max: 8, allow: ['developer'] }), 'tester', { fresh: true }, personas, now)).toThrow(
      'Persona "tester" is not allowed',
    );
    const fresh = recordAdd(withRemoved({ max: 8 }), 'tester', { fresh: true }, personas, now);
    expect(fresh).toMatchObject({ revived: false, member: { name: 'tester-02' } });
  });

  it('lets only one of two concurrent returns of the same member through', () => {
    const dir = tmpDir('rein-state-');
    const run = withRemoved({ max: 8 });
    writeRun(run, dir);
    updateRun(run.run, (latest) => recordAdd(latest, 'architect-01', {}, personas, now), { dir });
    expect(() => updateRun(run.run, (latest) => recordAdd(latest, 'architect-01', {}, personas, now), { dir })).toThrow(
      'architect-01 is already in team imgx-team-01',
    );
    expect(readRun(run.run, dir).members[0]!.removedAt).toBeUndefined();
  });

  it('keeps a member a concurrent resume already started, instead of undoing the return', () => {
    const member = withRemoved().members[0]!;
    const probe = (live: boolean, session: boolean, dead: boolean) => ({
      live: () => live,
      hasSession: () => session,
      isPaneDead: () => dead,
    });
    expect(alreadyUp(member, probe(true, false, false))).toBe(true);
    expect(alreadyUp(member, probe(false, true, false))).toBe(true);
    expect(alreadyUp(member, probe(false, true, true))).toBe(false);
    expect(alreadyUp(member, probe(false, false, false))).toBe(false);
  });

  it('refuses a member whose persona no longer exists', () => {
    const run = withRemoved();
    run.members[0]!.persona = 'gone';
    expect(() => recordAdd(run, 'architect-01', {}, personas, now)).toThrow('architect-01 uses the persona "gone", which no longer exists.');
  });
});

describe('rein team status', () => {
  it('shows how long ago a member was removed', () => {
    const run = makeRun([['architect-01', 'architect']], { max: 8 });
    run.members[0]!.removedAt = new Date(Date.now() - 2 * 3600_000).toISOString();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      printStatus(run);
      const out = log.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(out).toContain('dynamic · 0/8 active members');
      expect(out).toMatch(/architect-01 .* removed 2 h ago/);
    } finally {
      log.mockRestore();
    }
  });

  it('shows the model and effort each session runs with', () => {
    const run = makeRun([['architect-01', 'architect'], ['tester-01', 'tester'], ['old-01', 'tester']]);
    run.options = { ...run.options, model: undefined, effort: undefined };
    run.lead = { ...run.lead, model: 'opus', effort: 'medium' };
    Object.assign(run.members[0]!, { model: 'opus', effort: 'medium' });
    Object.assign(run.members[1]!, { effort: 'high' });
    for (const m of run.members) m.removedAt = new Date().toISOString();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      printStatus(run);
      const out = log.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(out).toMatch(/lead +not running +opus·medium +imgx-team-01-lead-01/);
      expect(out).toMatch(/architect-01 +removed .* opus·medium /);
      expect(out).toMatch(/tester-01 +removed .* -·high /);
      // Nothing recorded: what Claude Code decides.
      expect(out).toMatch(/old-01 +removed .* - +imgx/);
      // A run from before persona defaults: the team's values, as the session is launched.
      printStatus(makeRun([['old-01', 'tester']]));
      expect(log.mock.calls.map((c) => c.join(' ')).join('\n')).toMatch(/old-01 +stopped +opus·high +/);
    } finally {
      log.mockRestore();
    }
  });
});
