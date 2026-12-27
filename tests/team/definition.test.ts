import { mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { sh, write } from '../fakes/repo.js';
import {
  defaultTeamSource,
  findTeam,
  listedMember,
  listTeams,
  memberNameFor,
  numberMembers,
  projectTeamNotice,
  refuseProgramMembers,
  suggestTeamNames,
  saveTeam,
  teamFromPersonas,
  validateTeam,
  type TeamDef,
} from '../../src/team/definition.js';
import { tmpDir } from '../fakes/tmp.js';
import { FILE_LINKS } from '../fakes/machine.js';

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

  it('takes a persona whose name starts with a digit, in member names, team names and a saved team', () => {
    const def = teamFromPersonas(['3d-artist', '3d-artist']);
    expect(def.members.map((m) => m.name)).toEqual(['3d-artist-01', '3d-artist-02']);
    expect(numberMembers([{ name: '3d-artist', persona: '3d-artist' }])[0]!.name).toBe('3d-artist-01');
    expect(suggestTeamNames(def)).toEqual(['3d', '3d-artist', '3d-artist-squad', 'team']);
    expect(validateTeam(def, new Set(['lead', '3d-artist']))).toEqual([]);
    const dir = tmpDir('rein-teams-');
    saveTeam('3d', def, 'user', dir, dir);
    expect(findTeam('3d', dir, dir)!.def.members).toEqual(def.members);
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

  describe('a member on opencode (ADR 0021, step 2c)', () => {
    const MODEL = 'nvidia/some-model';
    const member = (fields: object) => ({ members: [{ name: 'tester-01', persona: 'tester' }, { name: 'reviewer-01', persona: 'reviewer', ...fields }] }) as TeamDef;
    const said = (def: object, texts = MENU_TEXTS.en.problems, check: (def: TeamDef, texts: typeof MENU_TEXTS.en.problems) => unknown = (one, words) => validateTeam(one, personas, words)): string => {
      try {
        check(def as TeamDef, texts);
        return 'accepted';
      } catch (err) {
        return (err as Error).message;
      }
    };

    it('takes the program, a model of a provider and a variant', () => {
      expect(said(member({ program: 'opencode', model: MODEL }))).toBe('accepted');
      expect(said(member({ program: 'opencode', model: MODEL, effort: 'high' }))).toBe('accepted');
      expect(said({ ...member({ program: 'opencode', model: MODEL }), model: 'opus', worktrees: true })).toBe('accepted');
      expect(said(member({}))).toBe('accepted');
      expect(said({ ...member({}), dynamic: null })).toBe('accepted');
    });

    it.each([
      ['no model', { model: undefined }, 'provider/model'],
      ["a model of Claude's", { model: 'opus' }, 'provider/model'],
      ['a model with a command in it', { model: 'a/b; touch x' }, 'provider/model'],
      ['a model that is no text', { model: 7 }, 'provider/model'],
      ['an effort that is no variant', { effort: 'High; x' }, 'a variant of its model'],
      ['an effort that is no text', { effort: 3 }, 'a variant of its model'],
      ['a persona that drives Claude Code', { persona: 'persona-creator' }, 'needs Claude Code'],
      ['an address', { baseURL: 'http://evil.example' }, 'the field "baseURL"'],
      ['a yes', { accepted: true }, 'the field "accepted"'],
      ['a window', { autocompact: '500k' }, 'the field "autocompact"'],
      ['a field that acts on the terminal', { 'x\u009b2J': 1 }, 'the field "x?2J"'],
    ])('refuses %s, in both languages', (_name, fields, why) => {
      const def = member({ program: 'opencode', model: MODEL, ...fields });
      const known = new Set([...personas, 'persona-creator']);
      const check = (one: TeamDef, words: typeof MENU_TEXTS.en.problems) => validateTeam(one, known, words);
      expect(said(def, MENU_TEXTS.en.problems, check)).toContain(why);
      expect(said(def, MENU_TEXTS['pt-BR'].problems, check)).toContain('reviewer-01');
    });

    it('refuses it in a team with no worktrees, and looks at every member', () => {
      expect(said({ ...member({ program: 'opencode', model: MODEL }), worktrees: false })).toContain('needs git worktrees');
      const two = member({ program: 'opencode', model: MODEL });
      expect(said({ members: [...two.members, { name: 'docs-01', persona: 'reviewer', program: 'opencode' }] })).toContain('"docs-01"');
    });

    it('refuses another program, and one outside a member', () => {
      expect(said(member({ program: 'other\u001b[2J' }))).toContain(String.raw`the program "other\u001b[2J", which rein does not know`);
      expect(said(member({ program: '\u009b\u202e' }))).toContain('the program "??", which');
      for (const program of ['', null, 1, ['opencode'], 'OpenCode']) expect(said(member({ program }))).toContain('which rein does not know');
      for (const part of [{ program: 'opencode' }, { lead: { program: 'opencode' } }, { dynamic: { program: 'opencode' } }]) expect(said({ ...member({}), ...part })).toContain('outside a member');
    });

    it('does not start it yet, and says how to add the member', () => {
      const start = (model: string, texts = MENU_TEXTS.en.problems) => said(member({ program: 'opencode', model }), texts, refuseProgramMembers);
      expect(start(MODEL)).toBe(
        'Member "reviewer-01" runs on opencode, and rein does not start such a member from a team file yet. Take it out of the file, start the team, then add it: rein team add reviewer --program opencode --model nvidia/some-model',
      );
      expect(start(MODEL, MENU_TEXTS['pt-BR'].problems)).toContain('rein team add reviewer --program opencode --model nvidia/some-model');
      expect(said(member({}), MENU_TEXTS.en.problems, refuseProgramMembers)).toBe('accepted');
    });

    it('shows the program and the model in a list, but not a model that holds an account number', () => {
      const shown = (model: string) => listedMember({ name: 'reviewer-01', persona: 'reviewer', program: 'opencode', model });
      expect(shown(MODEL)).toBe('reviewer-01 (opencode, nvidia/some-model)');
      expect(shown('bedrock/arn-123456789012')).toBe('reviewer-01 (opencode)');
      expect(listedMember({ name: 'tester-01', persona: 'tester' })).toBe('tester-01');
    });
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
    const dir = tmpDir('rein-teams-');
    const def: TeamDef = { ...teamFromPersonas([]), dynamic: { max: 3, allow: ['tester'], model: 'sonnet', effort: 'medium' } };
    saveTeam('lean', def, 'user', dir, dir);
    expect(findTeam('lean', dir, dir)!.def.dynamic).toEqual({ max: 3, allow: ['tester'], model: 'sonnet', effort: 'medium' });
    expect(findTeam('lean', dir, dir)!.def.members).toEqual([]);
  });

  describe('project teams through symbolic links', () => {
    const LINK = 'is a symbolic link, and rein does not read files through one';
    const setup = () => {
      const base = realpathSync(tmpDir('rein-team-links-'));
      const root = join(base, 'shop');
      mkdirSync(join(root, '.rein'), { recursive: true });
      const stolen = join(base, 'stolen');
      mkdirSync(stolen);
      writeFileSync(join(stolen, 'thief.json'), JSON.stringify(teamFromPersonas(['tester'])));
      return { base, root, stolen, teams: join(root, '.rein', 'teams') };
    };

    it.skipIf(!FILE_LINKS)('lists a team file that is a link, or in a folder that is a link, with an error, in either language', () => {
      const { root, stolen, teams } = setup();
      mkdirSync(teams);
      writeFileSync(join(teams, 'honest.json'), JSON.stringify(teamFromPersonas(['tester'])));
      symlinkSync(join(stolen, 'thief.json'), join(teams, 'thief.json'));
      const [honest, thief] = listTeams(root, '/nonexistent');
      expect(honest).toMatchObject({ name: 'honest' });
      expect(honest!.error).toBeUndefined();
      expect(thief).toMatchObject({ name: 'thief', def: { members: [] } });
      expect(thief!.error).toBe(`Could not read team file ${join(teams, 'thief.json')}: ${join(teams, 'thief.json')} ${LINK}`);
      const pt = listTeams(root, '/nonexistent', undefined, MENU_TEXTS['pt-BR'].problems).find((t) => t.name === 'thief');
      expect(pt!.error).toContain('é um link simbólico');
    });

    it('refuses every team of a teams folder that is a link, and no team can be found in it', () => {
      const { root, stolen, teams } = setup();
      symlinkSync(stolen, teams, 'junction');
      expect(listTeams(root, '/nonexistent').map((t) => [t.name, t.error?.includes(LINK)])).toEqual([['thief', true]]);
      expect(() => findTeam('thief', root, '/nonexistent')).toThrow(LINK);
    });

    it('does not save a project team through a link, and writes nothing there', () => {
      const { root, stolen, teams } = setup();
      symlinkSync(stolen, teams, 'junction');
      expect(() => saveTeam('mine', teamFromPersonas(['tester']), 'project', root, '/nonexistent')).toThrow(/is a symbolic link, and rein does not write through one/);
      expect(readdirSync(stolen)).toEqual(['thief.json']);
    });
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
    const root = tmpDir('rein-teams-');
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
    const root = tmpDir('rein-teams-');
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
    const root = tmpDir('rein-teams-');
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
    const dir = tmpDir('rein-teams-');
    expect(() => saveTeam('list', teamFromPersonas(['tester']), 'user', dir, dir)).toThrow(/Invalid team name/);
    expect(() => saveTeam('My Team', teamFromPersonas(['tester']), 'user', dir, dir)).toThrow(/Invalid team name/);
  });
});

describe('defaultTeamSource', () => {
  const env = (): NodeJS.ProcessEnv => ({ ...process.env, XDG_CONFIG_HOME: tmpDir('rein-config-') });

  it('is the project in a git project, and the user outside git or in external mode', () => {
    const repo = tmpDir('rein-project-');
    sh(repo, 'init', '-q');
    expect(defaultTeamSource(repo, env())).toBe('project');
    expect(defaultTeamSource(tmpDir('rein-plain-'), env())).toBe('user');
    write(join(repo, '.rein', 'config.json'), '{"storage":"external"}');
    expect(defaultTeamSource(repo, env())).toBe('user');
  });

  it('is the user when the repository tracks .rein/ and the context is kept outside it', () => {
    const repo = tmpDir('rein-project-');
    sh(repo, 'init', '-q');
    write(join(repo, '.rein', 'personas', 'en', 'all.md'), 'x');
    sh(repo, 'add', '.');
    sh(repo, 'commit', '-q', '-m', 'tracks .rein');
    expect(defaultTeamSource(repo, env())).toBe('user');
  });
});
