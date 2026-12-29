import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sh } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

interface Asked {
  message: string;
  options?: { value: unknown; label?: string; hint?: string; disabled?: boolean }[];
  initialValue?: unknown;
  initialValues?: unknown[];
  /** The key hints a list would show under it. */
  hints?: string[];
}

const asked: Asked[] = [];
const notes: string[] = [];
/** A note as one line: long sentences are folded to its width. */
const unfold = (text?: string) => text!.replace(/\n/g, ' ');
let answers: unknown[] = [];
/** Ctrl+C on a prompt. */
const CANCEL = Symbol('cancel');
/** Esc on a prompt: clack answers the same cancel, after the key arrives on stdin. */
const ESC = Symbol('esc');
const pressEsc = () =>
  new Promise((resolve) =>
    setImmediate(() => {
      process.stdin.emit('keypress', '\u001b', { name: 'escape' });
      resolve(CANCEL);
    }),
  );

vi.mock('@clack/prompts', () => {
  const SELECT_INSTRUCTIONS: string[] = [];
  const answer = (prompt: Asked) => {
    asked.push({ ...prompt, hints: [...SELECT_INSTRUCTIONS] });
    const next = answers.length ? answers.shift() : CANCEL;
    return next === ESC ? pressEsc() : Promise.resolve(next);
  };
  return {
    SELECT_INSTRUCTIONS,
    MULTISELECT_INSTRUCTIONS: [],
    intro: () => {},
    outro: () => {},
    note: (text: string) => notes.push(text),
    isCancel: (value: unknown) => value === CANCEL,
    select: answer,
    multiselect: answer,
    text: answer,
    confirm: answer,
    S_BAR: '│',
    S_STEP_CANCEL: '■',
    S_STEP_SUBMIT: '◇',
    unicodeOr: (unicode: string) => unicode,
  };
});
// No claude process in tests: one fixed idea for the team name, unless a test holds it back.
const claude = vi.hoisted(() => ({ ideas: (): Promise<string[]> => Promise.resolve(['idea']) }));
// A sign-in answers for the Claude Code folder, so the menu may ask Claude for names.
vi.mock('../../src/claude-cli.js', async (original) => ({ ...(await original<object>()), claudeSignedIn: () => true }));
vi.mock('../../src/team/names.js', () => ({ suggestNamesWithClaude: () => claude.ideas() }));

const { menuLanguage } = await import('../../src/menu-language.js');
const { NONE } = await import('../../src/options.js');
const { MenuCancelled } = await import('../../src/prompts.js');
const { MENU_TEXTS } = await import('../../src/menu-texts.js');
const { runTeamMenu } = await import('../../src/team/menu.js');
const { carryOutChoice } = await import('../../src/team/index.js');
const { runInteractive } = await import('../../src/interactive.js');
const { leadSessionId } = await import('../../src/team/lead-place.js');
const { TmuxHost } = await import('../../src/team/tmux-host.js');
const { builtinPersonaDir, loadPersonas } = await import('../../src/personas.js');
const { teamFromPersonas, userTeamDir } = await import('../../src/team/definition.js');
const { tildePath } = await import('../../src/file-place.js');
const { home } = await import('../../src/locations.js');
const { claimNewRun } = await import('../fakes/claim-run.js');
const { realPorts } = await import('../../src/team/ports.js');
const { recordLogin } = await import('../../src/team/opencode/consent.js');

// The built-in personas are English only (ADR 0016): the persona language is asked only for a persona that
// has another. A user's file named like a built-in is a complement (ADR 0017), so the test's built-in folder
// is a copy of rein's with a pt-BR `developer`.
const testBuiltin = tmpDir('rein-personas-');
cpSync(builtinPersonaDir(), testBuiltin, { recursive: true });
mkdirSync(join(testBuiltin, 'pt-BR'), { recursive: true });
writeFileSync(join(testBuiltin, 'pt-BR', 'developer.md'), '---\nname: developer\ndescription: Desenvolvedor - muda o código\n---\nVocê é o desenvolvedor.\n');
const catalog = loadPersonas(testBuiltin, '/nonexistent');
let cwd: string;
const savedEnv = { ...process.env };

beforeEach(() => {
  delete process.env.REIN_LANG;
  asked.length = 0;
  notes.length = 0;
  answers = [];
  cwd = tmpDir('rein-cwd-');
  process.env.XDG_CONFIG_HOME = tmpDir('rein-config-');
  process.env.CLAUDE_CONFIG_DIR = tmpDir('rein-claude-');
  // A machine with no claude, such as GitHub's, starts no team and has no name ideas.
  process.env.REIN_CLAUDE_BIN = process.execPath;
  process.env.XDG_STATE_HOME = tmpDir('rein-state-');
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
/** Makes the folder a git repository with a commit: the menu asks where members work only there. */
function inRepo(): void {
  sh(cwd, 'init', '-q', '-b', 'main');
  sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'start');
}

describe('team menu: the first screen', () => {
  it('with nothing to resume or start, offers only building one', async () => {
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(asked[0]!.message).toBe('Team');
    expect(labels(asked[0]!)).toEqual(['Build a new team']);
  });

  it('answers back on Esc when the caller asks for it, with no option for it in the list', async () => {
    answers = [ESC];
    expect(await runTeamMenu(catalog, cwd, { back: true })).toEqual({ kind: 'back' });
    expect(labels(asked[0]!)).toEqual(['Build a new team']);
  });

  it('with a team to resume and saved teams, offers the three groups and starts on resuming', async () => {
    const run = claimNewRun(teamFromPersonas(['developer']), 'team', cwd, {}, realPorts());
    saveTeamFile(userTeams(), 'mine', developerTeam);
    answers = ['resume', ESC, 'resume', run.run, 'resume'];

    const result = await runTeamMenu(catalog, cwd);

    expect(labels(asked[0]!)).toEqual(['Resume a team', 'Start a saved team', 'Build a new team']);
    expect(asked[0]!.options![0]!.hint).toBe('1 in this folder can be resumed');
    expect(asked[0]!.initialValue).toBe('resume');
    // The run list, Esc to the first screen, and the run list again.
    expect(messages()).toEqual(['Team', 'Resume a team', 'Team', 'Resume a team', `Team ${run.run}, cost tier medium`]);
    expect(labels(asked[1]!)).toEqual(['team-01']);
    expect(result).toMatchObject({ kind: 'resume', run: { run: run.run } });
  });

  it('offers a stopped team after those that are down, and Enter alone does not start on it', async () => {
    const stop = (id: string) => realPorts().runs.update(id, (r) => void (r.stoppedAt = new Date().toISOString()));
    const stopped = claimNewRun(teamFromPersonas(['developer']), 'team', cwd, {}, realPorts());
    stop(stopped.run);
    answers = ['resume', stopped.run, 'resume'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ kind: 'resume', run: { run: stopped.run } });
    expect(labels(asked[0]!)).toEqual(['Resume a team', 'Build a new team']);
    expect(asked[0]!.initialValue).toBe('build');
    expect(asked[1]!.options![0]!.hint).toMatch(/^stopped · /);

    asked.length = 0;
    const down = claimNewRun(teamFromPersonas(['developer']), 'team', cwd, {}, realPorts());
    const newest = claimNewRun(teamFromPersonas(['developer']), 'team', cwd, {}, realPorts());
    stop(newest.run);
    answers = ['resume', ESC, CANCEL];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(asked[0]!.initialValue).toBe('resume');
    expect(asked[1]!.options!.map((o) => o.value)).toEqual([down.run, newest.run, stopped.run]);
    expect(asked[1]!.initialValue).toBe(down.run);
  });

  it('offers --continue only for a team held by its quota limit, and goes on without leaving the menu', async () => {
    const run = claimNewRun({ ...teamFromPersonas(['developer']), quota: { limits: { '5h': 80 } } }, 'team', cwd, {}, realPorts());
    answers = ['resume', run.run, 'resume'];
    await runTeamMenu(catalog, cwd);
    expect(labels(asked.at(-1)!)).toEqual(['Resume', 'Resume and update the context first', 'Change cost tier']);

    asked.length = 0;
    realPorts().runs.update(run.run, (r) => {
      r.quotaState = { level: 'checkpointed', windows: {}, since: 1 };
    });
    answers = ['resume', run.run, 'continue', 'resume'];
    await runTeamMenu(catalog, cwd);
    expect(labels(asked.at(-2)!)).toEqual(['Resume', 'Resume and update the context first', 'Change cost tier', 'Go on after the quota stop (rein team quota --continue)']);
    expect(realPorts().runs.read(run.run).quotaState).toMatchObject({ level: 'checkpointed' });
    expect(realPorts().runs.read(run.run).quotaState?.wakeAt).toBeTypeOf('number');
  });

  it('returns the context flag when the user picks to update the context first', async () => {
    const run = claimNewRun(teamFromPersonas(['developer']), 'team', cwd, {}, realPorts());
    answers = ['resume', run.run, 'context'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ kind: 'resume', run: { run: run.run }, context: true });
  });

  it('carries the context choice out before the resume, for both menus: with no terminal it refuses and resumes nothing', async () => {
    const run = claimNewRun(teamFromPersonas(['developer']), 'team', cwd, {}, realPorts());
    await expect(carryOutChoice({ kind: 'resume', run, context: true }, catalog, 'en')).rejects.toThrow('needs a terminal');
  });

  it("resumes as it is, or with another tier that goes to the result and is written nowhere, and Esc goes back to the list", async () => {
    const run = claimNewRun(teamFromPersonas(['developer']), 'team', cwd, {}, realPorts());
    const before = JSON.stringify(realPorts().runs.read(run.run));

    answers = ['resume', run.run, 'resume'];
    const plain = await runTeamMenu(catalog, cwd);
    expect(plain).toMatchObject({ kind: 'resume', run: { run: run.run } });
    expect(plain).not.toHaveProperty('tier');
    expect(asked.at(-1)!.message).toBe(`Team ${run.run}, cost tier medium`);
    expect(labels(asked.at(-1)!)).toEqual(['Resume', 'Resume and update the context first', 'Change cost tier']);

    asked.length = 0;
    answers = ['resume', run.run, 'tier', 'low', 'resume'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ kind: 'resume', tier: 'low' });
    // The table of what each tier gives, the tier question, and the team again with the new tier.
    expect(messages().slice(2)).toEqual([`Team ${run.run}, cost tier medium`, 'Cost tier (model and effort of each session)', `Team ${run.run}, cost tier low`]);

    // Choosing the tier it already has is no change.
    answers = ['resume', run.run, 'tier', 'medium', 'resume'];
    expect(await runTeamMenu(catalog, cwd)).not.toHaveProperty('tier');

    // Esc on the choice: the list of teams again, and Esc there: the first screen.
    asked.length = 0;
    answers = ['resume', run.run, ESC, ESC, CANCEL];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(JSON.stringify(realPorts().runs.read(run.run))).toBe(before);
  });

  it('takes no saved team that cannot start, also when none can', async () => {
    saveTeamFile(userTeams(), 'broken', { lead: { persona: 'nobody' }, members: [] });
    // Enter, which clack allows on a disabled option when it is the only kind there is, then Esc.
    answers = ['saved', 'broken', ESC];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages()).toEqual(['Team', 'Start a saved team', 'Start a saved team', 'Team']);
  });

  it('starts on the saved teams when there is nothing to resume', async () => {
    saveTeamFile(userTeams(), 'mine', developerTeam);
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(labels(asked[0]!)).toEqual(['Start a saved team', 'Build a new team']);
    expect(asked[0]!.initialValue).toBe('saved');
  });
});

