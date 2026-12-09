import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findTeam,
  listTeams,
  memberNameFor,
  saveTeam,
  teamFromPersonas,
  validateTeam,
  type TeamDef,
} from '../../src/team/definition.js';

const personas = new Set(['coordinator', 'reviewer', 'tester', 'debugger']);

describe('team definitions', () => {
  it('names members after their personas, numbering repeats', () => {
    expect(memberNameFor('reviewer', [])).toBe('reviewer');
    expect(memberNameFor('reviewer', ['reviewer'])).toBe('reviewer-2');
    expect(memberNameFor('reviewer', ['reviewer', 'reviewer-2'])).toBe('reviewer-3');
    expect(memberNameFor('coordinator', [])).toBe('coordinator-2');
    expect(teamFromPersonas(['reviewer', 'tester', 'reviewer']).members.map((m) => m.name)).toEqual([
      'reviewer',
      'tester',
      'reviewer-2',
    ]);
  });

  it('validates teams', () => {
    const ok = teamFromPersonas(['reviewer', 'tester']);
    expect(validateTeam(ok, personas)).toEqual([]);

    const bad = (patch: Partial<TeamDef>) => ({ ...ok, ...patch });
    expect(() => validateTeam(bad({ members: [] }), personas)).toThrow(/at least one member/);
    expect(() => validateTeam(bad({ coordinator: { persona: 'nope' } }), personas)).toThrow(/Unknown persona "nope"/);
    expect(() => validateTeam(bad({ members: [{ name: 'x', persona: 'nope' }] }), personas)).toThrow(/Available/);
    expect(() => validateTeam(bad({ members: [{ name: 'Bad Name', persona: 'tester' }] }), personas)).toThrow(/Invalid member name/);
    expect(() => validateTeam(bad({ members: [{ name: 'coordinator', persona: 'tester' }] }), personas)).toThrow(/reserved/);
    expect(() =>
      validateTeam(bad({ members: [{ name: 'a', persona: 'tester' }, { name: 'a', persona: 'reviewer' }] }), personas),
    ).toThrow(/used twice/);
  });

  it('warns about large teams', () => {
    const big = teamFromPersonas(['tester', 'tester', 'tester', 'tester', 'tester', 'tester']);
    expect(validateTeam(big, personas)[0]).toMatch(/6 members means 7 Claude sessions/);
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
    expect(JSON.parse(readFileSync(projectPath, 'utf8')).members[0].name).toBe('tester');

    saveTeam('other', teamFromPersonas(['debugger']), 'user', repo, userDir);
    expect(listTeams(repo, userDir).map((t) => `${t.name}:${t.source}`)).toEqual(['feature:project', 'other:user']);
  });

  it('rejects reserved or invalid team names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-teams-'));
    expect(() => saveTeam('list', teamFromPersonas(['tester']), 'user', dir, dir)).toThrow(/Invalid team name/);
    expect(() => saveTeam('My Team', teamFromPersonas(['tester']), 'user', dir, dir)).toThrow(/Invalid team name/);
  });
});
