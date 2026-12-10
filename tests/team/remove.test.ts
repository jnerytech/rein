import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { findMember, memberState, removeMember } from '../../src/team/commands.js';
import { createRun, newMember, planResume } from '../../src/team/launch.js';
import { memberPreamble, teamDescription } from '../../src/team/member.js';
import {
  activeMembers,
  readRun,
  sessionNameFor,
  tmuxNameFor,
  updateRun,
  withRunLock,
  writeRun,
  type TeamRun,
} from '../../src/team/registry.js';
import { teamFromPersonas } from '../../src/team/definition.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

function makeRun(members: [string, string][], dynamic?: TeamRun['options']['dynamic']): TeamRun {
  const id = 'imgx-team-01';
  return {
    run: id,
    team: 'team',
    cwd: '/repos/imgx',
    startedAt: '2026-12-09T00:00:00Z',
    coordinator: { persona: 'coordinator', session: sessionNameFor(id, 'coordinator-01') },
    members: members.map(([name, persona]) => ({
      name,
      persona,
      session: sessionNameFor(id, name),
      tmux: tmuxNameFor(id, name),
      addedAt: '2026-12-09T00:00:00Z',
    })),
    options: { lang: 'en', permission: 'yolo', model: 'opus', effort: 'high', ...(dynamic ? { dynamic } : {}) },
    stoppedAt: null,
  };
}