describe('team menu: going back to a team that runs', () => {
  /** The tmux sessions that run, and those this terminal was given. */
  const up = new Set<string>();
  const attached: string[] = [];

  beforeEach(() => {
    up.clear();
    attached.length = 0;
    vi.spyOn(TmuxHost.prototype, 'probe').mockImplementation((id) => (up.has(id) ? 'running' : 'absent'));
    vi.spyOn(TmuxHost.prototype, 'startCommands').mockImplementation((id) => [`node cli.js team lead-session ${id.replace(/^rein-/, '').replace(/-lead-01$/, '')}`]);
    vi.spyOn(TmuxHost.prototype, 'attach').mockImplementation((id) => (attached.push(id), 0));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A team whose member runs, so the team does; `lead` says whether its lead's tmux session runs too. */
  function running(lead = true) {
    const run = claimNewRun(teamFromPersonas(['developer']), 'team', cwd, {}, realPorts());
    if (lead) up.add(leadSessionId(run.run));
    up.add(run.members[0]!.host.id);
    return run;
  }

  it('offers it first and selected, and goes to a lead in tmux', async () => {
    const run = running();
    answers = ['goBack'];
    const result = await runTeamMenu(catalog, cwd);
    expect(asked[0]!.options![0]).toMatchObject({ value: 'goBack', label: 'Go back to team team-01', hint: 'running, 1 member' });
    expect(asked[0]!.initialValue).toBe('goBack');
    expect(result).toMatchObject({ kind: 'goBack', run: { run: run.run } });
    await carryOutChoice(result, catalog, 'en');
    expect(attached).toEqual([leadSessionId(run.run)]);
    process.exitCode = undefined;
  });

  it('says to go to the terminal that has the lead open', async () => {
    const run = running(false);
    mkdirSync(join(process.env.CLAUDE_CONFIG_DIR!, 'sessions'), { recursive: true });
    writeFileSync(join(process.env.CLAUDE_CONFIG_DIR!, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'open', cwd, name: run.lead.session }));
    answers = ['goBack'];
    const result = await runTeamMenu(catalog, cwd);
    let said = '';
    vi.spyOn(console, 'error').mockImplementation((...words) => void (said += words.join(' ')));
    await carryOutChoice(result, catalog, 'en');
    expect(said).toContain("already open, outside rein's tmux sessions");
    expect(said).toContain('tmux attach');
    expect(attached).toEqual([]);
  });

  it('resumes a team whose lead is closed, as the menu resumes one', async () => {
    const run = running(false);
    answers = ['goBack', 'resume'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ kind: 'resume', run: { run: run.run } });
    expect(asked[1]!.message).toBe(`Team ${run.run}, cost tier medium`);
  });

  it('asks which of several, and Esc goes back to the first screen', async () => {
    const [one, two] = [running(), running()];
    answers = ['goBack', ESC, 'goBack', one.run];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ kind: 'goBack', run: { run: one.run } });
    expect(asked[0]!.options![0]!.label).toBe('Go back to a running team (2)');
    expect(messages()).toEqual(['Team', 'Which team?', 'Team', 'Which team?']);
    expect(asked[1]!.options!.map((o) => o.value).sort()).toEqual([one.run, two.run].sort());
  });

  it('says it in Portuguese', async () => {
    running();
    answers = [CANCEL];
    await expect(runTeamMenu(catalog, cwd, { language: menuLanguage('pt-BR') })).rejects.toBeInstanceOf(MenuCancelled);
    expect(asked[0]!.options![0]).toMatchObject({ label: 'Voltar para a equipe team-01', hint: 'rodando, 1 membro' });
  });

  it('is the first row of `rein` too, and is not remembered as where Start begins', async () => {
    const run = running();
    answers = ['goBack'];
    const result = await runInteractive(catalog, 'claude', cwd);
    expect(asked[0]!.options![0]).toMatchObject({ value: 'goBack', label: 'Go back to team team-01' });
    expect(asked[0]!.initialValue).toBe('goBack');
    expect(result.goBack).toMatchObject({ kind: 'goBack', run: { run: run.run } });

    asked.length = 0;
    up.clear();
    answers = [CANCEL];
    await expect(runInteractive(catalog, 'claude', cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(asked[0]!.options!.map((o) => o.value)).not.toContain('goBack');
    expect(asked[0]!.initialValue).toBe('persona');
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
    answers = ['saved', 'forge', ESC, 'forge', 'cancel'];

    const result = await runTeamMenu(catalog, cwd);

    const list = asked[1]!;
    expect(list.message).toBe('Start a saved team');
    expect(labels(list)).toEqual(['broken · project', 'forge · project', 'mine · yours']);
    expect(list.options![0]).toMatchObject({ disabled: true });
    expect(list.options![0]!.hint).toMatch(/^\.rein\/teams · invalid: /);
    expect(list.options![1]!.hint).toBe('.rein/teams · dynamic · developer');
    expect(list.options![2]!.hint).toBe(`${userTeams()} · developer`);
    expect(list.initialValue).toBe('forge');
    // Esc at the review goes back to the list.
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
    ['What language should Claude answer in?', 'en'],
    ['Cost tier (model and effort of each session)', 'high'],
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
        tier: 'high',
        dynamic: { max: 4, allow: ['tester'] },
      },
    });
    expect(notes.at(-1)).toContain('Not saved.');
    // The lead always leads (ADR 0004): no step chooses it, and it is no one's member or recruit.
    expect((result as { def: { lead?: unknown } }).def.lead).toBeUndefined();
    expect(messages().filter((m) => /lead$|coordinator/i.test(m))).toEqual([]);
    const picks = asked.filter((q) => q.message.includes('space to pick'));
    for (const a of picks) expect(a.options!.map((o) => o.value)).not.toContain('lead');
    // A software team's personas come first; the persona creator writes context with a person and is no member.
    for (const a of picks) {
      expect(a.options!.slice(0, 6).map((o) => o.value)).toEqual(['developer', 'reviewer', 'tester', 'architect', 'pm', 'devops']);
      expect(a.options!.map((o) => o.value)).not.toContain('persona-creator');
    }
  });

  it('Esc at each step asks the one before again, and no list offers going back', async () => {
    for (let k = 1; k < dynamicWalk.length; k++) {
      const [message] = dynamicWalk[k]!;
      asked.length = 0;
      answers = [...dynamicWalk.slice(0, k).map(([, answer]) => answer), ESC];
      await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
      expect(asked[k]!.message, message).toBe(message);
      expect(asked.flatMap((a) => a.options?.map((o) => o.label) ?? []).filter((l) => l?.startsWith('←'))).toEqual([]);
      expect(asked[k + 1]!.message, message).toBe(dynamicWalk[k - 1]![0]);
    }
  });

  it('Esc keeps what was answered: the step asked again starts on the earlier answer', async () => {
    answers = ['build', 'dynamic', ['architect'], ESC];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages().slice(-2)).toEqual(['Most active members at once (the starting ones included)', 'Starting members, optional (space to pick, enter to confirm; none = the lead alone)']);
    expect(asked.at(-1)!.initialValues).toEqual(['architect']);
  });

  /** A fixed team with per-session model and effort, up to the review. */
  const fixedWalk: unknown[] = [
    'build', 'fixed', ['developer'], 'en', 'medium', 'open',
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
      'Change what language Claude answers in',
      'Change cost tier',
      'Isolated',
      'Change advanced options',
      'Change name or saving',
      'Cancel',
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
        tier: 'medium',
      },
    });
    expect(notes.at(-1)).toMatch(/tester-01 +tester/);
  });

  it('going back out of a change leaves the team as it was', async () => {
    answers = [...fixedWalk, 'name', '\u0000other', 'renamed', ESC, ESC, 'launch'];
    const result = await runTeamMenu(catalog, cwd);
    // Name, typed name, saving; back to the name, back to the review.
    expect(messages().slice(-6)).toEqual(['Launch?', 'Team name (used in session names)', 'Team name', 'Save the team "renamed"?', 'Team name (used in session names)', 'Launch?']);
    expect(result).toMatchObject({ kind: 'start', name: 'idea', confirmed: true });
  });

  it('changing the tier asks only for it, and keeps what each session has', async () => {
    answers = [...fixedWalk, 'tier', 'low', 'launch'];
    const result = await runTeamMenu(catalog, cwd);
    expect(messages().slice(-3)).toEqual(['Launch?', 'Cost tier (model and effort of each session)', 'Launch?']);
    expect(result).toEqual({
      kind: 'start',
      name: 'idea',
      confirmed: true,
      def: {
        lead: { model: 'opus' },
        members: [{ name: 'developer-01', persona: 'developer', model: 'sonnet', effort: 'high' }],
        lang: 'en',
        tier: 'low',
      },
    });
  });

  it("sets everyone's model and effort in the advanced options", async () => {
    answers = [...fixedWalk, 'advanced', 'everyone', 'haiku', 'max', NONE, 'done', 'launch'];
    const result = await runTeamMenu(catalog, cwd);
    expect(result).toMatchObject({ def: { model: 'haiku', effort: 'max', lead: { model: 'opus' } } });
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
    expect(unfold(notes.find((n) => n.includes('Sessions: ')))).toContain(
      `Will be saved as "idea" for you, ${userTeams()}, on Launch or Cancel (Ctrl+C saves nothing).`,
    );
  });

  it('folds the review itself, so no line is wide enough for clack to wrap and indent', async () => {
    answers = [...fixedWalk.slice(0, -1), 'user', 'launch'];
    await runTeamMenu(catalog, cwd);
    // The folder is one word that cannot be folded, and its length is the machine's: measure without it.
    const lines = notes.find((n) => n.includes('Sessions: '))!.split('\n').map((l) => l.replace(tildePath(userTeamDir(), home()), 'DIR'));
    const saving = lines.findIndex((l) => l.startsWith('Will be saved'));
    expect(saving).toBeGreaterThan(-1);
    for (const line of lines.slice(saving)) {
      expect(line.length).toBeLessThanOrEqual(72);
      expect(line).not.toMatch(/^ | $/);
    }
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
    const dynamicAnswers = ['build', 'dynamic', [], 4, 'all', 'en', 'medium', 'skip', 'idea', 'none'];
    answers = [...dynamicAnswers, 'kind', 'fixed', ['reviewer'], 'cancel'];
    result = await runTeamMenu(catalog, cwd);
    expect(messages().slice(-4)).toEqual(['Launch?', 'Build a new team', 'Members (space to pick, enter to confirm)', 'Launch?']);
    expect(result).toMatchObject({ def: { members: [{ name: 'reviewer-01', persona: 'reviewer' }] } });
    expect((result as { def: { dynamic?: unknown } }).def.dynamic).toBeUndefined();
    expect(notes.at(-1)).toContain('Claude answers in: English.');
  });

  it('Ctrl+C at the review cancels everything and saves nothing', async () => {
    answers = [...fixedWalk.slice(0, -1), 'user', CANCEL];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(existsSync(join(userTeams(), 'idea.json'))).toBe(false);
  });
});

