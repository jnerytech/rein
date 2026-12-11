import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findTeam,
  listTeams,
  memberNameFor,
  numberMembers,
  projectTeamNotice,
  suggestTeamNames,
  saveTeam,
  teamFromPersonas,
  validateTeam,
  type TeamDef,
} from '../../src/team/definition.js';

const personas = new Set(['lead', 'reviewer', 'tester', 'debugger']);

describe('team definitions', () => {
  it('numbers members per persona', () => {
    expect(memberNameFor('reviewer', [])).toBe('reviewer-01');
    expect(memberNameFor('reviewer', ['reviewer-01'])).toBe('reviewer-02');
    expect(memberNameFor('lead', [])).toBe('lead-member-01');
    expect(teamFromPersonas(['reviewer', 'tester', 'reviewer']).members.map((m) => m.name)).toEqual([
      'reviewer-01',
      'tester-01',
      'reviewer-02',
    ]);
  });

  it('numbers unnumbered names from older or hand-written team files', () => {
    const members = numberMembers([
      { name: 'reviewer', persona: 'reviewer' },
      { name: 'reviewer-01', persona: 'reviewer' },
      { name: 'reviewer', persona: 'reviewer' },
      { name: 'api', persona: 'tester' },
    ]);
    expect(members.map((m) => m.name)).toEqual(['reviewer-02', 'reviewer-01', 'reviewer-03', 'api-01']);
  });

  it('suggests team names from the personas', () => {
    expect(suggestTeamNames(teamFromPersonas(['architect', 'reviewer']))).toEqual([
      'design-review',
      'architect-reviewer',
      'squad',
      'team',
    ]);
    expect(suggestTeamNames(teamFromPersonas(['tester']))).toEqual(['qa', 'tester', 'tester-squad', 'team']);
  });

  it('validates teams', () => {
    const ok = teamFromPersonas(['reviewer', 'tester']);
    expect(validateTeam(ok, personas)).toEqual([]);

    const bad = (patch: Partial<TeamDef>) => ({ ...ok, ...patch });
    expect(() => validateTeam(bad({ members: [] }), personas)).toThrow(/at least one member/);
    // The lead always leads: a saved team that names a persona for it (or a coordinator) is refused.
    expect(() => validateTeam(bad({ lead: { persona: 'reviewer' } } as Partial<TeamDef>), personas)).toThrow(/cannot choose its leader/);
    expect(() => validateTeam(bad({ coordinator: { persona: 'lead' } } as Partial<TeamDef>), personas)).toThrow(/cannot choose its leader/);
    expect(validateTeam(bad({ lead: { model: 'opus', effort: 'high' } }), personas)).toEqual([]);
    expect(() => validateTeam(bad({ members: [{ name: 'x', persona: 'nope' }] }), personas)).toThrow(/Available/);
    expect(() => validateTeam(bad({ members: [{ name: 'Bad Name', persona: 'tester' }] }), personas)).toThrow(/Invalid member name/);
    expect(() => validateTeam(bad({ members: [{ name: 'lead-01', persona: 'tester' }] }), personas)).toThrow(/reserved/);
    expect(() =>
      validateTeam(bad({ members: [{ name: 'a', persona: 'tester' }, { name: 'a', persona: 'reviewer' }] }), personas),
    ).toThrow(/used twice/);
  });

  it('validates dynamic teams', () => {
    const core = (personas: string[], dynamic: TeamDef['dynamic']) => ({ ...teamFromPersonas(personas), dynamic });
    // Zero members only in a dynamic team.
    expect(validateTeam(core([], {}), personas)).toEqual([]);
    expect(validateTeam(core(['tester'], { max: 1, allow: ['reviewer'] }), personas)).toEqual([]);
    expect(() => validateTeam(core(['tester', 'reviewer', 'debugger'], { max: 2 }), personas)).toThrow(
      'The team starts with 3 members, above its dynamic limit of 2.',
    );
    // The default limit is 8.
    expect(validateTeam(core(Array(8).fill('tester'), {}), personas)).toEqual([]);
    expect(() => validateTeam(core(Array(9).fill('tester'), {}), personas)).toThrow(/limit of 8/);
    expect(() => validateTeam(core([], { max: 0 }), personas)).toThrow(/at least 1/);
    expect(() => validateTeam(core([], { max: 1.5 }), personas)).toThrow(/whole number/);
    expect(() => validateTeam(core([], { allow: ['nope'] }), personas)).toThrow(/Unknown persona "nope" for the allowed recruits/);
    expect(() => validateTeam(core([], { allow: [] }), personas)).toThrow(/cannot be empty/);
  });

  it('keeps the dynamic policy in a saved team file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-teams-'));
    const def: TeamDef = { ...teamFromPersonas([]), dynamic: { max: 3, allow: ['tester'], model: 'sonnet', effort: 'medium' } };
    saveTeam('lean', def, 'user', dir, dir);
    expect(findTeam('lean', dir, dir)!.def.dynamic).toEqual({ max: 3, allow: ['tester'], model: 'sonnet', effort: 'medium' });
    expect(findTeam('lean', dir, dir)!.def.members).toEqual([]);
  });

  it('warns about large teams', () => {
    const big = teamFromPersonas(['tester', 'tester', 'tester', 'tester', 'tester', 'tester']);
    expect(validateTeam(big, personas)[0]).toMatch(/6 members means 7 Claude sessions/);
    // A dynamic team is warned by its limit only above the default: idle members cost no tokens.
    expect(validateTeam({ ...teamFromPersonas([]), dynamic: {} }, personas)).toEqual([]);
    expect(validateTeam({ ...teamFromPersonas([]), dynamic: { max: 8 } }, personas)).toEqual([]);
    expect(validateTeam({ ...teamFromPersonas([]), dynamic: { max: 9 } }, personas)).toEqual([
      'A dynamic limit of 9 allows 10 Claude sessions at once. Idle members cost no tokens, but each one that works does, and each session uses memory (about 250 MB).',
    ]);
    // Starting members of a dynamic team do not trigger the fixed-team warning.
    expect(validateTeam({ ...teamFromPersonas(Array(6).fill('tester')), dynamic: { max: 8 } }, personas)).toEqual([]);
  });

  it('saves to the user or project folder, and the project wins on lookup', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-teams-'));
    const repo = join(root, 'repo');
    mkdirSync(join(repo, '.git'), { recursive: true });
    const userDir = join(root, 'user-teams');

    const userPath = saveTeam('feature', teamFromPersonas(['reviewer']), 'user', repo, userDir);
    expect(userPath).toBe(join(userDir, 'feature.json'));
    expect(findTeam('feature', repo, userDir)?.source).toBe('user');

    const projectPath = saveTeam('feature', teamFromPersonas(['tester']), 'project', repo, userDir);
    expect(projectPath).toBe(join(repo, '.rein', 'teams', 'feature.json'));
    const found = findTeam('feature', repo, userDir)!;
    expect(found.source).toBe('project');
    expect(found.def.members[0]!.persona).toBe('tester');
    expect(JSON.parse(readFileSync(projectPath, 'utf8')).members[0].name).toBe('tester-01');

    saveTeam('other', teamFromPersonas(['debugger']), 'user', repo, userDir);
    expect(listTeams(repo, userDir).map((t) => `${t.name}:${t.source}`)).toEqual(['feature:project', 'other:user']);
  });

  it('lists teams that cannot start with the reason, and fails only for the one asked for', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-teams-'));
    const repo = join(root, 'repo');
    mkdirSync(join(repo, '.git'), { recursive: true });
    const userDir = join(root, 'user-teams');
    const teams = join(repo, '.rein', 'teams');
    saveTeam('good', teamFromPersonas(['tester']), 'project', repo, userDir);
    saveTeam('ghost', teamFromPersonas(['nobody']), 'project', repo, userDir);
    writeFileSync(join(teams, 'broken.json'), '{ not json');
    writeFileSync(join(teams, 'shapeless.json'), '{"lead":{"persona":"lead"},"members":[null]}');

    const listed = listTeams(repo, userDir, personas);
    expect(listed.map((t) => `${t.name}:${t.error === undefined ? 'ok' : 'invalid'}`)).toEqual([
      'broken:invalid',
      'ghost:invalid',
      'good:ok',
      'shapeless:invalid',
    ]);
    expect(listed.find((t) => t.name === 'ghost')!.error).toMatch(/Unknown persona "nobody"/);
    expect(listed.find((t) => t.name === 'broken')!.error).toMatch(/Could not read team file .*broken\.json/);
    expect(listed.find((t) => t.name === 'shapeless')!.error).toBe('The file is not a valid team definition.');
    // Without the personas, only unreadable files are flagged.
    expect(listTeams(repo, userDir).filter((t) => t.error).map((t) => t.name)).toEqual(['broken']);
    // A broken file no longer hides the other teams; asking for it still fails.
    expect(findTeam('good', repo, userDir)!.def.members[0]!.persona).toBe('tester');
    expect(() => findTeam('broken', repo, userDir)).toThrow(/Could not read team file/);
  });

  it('lists a hand-written team with repeated member names as usable, numbered as the menu starts it', () => {
    const root = mkdtempSync(join(tmpdir(), 'rein-teams-'));
    const repo = join(root, 'repo');
    mkdirSync(join(repo, '.rein', 'teams'), { recursive: true });
    mkdirSync(join(repo, '.git'));
    writeFileSync(
      join(repo, '.rein', 'teams', 'pair.json'),
      JSON.stringify({ members: [{ name: 'tester', persona: 'tester' }, { name: 'tester', persona: 'tester' }] }),
    );
    expect(listTeams(repo, join(root, 'user'), personas)[0]!.error).toBeUndefined();
  });

  it('says a project team comes from the repository and in which mode it runs', () => {
    expect(projectTeamNotice('/r/.rein/teams/x.json', teamFromPersonas(['tester']))).toBe(
      'using project team /r/.rein/teams/x.json; the repository defines it, and its sessions run in yolo mode, with every permission check skipped.',
    );
    expect(projectTeamNotice('/r/.rein/teams/x.json', { ...teamFromPersonas(['tester']), permission: 'plan' })).toMatch(/run in plan mode\.$/);
  });

  it('rejects reserved or invalid team names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-teams-'));
    expect(() => saveTeam('list', teamFromPersonas(['tester']), 'user', dir, dir)).toThrow(/Invalid team name/);
    expect(() => saveTeam('My Team', teamFromPersonas(['tester']), 'user', dir, dir)).toThrow(/Invalid team name/);
  });
});
