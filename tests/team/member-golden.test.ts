import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Persona, PersonaCatalog } from '../../src/personas.js';
import { memberKickoff, memberPreamble, memberRevivalNotice, teamDescription, type ResumeNote } from '../../src/team/member.js';
import { runDir } from '../../src/team/registry.js';
import type { RunMember, TeamRun } from '../../src/team/registry.js';

const BOARD = '/state/rein/teams/golden-01/board.md';
/** rein joins the specs folder with the system's separator; the snapshots have one form. */
const SPECS = '/state/rein/teams/golden-01/specs';
/** The research folder is worked out from the machine's configuration (`member.test.ts` checks it): one form too. */
const posix = (text: string) => text.replaceAll(join(SPECS), SPECS).replace(/Research reports: .+research\//g, 'Research reports: /research/');

/**
 * Golden texts (invariant I3): what rein sends to Claude must stay byte for byte the same while the
 * texts move from member.ts to blocks/. The catalog is fixed here, so a persona description change
 * does not move these snapshots.
 */

function persona(name: string, descriptions: Record<string, string>, workspace?: 'main'): Persona {
  const variants = new Map(
    Object.entries(descriptions).map(([lang, description]) => [
      lang,
      { lang, source: 'built-in' as const, path: `/p/${lang}/${name}.md`, description, body: '', workspace, warnings: [] },
    ]),
  );
  return { name, variants };
}

const catalog: PersonaCatalog = new Map([
  ['reviewer', persona('reviewer', { en: 'Code reviewer', 'pt-BR': 'Revisor de código' }, 'main')],
  ['debugger', persona('debugger', { en: 'Debugger' }, 'main')],
  ['developer', persona('developer', { en: '', 'pt-BR': '' })],
  ['lead', persona('lead', { en: 'Lead' })],
]);

function member(name: string, persona: string, extra: Partial<RunMember> = {}): RunMember {
  return { name, persona, session: `golden-01-${name}`, host: { kind: 'tmux', id: `rein-golden-01-${name}` }, addedAt: '2026-12-09T00:00:00Z', autocompact: 'off', ...extra };
}

function makeRun(lang: string, extra: Partial<TeamRun['options']> = {}, members?: RunMember[]): TeamRun {
  return {
    run: 'golden-01',
    team: 'golden',
    cwd: '/repos/golden',
    startedAt: '2026-12-09T00:00:00Z',
    lead: { persona: 'lead', autocompact: 'off', session: 'golden-01-lead' },
    members: members ?? [
      member('reviewer', 'reviewer'),
      member('debugger', 'debugger', { model: 'sonnet' }),
      member('developer', 'developer'),
      member('gone', 'reviewer', { removedAt: '2026-12-09T01:00:00Z' }),
    ],
    options: { lang, permission: 'yolo', workDir: runDir('golden-01'), model: 'opus', effort: 'high', ...extra },
    stoppedAt: null,
  };
}

/** The run with worktrees: the developer works in its own, the reviewer in the main checkout. */
function worktreeRun(lang: string): TeamRun {
  const run = makeRun(lang, { worktrees: { base: 'main' } });
  const dev = run.members.find((m) => m.name === 'developer')!;
  dev.worktree = { root: '/state/worktrees/golden-01/developer', cwd: '/state/worktrees/golden-01/developer', branch: 'rein/golden-01/developer' };
  return run;
}

// The team texts are English only (ADR 0016), so one language has the golden texts.
const LANGS = ['en'];
const AT = new Date('2026-12-10T14:05:33Z');

describe.each(LANGS)('golden team texts in %s', (lang) => {
  it('memberPreamble', () => {
    const run = makeRun(lang);
    expect(posix(memberPreamble(run, run.members[0]!, catalog, BOARD))).toMatchSnapshot('with teammates');
    const solo = makeRun(lang, {}, [member('reviewer', 'reviewer')]);
    expect(posix(memberPreamble(solo, solo.members[0]!, catalog, BOARD))).toMatchSnapshot('alone');
    const worktrees = worktreeRun(lang);
    expect(posix(memberPreamble(worktrees, worktrees.members[0]!, catalog, BOARD))).toMatchSnapshot('main checkout beside worktrees');
    expect(posix(memberPreamble(worktrees, worktrees.members[2]!, catalog, BOARD))).toMatchSnapshot('with a worktree');
  });

  it('teamDescription, static', () => {
    expect(posix(teamDescription(makeRun(lang), catalog, BOARD))).toMatchSnapshot('static');
    expect(posix(teamDescription(makeRun(lang, {}, []), catalog, BOARD))).toMatchSnapshot('no members');
    expect(posix(teamDescription(worktreeRun(lang), catalog, BOARD))).toMatchSnapshot('with worktrees');
  });

  it('teamDescription, dynamic', () => {
    const variants: [string, Partial<TeamRun['options']>][] = [
      ['team tuning, allow list', { dynamic: { max: 5, allow: ['developer', 'reviewer'] } }],
      ['dynamic tuning only', { model: undefined, effort: undefined, dynamic: { max: 3, model: 'sonnet', effort: 'low' } }],
      ['model only', { model: 'sonnet', effort: undefined, dynamic: { max: 4 } }],
      ['effort only', { model: undefined, effort: 'medium', dynamic: { max: 4 } }],
      ['no tuning', { model: undefined, effort: undefined, dynamic: { max: 6 } }],
    ];
    for (const [name, options] of variants) expect(posix(teamDescription(makeRun(lang, options), catalog, BOARD))).toMatchSnapshot(name);
  });

  it('teamDescription with a ResumeNote', () => {
    const notes: [string, ResumeNote][] = [
      ['nobody', { at: AT, restarted: [], fresh: [] }],
      ['restarted', { at: AT, restarted: ['reviewer', 'debugger'], fresh: [] }],
      ['fresh', { at: AT, restarted: [], fresh: ['developer'] }],
      ['both', { at: AT, restarted: ['reviewer'], fresh: ['developer'] }],
    ];
    for (const [name, note] of notes) expect(posix(teamDescription(makeRun(lang), catalog, BOARD, note))).toMatchSnapshot(`static, resume ${name}`);
    expect(posix(teamDescription(makeRun(lang, { dynamic: { max: 5 } }), catalog, BOARD, notes[3]![1]))).toMatchSnapshot('dynamic, resume both');
  });

  it('memberKickoff', () => {
    const run = makeRun(lang);
    expect(memberKickoff(run, run.members[0]!)).toMatchSnapshot('initial');
    expect(memberKickoff(run, member('late', 'developer', { addedAt: '2026-12-09T03:00:00Z', autocompact: 'off' }))).toMatchSnapshot('late');
  });

  it('memberRevivalNotice', () => {
    const run = makeRun(lang);
    const m = run.members[0]!;
    expect(memberRevivalNotice(run, m, '2026-12-09T01:02:03Z')).toMatchSnapshot('valid date');
    expect(memberRevivalNotice(run, m, 'not a date')).toMatchSnapshot('invalid date');
    expect(memberRevivalNotice(run, m)).toMatchSnapshot('no date');
  });
});
