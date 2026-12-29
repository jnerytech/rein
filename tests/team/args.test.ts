import { describe, expect, it } from 'vitest';
import { parseArgs } from '../../src/args.js';
import { parseTeamArgs } from '../../src/team/args.js';

describe('rein team arguments', () => {
  it('is only a subcommand in first position', () => {
    expect(parseArgs(['team', 'list'], new Set(), {})).toEqual({ action: 'team', argv: ['list'] });
    const forwarded = parseArgs(['--architect', 'team'], new Set(['architect']), {});
    expect(forwarded.action === 'launch' && forwarded.options.passthrough).toEqual(['team']);
  });

  it('takes the language given before the subcommand, for the menu and for start', () => {
    expect(parseTeamArgs([], {}, 'pt-BR')).toEqual({ kind: 'menu', lang: 'pt-BR' });
    expect(parseTeamArgs(['--members', 'developer'], {}, 'pt-BR')).toMatchObject({ kind: 'start', lang: 'pt-BR' });
    // A flag after the subcommand wins; the subcommands that take no language are unchanged.
    expect(parseTeamArgs(['--lang', 'es'], {}, 'pt-BR')).toEqual({ kind: 'menu', lang: 'es' });
    expect(parseTeamArgs(['list'], {}, 'pt-BR')).toEqual({ kind: 'list' });
  });

  it('takes --no-worktrees to start a team in the shared folder', () => {
    expect(parseTeamArgs(['--members', 'developer'], {})).not.toHaveProperty('noWorktrees');
    expect(parseTeamArgs(['--members', 'developer', '--no-worktrees'], {})).toMatchObject({ kind: 'start', noWorktrees: true });
  });

  it('takes a list as PowerShell hands on an unquoted one, separated by spaces', () => {
    // `--members developer,reviewer --quota 5h=80,7d=60` typed there reaches node as these.
    const typed = ['--dynamic', '--members', 'developer reviewer', '--allow=tester architect', '--quota', '5h=80 7d=60', '--quota-margins', '5h=15 8 3',
      '--max-model-calls', 'warn=100 stop=200', '--profiles', 'developer=a reviewer=b'];
    const quoted = ['--dynamic', '--members', 'developer,reviewer', '--allow=tester, architect', '--quota', '5h=80, 7d=60', '--quota-margins', '5h=15,8,3',
      '--max-model-calls', 'warn=100,stop=200', '--profiles', 'developer=a,reviewer=b'];
    expect(parseTeamArgs(typed, {})).toEqual(parseTeamArgs(quoted, {}));
    expect(parseTeamArgs(typed, {})).toMatchObject({ members: ['developer', 'reviewer'], allow: ['tester', 'architect'], profile: { members: { developer: 'a', reviewer: 'b' } } });
    // A space after `=` belongs to its value, as before; two numbers are still not one.
    expect(parseTeamArgs(['--members', 'developer', '--quota', '5h= 80'], {})).toEqual(parseTeamArgs(['--members', 'developer', '--quota', '5h=80'], {}));
    // Blanks around the whole value are no separator.
    for (const flag of ['--quota', '--max-model-calls']) {
      const value = flag === '--quota' ? '5h=80' : 'warn=100';
      expect(parseTeamArgs(['--members', 'developer', flag, ` ${value} `], {})).toEqual(parseTeamArgs(['--members', 'developer', flag, value], {}));
    }
    expect(() => parseTeamArgs(['--members', 'developer', '--quota', '80 90'], {})).toThrow();
  });

  it('parses the subcommands', () => {
    expect(parseTeamArgs([], {})).toEqual({ kind: 'menu' });
    // A language alone opens the menu in it; REIN_LANG is the menu's to read.
    expect(parseTeamArgs(['--pt'], {})).toEqual({ kind: 'menu', lang: 'pt-BR' });
    expect(parseTeamArgs(['--lang', 'pt-BR'], {})).toEqual({ kind: 'menu', lang: 'pt-BR' });
    expect(parseTeamArgs(['--lang=es'], { REIN_LANG: 'pt-BR' })).toEqual({ kind: 'menu', lang: 'es' });
    expect(parseTeamArgs(['--help'], {})).toEqual({ kind: 'help' });
    expect(parseTeamArgs(['list'], {})).toEqual({ kind: 'list' });
    expect(parseTeamArgs(['status'], {})).toEqual({ kind: 'status', run: undefined });
    expect(parseTeamArgs(['stop', 'imgx-team-01'], {})).toEqual({ kind: 'stop', run: 'imgx-team-01' });
    expect(parseTeamArgs(['prune'], {})).toEqual({ kind: 'prune', runs: [], all: false, yes: false, dryRun: false, discard: false });
    expect(parseTeamArgs(['prune', 'a-team-01', 'a-team-02', '--yes'], {})).toEqual({ kind: 'prune', runs: ['a-team-01', 'a-team-02'], all: false, yes: true, dryRun: false, discard: false });
    expect(parseTeamArgs(['prune', '--dry-run', '--run', 'a-team-01'], {})).toEqual({ kind: 'prune', runs: ['a-team-01'], all: false, yes: false, dryRun: true, discard: false });
    expect(() => parseTeamArgs(['prune', '--force'], {})).toThrow(/Unknown option --force/);
    expect(parseTeamArgs(['prune', '--all'], {})).toMatchObject({ kind: 'prune', runs: [], all: true });
    expect(() => parseTeamArgs(['prune', 'a-team-01', '--all'], {})).toThrow(/not both/);
    expect(parseTeamArgs(['add', 'debugger', '--name', 'dbg', '--run', 'r1'], {})).toEqual({
      kind: 'add',
      target: 'debugger',
      name: 'dbg',
      run: 'r1',
      fresh: false,
      printCmd: false,
    });
    expect(parseTeamArgs(['add', 'tester'], {})).toEqual({ kind: 'add', target: 'tester', name: undefined, run: undefined, fresh: false, printCmd: false });
    expect(parseTeamArgs(['add', 'tester', '--print-cmd'], {})).toMatchObject({ target: 'tester', printCmd: true });
    expect(parseTeamArgs(['add', 'tester-01'], {})).toMatchObject({ target: 'tester-01', fresh: false });
    expect(parseTeamArgs(['add', 'tester', '--new'], {})).toMatchObject({ target: 'tester', fresh: true });
    expect(parseTeamArgs(['add', 'tester', '--program', 'opencode', '--model=nvidia/nvidia/nemotron', '--effort', 'high'], {})).toMatchObject({ program: { model: 'nvidia/nvidia/nemotron', effort: 'high' } });
    for (const [argv, why] of [
      [['--program', 'codex', '--model', 'a/b'], /--program takes opencode/],
      [['--program', 'opencode'], /needs a model/],
      [['--model', 'a/b'], /go with --program/],
      [['--effort', 'high'], /go with --program/],
      [['--program', 'opencode', '--model', 'nemotron'], /names no provider/],
      [['--program', 'opencode', '--model', 'a/b', '--effort', 'very high'], /--effort takes a variant/],
      [['--program', 'opencode', '--model', 'a/b', '--profile', 'work'], /--profile is Claude Code's/],
      [['--program', 'opencode', '--model', 'a/b', '--autocompact', '200k'], /--autocompact is Claude Code's/],
    ] as const) {
      expect(() => parseTeamArgs(['add', 'tester', ...argv], {})).toThrow(why);
    }
    expect(parseTeamArgs(['add', 'tester', '--new', '--name', 'x'], {})).toMatchObject({ target: 'tester', fresh: true, name: 'x' });
    expect(() => parseTeamArgs(['status', '--new'], {})).toThrow(/Unknown option --new/);
    expect(parseTeamArgs(['attach', 'tester'], {})).toEqual({ kind: 'attach', member: 'tester', run: undefined });
    // With no name, the lead.
    expect(parseTeamArgs(['attach', '--run', 'x-01'], {})).toEqual({ kind: 'attach', member: undefined, run: 'x-01' });
    expect(() => parseTeamArgs(['attach', 'a', 'b'], {})).toThrow('rein team attach [<member>|lead]');
    expect(parseTeamArgs(['member', 'r1', 'tester'], {})).toEqual({ kind: 'member', run: 'r1', member: 'tester', revived: false });
    expect(parseTeamArgs(['member', 'r1', 'tester', '--revived', '2026-12-10T12:00:00.000Z'], {})).toEqual({
      kind: 'member',
      run: 'r1',
      member: 'tester',
      revived: true,
      removedAt: '2026-12-10T12:00:00.000Z',
    });
    expect(parseTeamArgs(['member', 'r1', 'tester', '--revived'], {})).toEqual({ kind: 'member', run: 'r1', member: 'tester', revived: true });
    expect(() => parseTeamArgs(['member', 'r1', 'tester', '--bogus'], {})).toThrow(/internal/);
    expect(parseTeamArgs(['member', 'r1', 'tester', '--refreshed'], {})).toEqual({ kind: 'member', run: 'r1', member: 'tester', revived: false, refreshed: true });
    const refresh = { kind: 'refresh', all: false, force: false, run: undefined };
    expect(parseTeamArgs(['refresh', 'tester', 'developer-01'], {})).toEqual({ ...refresh, members: ['tester', 'developer-01'] });
    expect(parseTeamArgs(['refresh', '--all', '--force', '--run', 'r1'], {})).toEqual({ ...refresh, members: [], all: true, force: true, run: 'r1' });
    expect(() => parseTeamArgs(['refresh'], {})).toThrow(/Which member/);
    expect(() => parseTeamArgs(['refresh', 'tester', '--all'], {})).toThrow(/not both/);
  });

  it('parses remove', () => {
    expect(parseTeamArgs(['remove', 'tester-01'], {})).toEqual({ kind: 'remove', member: 'tester-01', run: undefined, discard: false });
    expect(parseTeamArgs(['remove', 'tester', '--run', 'r1'], {})).toEqual({ kind: 'remove', member: 'tester', run: 'r1', discard: false });
    expect(parseTeamArgs(['remove', 'tester', '--discard'], {})).toEqual({ kind: 'remove', member: 'tester', run: undefined, discard: true });
    expect(parseTeamArgs(['sweep'], {})).toEqual({ kind: 'sweep', members: [], run: undefined });
    expect(parseTeamArgs(['sweep', 'developer-01', 'tester', '--run', 'r1'], {})).toEqual({ kind: 'sweep', members: ['developer-01', 'tester'], run: 'r1' });
    expect(parseTeamArgs(['prune', '--discard', 'a-team-01'], {})).toMatchObject({ kind: 'prune', runs: ['a-team-01'], discard: true });
    expect(() => parseTeamArgs(['remove'], {})).toThrow(/Which member/);
    expect(() => parseTeamArgs(['--members', 'a', '--name', 'remove'], {})).toThrow(/Invalid team name/);
    expect(() => parseTeamArgs(['--members', 'a', '--name', 'copy'], {})).toThrow(/Invalid team name/);
  });

  it('parses dynamic teams', () => {
    expect(parseTeamArgs(['--dynamic'], {})).toMatchObject({ kind: 'start', dynamic: true });
    expect(
      parseTeamArgs(
        ['--dynamic', '--members', 'developer', '--max', '3', '--allow', 'developer, reviewer', '--recruit-model', 'sonnet', '--recruit-effort=medium'],
        {},
      ),
    ).toMatchObject({
      dynamic: true,
      members: ['developer'],
      max: 3,
      allow: ['developer', 'reviewer'],
      recruitModel: 'sonnet',
      recruitEffort: 'medium',
    });
    expect(parseTeamArgs(['feature', '--dynamic'], {})).toMatchObject({ team: 'feature', dynamic: true });
    expect(parseTeamArgs(['--members', 'a'], {})).toMatchObject({ dynamic: false });
  });

  it('rejects dynamic limits without --dynamic', () => {
    expect(() => parseTeamArgs(['--members', 'a', '--max', '2'], {})).toThrow('--max only applies together with --dynamic.');
    expect(() => parseTeamArgs(['--members', 'a', '--allow', 'b'], {})).toThrow('--allow only applies');
    expect(() => parseTeamArgs(['--members', 'a', '--recruit-model', 'haiku'], {})).toThrow('--recruit-model only applies');
    expect(() => parseTeamArgs(['--members', 'a', '--recruit-effort', 'low'], {})).toThrow('--recruit-effort only applies');
    expect(() => parseTeamArgs(['--dynamic', '--max', '0'], {})).toThrow(/--max must be a whole number/);
    expect(() => parseTeamArgs(['--dynamic', '--max', 'two'], {})).toThrow(/--max must be a whole number/);
  });

  it('parses resume', () => {
    expect(parseTeamArgs(['resume'], {})).toEqual({ kind: 'resume', run: undefined, printCmd: false, context: false });
    expect(parseTeamArgs(['resume', 'imgx-team-01'], {})).toEqual({ kind: 'resume', run: 'imgx-team-01', printCmd: false, context: false });
    expect(parseTeamArgs(['resume', '--run', 'r1', '--print-cmd'], {})).toEqual({ kind: 'resume', run: 'r1', printCmd: true, context: false });
    expect(parseTeamArgs(['resume', '--context'], {})).toEqual({ kind: 'resume', run: undefined, printCmd: false, context: true });
    expect(parseTeamArgs(['resume', 'r1', '--with-my-setup'], {})).toEqual({ kind: 'resume', run: 'r1', printCmd: false, context: false, withMySetup: true });
    expect(() => parseTeamArgs(['resume', '--context', '--print-cmd'], {})).toThrow('--context does not go with --print-cmd');
    // The session settings come from the run record.
    for (const flag of ['--model', '--effort', '--mode', '--lang']) {
      expect(() => parseTeamArgs(['resume', flag, 'x'], {})).toThrow(`Unknown option ${flag}`);
    }
    expect(() => parseTeamArgs(['status', '--print-cmd'], {})).toThrow(/Unknown option --print-cmd/);
    expect(() => parseTeamArgs(['--members', 'a', '--name', 'resume'], {})).toThrow(/Invalid team name/);
  });

  it('parses starting a team', () => {
    expect(parseTeamArgs(['--members', 'reviewer,tester', '--pt', '--model', 'sonnet', '--print-cmd'], {})).toEqual({
      kind: 'start',
      dynamic: false,
      members: ['reviewer', 'tester'],
      lang: 'pt-BR',
      model: 'sonnet',
      project: false,
      user: false,
      printCmd: true,
    });
    expect(parseTeamArgs(['feature', '--safe'], { REIN_LANG: 'pt-BR' })).toMatchObject({
      kind: 'start',
      team: 'feature',
      permission: 'default',
      lang: 'pt-BR',
    });
    expect(parseTeamArgs(['--members=a', '--save', 'x', '--project'], {})).toMatchObject({ save: 'x', project: true });
    expect(parseTeamArgs(['--members', 'a', '--name', 'design-review'], {})).toMatchObject({ name: 'design-review' });
  });

  it('rejects bad combinations', () => {
    expect(() => parseTeamArgs(['--pt', '--print-cmd'], {})).toThrow(/Name a saved team, or pass --members or --dynamic/);
    expect(() => parseTeamArgs(['feature', '--members', 'a'], {})).toThrow(/either a saved team name or --members/);
    expect(() => parseTeamArgs(['--members', 'a', '--project'], {})).toThrow(/--project only applies/);
    expect(() => parseTeamArgs(['--members', 'a', '--mode', 'wild'], {})).toThrow(/--mode must be/);
    expect(() => parseTeamArgs(['add'], {})).toThrow(/Which persona/);
    expect(() => parseTeamArgs(['--members', 'a', '--name', 'stop'], {})).toThrow(/Invalid team name/);
    expect(() => parseTeamArgs(['status', '--bogus'], {})).toThrow(/Unknown option --bogus/);
    // The lead always leads (ADR 0004): no option picks the leader's persona.
    expect(() => parseTeamArgs(['--members', 'tester', '--coordinator', 'x'], {})).toThrow('Unknown option --coordinator. See rein team --help.');
    expect(() => parseTeamArgs(['--dynamic', '--lead', 'x'], {})).toThrow(/Unknown option --lead/);
  });
});

describe('rein team status --json', () => {
  it('is taken by status alone', () => {
    expect(parseTeamArgs(['status', '--json'], {})).toEqual({ kind: 'status', run: undefined, json: true });
    expect(parseTeamArgs(['status', 'shop-team-01', '--json'], {})).toEqual({ kind: 'status', run: 'shop-team-01', json: true });
    expect(parseTeamArgs(['status'], {})).not.toHaveProperty('json');
    expect(() => parseTeamArgs(['stop', '--json'], {})).toThrow(/Unknown option --json/);
  });
});
