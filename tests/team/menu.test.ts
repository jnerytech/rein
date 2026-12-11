import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Asked {
  message: string;
  options?: { value: unknown; label?: string; hint?: string; disabled?: boolean }[];
  initialValue?: unknown;
  initialValues?: unknown[];
}

const asked: Asked[] = [];
const notes: string[] = [];
let answers: unknown[] = [];
const CANCEL = Symbol('cancel');

vi.mock('@clack/prompts', () => {
  const answer = (prompt: Asked) => {
    asked.push(prompt);
    return Promise.resolve(answers.length ? answers.shift() : CANCEL);
  };
  return {
    intro: () => {},
    outro: () => {},
    note: (text: string) => notes.push(text),
    isCancel: (value: unknown) => value === CANCEL,
    select: answer,
    multiselect: answer,
    text: answer,
    confirm: answer,
    spinner: () => ({ start: () => {}, stop: () => {}, message: () => {} }),
  };
});
// No claude process in tests: one fixed idea for the team name.
vi.mock('../../src/team/names.js', () => ({ suggestNamesWithClaude: () => Promise.resolve(['idea']) }));

const { MenuCancelled, NONE } = await import('../../src/interactive.js');
const { BACK, runTeamMenu } = await import('../../src/team/menu.js');
const { loadPersonas } = await import('../../src/personas.js');
const { teamFromPersonas } = await import('../../src/team/definition.js');
const { claimNewRun } = await import('../../src/team/run-factory.js');
const { realPorts } = await import('../../src/team/ports.js');

const catalog = loadPersonas(undefined, mkdtempSync(join(tmpdir(), 'rein-personas-')));
let cwd: string;
const savedEnv = { ...process.env };

beforeEach(() => {
  asked.length = 0;
  notes.length = 0;
  answers = [];
  cwd = mkdtempSync(join(tmpdir(), 'rein-cwd-'));
  process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), 'rein-config-'));
  process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), 'rein-claude-'));
  process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), 'rein-state-'));
});

afterEach(() => {
  process.env = { ...savedEnv };
});

const messages = () => asked.map((a) => a.message);
const labels = (a: Asked) => a.options!.map((o) => o.label);

function saveTeamFile(dir: string, name: string, team: object): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(team));
}
const userTeams = () => join(process.env.XDG_CONFIG_HOME!, 'rein', 'teams');
const projectTeams = () => join(cwd, '.rein', 'teams');
const developerTeam = { coordinator: { persona: 'coordinator' }, members: [{ name: 'developer', persona: 'developer' }] };

describe('team menu: the first screen', () => {
  it('with nothing to resume or start, offers only building one', async () => {
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(asked[0]!.message).toBe('Team');
    expect(labels(asked[0]!)).toEqual(['Build a new team']);
  });

  it('offers "← Back" only when the caller asks for it, and answers back', async () => {
    answers = [BACK];
    expect(await runTeamMenu(catalog, cwd, { back: true })).toEqual({ kind: 'back' });
    expect(labels(asked[0]!)).toEqual(['Build a new team', '← Back']);
  });

  it('with a team to resume and saved teams, offers the three groups and starts on resuming', async () => {
    const run = claimNewRun(teamFromPersonas(['developer']), 'team', cwd, {}, realPorts());
    saveTeamFile(userTeams(), 'mine', developerTeam);
    answers = ['resume', BACK, 'resume', run.run];

    const result = await runTeamMenu(catalog, cwd);

    expect(labels(asked[0]!)).toEqual(['Resume a team', 'Start a saved team', 'Build a new team']);
    expect(asked[0]!.options![0]!.hint).toBe('1 in this folder can be resumed');
    expect(asked[0]!.initialValue).toBe('resume');
    // The run list, "← Back" to the first screen, and the run list again.
    expect(messages()).toEqual(['Team', 'Resume a team', 'Team', 'Resume a team']);
    expect(labels(asked[1]!)).toEqual([run.run, '← Back']);
    expect(result).toMatchObject({ kind: 'resume', run: { run: run.run } });
  });

  it('starts on the saved teams when there is nothing to resume', async () => {
    saveTeamFile(userTeams(), 'mine', developerTeam);
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(labels(asked[0]!)).toEqual(['Start a saved team', 'Build a new team']);
    expect(asked[0]!.initialValue).toBe('saved');
  });
});

