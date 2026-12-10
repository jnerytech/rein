import { describe, expect, it } from 'vitest';
import { parseArgs } from '../../src/args.js';
import { parseTeamArgs } from '../../src/team/args.js';

describe('rein team arguments', () => {
  it('is only a subcommand in first position', () => {
    expect(parseArgs(['team', 'list'], new Set(), {})).toEqual({ action: 'team', argv: ['list'] });
    const forwarded = parseArgs(['--architect', 'team'], new Set(['architect']), {});
    expect(forwarded.action === 'launch' && forwarded.options.passthrough).toEqual(['team']);
  });

  it('parses the subcommands', () => {
    expect(parseTeamArgs([], {})).toEqual({ kind: 'menu' });
    expect(parseTeamArgs(['--help'], {})).toEqual({ kind: 'help' });
    expect(parseTeamArgs(['list'], {})).toEqual({ kind: 'list' });
    expect(parseTeamArgs(['status'], {})).toEqual({ kind: 'status', run: undefined });
    expect(parseTeamArgs(['stop', 'imgx-team-01'], {})).toEqual({ kind: 'stop', run: 'imgx-team-01' });
    expect(parseTeamArgs(['add', 'debugger', '--name', 'dbg', '--run', 'r1'], {})).toEqual({
      kind: 'add',
      persona: 'debugger',
      name: 'dbg',
      run: 'r1',
    });
    expect(parseTeamArgs(['attach', 'tester'], {})).toEqual({ kind: 'attach', member: 'tester', run: undefined });
    expect(parseTeamArgs(['member', 'r1', 'tester'], {})).toEqual({ kind: 'member', run: 'r1', member: 'tester' });
  });

  it('parses resume', () => {
    expect(parseTeamArgs(['resume'], {})).toEqual({ kind: 'resume', run: undefined, printCmd: false });
    expect(parseTeamArgs(['resume', 'imgx-team-01'], {})).toEqual({ kind: 'resume', run: 'imgx-team-01', printCmd: false });
    expect(parseTeamArgs(['resume', '--run', 'r1', '--print-cmd'], {})).toEqual({ kind: 'resume', run: 'r1', printCmd: true });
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
      members: ['reviewer', 'tester'],
      lang: 'pt-BR',
      model: 'sonnet',
      project: false,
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
    expect(() => parseTeamArgs(['--pt'], {})).toThrow(/Name a saved team or pass --members/);
    expect(() => parseTeamArgs(['feature', '--members', 'a'], {})).toThrow(/either a saved team name or --members/);
    expect(() => parseTeamArgs(['--members', 'a', '--project'], {})).toThrow(/--project only applies/);
    expect(() => parseTeamArgs(['--members', 'a', '--mode', 'wild'], {})).toThrow(/--mode must be/);
    expect(() => parseTeamArgs(['add'], {})).toThrow(/Which persona/);
    expect(() => parseTeamArgs(['--members', 'a', '--name', 'stop'], {})).toThrow(/Invalid team name/);
    expect(() => parseTeamArgs(['status', '--bogus'], {})).toThrow(/Unknown option --bogus/);
  });
});
