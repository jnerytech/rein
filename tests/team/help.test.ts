import { describe, expect, it } from 'vitest';
import { teamHelpText } from '../../src/team/help.js';

describe('rein team --help', () => {
  it('lists the profile flags of start and of add (ADR 0018, item 8)', () => {
    const text = teamHelpText();
    expect(text).toMatch(/^ {2}--profile <name> .*gateway profile/m);
    expect(text).toMatch(/^ {2}--profiles a=p,b=q .*member's wins/m);
    expect(text).toMatch(/^ {2}--no-env /m);
    expect(text).toMatch(/rein team add <persona\|member>.*--profile <name>/);
  });
});