describe('team menu: saved teams', () => {
  it('keeps the group when none can start, so the reasons stay in reach', async () => {
    saveTeamFile(projectTeams(), 'broken', { coordinator: { persona: 'nobody' }, members: [] });
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(asked[0]!.options![0]).toMatchObject({ label: 'Start a saved team', hint: 'none of them can start' });
    expect(asked[0]!.initialValue).toBe('build');
  });

  it('names where each team is saved, and keeps invalid ones disabled with the reason', async () => {
    saveTeamFile(userTeams(), 'mine', developerTeam);
    saveTeamFile(projectTeams(), 'forge', { ...developerTeam, dynamic: { max: 4 } });
    saveTeamFile(projectTeams(), 'broken', { coordinator: { persona: 'nobody' }, members: [] });
    answers = ['saved', 'forge', BACK, 'forge', 'cancel'];

    const result = await runTeamMenu(catalog, cwd);

    const list = asked[1]!;
    expect(list.message).toBe('Start a saved team');
    expect(labels(list)).toEqual(['broken · project', 'forge · project', 'mine · yours', '← Back']);
    expect(list.options![0]).toMatchObject({ disabled: true });
    expect(list.options![0]!.hint).toMatch(/^\.rein\/teams · invalid: /);
    expect(list.options![1]!.hint).toBe('.rein/teams · dynamic · developer');
    expect(list.options![2]!.hint).toBe('~/.config/rein/teams · developer');
    expect(list.initialValue).toBe('forge');
    // "← Back" at the review goes back to the list.
    expect(messages()).toEqual(['Team', 'Start a saved team', 'Launch?', 'Start a saved team', 'Launch?']);
    expect(result).toMatchObject({ kind: 'start', name: 'forge', confirmed: false, projectFile: join(projectTeams(), 'forge.json') });
  });
});

