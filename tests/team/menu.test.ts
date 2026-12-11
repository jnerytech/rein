import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
const developerTeam = { members: [{ name: 'developer', persona: 'developer' }] };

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
    saveTeamFile(projectTeams(), 'broken', { lead: { persona: 'nobody' }, members: [] });
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(asked[0]!.options![0]).toMatchObject({ label: 'Start a saved team', hint: 'none of them can start' });
    expect(asked[0]!.initialValue).toBe('build');
  });

  it('names where each team is saved, and keeps invalid ones disabled with the reason', async () => {
    saveTeamFile(userTeams(), 'mine', developerTeam);
    saveTeamFile(projectTeams(), 'forge', { ...developerTeam, dynamic: { max: 4 } });
    saveTeamFile(projectTeams(), 'broken', { lead: { persona: 'nobody' }, members: [] });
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
    ['Starting members, optional (space to pick, enter to confirm; none = the lead alone)', ['developer']],
    ['Most active members at once (the starting ones included)', 4],
    ['Personas the lead may recruit', 'some'],
    ['Allowed recruits (space to pick, enter to confirm)', ['tester']],
    ['Language', 'en'],
    ['Model for everyone', 'opus'],
    ['Effort for everyone', NONE],
    ['Advanced options', 'skip'],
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
        members: [{ name: 'developer-01', persona: 'developer' }],
        lang: 'en',
        model: 'opus',
        dynamic: { max: 4, allow: ['tester'] },
      },
    });
    expect(notes.at(-1)).toContain('Not saved.');
    // The lead always leads (ADR 0004): no step chooses it, and it is no one's member or recruit.
    expect((result as { def: { lead?: unknown } }).def.lead).toBeUndefined();
    expect(messages().filter((m) => /lead$|coordinator/i.test(m))).toEqual([]);
    for (const a of asked.filter((q) => q.message.includes('space to pick'))) expect(a.options!.map((o) => o.value)).not.toContain('lead');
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
    answers = ['build', 'dynamic', ['architect'], BACK];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages().slice(-2)).toEqual(['Most active members at once (the starting ones included)', 'Starting members, optional (space to pick, enter to confirm; none = the lead alone)']);
    expect(asked.at(-1)!.initialValues).toEqual(['architect']);
  });

  /** A fixed team with per-session model and effort, up to the review. */
  const fixedWalk: unknown[] = [
    'build', 'fixed', ['developer'], 'en', NONE, NONE, 'open',
    'lead', 'opus', NONE, NONE,
    'developer-01', 'sonnet', 'high', NONE,
    'done', 'idea', 'none',
  ];

  it('the review lists what can change', async () => {
    answers = [...fixedWalk, 'cancel'];
    await runTeamMenu(catalog, cwd);
    expect(labels(asked.at(-1)!)).toEqual([
      'Launch',
      'Change kind (fixed or dynamic)',
      'Change members',
      'Change language',
      'Change model and effort for everyone',
      'Change advanced options',
      'Change name or saving',
      'Cancel',
      '← Back',
    ]);
  });

  it('changing the members asks only for them, and keeps the rest', async () => {
    answers = [...fixedWalk, 'members', ['developer', 'tester'], 'launch'];

    const result = await runTeamMenu(catalog, cwd);

    expect(messages().slice(-3)).toEqual(['Launch?', 'Members (space to pick, enter to confirm)', 'Launch?']);
    // The members step starts on the members chosen before.
    expect(asked.at(-2)!.initialValues).toEqual(['developer']);
    expect(result).toEqual({
      kind: 'start',
      name: 'idea',
      confirmed: true,
      def: {
        lead: { model: 'opus' },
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

  it("changing everyone's model and effort asks those again, and keeps what each session has", async () => {
    answers = [...fixedWalk, 'tuning', 'haiku', 'max', 'launch'];
    const result = await runTeamMenu(catalog, cwd);
    expect(result).toEqual({
      kind: 'start',
      name: 'idea',
      confirmed: true,
      def: {
        lead: { model: 'opus' },
        members: [{ name: 'developer-01', persona: 'developer', model: 'sonnet', effort: 'high' }],
        lang: 'en',
        model: 'haiku',
        effort: 'max',
      },
    });
  });

  it('starting members above the limit ask for the limit again', async () => {
    const walk = dynamicWalk.map(([, answer]) => answer).slice(0, -1);
    walk[3] = 2; // limit 2, one starting member
    answers = [...walk, 'members', ['developer', 'tester', 'reviewer'], 4, 'cancel'];
    const result = await runTeamMenu(catalog, cwd);
    expect(messages().slice(-3)).toEqual(['Starting members, optional (space to pick, enter to confirm; none = the lead alone)', 'Most active members at once (the starting ones included)', 'Launch?']);
    expect(result).toMatchObject({ def: { dynamic: { max: 4 } } });
  });

  it('saves the team where chosen when the review is left', async () => {
    answers = [...fixedWalk.slice(0, -1), 'user', 'launch'];
    expect(notes.some((n) => n.includes('Saved'))).toBe(false);
    await runTeamMenu(catalog, cwd);
    expect(existsSync(join(userTeams(), 'idea.json'))).toBe(true);
    expect(notes.find((n) => n.startsWith('name'))).toContain(
      'Will be saved as "idea" for you, ~/.config/rein/teams, on Launch or Cancel (Esc saves nothing).',
    );
  });

  it('changes a fixed team into a dynamic one, and back', async () => {
    answers = [...fixedWalk, 'kind', 'dynamic', ['developer'], 6, 'some', ['tester'], 'cancel'];
    let result = await runTeamMenu(catalog, cwd);
    expect(messages().slice(-7)).toEqual([
      'Launch?',
      'Build a new team',
      'Starting members, optional (space to pick, enter to confirm; none = the lead alone)',
      'Most active members at once (the starting ones included)',
      'Personas the lead may recruit',
      'Allowed recruits (space to pick, enter to confirm)',
      'Launch?',
    ]);
    expect(result).toMatchObject({ def: { members: [{ name: 'developer-01', model: 'sonnet' }], dynamic: { max: 6, allow: ['tester'] } } });
    expect(notes.at(-1)).toContain('Dynamic: the lead recruits');

    asked.length = 0;
    const dynamicAnswers = ['build', 'dynamic', [], 4, 'all', 'en', NONE, NONE, 'skip', 'idea', 'none'];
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

describe('team menu: advanced options', () => {
  /** A dynamic team with one member, up to the advanced options. */
  const upTo = ['build', 'dynamic', ['developer'], 4, 'all', 'en', NONE, NONE];
  const built = (result: unknown) => (result as { def: Record<string, unknown> }).def;

  beforeEach(() => {
    delete process.env.REIN_AUTOCOMPACT;
  });

  it('are closed by default, and a team that skips them chooses no window', async () => {
    answers = [...upTo, 'skip', 'dynamic', 'none', 'cancel'];
    const result = await runTeamMenu(catalog, cwd);
    expect(asked.find((a) => a.message === 'Advanced options')!.initialValue).toBe('skip');
    expect(messages()).not.toContain('Set which?');
    expect(JSON.stringify(built(result))).not.toContain('autocompact');
    // The review shows the window of each session and of recruits.
    expect(notes.at(-1)!.match(/ 256k$/gm)).toHaveLength(2);
    expect(notes.at(-1)).toMatch(/Recruits: any persona \(.*compaction: 256k\)\./);
  });

  it('set the window for everyone, for each session and for recruits, and the team file keeps them', async () => {
    answers = [
      ...upTo, 'open',
      'everyone', '500k',
      'lead', NONE, NONE, '1M',
      'developer-01', NONE, NONE, 'off',
      'recruits', 'haiku', 'low', '\u0000other', '300k',
      'done', 'dynamic', 'user', 'launch',
    ];
    const result = await runTeamMenu(catalog, cwd);
    const def = {
      autocompact: '500k',
      lead: { autocompact: '1M' },
      members: [{ name: 'developer-01', persona: 'developer', autocompact: 'off' }],
      dynamic: { max: 4, autocompact: '300k', model: 'haiku', effort: 'low' },
      lang: 'en',
    };
    expect(built(result)).toEqual(def);
    expect(JSON.parse(readFileSync(join(userTeams(), 'dynamic.json'), 'utf8'))).toEqual(def);
    const review = notes.find((n) => n.startsWith('name'))!;
    expect(review).toMatch(/^name +persona +model·effort +compaction$/m);
    expect(review).toMatch(/^lead .* 1M$/m);
    expect(review).toMatch(/^developer-01 .* claude's$/m);
    expect(review).toContain('Sessions: ');
    expect(review).toMatch(/Recruits: any persona \(haiku · low · compaction: 300k\)\./);
    // Inherited values say what they are.
    const ofLead = asked.find((a) => a.message === 'Auto-compact window for the lead')!;
    expect(ofLead.options![0]!.label).toBe('same as everyone (500k)');
    expect(labels(asked.find((a) => a.message === 'Auto-compact window for everyone')!)[0]).toBe('default (256k)');
  });

  it('show REIN_AUTOCOMPACT as the default, and refuse a bad one before asking anything', async () => {
    process.env.REIN_AUTOCOMPACT = '400k';
    answers = [...upTo, 'open', 'everyone'];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(labels(asked.at(-1)!)[0]).toBe('default (400k)');

    process.env.REIN_AUTOCOMPACT = 'big';
    asked.length = 0;
    answers = ['build'];
    await expect(runTeamMenu(catalog, cwd)).rejects.toThrow('Invalid auto-compact window "big" in REIN_AUTOCOMPACT.');
    expect(messages()).toEqual(['Team']);
  });

  it('refuse a typed size that is not a window, naming the formats', async () => {
    answers = [...upTo, 'open', 'everyone', '\u0000other'];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    const typed = asked.at(-1) as Asked & { validate: (value: string) => string | undefined };
    expect(typed.validate('50k')).toContain('Use tokens from 100k (e.g. 200000, 500k, 1M), auto, or off');
    expect(typed.validate('300k')).toBeUndefined();
  });

  it('"← Back" leaves a session as it was, and leaving the list asks whether to open it', async () => {
    answers = [...upTo, 'open', 'lead', 'opus', BACK, BACK, BACK, 'done', BACK, 'skip', 'dynamic', 'none', 'cancel'];
    const result = await runTeamMenu(catalog, cwd);
    // Effort, back to the model, back out of the lead.
    expect(messages().slice(upTo.length, upTo.length + 7)).toEqual([
      'Advanced options', 'Set which?', 'Model for the lead', 'Effort for the lead', 'Model for the lead', 'Set which?', 'Advanced options',
    ]);
    expect(built(result).lead).toBeUndefined();
  });

  it('are offered again at the review, and going back out leaves the team as it was', async () => {
    answers = [...upTo, 'skip', 'dynamic', 'none', 'advanced', 'everyone', '500k', BACK, 'advanced', 'developer-01', NONE, NONE, '1M', 'done', 'launch'];
    const result = await runTeamMenu(catalog, cwd);
    expect(built(result).autocompact).toBeUndefined();
    expect(built(result).members).toEqual([{ name: 'developer-01', persona: 'developer', autocompact: '1M' }]);
  });

  it('write every window in its short form', async () => {
    process.env.REIN_AUTOCOMPACT = '1500000';
    saveTeamFile(userTeams(), 'sizes', {
      lead: { autocompact: '200000' },
      members: [
        { name: 'developer-01', persona: 'developer', autocompact: '1000000' },
        { name: 'tester-01', persona: 'tester', autocompact: 'auto' },
        { name: 'reviewer-01', persona: 'reviewer' },
      ],
    });
    answers = ['saved', 'sizes', 'cancel'];
    await runTeamMenu(catalog, cwd);
    const rows = notes.at(-1)!.split('\n').slice(1, 5);
    expect(rows.map((row) => row.split(' ').at(-1))).toEqual(['200k', '1M', 'auto', '1.5M']);
  });

  it('keep the table within an 80-column terminal, with the longest persona name', async () => {
    saveTeamFile(userTeams(), 'wide', { members: [{ name: 'persona-creator-01', persona: 'persona-creator', autocompact: 'off' }] });
    answers = ['saved', 'wide', 'cancel'];
    await runTeamMenu(catalog, cwd);
    const table = notes.at(-1)!.split('\n\n')[0]!.split('\n');
    // The note's box takes 6 columns.
    expect(Math.max(...table.map((row) => row.length))).toBeLessThanOrEqual(74);
  });
});
