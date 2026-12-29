import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas, type PersonaCatalog } from '../../src/personas.js';
import { builtinBlockDir } from '../../src/blocks.js';
import { memberKickoff, memberPreamble, memberRefreshNotice, memberRevivalNotice, projectContext, projectSetup, teamDescription } from '../../src/team/member.js';
import { runDir } from '../../src/team/registry.js';
import type { RunMember, TeamRun } from '../../src/team/registry.js';
import { TEAM_TEXT_NAMES, teamText } from '../../src/team/texts.js';
import { tmpDir } from '../fakes/tmp.js';

const BOARD = '/state/rein/teams/imgx-team-01/board.md';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const blockLangs = readdirSync(builtinBlockDir(), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name);

function member(name: string, extra: Partial<RunMember> = {}): RunMember {
  return { name, persona: 'developer', session: `t-01-${name}`, host: { kind: 'tmux', id: `rein-t-01-${name}` }, addedAt: '2026-12-09T00:00:00Z', autocompact: 'off', ...extra };
}

function makeRun(lang: string, options: Partial<TeamRun['options']> = {}, members = [member('a'), member('b')]): TeamRun {
  return {
    run: 't-01',
    team: 't',
    cwd: '/repos/t',
    startedAt: '2026-12-09T00:00:00Z',
    lead: { persona: 'lead', autocompact: 'off', session: 't-01-lead' },
    members,
    options: { lang, permission: 'yolo', workDir: runDir('t-01'), ...options },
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
    memberPreamble(run, run.members[0]!, personas, BOARD, false, undefined, { english: true }),
    teamDescription(run, personas, BOARD, undefined, undefined, undefined, { english: true }),
    teamDescription(makeRun(lang, {}, []), personas, BOARD),
    teamDescription(run, personas, BOARD, note),
    teamDescription(makeRun(lang, { dynamic: { max: 4, allow: ['developer'] } }), personas, BOARD),
    teamDescription(makeRun(lang, { model: 'opus', effort: 'high', dynamic: { max: 4 } }), personas, BOARD, note),
    teamDescription(makeRun(lang, { model: 'opus', dynamic: { max: 4 } }), personas, BOARD),
    teamDescription(makeRun(lang, { dynamic: { max: 4, effort: 'low' } }), personas, BOARD),
    memberKickoff(run, run.members[0]!),
    memberKickoff(run, member('late', { addedAt: '2026-12-09T05:00:00Z', autocompact: 'off' })),
    memberRevivalNotice(run, run.members[0]!, '2026-12-09T01:00:00Z'),
    memberRevivalNotice(run, run.members[0]!),
    projectSetup(),
    projectContext(),
    memberRefreshNotice(run, ['/c/all.md', '/c/developer.md']),
    memberRefreshNotice(run, []),
  ];
}

describe('team text blocks', () => {
  it('exist for every team text, in English only (ADR 0016)', () => {
    expect(blockLangs).toEqual(['en']);
    const files = readdirSync(join(builtinBlockDir(), 'en')).filter((f) => /^team-/.test(f));
    expect(files.sort()).toEqual(TEAM_TEXT_NAMES.map((n) => `${n}.md`).sort());
  });

  it('render with no {{ left over', () => {
    for (const text of everyText('en')) expect(text).not.toContain('{{');
  });

  it('are the same whatever language the session answers in', () => {
    expect(everyText('pt-BR')).toEqual(everyText('en'));
    expect(everyText('es')).toEqual(everyText('en'));
  });
});

describe('teamText', () => {
  function blockDir(files: Record<string, string>): string {
    const dir = tmpDir('rein-texts-');
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    return dir;
  }

  it('replaces variables once, leaving unknown ones and inserted braces as they are', () => {
    const dir = blockDir({ 'en/team-kickoff.md': 'Hi {{LEAD}}, {{OTHER}}.\n' });
    expect(teamText('team-kickoff', { LEAD: '{{OTHER}} $&' }, dir)).toBe('Hi {{OTHER}} $&, {{OTHER}}.');
  });

  it('fails when the block is missing in English too', () => {
    expect(() => teamText('team-kickoff', {}, blockDir({}))).toThrow(/team-kickoff/);
  });
});