describe('team menu: building a team', () => {
  /** A dynamic team through every step, each answer with the question it answers. */
  const dynamicWalk: [string, unknown][] = [
    ['Team', 'build'],
    ['Build a new team', 'dynamic'],
    ['Coordinator', 'coordinator'],
    ['Starting members, optional (space to pick, enter to confirm; none = the coordinator alone)', ['developer']],
    ['Most active members at once (the starting ones included)', 4],
    ['Personas the coordinator may recruit', 'some'],
    ['Allowed recruits (space to pick, enter to confirm)', ['tester']],
    ['Language', 'en'],
    ['Model and effort', 'same'],
    ['Model for everyone', 'opus'],
    ['Effort for everyone', NONE],
    ['Model for recruits', NONE],
    ['Effort for recruits', 'low'],
    ['Team name (used in session names)', 'dynamic'],
    ['Save the team "dynamic"?', 'none'],
    ['Launch?', 'cancel'],
  ];

  it('walks every step to the review', async () => {
    answers = dynamicWalk.map(([, answer]) => answer);
    const result = await runTeamMenu(catalog, cwd);
    expect(messages()).toEqual(dynamicWalk.map(([message]) => message));
    expect(result).toMatchObject({
      kind: 'start',
      name: 'dynamic',
      confirmed: false,
      def: {
        coordinator: { persona: 'coordinator' },
        members: [{ name: 'developer-01', persona: 'developer' }],
        lang: 'en',
        model: 'opus',
        dynamic: { max: 4, allow: ['tester'], effort: 'low' },
      },
    });
    expect(notes.at(-1)).toContain('Not saved.');
  });

  it('"← Back" at each step asks the one before again', async () => {
    for (let k = 1; k < dynamicWalk.length; k++) {
      const [message] = dynamicWalk[k]!;
      if (message.includes('space to pick')) continue; // multiselects have no "← Back"
      asked.length = 0;
      answers = [...dynamicWalk.slice(0, k).map(([, answer]) => answer), BACK];
      await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
      expect(asked[k]!.message, message).toBe(message);
      expect(labels(asked[k]!).at(-1), message).toBe('← Back');
      expect(asked[k + 1]!.message, message).toBe(dynamicWalk[k - 1]![0]);
    }
  });

  it('"← Back" keeps what was answered: the step asked again starts on the earlier answer', async () => {
    answers = ['build', 'dynamic', 'architect', [], BACK];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages().slice(-2)).toEqual(['Most active members at once (the starting ones included)', 'Starting members, optional (space to pick, enter to confirm; none = the coordinator alone)']);
    expect(asked.at(-1)!.initialValues).toEqual([]);
    expect(asked.find((a) => a.message === 'Starting members, optional (space to pick, enter to confirm; none = the coordinator alone)')!.options!.map((o) => o.value)).not.toContain('architect');
  });

  /** A fixed team with per-session model and effort, up to the review. */
  const fixedWalk: unknown[] = [
    'build', 'fixed', 'coordinator', ['developer'], 'en', 'each',
    'opus', NONE, // coordinator
    'sonnet', 'high', // developer-01
    'idea', 'none',
  ];

  it('the review lists what can change', async () => {
    answers = [...fixedWalk, 'cancel'];
    await runTeamMenu(catalog, cwd);
    expect(labels(asked.at(-1)!)).toEqual([
      'Launch',
      'Change kind (fixed or dynamic)',
      'Change coordinator and members',
      'Change language',
      'Change model and effort',
      'Change name or saving',
      'Cancel',
      '← Back',
    ]);
  });

  it('changing the members asks only for them, and keeps the rest', async () => {
    answers = [...fixedWalk, 'members', 'coordinator', ['developer', 'tester'], 'launch'];

    const result = await runTeamMenu(catalog, cwd);

    expect(messages().slice(-4)).toEqual(['Launch?', 'Coordinator', 'Members (space to pick, enter to confirm)', 'Launch?']);
    // The members step starts on the members chosen before.
    expect(asked.at(-2)!.initialValues).toEqual(['developer']);
    expect(result).toEqual({
      kind: 'start',
      name: 'idea',
      confirmed: true,
      def: {
        coordinator: { persona: 'coordinator', model: 'opus' },
        members: [
          { name: 'developer-01', persona: 'developer', model: 'sonnet', effort: 'high' },
          { name: 'tester-01', persona: 'tester' },
        ],
        lang: 'en',
      },
    });
    expect(notes.at(-1)).toMatch(/tester-01 +tester/);
  });

  it('going back out of a change leaves the team as it was', async () => {
    answers = [...fixedWalk, 'name', '\u0000other', 'renamed', BACK, BACK, 'launch'];
    const result = await runTeamMenu(catalog, cwd);
    // Name, typed name, saving; back to the name, back to the review.
    expect(messages().slice(-6)).toEqual(['Launch?', 'Team name (used in session names)', 'Team name', 'Save the team "renamed"?', 'Team name (used in session names)', 'Launch?']);
    expect(result).toMatchObject({ kind: 'start', name: 'idea', confirmed: true });
  });

  it('changing the model and effort asks those again, and keeps the members', async () => {
    answers = [...fixedWalk, 'tuning', 'same', 'haiku', 'max', 'launch'];
    const result = await runTeamMenu(catalog, cwd);
    expect(result).toEqual({
      kind: 'start',
      name: 'idea',
      confirmed: true,
      def: { coordinator: { persona: 'coordinator' }, members: [{ name: 'developer-01', persona: 'developer' }], lang: 'en', model: 'haiku', effort: 'max' },
    });
  });

  it('starting members above the limit ask for the limit again', async () => {
    const walk = dynamicWalk.map(([, answer]) => answer).slice(0, -1);
    walk[4] = 2; // limit 2, one starting member
    answers = [...walk, 'members', 'coordinator', ['developer', 'tester', 'reviewer'], 4, 'cancel'];
    const result = await runTeamMenu(catalog, cwd);
    expect(messages().slice(-3)).toEqual(['Starting members, optional (space to pick, enter to confirm; none = the coordinator alone)', 'Most active members at once (the starting ones included)', 'Launch?']);
    expect(result).toMatchObject({ def: { dynamic: { max: 4 } } });
  });

  it('saves the team where chosen when the review is left', async () => {
    answers = [...fixedWalk.slice(0, -1), 'user', 'launch'];
    expect(notes.some((n) => n.includes('Saved'))).toBe(false);
    await runTeamMenu(catalog, cwd);
    expect(existsSync(join(userTeams(), 'idea.json'))).toBe(true);
    expect(notes.find((n) => n.startsWith('coordinator'))).toContain(
      'Will be saved as "idea" for you, ~/.config/rein/teams, on Launch or Cancel (Esc saves nothing).',
    );
  });

  it('a new coordinator that was the only allowed recruit asks for the recruits again', async () => {
    answers = [
      'build', 'dynamic', 'coordinator', [], 4, 'some', ['developer'], 'en', 'same', NONE, NONE, NONE, NONE, 'idea', 'none',
      'members', 'developer', [], ['tester'], 'launch',
    ];
    const result = await runTeamMenu(catalog, cwd);
    expect(messages().slice(-3)).toEqual(['Starting members, optional (space to pick, enter to confirm; none = the coordinator alone)', 'Allowed recruits (space to pick, enter to confirm)', 'Launch?']);
    expect(result).toMatchObject({ confirmed: true, def: { coordinator: { persona: 'developer' }, dynamic: { allow: ['tester'] } } });
  });

  it('changes a fixed team into a dynamic one, and back', async () => {
    answers = [...fixedWalk, 'kind', 'dynamic', ['developer'], 6, 'some', ['tester'], 'cancel'];
    let result = await runTeamMenu(catalog, cwd);
    expect(messages().slice(-7)).toEqual([
      'Launch?',
      'Build a new team',
      'Starting members, optional (space to pick, enter to confirm; none = the coordinator alone)',
      'Most active members at once (the starting ones included)',
      'Personas the coordinator may recruit',
      'Allowed recruits (space to pick, enter to confirm)',
      'Launch?',
    ]);
    expect(result).toMatchObject({ def: { members: [{ name: 'developer-01', model: 'sonnet' }], dynamic: { max: 6, allow: ['tester'] } } });
    expect(notes.at(-1)).toContain('Dynamic: the coordinator recruits');

    asked.length = 0;
    const dynamicAnswers = ['build', 'dynamic', 'coordinator', [], 4, 'all', 'en', 'same', NONE, NONE, NONE, NONE, 'idea', 'none'];
    answers = [...dynamicAnswers, 'kind', 'fixed', ['reviewer'], 'cancel'];
    result = await runTeamMenu(catalog, cwd);
    expect(messages().slice(-4)).toEqual(['Launch?', 'Build a new team', 'Members (space to pick, enter to confirm)', 'Launch?']);
    expect(result).toMatchObject({ def: { members: [{ name: 'reviewer-01', persona: 'reviewer' }] } });
    expect((result as { def: { dynamic?: unknown } }).def.dynamic).toBeUndefined();
    expect(notes.at(-1)).toContain('Language: English.');
  });

  it('Esc at the review cancels everything and saves nothing', async () => {
    answers = [...fixedWalk.slice(0, -1), 'user', CANCEL];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(existsSync(join(userTeams(), 'idea.json'))).toBe(false);
  });
});
