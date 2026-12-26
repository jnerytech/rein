import { describe, expect, it, vi } from 'vitest';
import { fullRunName, printList, resolveActiveRun, resolveResumable } from '../../src/team/commands.js';
import { runDir, writeRun } from '../../src/team/registry.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { resolveRunName } from '../../src/team/run-name.js';
import { sessionNameFor, tmuxNameFor, type TeamRun } from '../../src/team/registry.js';

const texts = MENU_TEXTS.en.runName;

function run(id: string, team: string, cwd: string): TeamRun {
  return {
    run: id,
    team,
    cwd,
    startedAt: '2026-01-01T00:00:00Z',
    lead: { persona: 'lead', autocompact: 'off', session: sessionNameFor(id, 'lead') },
    members: [{ name: 'tester', persona: 'tester', session: sessionNameFor(id, 'tester'), host: { kind: 'tmux', id: tmuxNameFor(id, 'tester') }, addedAt: '2026-01-01T00:00:00Z', autocompact: 'off' }],
    options: { lang: 'en', permission: 'yolo', workDir: runDir(id) },
    stoppedAt: null,
  };
}

const HERE = '/repos/agent-runtime';
const runs = [
  run('agent-runtime-coe-gen-ia-01', 'coe-gen-ia', HERE),
  run('agent-runtime-review-01', 'review', HERE),
  run('agent-runtime-review-02', 'review', HERE),
  run('other-docs-01', 'docs', '/repos/other'),
];
const resolve = (name: string, all = runs, isSaved?: (team: string) => boolean) =>
  resolveRunName(name, all, HERE, 'rein team stop', texts, isSaved);

describe('resolveRunName', () => {
  it('takes the exact name of a run, first', () => {
    expect(resolve('agent-runtime-review-02')).toBe('agent-runtime-review-02');
    // A run named like another's team still wins by its own name.
    const all = [...runs, run('docs', 'x', HERE), run('x-docs-01', 'docs', HERE)];
    expect(resolve('docs', all)).toBe('docs');
  });

  it("takes the team's name when this folder has one run of it", () => {
    expect(resolve('coe-gen-ia')).toBe('agent-runtime-coe-gen-ia-01');
  });

  it("takes the team's name with the run's number", () => {
    expect(resolve('coe-gen-ia-01')).toBe('agent-runtime-coe-gen-ia-01');
    expect(resolve('review-02')).toBe('agent-runtime-review-02');
  });

  it('refuses a team of two runs, with the command of each', () => {
    expect(() => resolve('review')).toThrow(
      [
        '"review" is the team of several runs in this project; name the one you mean:',
        '  rein team stop --run agent-runtime-review-01  (/repos/agent-runtime)',
        '  rein team stop --run agent-runtime-review-02  (/repos/agent-runtime)',
      ].join('\n'),
    );
  });

  it("never takes a run of another folder by its team's name", () => {
    expect(() => resolve('docs')).toThrow(/team of runs in other folders[^]*rein team stop --run other-docs-01 {2}\(\/repos\/other\)/);
    expect(() => resolve('docs-01')).toThrow(/other folders/);
  });

  it('keeps the name when nothing looks like it, for the caller to say what it says today', () => {
    expect(resolve('nothing')).toBe('nothing');
  });

  it('says what it may have meant when a run name contains it', () => {
    expect(() => resolve('coe-gen')).toThrow('No team run "coe-gen". See rein team list.\nDid you mean agent-runtime-coe-gen-ia-01?');
  });

  it('says a saved team of that name is not running, and how to start it', () => {
    expect(() => resolve('planner', runs, (team) => team === 'planner')).toThrow(
      'No team run "planner". See rein team list.\n"planner" is a saved team, not a running one: start it with rein team planner.',
    );
  });

  it('says it in Portuguese too', () => {
    const pt = MENU_TEXTS['pt-BR'].runName;
    expect(() => resolveRunName('review', runs, HERE, 'rein team stop', pt)).toThrow(/é a equipe de várias runs neste projeto/);
  });
});

const stored = (): void => {
  vi.stubEnv('XDG_STATE_HOME', tmpDir('rein-run-name-'));
  for (const r of runs) writeRun(r);
};