describe('team menu: cost tier', () => {
  const question = 'Cost tier (model and effort of each session)';
  const table = () => notes.find((n) => /^name +low +medium +high$/m.test(n))!;

  it('asks the tier alone, showing what each one gives each session; the team file keeps it', async () => {
    answers = ['build', 'fixed', ['developer'], 'en', 'low', 'skip', 'idea', 'user', 'launch'];
    const result = await runTeamMenu(catalog, cwd);
    expect(messages().filter((m) => /model|effort/i.test(m))).toEqual([question]);
    const tier = asked.find((a) => a.message === question)!;
    expect(labels(tier)).toEqual(['low', 'medium', 'high']);
    expect(tier.initialValue).toBe('medium');
    expect(table()).toMatch(/^lead +sonnet·high +opus·medium +opus·high$/m);
    expect(table()).toMatch(/^developer-01 +sonnet·medium +sonnet·high +opus·high$/m);
    const review = notes.find((n) => n.includes('Cost tier: '))!;
    expect(review).toContain('Cost tier: low.');
    expect(review).toMatch(/^lead +lead +sonnet\*·high\* /m);
    expect(review).toMatch(/^developer-01 +developer +sonnet\*·medium\* /m);
    expect(result).toMatchObject({ def: { tier: 'low' } });
    expect(JSON.parse(readFileSync(join(userTeams(), 'idea.json'), 'utf8'))).toMatchObject({ tier: 'low' });
  });

  it('shows what is set explicitly as winning in every tier, and the tier values in the advanced options', async () => {
    answers = [
      'build', 'fixed', ['developer'], 'en', 'low', 'open', 'developer-01', 'opus', NONE, NONE, 'done',
      'idea', 'none', 'tier', 'low', 'cancel',
    ];
    await runTeamMenu(catalog, cwd);
    expect(asked.find((a) => a.message === 'Model for developer-01')!.options![0]!.label).toBe('default (persona: sonnet)');
    expect(asked.find((a) => a.message === 'Effort for developer-01')!.options![0]!.label).toBe('default (persona: medium)');
    const again = notes.filter((n) => /^name +low +medium +high$/m.test(n)).at(-1)!;
    expect(again).toMatch(/^developer-01 +opus·medium +opus·high +opus·high$/m);
    expect(again).toContain('What advanced options set stays the same in every tier.');
  });

  it("shows a saved team's tier and its values", async () => {
    saveTeamFile(userTeams(), 'cheap', { ...developerTeam, tier: 'low' });
    answers = ['saved', 'cheap', 'launch'];
    const result = await runTeamMenu(catalog, cwd);
    expect(notes.at(-1)).toContain('Cost tier: low.');
    expect(notes.at(-1)).toMatch(/^developer-01 +developer +sonnet\*·medium\* /m);
    expect(result).toMatchObject({ def: { tier: 'low' } });
  });
});

