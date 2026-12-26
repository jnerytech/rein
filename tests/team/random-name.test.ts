import { describe, expect, it } from 'vitest';
import { isValidName, RESERVED_TEAM_NAMES } from '../../src/team/definition.js';
import { ADJECTIVES, ANIMALS, randomTeamName } from '../../src/team/random-name.js';

/** Every pair, in the order a draw of `place / total` gives them. */
const every = ADJECTIVES.flatMap((adjective) => ANIMALS.map((animal) => `${adjective}-${animal}`));

describe('randomTeamName', () => {
  it('has enough words, none twice', () => {
    for (const words of [ADJECTIVES, ANIMALS]) {
      expect(words.length).toBeGreaterThanOrEqual(60);
      expect(new Set(words).size).toBe(words.length);
    }
  });

  it('gives only names a team can have, of at most 20 characters', () => {
    expect(every.filter((name) => !isValidName(name) || RESERVED_TEAM_NAMES.has(name) || name.length > 20)).toEqual([]);
  });

  it('takes the pair the random number points at', () => {
    expect(randomTeamName(new Set(), () => 0)).toBe(every[0]);
    expect(randomTeamName(new Set(), () => 0.5)).toBe(every[every.length / 2]);
    expect(randomTeamName(new Set(), () => 0.999999)).toBe(every.at(-1));
  });

  it('passes over the names taken, from the last pair to the first too', () => {
    expect(randomTeamName(new Set([every[0]!, every[1]!]), () => 0)).toBe(every[2]);
    expect(randomTeamName(new Set([every.at(-1)!]), () => 0.999999)).toBe(every[0]);
  });

  it('still gives a name when every pair is taken', () => {
    expect(randomTeamName(new Set(every), () => 0)).toBe(every[0]);
  });
});