describe('the commands that take a run', () => {

  it('--run and the team of the session take the short name', () => {
    stored();
    expect(resolveActiveRun('coe-gen-ia', false, HERE).run).toBe('agent-runtime-coe-gen-ia-01');
    expect(resolveActiveRun('review-02', false, HERE).run).toBe('agent-runtime-review-02');
    expect(() => resolveActiveRun('review', false, HERE)).toThrow(/rein team status --run agent-runtime-review-01/);
  });

  it('resume takes it, also a stopped run, and refuses a name that is not here', () => {
    stored();
    expect(resolveResumable('coe-gen-ia', undefined, HERE).run).toBe('agent-runtime-coe-gen-ia-01');
    expect(() => resolveResumable('docs', undefined, HERE)).toThrow(/other folders/);
  });

  it('resume leaves the run a stop ended for the one that is only down, and finds it when alone', () => {
    vi.stubEnv('XDG_STATE_HOME', tmpDir('rein-run-name-'));
    writeRun({ ...runs[1]!, stoppedAt: '2026-01-02T00:00:00Z' });
    writeRun(runs[2]!);
    expect(resolveResumable('review', undefined, HERE).run).toBe('agent-runtime-review-02');
    expect(resolveResumable('review-01', undefined, HERE).run).toBe('agent-runtime-review-01');
    vi.stubEnv('XDG_STATE_HOME', tmpDir('rein-run-name-'));
    writeRun({ ...runs[1]!, stoppedAt: '2026-01-02T00:00:00Z' });
    expect(resolveResumable('review', undefined, HERE).run).toBe('agent-runtime-review-01');
  });

  it('with no name, the rule of the session stays: the team that runs in this folder', () => {
    stored();
    expect(fullRunName(undefined, HERE, { command: 'x' })).toBeUndefined();
    expect(resolveResumable(undefined, 'agent-runtime-review-02', '/anywhere').run).toBe('agent-runtime-review-02');
  });

  it('list shows the team beside each run', () => {
    stored();
    const ports = fakePorts(new Date('2026-12-10T12:00:00Z'));
    printList(new Set(), HERE, ports);
    // Running or resumable, each run says its team.
    const lines = ports.info.filter((line) => line.includes('agent-runtime-coe-gen-ia-01'));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toContain('(team: coe-gen-ia)');
  });
});

describe('a team started twice', () => {
  const stopped = (id: string): TeamRun => ({ ...run(id, 'review', HERE), stoppedAt: '2026-01-02T00:00:00Z' });
  const both = [stopped('agent-runtime-review-01'), run('agent-runtime-review-02', 'review', HERE)];
  const live = (r: TeamRun): boolean => !r.stoppedAt;

  it('takes the run the command can act on, not the stopped one beside it', () => {
    expect(resolveRunName('review', both, HERE, 'rein team stop', texts, undefined, live)).toBe('agent-runtime-review-02');
    expect(resolveRunName('review-02', both, HERE, 'rein team stop', texts, undefined, live)).toBe('agent-runtime-review-02');
  });

  it('still finds the stopped run when nothing else fits, and by its number', () => {
    expect(resolveRunName('review-01', both, HERE, 'rein team stop', texts, undefined, live)).toBe('agent-runtime-review-01');
    expect(resolveRunName('review', [both[0]!], HERE, 'rein team stop', texts, undefined, live)).toBe('agent-runtime-review-01');
  });

  it('refuses two runs that both fit, live or stopped', () => {
    const two = [run('agent-runtime-review-01', 'review', HERE), run('agent-runtime-review-02', 'review', HERE)];
    expect(() => resolveRunName('review', two, HERE, 'rein team stop', texts, undefined, live)).toThrow(/several runs in this project/);
    const down = [stopped('agent-runtime-review-01'), stopped('agent-runtime-review-02')];
    expect(() => resolveRunName('review', down, HERE, 'rein team resume', texts, undefined, live)).toThrow(/several runs in this project/);
  });

  it('takes an empty name as no name', () => {
    expect(resolveRunName('', both, HERE, 'rein team stop', texts)).toBe('');
  });
});