describe('team menu: advanced options', () => {
  /** A dynamic team with one member, up to the advanced options. */
  const upTo = ['build', 'dynamic', ['developer'], 4, 'all', 'en', 'medium'];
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
    expect(notes.at(-1)!.match(/ 400k$/gm)).toHaveLength(2);
    expect(unfold(notes.at(-1))).toMatch(/Recruits: any persona \(.*compaction: 400k\)\./);
  });

  it('set the window for everyone, for each session and for recruits, and the team file keeps them', async () => {
    answers = [
      ...upTo, 'open',
      'everyone', NONE, NONE, '500k',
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
      tier: 'medium',
    };
    expect(built(result)).toEqual(def);
    expect(JSON.parse(readFileSync(join(userTeams(), 'dynamic.json'), 'utf8'))).toEqual(def);
    const review = notes.find((n) => n.includes('Sessions: '))!;
    expect(review).toMatch(/^name +persona +model·effort +compaction$/m);
    expect(review).toMatch(/^lead .* 1M$/m);
    expect(review).toMatch(/^developer-01 .* claude's$/m);
    expect(review).toContain('Sessions: ');
    expect(unfold(review)).toMatch(/Recruits: any persona \(haiku · low · compaction: 300k\)\./);
    // Inherited values say what they are.
    const ofLead = asked.find((a) => a.message === 'Auto-compact window for the lead')!;
    expect(ofLead.options![0]!.label).toBe('same as everyone (500k)');
    const everyone = labels(asked.find((a) => a.message === 'Auto-compact window for everyone')!);
    expect(everyone[0]).toBe('default (400k)');
    expect(everyone.slice(1, 4)).toEqual(['200k', '256k', '400k']);
  });

  it('show REIN_AUTOCOMPACT as the default, and refuse a bad one before asking anything', async () => {
    process.env.REIN_AUTOCOMPACT = '400k';
    answers = [...upTo, 'open', 'everyone', NONE, NONE];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(labels(asked.at(-1)!)[0]).toBe('default (400k)');

    process.env.REIN_AUTOCOMPACT = 'big';
    asked.length = 0;
    answers = ['build'];
    await expect(runTeamMenu(catalog, cwd)).rejects.toThrow('Invalid auto-compact window "big" in REIN_AUTOCOMPACT.');
    expect(messages()).toEqual(['Team']);
  });

  it('refuse a typed size that is not a window, naming the formats', async () => {
    answers = [...upTo, 'open', 'everyone', NONE, NONE, '\u0000other'];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    const typed = asked.at(-1) as Asked & { validate: (value: string) => string | undefined };
    expect(typed.validate('50k')).toContain('Use tokens from 100k (e.g. 200000, 500k, 1M), auto, or off');
    expect(typed.validate('300k')).toBeUndefined();
  });

  it('Esc leaves a session as it was, and leaving the list asks whether to open it', async () => {
    answers = [...upTo, 'open', 'lead', 'opus', ESC, ESC, ESC, 'done', ESC, 'skip', 'dynamic', 'none', 'cancel'];
    const result = await runTeamMenu(catalog, cwd);
    // Effort, back to the model, back out of the lead.
    expect(messages().slice(upTo.length, upTo.length + 7)).toEqual([
      'Advanced options', 'Set which?', 'Model for the lead', 'Effort for the lead', 'Model for the lead', 'Set which?', 'Advanced options',
    ]);
    expect(built(result).lead).toBeUndefined();
  });

  it('are not where isolation is: the review offers it, and says on or off with what is left out', async () => {
    const review = () => unfold(notes.filter((n) => n.includes('Every session runs')).at(-1));
    answers = [...upTo, 'open', 'done', 'dynamic', 'user', 'repoOnly', true, 'launch'];
    expect(built(await runTeamMenu(catalog, cwd)).repoOnly).toBe(true);
    expect(labels(asked.find((q) => q.message === 'Set which?')!)).not.toContain('Isolated');
    const offered = asked.filter((q) => q.message === 'Launch?').map((q) => q.options!.find((o) => o.value === 'repoOnly')!);
    expect(offered.map((o) => [o.label, o.hint])).toEqual([['Isolated', 'off: your own setup comes in'], ['Isolated', 'on: only what this repository gives']]);
    expect(unfold(notes.find((n) => n.includes('Every session runs'))!)).toContain('Isolated: no. Your own skills, plugins, hooks, MCP servers and CLAUDE.md files come in.');
    expect(review()).toContain('Isolated: yes. Your own skills, plugins, MCP servers, CLAUDE.md files and other hooks are left out; your guards (hooks that can stop an action) stay on.');
    expect(review()).not.toContain('--repo-only');
    answers = [...upTo, 'skip', 'dynamic', 'user', 'repoOnly', ESC, 'launch'];
    expect(built(await runTeamMenu(catalog, cwd)).repoOnly).toBeUndefined();
    expect(review()).toContain('Isolated: no.');
  });

  it('set the permission mode of every session, say it in the review, and leave yolo unless asked', async () => {
    answers = [...upTo, 'open', 'permission', 'auto', 'done', 'dynamic', 'user', 'launch'];
    const def = built(await runTeamMenu(catalog, cwd));
    expect(def.permission).toBe('auto');
    const review = () => unfold(notes.filter((n) => n.includes('Every session runs')).at(-1));
    expect(review()).toContain('Every session runs in auto mode. A member on Claude Code cannot ask you: what needs your approval is refused to it, and it tells the lead.');
    const list = asked.find((q) => q.message === 'Permissions')!;
    expect(list.options!.map((o) => o.value)).toEqual(['yolo', 'default', 'acceptEdits', 'auto', 'plan']);
    expect(list.options!.find((o) => o.value === 'auto')!.hint).toBe('a classifier refuses what looks unsafe, the rest runs');
    answers = [...upTo, 'open', 'permission', 'acceptEdits', 'done', 'dynamic', 'user', 'launch'];
    await runTeamMenu(catalog, cwd);
    expect(review()).toContain('Every session runs in acceptEdits mode.');
    expect(review()).not.toContain('cannot ask you');
    answers = [...upTo, 'open', 'permission', ESC, 'done', 'dynamic', 'user', 'launch'];
    expect(built(await runTeamMenu(catalog, cwd)).permission).toBeUndefined();
    expect(review()).toContain('yolo mode');
    expect(review()).not.toContain('cannot ask you');
  });

  it('say in the review that a gateway may not let the check of auto mode through, and nothing of it in yolo', async () => {
    const claudeDir = tmpDir('rein-menu-gateway-');
    writeFileSync(join(claudeDir, 'settings.json'), JSON.stringify({ apiKeyHelper: 'true', env: { ANTHROPIC_BASE_URL: 'https://gateway.example.com' } }));
    process.env.CLAUDE_CONFIG_DIR = claudeDir;
    const review = () => unfold(notes.filter((n) => n.includes('Every session runs')).at(-1));
    answers = [...upTo, 'open', 'permission', 'auto', 'done', 'dynamic', 'user', 'launch'];
    await runTeamMenu(catalog, cwd);
    expect(review()).toContain('gateway.example.com may not let the safety check of auto mode through');
    answers = [...upTo, 'open', 'done', 'dynamic', 'user', 'launch'];
    await runTeamMenu(catalog, cwd);
    expect(review()).not.toContain('gateway.example.com');
  });

  it('set a quota limit for the team, and leave it off unless asked', async () => {
    answers = [...upTo, 'open', 'quota', '5h=80,7d=60', 'done', 'dynamic', 'user', 'launch'];
    expect(built(await runTeamMenu(catalog, cwd)).quota).toEqual({ limits: { '5h': 80, '7d': 60 } });
    answers = [...upTo, 'open', 'quota', '', 'done', 'dynamic', 'user', 'launch'];
    expect(built(await runTeamMenu(catalog, cwd)).quota).toBeUndefined();
    answers = [...upTo, 'open', 'quota', ESC, 'done', 'dynamic', 'user', 'launch'];
    expect(built(await runTeamMenu(catalog, cwd)).quota).toBeUndefined();
    answers = [...upTo, 'skip', 'dynamic', 'user', 'launch'];
    expect(built(await runTeamMenu(catalog, cwd)).quota).toBeUndefined();
  });

  it('takes a limit in dollars in the same field, alone or beside the windows', async () => {
    answers = [...upTo, 'open', 'quota', 'usd=20', 'done', 'dynamic', 'user', 'launch'];
    expect(built(await runTeamMenu(catalog, cwd)).quota).toEqual({ limits: {}, usd: 20 });
    answers = [...upTo, 'open', 'quota', '5h=80,7d=80,usd=20.50', 'done', 'dynamic', 'user', 'launch'];
    expect(built(await runTeamMenu(catalog, cwd)).quota).toEqual({ limits: { '5h': 80, '7d': 80 }, usd: 20.5 });
  });

  it('are offered again at the review, and going back out leaves the team as it was', async () => {
    answers = [...upTo, 'skip', 'dynamic', 'none', 'advanced', 'everyone', NONE, NONE, '500k', ESC, 'advanced', 'developer-01', NONE, NONE, '1M', 'done', 'launch'];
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

describe('team menu: in pt-BR', () => {
  const language = () => menuLanguage('pt-BR');
  const run = () => runTeamMenu(catalog, cwd, { language: language() });
  const step = (message: string) => asked.find((a) => a.message === message)!;

  /** Every title, option and hint shown, and the notes' lines. */
  const shown = () => [
    ...asked.flatMap((a) => [a.message, ...(a.options ?? []).flatMap((o) => [o.label, o.hint])]),
    ...notes.flatMap((n) => n.split('\n')),
  ];

  /** Every fixed English text that pt-BR words differently. */
  function englishOnly(): string[] {
    const walk = (en: object, pt: Record<string, unknown>): string[] =>
      Object.entries(en).flatMap(([key, value]) =>
        typeof value === 'object' ? walk(value, pt[key] as Record<string, unknown>) : typeof value === 'string' && value !== pt[key] ? [value] : [],
      );
    return walk(MENU_TEXTS.en, MENU_TEXTS['pt-BR']);
  }

  it('walks a dynamic team without a word of English, starting on the language given', async () => {
    // Tipo, membros, máximo, recrutas, modelo, effort, avançadas, a lista, o lead, os recrutas, nome, salvar, revisão.
    answers = [
      'build', 'dynamic', ['developer'], 10, 'all', 'pt-BR', 'medium', 'open',
      'lead', NONE, NONE, NONE, 'recruits', NONE, NONE, NONE, 'everyone', NONE, NONE, NONE, 'done', 'idea', 'user', 'launch',
    ];
    const result = await runTeamMenu(catalog, cwd, { back: true, language: language() });
    expect(result).toMatchObject({ kind: 'start', confirmed: true, def: { lang: 'pt-BR' } });
    expect(messages()).toContain('Em que idioma o Claude deve responder?');
    expect(step('Modelo para a líder').options![0]!.label).toBe('padrão (persona: opus)');
    expect(step('Modelo para os recrutas').options![0]!.label).toBe('padrão (o de cada persona)');
    expect(step('Ajustar qual?').options!.map((o) => o.label)).toEqual(['Pronto', 'Permissões', 'Limite de cota', 'todos', 'lead', 'developer-01', 'recrutas']);
    const review = notes.find((n) => n.includes('O Claude responde em: Português (Brasil).'))!;
    expect(review).toMatch(/^nome +persona +modelo·effort +compactação$/m);
    expect(review).toContain('Um limite dinâmico de 10');
    expect(unfold(review)).toContain('Será salva como "idea" para você');
    const english = new Set(englishOnly());
    english.delete('dynamic'); // also the team name rein suggests, and a name is not translated
    english.delete('off'); // also the auto-compact value, which is a flag value and stays as it is
    expect(shown().filter((text) => text !== undefined && english.has(text))).toEqual([]);
    expect(existsSync(join(process.env.XDG_CONFIG_HOME!, 'rein', 'last.json'))).toBe(false);
  });

  it('lets the review change the language it was given', async () => {
    answers = ['build', 'fixed', ['developer'], 'pt-BR', 'medium', 'skip', 'idea', 'none', 'language', 'en', 'cancel'];
    const result = await run();
    expect(result).toMatchObject({ def: { lang: 'en' } });
    expect(messages().slice(-3)).toEqual(['Iniciar?', 'Em que idioma o Claude deve responder?', 'Iniciar?']);
    expect(notes.at(-1)).toContain('O Claude responde em: English.');
  });

  it('asks again, in pt-BR, until a fixed team has a member', async () => {
    answers = ['build', 'fixed', [], ['developer'], CANCEL];
    await expect(run()).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages().slice(2, 4)).toEqual([
      'Membros (espaço marca, enter confirma)',
      'Membros (espaço marca, enter confirma): marque pelo menos um',
    ]);
  });

  it('starts a saved team in the language given, and offers to change it', async () => {
    saveTeamFile(userTeams(), 'mine', { ...developerTeam, lang: 'en' });
    saveTeamFile(userTeams(), 'broken', { members: [{ name: 'x', persona: 'nobody' }] });
    answers = ['saved', 'mine', 'language', 'en', 'language', 'pt-BR', 'launch'];
    const result = await run();
    expect(result).toMatchObject({ confirmed: true, def: { lang: 'pt-BR' } });
    expect(step('Iniciar uma equipe salva').options![0]!.hint).toContain('inválida: Persona desconhecida "nobody" para o membro "x-01".');
    expect(step('Iniciar?').options!.map((o) => o.label)).toEqual(['Iniciar', 'Mudar o idioma das respostas do Claude', 'Mudar o tier de custo', 'Isolada', 'Cancelar']);
    expect(notes[0]).toContain('O Claude responde em: Português (Brasil).');
  });

  const lastPath = () => join(process.env.XDG_CONFIG_HOME!, 'rein', 'last.json');
  function remember(lang: string): void {
    mkdirSync(join(process.env.XDG_CONFIG_HOME!, 'rein'), { recursive: true });
    writeFileSync(lastPath(), JSON.stringify({ lang }));
  }

  it('leaves a saved team that names no language to answer in the one written in, unless one is given', async () => {
    remember('pt-BR');
    saveTeamFile(userTeams(), 'mine', developerTeam);
    answers = ['saved', 'mine', 'launch'];
    const asWritten = await runTeamMenu(catalog, cwd);
    expect(asWritten).toMatchObject({ confirmed: true });
    expect((asWritten as { def: object }).def).not.toHaveProperty('lang');
    expect(notes.at(-1)).toContain('Claude answers in: the language you write in.');

    asked.length = 0;
    answers = ['saved', 'mine', 'launch'];
    expect(await runTeamMenu(catalog, cwd, { language: language() })).toMatchObject({ confirmed: true, def: { lang: 'pt-BR' } });
    expect(notes.at(-1)).toContain('O Claude responde em: Português (Brasil).');
    expect(labels(step('Iniciar?'))).toEqual(['Iniciar', 'Mudar o idioma das respostas do Claude', 'Mudar o tier de custo', 'Isolada', 'Cancelar']);
  });

  it("keeps a saved team's own language, and remembers none", async () => {
    remember('pt-BR');
    saveTeamFile(userTeams(), 'mine', { ...developerTeam, lang: 'en' });
    answers = ['saved', 'mine', 'launch'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ def: { lang: 'en' } });
    expect(notes.at(-1)).toContain('Claude answers in: English.');
    // The old value stays as it was, and a change is for this run only.
    expect(JSON.parse(readFileSync(lastPath(), 'utf8')).lang).toBe('pt-BR');

    asked.length = 0;
    answers = ['saved', 'mine', 'language', 'pt-BR', 'launch', 'startOnly'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ confirmed: true, def: { lang: 'pt-BR' } });
    expect(step('What language should Claude answer in?').initialValue).toBe('en');
    expect(JSON.parse(readFileSync(lastPath(), 'utf8')).lang).toBe('pt-BR');
  });

  it('says in pt-BR why a typed window is refused, and shows a resumable team in pt-BR', async () => {
    const claimed = claimNewRun(teamFromPersonas(['developer']), 'team', cwd, {}, realPorts());
    answers = ['resume', claimed.run, 'resume'];
    await run();
    expect(step('Retomar uma equipe').options![0]!.hint).toContain('líder parada · 1/1 membro parado · agora há pouco');

    asked.length = 0;
    answers = ['build', 'fixed', ['developer'], 'pt-BR', 'medium', 'open', 'everyone', NONE, NONE, '\u0000other', CANCEL];
    await expect(run()).rejects.toBeInstanceOf(MenuCancelled);
    const typed = asked.at(-1) as Asked & { validate: (value: string) => string | undefined };
    expect(typed.validate('5')).toMatch(/^Janela de auto-compactação inválida "5" para todos\./);
    expect(typed.validate('300k')).toBeUndefined();
  });
});

