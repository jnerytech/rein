import { describe, expect, it } from 'vitest';
import { namePrompt, parseNames } from '../../src/team/names.js';

describe('team names from Claude', () => {
  it('describes the project and members in the prompt', () => {
    const prompt = namePrompt(
      { cwd: '/repos/imgx', members: [{ persona: 'architect', description: 'designs before coding' }, { persona: 'tester', description: '' }] },
      'feat/login',
    );
    expect(prompt).toContain('"imgx" (git branch feat/login)');
    expect(prompt).toContain('Members: architect (designs before coding); tester.');
  });

  it('keeps only usable names from the answer', () => {
    const answer = '1. Delta-Crew\n- `lens-pilot`\n\nHere are some names:\nstop\nway-too-long-name-for-a-team\ntrace-forge.\ndelta-crew\nreview-relay\nextra';
    expect(parseNames(answer)).toEqual(['delta-crew', 'lens-pilot', 'trace-forge', 'review-relay']);
  });
});
