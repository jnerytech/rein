import { describe, expect, it } from 'vitest';
import { LocalizedError, parseArgs } from '../src/args.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { nearCommand } from '../src/near-command.js';
import { runTeam } from '../src/team/index.js';

// A word rein does not know goes to claude as the first prompt, with permissions skipped: a slip of the keyboard must not.

const PERSONAS = new Set(['architect']);

describe('a lone word that is almost a command of rein', () => {
  it.each([['tema', 'team'], ['taem', 'team'], ['teams', 'team'], ['Team', 'team'], ['contxt', 'context'], ['perosna', 'persona'], ['profiel', 'profile'], ['projects', 'project'], ['memroy', 'memory'], ['notes', 'note'], ['opncode', 'opencode'], ['mpc', 'mcp']])('%s stops, and names %s', (word, command) => {
    let said: LocalizedError | undefined;
    try {
      parseArgs([word], PERSONAS, {});
    } catch (err) {
      said = err as LocalizedError;
    }
    for (const lang of ['en', 'pt-BR'] as const) {
      expect(said?.localized(MENU_TEXTS[lang])).toContain(`rein ${command}?`);
      expect(said?.localized(MENU_TEXTS[lang])).toContain(`rein -- ${word}`);
    }
  });

  it.each([[['--safe', 'tema']], [['--lang', 'pt-BR', 'tema']], [['--print-cmd', 'tema']]])('stops with flags of rein around it too: %j', (argv) => {
    expect(() => parseArgs(argv, PERSONAS, {})).toThrow(LocalizedError);
  });

  it.each([[['test']], [['hi']], [['continue']], [['review']], [['fix the tema']], [['tema', 'status']], [['--', 'tema']], [['--architect', 'tema']], [['-p', 'tema']], [['--resume=tema']]])('leaves a prompt alone: %j', (argv) => {
    expect(parseArgs(argv, PERSONAS, {}).action).toBe('launch');
  });
});

describe('the nearest command', () => {
  it('is the closest one, and none for a word that is far from all', () => {
    expect(nearCommand('statsu', ['stop', 'status', 'set'])).toBe('status');
    expect(nearCommand('resme', ['remove', 'resume'])).toBe('resume');
    expect(nearCommand('payments', ['stop', 'status', 'set'])).toBeUndefined();
  });
});

describe('a team that is not saved', () => {
  it('is told apart from a mistyped subcommand, never one that rein gives itself', async () => {
    await expect(runTeam(['statsu'], new Map(), 'en')).rejects.toSatisfy((err) => err instanceof LocalizedError && err.localized(MENU_TEXTS.en).includes('rein team status?'));
    for (const name of ['payments', 'members']) await expect(runTeam([name], new Map(), 'en')).rejects.toThrow(`No saved team "${name}". See rein team list.`);
  });
});