describe('team menu: Esc', () => {
  const MEMBERS = 'Starting members, optional (space to pick, enter to confirm; none = the lead alone)';
  const TIER = 'Cost tier (model and effort of each session)';
  const NAME = 'Team name (used in session names)';
  /** A dynamic team up to the review: each question and its answer. */
  const walk: [string, unknown][] = [
    ['Team', 'build'],
    ['Build a new team', 'dynamic'],
    [MEMBERS, ['developer']],
    ['Most active members at once (the starting ones included)', 4],
    ['Personas the lead may recruit', 'some'],
    ['Allowed recruits (space to pick, enter to confirm)', ['tester']],
    ['What language should Claude answer in?', 'en'],
    [TIER, 'high'],
    ['Advanced options', 'skip'],
    [NAME, 'dynamic'],
    ['Save the team "dynamic"?', 'none'],
    ['Launch?', 'cancel'],
  ];

  it('asks the step before again, multiselects included', async () => {
    for (let k = 1; k < walk.length; k++) {
      const [message] = walk[k]!;
      asked.length = 0;
      answers = [...walk.slice(0, k).map(([, answer]) => answer), ESC];
      await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
      expect(messages().slice(k, k + 2), message).toEqual([message, walk[k - 1]![0]]);
    }
  });

  it('Ctrl+C leaves from any step, multiselects included', async () => {
    for (let k = 0; k < walk.length; k++) {
      asked.length = 0;
      answers = [...walk.slice(0, k).map(([, answer]) => answer), CANCEL];
      await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
      expect(asked, walk[k]![0]).toHaveLength(k + 1);
    }
  });

  it('returns from a typed window size to the list of sizes', async () => {
    answers = ['build', 'fixed', ['developer'], 'en', 'medium', 'open', 'everyone', NONE, NONE, '\u0000other', ESC, '500k'];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    const sizes = 'Auto-compact window for everyone';
    expect(messages().slice(-4)).toEqual([sizes, sizes, sizes, 'Set which?']);
  });

  it('returns from a typed name to the suggested names', async () => {
    answers = ['build', 'fixed', ['developer'], 'en', 'medium', 'skip', '\u0000other', ESC, 'idea'];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages().slice(-4)).toEqual([NAME, 'Team name', NAME, 'Save the team "idea"?']);
  });

  it('goes from a saved team back to its list, then to the first screen, then leaves', async () => {
    saveTeamFile(userTeams(), 'mine', developerTeam);
    answers = ['saved', 'mine', 'language', ESC, ESC, ESC, ESC];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages()).toEqual(['Team', 'Start a saved team', 'Launch?', 'What language should Claude answer in?', 'Launch?', 'Start a saved team', 'Team']);
    expect(asked.map((a) => a.hints!.some((h) => h.includes('Esc:')))).toEqual([false, true, true, true, true, true, false]);
  });

  it('goes back from the wait for name ideas, and waits again on return', async () => {
    let arrive!: (names: string[]) => void;
    const ideas = new Promise<string[]>((resolve) => (arrive = resolve));
    vi.spyOn(claude, 'ideas').mockReturnValue(ideas);
    let waits = 0;
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      if (String(chunk).includes('\u001b[?25l')) {
        // The first wait is left with Esc; the ideas arrive during the second.
        if (++waits === 1) void pressEsc();
        else arrive(['idea']);
      }
      return true;
    });
    answers = ['build', 'fixed', ['developer'], 'en', 'medium', 'skip', 'skip'];

    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);

    expect(waits).toBe(2);
    expect(messages().slice(-3)).toEqual(['Advanced options', 'Advanced options', NAME]);
    expect(asked.at(-1)!.options![1]!.value).toBe('idea');
    vi.restoreAllMocks();
  });

  it('saves nothing when the review is left with Esc and then Ctrl+C', async () => {
    answers = ['build', 'fixed', ['developer'], 'en', 'medium', 'skip', 'idea', 'user', ESC, CANCEL];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(existsSync(join(userTeams(), 'idea.json'))).toBe(false);
  });
});

