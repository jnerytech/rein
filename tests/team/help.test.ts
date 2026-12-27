import { describe, expect, it, vi } from 'vitest';
import { COMMANDS } from '../../src/args.js';
import { textsFor } from '../../src/menu-texts.js';
import { parseTeamArgs, TEAM_SUBCOMMANDS } from '../../src/team/args.js';
import { teamCommandHelp, teamHelpText } from '../../src/team/help.js';
import { runTeam } from '../../src/team/index.js';
import { expectSameHelp } from '../fakes/help.js';

describe('rein team --help', () => {
  it.each([true, false])('lists the same commands and flags in Portuguese as in English (advanced: %s)', (advanced) => {
    expectSameHelp(teamHelpText(advanced), teamHelpText(advanced, textsFor('pt-BR')));
  });

  it('lists the profile flags of start and of add (ADR 0018, item 8)', () => {
    const text = teamHelpText();
    expect(text).toMatch(/^ {2}--profile <name> .*Gateway profile/m);
    expect(text).toMatch(/^ {2}--profiles a=p,b=q .*member's wins/m);
    expect(text).toMatch(/^ {2}--no-env /m);
    expect(text).toMatch(/--profile <name> .*\n +with add: of a new member/);
  });

  // ADR 0025, section 5.
  it('keeps what a user of a team does not need in the part "Advanced" at its end', () => {
    const [basic, advanced, ...more] = teamHelpText().split('\nAdvanced:\n');
    expect(more).toEqual([]);
    expect(basic).not.toMatch(/gateway|mcp|opencode|profile|rein team tell|another program|--no-env/i);
    for (const part of ['rein team tell <member|lead>', '--profile <name>', '--profiles a=p,b=q', '--no-env']) expect(advanced).toContain(part);
    expect(teamHelpText(false)).toBe(basic!.trimEnd());
  });
});

describe('rein team <command> --help', () => {
  // What rein itself runs: nobody types them, and they have no line in the help.
  const internal = new Set(['lead-session', 'member']);
  const typed = TEAM_SUBCOMMANDS.filter((command) => !internal.has(command));

  it('reads, for help, the subcommands rein knows as words of `rein team`', () => {
    expect([...typed, 'help'].sort()).toEqual([...COMMANDS.team!].sort());
  });

  it.each(typed)('%s: its own usage in each language, and no other command', (command) => {
    for (const texts of [textsFor('en'), textsFor('pt-BR')]) {
      const lines = teamCommandHelp(command, texts).split('\n');
      const usages = lines.filter((line) => line.startsWith('  rein '));
      expect(lines[0]).toBe(texts.help.usage);
      expect(usages.length).toBeGreaterThan(0);
      for (const line of usages) expect(line.startsWith(`  rein team ${command} `)).toBe(true);
      expect(lines.at(-1)).toBe(texts.teamHelp.rest);
    }
  });

  // Whatever stands beside it, the command is not read, let alone run.
  it.each(TEAM_SUBCOMMANDS)('%s: asked for help, is not run', (command) => {
    for (const argv of [[command, '--help'], [command, '-h'], [command, 'one', 'two', '--discard', '--yes', '--all', '--help'], [command, '--help', '--no-such-option', '--run']]) {
      expect(parseTeamArgs(argv, {})).toEqual({ kind: 'help', command });
    }
  });

  it('gives the whole help for what names no subcommand', () => {
    for (const argv of [['--help'], ['help'], ['web', '--help'], ['--members', 'developer', '-h'], ['--lang', '--help']]) {
      expect(parseTeamArgs(argv, {})).toEqual({ kind: 'help' });
    }
    expect(teamCommandHelp(undefined)).toBe(teamHelpText());
    expect(teamCommandHelp('member')).toBe(teamHelpText());
  });

  it('prints it through the command, in the language asked for, with no exit code of a fault', async () => {
    const printed: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => void printed.push(text));
    await runTeam(['prune', '--all', '--yes', '--pt', '--help'], new Map());
    expect(printed.join('\n')).toContain('rein team prune [<run>... | --all]');
    expect(printed.join('\n')).toContain('Todos os comandos e opções');
    expect(process.exitCode).toBeUndefined();
    vi.restoreAllMocks();
  });
});
