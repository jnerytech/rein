import { describe, expect, it } from 'vitest';
import { textsFor } from '../../src/menu-texts.js';
import { teamHelpText } from '../../src/team/help.js';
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