describe("team menu: the team's name", () => {
  const upToName = ['build', 'fixed', ['developer'], 'en', 'medium', 'skip'];
  const nameQuestions = () => asked.filter((a) => a.message === 'Team name (used in session names)');
  const RANDOM = /^[a-z]+-[a-z]+$/;

  it('offers a random name first and preset, before the ideas, and saves it when taken', async () => {
    answers = [...upToName, ESC];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    const [question] = nameQuestions();
    const [first] = question!.options!;
    expect(first).toMatchObject({ value: expect.stringMatching(RANDOM), hint: 'random' });
    expect(question!.initialValue).toBe(first!.value);
    expect(labels(question!)).toEqual([first!.value, 'idea', 'build', 'developer', 'developer-squad', 'team', 'Draw another random name', 'Another name…']);
  });

  it('draws another, which is then the preset one, and keeps it over a step back', async () => {
    vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.5);
    // Draws, leaves the step with Esc, and comes back to it.
    answers = [...upToName, '\u0000draw', ESC, 'skip', ESC];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    const [before, after, returned] = nameQuestions();
    const drawn = after!.options![0]!.value;
    expect(before!.options![0]!.value).toBe('amber-otter');
    expect(drawn).not.toBe('amber-otter');
    expect(after!.initialValue).toBe(drawn);
    expect(returned!.options![0]!.value).toBe(drawn);
    vi.restoreAllMocks();
  });

  it('takes the random name when the preset one is confirmed', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    answers = [...upToName, 'amber-otter', 'user', 'cancel'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ name: 'amber-otter' });
    vi.restoreAllMocks();
  });

  it('draws no name a saved team already has', async () => {
    saveTeamFile(userTeams(), 'amber-otter', developerTeam);
    vi.spyOn(Math, 'random').mockReturnValue(0);
    answers = ['build', ...upToName.slice(1), ESC];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(nameQuestions()[0]!.options![0]!.value).toBe('amber-falcon');
    vi.restoreAllMocks();
  });
});

describe('team menu: where members work', () => {
  const upTo = ['build', 'fixed', ['developer'], 'en'];
  const built = (result: unknown) => (result as { def: Record<string, unknown> }).def;
  const review = () => unfold(notes.findLast((n) => /^name +persona/m.test(n)));
  const question = 'Where should the members that write code work?';

  it('says in the menu language why the folder of the worktrees cannot be named', async () => {
    inRepo();
    mkdirSync(join(process.env.XDG_CONFIG_HOME!, 'rein'), { recursive: true });
    writeFileSync(join(process.env.XDG_CONFIG_HOME!, 'rein', 'config.json'), JSON.stringify({ worktrees: 'somewhere' }));
    saveTeamFile(userTeams(), 'mine', developerTeam);
    answers = ['saved', 'mine', 'cancel'];
    await runTeamMenu(catalog, cwd, { language: menuLanguage('pt-BR') });
    expect(unfold(notes.join('\n'))).toContain('"worktrees" não é uma pasta que o rein gravou');
  });

  it('is asked in a git repository before the cost tier, and the summary says the choice beside the tier', async () => {
    inRepo();
    answers = [...upTo, true, 'medium', 'skip', 'idea', 'none', 'cancel'];
    expect(built(await runTeamMenu(catalog, cwd)).worktrees).toBeUndefined();
    const at = messages().indexOf(question);
    expect(messages()[at + 1]).toBe('Cost tier (model and effort of each session)');
    expect(asked[at]!.initialValue).toBe(true);
    expect(asked[at]!.options).toMatchObject([
      { value: true, label: 'Each in a folder of its own (git worktree)', hint: 'recommended; uses more disk' },
      { value: false, label: 'All in this folder', hint: 'they share its files and its branch' },
    ]);
    expect(review()).toMatch(/Cost tier: medium\.?[^\n]* Each member that writes code will work in its own folder \(git worktree\) under \S+/);
    expect(review()).toContain('made from main.');
  });

  it('turns them off, is changed from the list under Launch, and is not in the advanced options', async () => {
    inRepo();
    answers = [...upTo, false, 'medium', 'open', 'done', 'idea', 'none', 'workplace', true, 'workplace', ESC, 'cancel'];
    const result = await runTeamMenu(catalog, cwd);
    expect(built(result).worktrees).toBeUndefined();
    expect(asked.find((a) => a.message === 'Set which?')!.options!.map((o) => o.value)).not.toContain('worktrees');
    expect(labels(asked.findLast((a) => a.message === 'Launch?')!)).toContain('Change where members work');
    expect(unfold(notes.find((n) => /^name +persona/m.test(n)))).toContain('All members will work in ');
    expect(review()).toContain('Each member that writes code will work in its own folder');
  });

  it('is not asked outside git, where the summary says why and nothing offers the change', async () => {
    answers = [...upTo, 'medium', 'skip', 'idea', 'none', 'cancel'];
    await runTeamMenu(catalog, cwd);
    expect(messages()).not.toContain(question);
    expect(review()).toContain('This folder is not a git repository, so there are no git worktrees.');
    expect(labels(asked.findLast((a) => a.message === 'Launch?')!)).not.toContain('Change where members work');
  });

  it('shows in a saved team what it has and how to change it', async () => {
    inRepo();
    saveTeamFile(userTeams(), 'mine', { ...developerTeam, worktrees: false });
    answers = ['saved', 'mine', 'launch'];
    await runTeamMenu(catalog, cwd);
    expect(messages()).not.toContain(question);
    expect(review()).toContain('All members will work in ');
    expect(review()).toContain('To change where members work, choose "Change where members work".');
  });
});

