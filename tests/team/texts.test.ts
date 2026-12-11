import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinBlockDir, builtinPersonaDir, loadPersonas, type PersonaCatalog } from '../../src/personas.js';
import { memberKickoff, memberPreamble, memberRefreshNotice, memberRevivalNotice, projectContext, projectSetup, teamDescription } from '../../src/team/member.js';
import type { RunMember, TeamRun } from '../../src/team/registry.js';
import { TEAM_TEXT_NAMES, teamText } from '../../src/team/texts.js';

const BOARD = '/state/rein/teams/imgx-team-01/board.md';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const blockLangs = readdirSync(builtinBlockDir(), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name);

function member(name: string, extra: Partial<RunMember> = {}): RunMember {
  return { name, persona: 'developer', session: `t-01-${name}`, tmux: `rein-t-01-${name}`, addedAt: '2026-12-09T00:00:00Z', ...extra };
}

function makeRun(lang: string, options: Partial<TeamRun['options']> = {}, members = [member('a'), member('b')]): TeamRun {
  return {
    run: 't-01',
    team: 't',
    cwd: '/repos/t',
    startedAt: '2026-12-09T00:00:00Z',
    lead: { persona: 'lead', session: 't-01-lead' },
    members,
    options: { lang, permission: 'yolo', ...options },
    stoppedAt: null,
  };
}

/** Every text member.ts renders, through every branch. */
function everyText(lang: string, personas: PersonaCatalog = catalog): string[] {
  const run = makeRun(lang);
  const solo = makeRun(lang, {}, [member('a')]);
  const note = { at: new Date('2026-12-10T14:05:00Z'), restarted: ['a'], fresh: ['b'] };
  return [
    memberPreamble(run, run.members[0]!, personas, BOARD),
    memberPreamble(solo, solo.members[0]!, personas, BOARD),
    teamDescription(run, personas, BOARD),
    teamDescription(makeRun(lang, {}, []), personas, BOARD),
    teamDescription(run, personas, BOARD, note),
    teamDescription(makeRun(lang, { dynamic: { max: 4, allow: ['developer'] } }), personas, BOARD),
    teamDescription(makeRun(lang, { model: 'opus', effort: 'high', dynamic: { max: 4 } }), personas, BOARD, note),
    teamDescription(makeRun(lang, { model: 'opus', dynamic: { max: 4 } }), personas, BOARD),
    teamDescription(makeRun(lang, { dynamic: { max: 4, effort: 'low' } }), personas, BOARD),
    memberKickoff(run, run.members[0]!),
    memberKickoff(run, member('late', { addedAt: '2026-12-09T05:00:00Z' })),
    memberRevivalNotice(run, run.members[0]!, '2026-12-09T01:00:00Z'),
    memberRevivalNotice(run, run.members[0]!),
    projectSetup(lang, { context: '/c/' }),
    projectSetup(lang, { context: '/c/', global: '/g/' }),
    projectContext(lang, '/c/'),
    memberRefreshNotice(run, ['/c/all.md', '/c/developer.md']),
    memberRefreshNotice(run, []),
  ];
}

describe('team text blocks', () => {
  it('exist for every team text in every language of blocks/', () => {
    expect(blockLangs).toEqual(expect.arrayContaining(['en', 'pt-BR']));
    for (const lang of blockLangs) {
      const files = readdirSync(join(builtinBlockDir(), lang)).filter((f) => /^(team-|project-setup)/.test(f));
      expect(files.sort(), lang).toEqual(TEAM_TEXT_NAMES.map((n) => `${n}.md`).sort());
    }
  });

  it.each(blockLangs)('render with no {{ left over in %s', (lang) => {
    for (const text of everyText(lang)) expect(text).not.toContain('{{');
  });

  it('fall back to English for a language without blocks', () => {
    expect(everyText('es')).toEqual(everyText('en'));
  });

  it('use the blocks of the same primary language, case ignored', () => {
    // With the personas too: their descriptions pick the language the same way (matchLang).
    const texts = (lang: string) => everyText(lang);
    expect(texts('pt')).toEqual(texts('pt-BR'));
    expect(texts('pt-br')).toEqual(texts('pt-BR'));
    expect(texts('PT-PT')).toEqual(texts('pt-BR'));
    expect(texts('pt_BR')).toEqual(texts('pt-BR'));
    expect(texts('pt')).not.toEqual(texts('en'));
  });
});

const COPIED_FROM_ENGLISH = [
  'team-description',
  'team-description-members',
  'team-description-empty',
  'team-description-member',
  'team-resume',
  'team-resume-restarted',
  'team-resume-fresh',
];

it.each(COPIED_FROM_ENGLISH)('pt-BR %s is still the English text', (name) => {
  const read = (lang: string) => readFileSync(join(builtinBlockDir(), lang, `${name}.md`), 'utf8');
  expect(
    read('pt-BR'),
    `blocks/pt-BR/${name}.md is a copy of the English block on purpose: the lead's {{TEAM}} and resume note ` +
      'are in English in every language (invariant I3) until they are translated. When translating it, drop it from COPIED_FROM_ENGLISH.',
  ).toBe(read('en'));
});

describe('teamText', () => {
  function blockDir(files: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), 'rein-texts-'));
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    return dir;
  }

  it('replaces variables once, leaving unknown ones and inserted braces as they are', () => {
    const dir = blockDir({ 'en/team-kickoff.md': 'Hi {{LEAD}}, {{OTHER}}.\n' });
    expect(teamText('team-kickoff', 'en', { LEAD: '{{OTHER}} $&' }, dir)).toBe('Hi {{OTHER}} $&, {{OTHER}}.');
  });

  it('reads the language asked for, else English', () => {
    const dir = blockDir({ 'en/team-kickoff.md': 'en', 'pt-BR/team-kickoff.md': 'pt' });
    expect(teamText('team-kickoff', 'pt-BR', {}, dir)).toBe('pt');
    expect(teamText('team-kickoff', 'es', {}, dir)).toBe('en');
    expect(teamText('team-kickoff', 'pt', {}, dir)).toBe('pt');
  });

  it('takes the first same-language directory in name order', () => {
    const dir = blockDir({ 'en/team-kickoff.md': 'en', 'pt-PT/team-kickoff.md': 'pt-PT', 'pt-BR/team-kickoff.md': 'pt-BR' });
    expect(teamText('team-kickoff', 'pt', {}, dir)).toBe('pt-BR');
    expect(teamText('team-kickoff', 'pt-PT', {}, dir)).toBe('pt-PT');
  });

  it('fails when the block is missing in English too', () => {
    expect(() => teamText('team-kickoff', 'en', {}, blockDir({}))).toThrow(/team-kickoff/);
  });
});
