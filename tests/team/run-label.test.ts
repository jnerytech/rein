import { describe, expect, it } from 'vitest';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { runLabels, runProfiles, shortRunName } from '../../src/team/commands.js';
import { runDir, sessionNameFor, tmuxNameFor, type TeamRun } from '../../src/team/registry.js';

/** A run in a folder named `agent-runtime`, whose lead and members use the profiles given (undefined: none). */
function makeRun(lead: string | undefined, members: Array<string | undefined>): TeamRun {
  const id = 'agent-runtime-docgen-01';
  return {
    run: id,
    team: 'docgen',
    cwd: '/repos/agent-runtime',
    startedAt: '2026-12-09T00:00:00Z',
    lead: { persona: 'lead', autocompact: 'off', session: sessionNameFor(id, 'lead'), ...(lead ? { gateway: lead } : {}) },
    members: members.map((gateway, i) => ({
      name: `tester-0${i + 1}`,
      persona: 'tester',
      session: sessionNameFor(id, `tester-0${i + 1}`),
      host: { kind: 'tmux', id: tmuxNameFor(id, `tester-0${i + 1}`) },
      addedAt: '2026-12-09T00:00:00Z', autocompact: 'off',
      ...(gateway ? { gateway } : {}),
    })),
    options: { lang: 'en', permission: 'yolo', workDir: runDir(id) },
    stoppedAt: null,
  };
}

describe('the name of a run in a list', () => {
  it('drops the folder: the team and its number', () => {
    expect(shortRunName(makeRun(undefined, []))).toBe('docgen-01');
  });

  it('keeps the whole id when it does not start with the folder', () => {
    const run = makeRun(undefined, []);
    run.cwd = '/repos/elsewhere';
    expect(shortRunName(run)).toBe('agent-runtime-docgen-01');
  });

  it('adds the profile the team uses, and nothing for a team with none', () => {
    expect(runLabels([makeRun('anima', ['anima'])])[0]).toBe('docgen-01 · profile anima');
    expect(runLabels([makeRun(undefined, [undefined])])[0]).toBe('docgen-01');
  });

  it('shortens several profiles to two names and a count', () => {
    expect(runProfiles(makeRun('a', ['b']))).toBe('profiles a, b');
    expect(runProfiles(makeRun('a', ['b', 'c', 'd']))).toBe('profiles a, b +2');
  });

  it('keeps the whole id of two runs whose short names are the same (a folder and its subfolder)', () => {
    const root = makeRun('a', []);
    const sub = makeRun('a', []);
    sub.run = 'pkg-docgen-01';
    sub.cwd = '/repos/agent-runtime/pkg';
    expect(runLabels([root, sub])).toEqual(['agent-runtime-docgen-01 · profile a', 'pkg-docgen-01 · profile a']);
  });

  it('speaks pt-BR, and shows no address, user, password or path', () => {
    expect(runLabels([makeRun('anima', [])], MENU_TEXTS['pt-BR'])[0]).toBe('docgen-01 · perfil anima');
    const odd = makeRun('https://user:pw@host/x?k=1', []);
    expect(runProfiles(odd)).not.toMatch(/[/@?=]/);
  });
});
