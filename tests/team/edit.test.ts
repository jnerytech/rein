import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { textsFor } from '../../src/menu-texts.js';
import { RefusedError } from '../../src/args.js';
import { parseTeamArgs } from '../../src/team/args.js';
import { projectTeamDir, type TeamDef } from '../../src/team/definition.js';
import { editTeam, type TeamEdit } from '../../src/team/edit.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0010, section 1: `rein team edit` on a saved team file.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const DEF = {
  members: [{ name: 'developer-01', persona: 'developer', model: 'opus' }, { name: 'reviewer', persona: 'reviewer' }],
  lang: 'pt-BR',
  dynamic: { max: 4 },
} as TeamDef;

/** A project folder and a user team folder, with `review` saved where asked. */
function saved(...where: ('user' | 'project')[]) {
  const base = tmpDir('rein-edit-');
  const cwd = join(base, 'shop');
  const userDir = join(base, 'teams');
  mkdirSync(cwd);
  const file = (source: 'user' | 'project', name = 'review') => join(source === 'user' ? userDir : projectTeamDir(cwd), `${name}.json`);
  for (const source of where) {
    mkdirSync(source === 'user' ? userDir : projectTeamDir(cwd), { recursive: true });
    writeFileSync(file(source), JSON.stringify(DEF));
  }
  const read = (source: 'user' | 'project') => JSON.parse(readFileSync(file(source), 'utf8')) as TeamDef;
  const edit = (change: Partial<TeamEdit>, lang = 'en') =>
    editTeam({ team: 'review', project: false, ...change }, catalog, textsFor(lang), cwd, userDir);
  return { cwd, userDir, file, read, edit };
}

