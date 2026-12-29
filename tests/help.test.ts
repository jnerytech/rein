import { describe, expect, it } from 'vitest';
import { COMMANDS } from '../src/args.js';
import { helpText } from '../src/help.js';
import { MENU_TEXTS, textsFor } from '../src/menu-texts.js';
import { teamHelpText } from '../src/team/help.js';
import { expectSameHelp, signatures } from './fakes/help.js';

const en = MENU_TEXTS.en;
const pt = textsFor('pt-BR');
const all = helpText(en, 'all');

describe('rein --help', () => {
  it('fits a terminal of 80 by 24 with the prompt after it, and says how to read the rest', () => {
    for (const texts of [en, pt]) {
      const lines = helpText(texts).split('\n');
      expect(lines.length).toBeLessThanOrEqual(22);
      expect(lines.filter((line) => [...line].length > 80)).toEqual([]);
      expect(helpText(texts)).toContain('rein help all');
      expect(helpText(texts)).toContain('rein help <command>');
    }
  });

  it('shows --with-my-setup in the short help, the whole one and the one of rein team, and no --repo-only', () => {
    for (const texts of [en, pt]) {
      for (const text of [helpText(texts), helpText(texts, 'all'), teamHelpText(true, texts)]) {
        expect(text).toContain('--with-my-setup');
        expect(text).not.toContain('--repo-only');
      }
    }
  });

  it('names nothing that the whole help does not explain', () => {
    const words = (text: string) => [...new Set(text.match(/(?<![\w-])--[a-z][a-z-]*|\brein [a-z]+/g))].filter((word) => word !== 'rein help');
    for (const word of words(helpText())) expect(all).toContain(word);
  });

  it('lists the same commands and flags in Portuguese as in English', () => {
    expectSameHelp(helpText(en), helpText(pt));
    expect(signatures(all).length).toBeGreaterThan(30);
    expectSameHelp(all, helpText(pt, 'all'));
  });
});

describe('rein help <command>', () => {
  it.each(Object.keys(COMMANDS))('%s: every line of it in the whole help, and no other command', (command) => {
    const part = helpText(en, command);
    const own = signatures(all).filter((line) => line.split(/[ ]/)[1] === command);
    expect(own.length).toBeGreaterThan(0);
    expect(signatures(part).filter((line) => line.startsWith('rein'))).toEqual(own);
    expect(part.split('\n').length).toBeLessThan(40);
    expect(signatures(helpText(pt, command))).toEqual(signatures(part));
  });

  it('keeps the options and the description under a signature', () => {
    expect(helpText(en, 'project')).toContain('[--specs ignored|tracked]');
    expect(helpText(en, 'note')).toContain('check_file:');
  });
});