describe('rein team remove', () => {
  it('writes the record before killing the session', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-state-'));
    const run = makeRun([['sdd-01', 'sdd'], ['tester-01', 'tester']]);
    writeRun(run, dir);
    const events: string[] = [];
    const member = removeMember(
      run,
      'sdd',
      (tmux) => events.push(`kill ${tmux}, recorded ${readRun(run.run, dir).members[0]!.removedAt}`),
      { dir },
      new Date('2026-12-10T12:00:00Z'),
    );
    expect(member.name).toBe('sdd-01');
    expect(events).toEqual(['kill rein-imgx-team-01-sdd-01, recorded 2026-12-10T12:00:00.000Z']);
    const saved = readRun(run.run, dir);
    expect(activeMembers(saved).map((m) => m.name)).toEqual(['tester-01']);
    // Kept in the record, so the name is never reused.
    expect(saved.members).toHaveLength(2);
    expect(memberState(saved.members[0]!)).toBe('removed');
  });

  it('refuses unknown, removed, ambiguous and coordinator names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-state-'));
    const run = makeRun([['tester-01', 'tester'], ['tester-02', 'tester']]);
    writeRun(run, dir);
    const noop = () => {};
    expect(() => removeMember(run, 'nobody', noop, { dir })).toThrow(/has no member "nobody"/);
    expect(() => removeMember(run, 'tester', noop, { dir })).toThrow(/matches tester-01, tester-02/);
    expect(() => removeMember(run, 'coordinator-01', noop, { dir })).toThrow(/rein team stop/);
    removeMember(run, 'tester-01', noop, { dir });
    // The stale in-memory run does not know; the record on disk does.
    expect(() => removeMember(run, 'tester-01', noop, { dir })).toThrow(/already removed/);
    expect(findMember(readRun(run.run, dir), 'tester').name).toBe('tester-02');
  });

  it('is left out of resume, the team prompt and the preamble', () => {
    const run = makeRun([['sdd-01', 'sdd'], ['tester-01', 'tester']]);
    run.members[0]!.removedAt = '2026-12-10T12:00:00Z';
    const plan = planResume(run, { member: () => 'stopped', coordinator: () => undefined });
    expect(plan.members.map((p) => p.member.name)).toEqual(['tester-01']);
    expect(teamDescription(run, catalog)).not.toContain('sdd-01');
    expect(teamDescription(run, catalog)).toContain('Members (1)');
    expect(memberPreamble(run, run.members[1]!, catalog)).not.toContain('sdd-01');
  });

  it('never gives a new member the name of a removed one', () => {
    const run = makeRun([['sdd-01', 'sdd']]);
    run.members[0]!.removedAt = '2026-12-10T12:00:00Z';
    expect(newMember(run, 'sdd').name).toBe('sdd-02');
    expect(() => newMember(run, 'sdd', 'sdd-01')).toThrow(/already in team/);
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
    expect(() => newMember(run, 'sdd')).toThrow('Persona "sdd" is not allowed in team imgx-team-01. Allowed: developer, reviewer.');
    expect(newMember(run, 'developer').persona).toBe('developer');
  });

  it('give recruits the team model and effort, or the recruit ones', () => {
    expect(newMember(makeRun([], { max: 4 }), 'developer')).toMatchObject({ model: 'opus', effort: 'high' });
    expect(newMember(makeRun([], { max: 4, model: 'sonnet', effort: 'low' }), 'developer')).toMatchObject({
      model: 'sonnet',
      effort: 'low',
    });
    // Fixed teams: add is unchanged (the member follows the team's settings at launch).
    const fixed = newMember(makeRun([]), 'developer');
    expect(fixed.model).toBeUndefined();
    expect(fixed.effort).toBeUndefined();
  });

  it('tell the coordinator the policy and the limits', () => {
    const run = makeRun([], { max: 3, allow: ['developer', 'reviewer'], model: 'sonnet' });
    const team = teamDescription(run, catalog);
    expect(team).toContain('No members yet.');
    expect(team).toContain('This is a dynamic team');
    expect(team).toContain('at most 3 active members at once');
    expect(team).toContain('allowed personas: developer, reviewer');
    expect(team).toContain('recruits run with sonnet, high');
    expect(team).toContain('`rein team status` is the source of truth');
    expect(team).toContain('rein team remove <member>');
    expect(teamDescription(makeRun([], { max: 4 }), catalog)).toContain('allowed personas: any persona');
    expect(teamDescription(makeRun([['tester-01', 'tester']]), catalog)).not.toContain('dynamic team');
  });

  describe('createRun', () => {
    const saved = process.env.XDG_STATE_HOME;
    beforeEach(() => {
      process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), 'rein-state-'));
    });
    afterEach(() => {
      process.env.XDG_STATE_HOME = saved;
    });

    it('copies the policy with the default limit', () => {
      const run = createRun({ ...teamFromPersonas([]), dynamic: { allow: ['tester'] } }, 'dynamic', '/repos/imgx');
      expect(run.run).toBe('imgx-dynamic-01');
      expect(run.members).toEqual([]);
      expect(run.options.dynamic).toEqual({ max: 4, allow: ['tester'] });
      expect(createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx').options.dynamic).toBeUndefined();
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
    const dir = mkdtempSync(join(tmpdir(), 'rein-state-'));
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
    const dir = mkdtempSync(join(tmpdir(), 'rein-state-'));
    writeRun(makeRun([['sdd-01', 'sdd']], { max: 2 }), dir);
    const stale = readRun('imgx-team-01', dir);
    removeMember(stale, 'sdd-01', () => {}, { dir });
    updateRun(stale.run, recruit('tester'), { dir });
    const saved = readRun('imgx-team-01', dir);
    expect(saved.members[0]!.removedAt).toBeDefined();
    expect(saved.members.map((m) => m.name)).toEqual(['sdd-01', 'tester-01']);
  });

  it('takes over a lock left by a dead process and waits for a live one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-state-'));
    writeFileSync(join(dir, 'r1.lock'), '4242');
    expect(withRunLock('r1', () => 'ran', { dir, alive: () => false })).toBe('ran');
    expect(existsSync(join(dir, 'r1.lock'))).toBe(false);

    writeFileSync(join(dir, 'r1.lock'), String(process.pid));
    expect(() => withRunLock('r1', () => 'ran', { dir, timeoutMs: 120 })).toThrow(/Team r1 is busy/);
  });

  it('writes nothing when the change throws, and releases the lock', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-state-'));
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
