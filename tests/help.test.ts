import { describe, expect, it } from 'vitest';
import { helpText } from '../src/help.js';
import { textsFor } from '../src/menu-texts.js';
import { expectSameHelp, signatures } from './fakes/help.js';

describe('rein --help', () => {
  it('lists the same commands and flags in Portuguese as in English', () => {
    expect(signatures(helpText()).length).toBeGreaterThan(30);
    expectSameHelp(helpText(), helpText(textsFor('pt-BR')));
  });
});