describe('team menu: what language Claude answers in', () => {
  const question = 'What language should Claude answer in?';
  const file = () => join(userTeams(), 'mine.json');
  const written = () => JSON.parse(readFileSync(file(), 'utf8'));
  const defOf = (result: unknown) => (result as { def: Record<string, unknown> }).def;

  it('is asked of a new team, starting on the language written in, and keeps none in the team file', async () => {
    answers = ['build', 'fixed', ['developer'], '', 'medium', 'skip', 'mine', 'user', 'cancel'];
    const result = await runTeamMenu(catalog, cwd);
    const asks = asked.find((a) => a.message === question)!;
    expect(asks.initialValue).toBe('');
    expect(labels(asks)).toEqual(['The one I write in', 'Português (Brasil)', 'English', 'Another one (a language code)']);
    expect(defOf(result)).not.toHaveProperty('lang');
    expect(written()).not.toHaveProperty('lang');
    expect(unfold(notes.join('\n'))).toContain('Claude answers in: the language you write in.');
  });

  it('takes another language by its code, and keeps it in the team file', async () => {
    answers = ['build', 'fixed', ['developer'], '\u0000other', 'es', 'medium', 'skip', 'mine', 'user', 'cancel'];
    expect(defOf(await runTeamMenu(catalog, cwd)).lang).toBe('es');
    expect(written().lang).toBe('es');
    expect(unfold(notes.join('\n'))).toContain('Claude answers in: Spanish (es).');
  });

  it('is changed under Launch for a saved team, also back to the language written in', async () => {
    saveTeamFile(userTeams(), 'mine', { ...developerTeam, lang: 'pt-BR' });
    answers = ['saved', 'mine', 'language', '', 'launch', 'saveStart'];
    const result = await runTeamMenu(catalog, cwd);
    expect(asked.find((a) => a.message === question)!.initialValue).toBe('pt-BR');
    expect(defOf(result)).not.toHaveProperty('lang');
    expect(written()).toEqual(developerTeam);
  });
});

describe('team menu: changing a saved team (ADR 0010)', () => {
  const file = () => join(userTeams(), 'mine.json');
  const written = () => JSON.parse(readFileSync(file(), 'utf8'));
  const question = () => asked.find((a) => a.message.startsWith('Save these changes'));
  const team = { members: [{ name: 'developer', persona: 'developer' }] };
  beforeEach(inRepo);

  it('offers the tier and the worktrees, and asks nothing when they are left as they were', async () => {
    saveTeamFile(userTeams(), 'mine', team);
    answers = ['saved', 'mine', 'tier', 'medium', 'worktrees', true, 'launch'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ confirmed: true });
    expect(question()).toBeUndefined();
    expect(written()).toEqual(team);
  });

  it('saves and starts, writing only what changed on the screen', async () => {
    saveTeamFile(userTeams(), 'mine', team);
    answers = ['saved', 'mine', 'tier', 'low', 'worktrees', false, 'launch', 'saveStart'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ confirmed: true, def: { tier: 'low', worktrees: false } });
    expect(question()!.message).toBe(`Save these changes to ${tildePath(file(), home())}?`);
    expect(labels(question()!)).toEqual(['Save and start', 'Start without saving', 'Save only, do not start']);
    // The menu's language and member numbers are not the file's.
    expect(written()).toEqual({ ...team, tier: 'low', worktrees: false });
    // The second look at the screen marks the worktrees as off.
    const again = asked.filter((a) => a.message === 'Launch?').at(-1)!;
    expect(again.options!.find((o) => o.value === 'worktrees')).toMatchObject({ label: 'Change where members work', hint: 'All in this folder' });
  });

  it('starts without saving, and can save without starting', async () => {
    saveTeamFile(userTeams(), 'mine', team);
    answers = ['saved', 'mine', 'tier', 'high', 'launch', 'startOnly'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ confirmed: true, def: { tier: 'high' } });
    expect(written()).toEqual(team);

    answers = ['saved', 'mine', 'tier', 'high', 'launch', 'saveOnly'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ confirmed: false });
    expect(written()).toEqual({ ...team, tier: 'high' });
  });

  it('on cancel, offers only to save or discard, and Back returns to the team', async () => {
    saveTeamFile(userTeams(), 'mine', team);
    answers = ['saved', 'mine', 'tier', 'low', 'cancel', ESC, 'cancel', 'discard'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ confirmed: false });
    expect(labels(question()!)).toEqual(['Save only, do not start', 'Discard the changes']);
    expect(written()).toEqual(team);
  });

  const projectFile = () => join(projectTeams(), 'mine.json');
  const inProject = () => JSON.parse(readFileSync(projectFile(), 'utf8'));

  it('turns isolation on as the user\'s own choice, says so before Launch, and saves it', async () => {
    saveTeamFile(projectTeams(), 'mine', team);
    answers = ['saved', 'mine', 'repoOnly', true, 'launch', 'saveStart'];
    expect(await runTeamMenu(catalog, cwd)).toMatchObject({ confirmed: true, def: { repoOnly: true }, repoOnlyChosen: true });
    expect(inProject()).toEqual({ ...team, repoOnly: true });
    expect(unfold(notes.join('\n'))).toContain('Isolated: yes. Your own skills, plugins,');
    const again = asked.filter((a) => a.message === 'Launch?').at(-1)!;
    expect(again.options!.find((o) => o.value === 'repoOnly')!.hint).toBe('on: only what this repository gives');
  });

  it('leaves the question to the start for a team file that asks for it, and takes it out when turned off', async () => {
    saveTeamFile(projectTeams(), 'mine', { ...team, repoOnly: true });
    answers = ['saved', 'mine', 'repoOnly', false, 'repoOnly', true, 'launch'];
    const result = await runTeamMenu(catalog, cwd);
    expect(result).toMatchObject({ confirmed: true, def: { repoOnly: true } });
    expect(result).not.toHaveProperty('repoOnlyChosen');
    expect(unfold(notes[0]!)).toContain('Isolated: yes.');
    expect(question()).toBeUndefined();

    answers = ['saved', 'mine', 'repoOnly', false, 'launch', 'saveStart'];
    expect(await runTeamMenu(catalog, cwd)).not.toHaveProperty('def.repoOnly');
    expect(inProject()).toEqual(team);
  });

  it('saves worktrees turned back on over a file that has them off', async () => {
    saveTeamFile(userTeams(), 'mine', { ...team, worktrees: false });
    answers = ['saved', 'mine', 'worktrees', true, 'launch', 'saveStart'];
    await runTeamMenu(catalog, cwd);
    expect(written()).toEqual(team);
  });

  it('writes a language changed there, to the project file of a project team', async () => {
    saveTeamFile(projectTeams(), 'mine', team);
    answers = ['saved', 'mine', 'language', 'pt-BR', 'cancel', 'saveOnly'];
    await runTeamMenu(catalog, cwd);
    expect(JSON.parse(readFileSync(join(projectTeams(), 'mine.json'), 'utf8'))).toEqual({ ...team, lang: 'pt-BR' });
    expect(existsSync(file())).toBe(false);
  });
});

describe('team menu: a saved team named like a subcommand', () => {
  it('is listed disabled, with the file to rename', async () => {
    saveTeamFile(userTeams(), 'edit', developerTeam);
    saveTeamFile(userTeams(), 'mine', developerTeam);
    answers = ['saved', 'mine', 'launch'];
    await runTeamMenu(catalog, cwd);
    const edit = asked.find((a) => a.message === 'Start a saved team')!.options!.find((o) => o.value === 'edit')!;
    expect(edit.disabled).toBe(true);
    expect(edit.hint).toContain(`invalid: "edit" is a rein team subcommand: rename the file ${join(userTeams(), 'edit.json')}.`);
  });
});

