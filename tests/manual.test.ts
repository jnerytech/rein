import { describe, expect, it } from 'vitest';
import { helpText } from '../src/help.js';
import { reinManual } from '../src/manual.js';

describe('the lead\'s manual', () => {
  const text = reinManual('/repos/imgx');

  it('keeps the team and context commands', () => {
    expect(text).toContain('rein team add');
    expect(text).toContain('rein context edit');
    expect(text).toContain('rein project store');
  });

  it('leaves out the single-session commands, which open a new session', () => {
    expect(text).not.toContain('rein --<persona>');
    expect(text).not.toContain('Interactive menu');
  });

  it('says the lead does not start another team, and what prune needs without a terminal', () => {
    expect(text).toContain('do not start another');
    expect(text).toContain('needs the runs named and `--yes`');
  });
});

describe('the help', () => {
  it('says --last needs a persona', () => {
    expect(helpText()).toMatch(/--last\s+With a persona/);
  });
});