describe('rein team edit', () => {
  it('writes the tier and the worktrees switch, and keeps the rest of the file', () => {
    const t = saved('user');
    expect(t.edit({ tier: 'low', worktrees: false })).toBe(`Saved team review to ${t.file('user')}: tier low, worktrees off.`);
    expect(t.read('user')).toEqual({ ...DEF, tier: 'low', worktrees: false });

    expect(t.edit({ worktrees: true }, 'pt-BR')).toBe(`Equipe review salva em ${t.file('user')}: tier low, worktrees ligadas.`);
    expect(t.read('user')).toEqual({ ...DEF, tier: 'low' });
  });

  it('takes the project file when there is one, and only that one with --project', () => {
    const t = saved('user', 'project');
    t.edit({ tier: 'high' });
    expect(t.read('project').tier).toBe('high');
    expect(t.read('user').tier).toBeUndefined();

    const user = saved('user');
    expect(() => user.edit({ tier: 'high', project: true })).toThrow('No project team "review"');
    expect(user.read('user').tier).toBeUndefined();
  });

  it('refuses a missing team, a reserved name and a team that would not start', () => {
    const t = saved('user');
    expect(() => t.edit({ team: 'nope', tier: 'low' })).toThrow('No saved team "nope"');

    writeFileSync(t.file('user', 'set'), JSON.stringify(DEF));
    expect(() => t.edit({ team: 'set', tier: 'low' })).toThrow(`"set" is a rein team subcommand: rename the file ${t.file('user', 'set')}.`);

    writeFileSync(t.file('user'), JSON.stringify({ members: [{ name: 'gone-01', persona: 'gone' }] }));
    expect(() => t.edit({ tier: 'low' })).toThrow(/gone/);
    expect(t.read('user').tier).toBeUndefined();
  });

  it('writes the member limit of a dynamic team: only a terminal raises it', () => {
    const t = saved('user');
    const session = { env: { CLAUDECODE: '1' }, ask: () => true };
    const terminal = { env: {}, ask: () => true };
    const as = (who: { env: NodeJS.ProcessEnv; ask?: () => boolean }, max: number, lang = 'en') =>
      editTeam({ team: 'review', project: false, max }, catalog, textsFor(lang), t.cwd, t.userDir, who);

    for (const who of [session, { env: {} }]) {
      expect(() => as(who, 5)).toThrow(RefusedError);
      expect(() => as(who, 5)).toThrow('run it yourself in a terminal outside Claude Code: rein team edit review --max 5');
    }
    expect(t.read('user')).toEqual(DEF);

    expect(as(session, 3)).toBe(`Saved team review to ${t.file('user')}: tier medium, worktrees on, member limit 3.`);
    expect(t.read('user').dynamic).toEqual({ max: 3 });
    expect(as(terminal, 10, 'pt-BR')).toContain('limite de membros 10');
    expect(t.read('user').dynamic).toEqual({ max: 10 });
  });

  it('keeps every option asked for in the command of a refusal, and warns of the cost above 8', () => {
    const t = saved('project');
    const edit = (change: Partial<TeamEdit>, env: NodeJS.ProcessEnv) =>
      editTeam({ team: 'review', project: false, ...change }, catalog, textsFor('en'), t.cwd, t.userDir, { env, ask: () => true });
    expect(() => edit({ max: 12, tier: 'low', worktrees: false, project: true }, { CLAUDECODE: '1' })).toThrow(
      'rein team edit review --max 12 --tier low --no-worktrees --project. Nothing was changed.',
    );
    const warning = `rein: ${textsFor('en').problems.highLimit(12)}`;
    expect(edit({ max: 8 }, {})).not.toContain('rein:');
    expect(edit({ max: 12 }, {}).split('\n')).toContain(warning);
    expect(edit({ max: 12 }, {})).not.toContain(warning);
  });

  it('compares a file without a number against the default limit, and never writes a team that would not start', () => {
    const t = saved('user');
    const session = { env: { CLAUDECODE: '1' } };
    const edit = (max: number) => editTeam({ team: 'review', project: false, max }, catalog, textsFor('en'), t.cwd, t.userDir, session);
    writeFileSync(t.file('user'), JSON.stringify({ ...DEF, dynamic: {} }));
    expect(() => edit(9)).toThrow(RefusedError);
    edit(8);
    expect(t.read('user').dynamic).toEqual({ max: 8 });
    // Two starting members do not fit under one.
    expect(() => edit(1)).toThrow(/2 /);
    expect(t.read('user').dynamic).toEqual({ max: 8 });
  });

  it('keeps the program of a member on opencode, and does not take its worktrees away', () => {
    const t = saved('user');
    const members = [{ name: 'reviewer-01', persona: 'reviewer', program: 'opencode', model: 'nvidia/some-model', effort: 'high' }];
    writeFileSync(t.file('user'), JSON.stringify({ members }));
    t.edit({ tier: 'low' });
    expect(t.read('user')).toEqual({ members, tier: 'low' });
    expect(() => t.edit({ worktrees: false })).toThrow('needs git worktrees');
    expect(t.read('user')).toEqual({ members, tier: 'low' });
  });

  it('has no member limit to change in a team that is not dynamic', () => {
    const t = saved('user');
    writeFileSync(t.file('user'), JSON.stringify({ members: DEF.members }));
    expect(() => t.edit({ max: 3 })).toThrow('Team review is not dynamic, so it has no member limit');
    expect(t.read('user')).toEqual({ members: DEF.members });
  });

  it('reads its arguments', () => {
    expect(parseTeamArgs(['edit', 'review', '--max', '4'], {})).toEqual({ kind: 'edit', team: 'review', project: false, max: 4 });
    expect(parseTeamArgs(['edit', 'review', '--tier=high', '--worktrees', '--project'], {})).toEqual({
      kind: 'edit',
      team: 'review',
      project: true,
      tier: 'high',
      worktrees: true,
    });
    expect(() => parseTeamArgs(['edit', 'review'], {})).toThrow(/Nothing to change. Usage: rein team edit/);
    expect(() => parseTeamArgs(['edit', '--tier', 'low'], {})).toThrow(/Which team/);
  });
});