describe('team menu: where a team is saved', () => {
  const walkToSave = [
    'build', 'dynamic', ['developer'], 4, 'all', 'en', 'high', 'skip', 'dynamic',
  ];
  /** The save question of a build that goes as far as it, in `cwd`. */
  async function saveQuestion(): Promise<Asked> {
    answers = [...walkToSave];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    return asked.find((a) => a.message.startsWith('Save the team'))!;
  }

  it("offers the project's .rein/teams first, and starts on it, in a git project", async () => {
    sh(cwd, 'init', '-q');
    const question = await saveQuestion();
    expect(labels(question)).toEqual(['In the project', 'For you, in every project', "Don't save"]);
    expect(question.initialValue).toBe('project');
  });

  it('offers the user folder first, and starts on it, outside git', async () => {
    const question = await saveQuestion();
    expect(labels(question)).toEqual(['For you, in every project', 'In the project', "Don't save"]);
    expect(question.initialValue).toBe('user');
  });

  it('keeps the user folder first in external mode', async () => {
    sh(cwd, 'init', '-q');
    mkdirSync(join(cwd, '.rein'), { recursive: true });
    writeFileSync(join(cwd, '.rein', 'config.json'), '{"storage":"external"}');
    expect((await saveQuestion()).initialValue).toBe('user');
  });
});

describe('team menu: a member on opencode', () => {
  const upTo = ['build', 'fixed', ['developer', 'reviewer'], 'en', 'medium'];
  const defOf = (result: unknown) => (result as { def: { members: object[] } & Record<string, unknown> }).def;
  const saved = (name: string) => JSON.parse(readFileSync(join(userTeams(), `${name}.json`), 'utf8'));
  /** The person logged in to a provider for this project once. */
  const inUse = () => recordLogin(cwd, 'fake', process.env);

  it('is not offered where the project does not use opencode', async () => {
    answers = [...upTo, 'open', 'reviewer-01', NONE, NONE, NONE, 'done', 'mine', 'none', 'cancel'];
    await runTeamMenu(catalog, cwd);
    expect(messages().join()).not.toMatch(/Program|opencode/);
    expect(notes.join()).not.toContain('opencode');
  });

  it('is asked its program, model and variant, and the team file keeps those and nothing else', async () => {
    inUse();
    answers = [...upTo, 'open', 'everyone', 'haiku', 'max', '500k', 'reviewer-01', 'opencode', ' fake/m1 ', 'high', 'done', 'mine', 'user', 'cancel'];
    const def = defOf(await runTeamMenu(catalog, cwd));
    expect(def.members).toEqual([
      { name: 'developer-01', persona: 'developer' },
      { name: 'reviewer-01', persona: 'reviewer', program: 'opencode', model: 'fake/m1', effort: 'high' },
    ]);
    expect(saved('mine').members).toEqual(def.members);
    // Claude's questions were not asked for it, and what is set for everyone does not show as its own.
    expect(messages().filter((m) => m.includes('reviewer-01'))).toEqual([
      'Program for reviewer-01',
      'Model for reviewer-01, written as provider/model',
      'Variant of the model for reviewer-01, such as low or high (empty for none)',
    ]);
    const review = notes.find((n) => n.includes('Sessions: '))!;
    expect(review).toMatch(/^developer-01 +developer +haiku·max +500k$/m);
    expect(review).toMatch(/^reviewer-01 +reviewer +opencode +–$/m);
    expect(unfold(review)).toContain('reviewer-01 runs on opencode, with fake/m1 · high.');
    expect(asked.findLast((a) => a.message === 'Set which?')!.options!.find((o) => o.value === 'reviewer-01')!.hint).toBe('opencode · fake/m1 · high');
  });

  it('does not follow the permission mode of the team, and the review says so', async () => {
    inUse();
    answers = [...upTo, 'open', 'permission', 'auto', 'reviewer-01', 'opencode', 'fake/m1', '', 'done', 'mine', 'none', 'cancel'];
    expect(defOf(await runTeamMenu(catalog, cwd)).permission).toBe('auto');
    const review = unfold(notes.find((n) => n.includes('Sessions: '))!);
    expect(review).toContain('The Claude Code sessions run in auto mode. A member on opencode does not follow it: it runs without asking');
    expect(review).not.toContain('Every session runs');
  });

  it('refuses a model or a variant that a team file could not have', async () => {
    inUse();
    answers = [...upTo, 'open', 'reviewer-01', 'opencode', 'fake/m1', '', 'done', 'mine', 'none', 'cancel'];
    const def = defOf(await runTeamMenu(catalog, cwd));
    expect(def.members[1]).toEqual({ name: 'reviewer-01', persona: 'reviewer', program: 'opencode', model: 'fake/m1' });
    const check = (start: string) => (asked.find((a) => a.message.startsWith(start)) as unknown as { validate(input?: string): string | undefined }).validate;
    for (const bad of [undefined, '', 'm1', 'fake/', '--yes/x', 'fake/m 1', 'fake/\u001b[2J']) expect(check('Model for reviewer-01')(bad), String(bad)).toBeTruthy();
    for (const bad of ['HIGH', 'a b', '\u001b[2J']) expect(check('Variant')(bad), bad).toBeTruthy();
    expect(check('Variant')('')).toBeUndefined();
  });

  it('back on Claude Code starts clean, and Esc out of the questions changes nothing', async () => {
    inUse();
    answers = [
      ...upTo, 'open',
      'reviewer-01', 'opencode', 'fake/m1', 'high',
      'reviewer-01', ESC,
      'reviewer-01', 'claude', ESC, ESC,
      'reviewer-01', 'claude', NONE, 'low', NONE,
      'done', 'mine', 'none', 'cancel',
    ];
    const def = defOf(await runTeamMenu(catalog, cwd));
    const hints = asked.filter((a) => a.message === 'Set which?').map((a) => a.options!.find((o) => o.value === 'reviewer-01')!.hint);
    expect(hints).toEqual([undefined, 'opencode · fake/m1 · high', 'opencode · fake/m1 · high', 'opencode · fake/m1 · high', 'low']);
    expect(def.members[1]).toEqual({ name: 'reviewer-01', persona: 'reviewer', effort: 'low' });
  });

  it('keeps the worktrees on while it is in the team, and is not offered without them', async () => {
    inUse();
    inRepo();
    answers = [
      'build', 'fixed', ['developer', 'reviewer'], 'en', true, 'medium', 'open', 'reviewer-01', 'opencode', 'fake/m1', '', 'done', 'mine', 'none',
      'workplace',
      // Out of the team, the worktrees can go, and it comes back on Claude Code.
      'members', ['developer'], 'workplace', false, 'members', ['developer', 'reviewer'],
      'advanced', 'reviewer-01', 'claude', NONE, NONE, NONE, 'done', 'cancel',
    ];
    const def = defOf(await runTeamMenu(catalog, cwd));
    expect(unfold(notes.find((n) => n.startsWith('Worktrees stay on')))).toContain('On opencode: reviewer-01.');
    // Asked when the team is built and when changed; not while a member needs a folder of its own.
    expect(messages().filter((m) => m.startsWith('Where should'))).toHaveLength(2);
    expect(notes.map(unfold).join('\n')).toContain('A folder each is needed: on opencode, reviewer-01.');
    expect(def).toMatchObject({ worktrees: false, members: [{ name: 'developer-01' }, { name: 'reviewer-01', persona: 'reviewer' }] });
    expect(JSON.stringify(def)).not.toContain('opencode');
    expect(asked.findLast((a) => a.message === 'Program for reviewer-01')!.options![1]).toMatchObject({ value: 'opencode', disabled: true });
  });

  it('shows in a saved team, with the tier table, and keeps its worktrees and its fields when the tier changes', async () => {
    const member = { name: 'reviewer-01', persona: 'reviewer', program: 'opencode', model: 'fake/m1' };
    saveTeamFile(userTeams(), 'mixed', { members: [member], effort: 'max' });
    inRepo();
    answers = ['saved', 'mixed', 'worktrees', 'tier', 'low', 'cancel', 'saveOnly'];
    const result = await runTeamMenu(catalog, cwd);
    expect(notes.some((n) => n.startsWith('Worktrees stay on'))).toBe(true);
    expect(notes.find((n) => /^name +low/m.test(n))).toMatch(/^reviewer-01 +opencode +opencode +opencode$/m);
    expect(notes[0]).toMatch(/^reviewer-01 +reviewer +opencode +–$/m);
    expect(defOf(result).members).toEqual([member]);
    expect(saved('mixed')).toMatchObject({ tier: 'low', members: [member] });
  });
});
