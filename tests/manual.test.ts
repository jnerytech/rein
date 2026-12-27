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

  it('says where to read the advanced part of the help, in place of it', () => {
    expect(text).toContain('at the end of `rein team --help`');
    expect(text).not.toContain('rein team tell');
    expect(text).not.toMatch(/--profile|--no-env/);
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
  // ADR 0025, section 5.
  it('keeps the other AI programs and the gateway profiles in the part "Advanced" at its end', () => {
    const [basic, advanced, ...more] = helpText(undefined, 'all').split('\nAdvanced:\n');
    expect(more).toEqual([]);
    expect(basic).not.toMatch(/gateway|rein mcp|opencode|profile|--no-env/i);
    expect(helpText()).not.toMatch(/gateway|rein mcp|opencode|profile|--no-env/i);
    for (const part of ['rein mcp [--only', 'rein mcp config', 'rein profile <list|', '--profile <name>', '--no-env']) expect(advanced).toContain(part);
  });

  it('says --last needs a persona', () => {
    for (const topic of [undefined, 'all']) expect(helpText(undefined, topic)).toMatch(/--last\s+With a persona/);
  });
});
