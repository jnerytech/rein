/**
 * The name rein gives a team that has none: an adjective and an animal, as `calm-otter`. English words in both languages,
 * since the name goes into folders, branches and session names. Words with a second sense in English or Portuguese that
 * would offend are left out.
 */
import { listTeams } from './definition.js';
import { listRuns, sameProject } from './registry.js';

export const ADJECTIVES = [
  'amber', 'bold', 'brave', 'bright', 'brisk', 'calm', 'careful', 'clear', 'clever', 'cosmic',
  'cozy', 'crisp', 'curious', 'daring', 'deft', 'eager', 'early', 'fair', 'fleet', 'fond',
  'gentle', 'glad', 'golden', 'grand', 'happy', 'hardy', 'honest', 'humble', 'jolly', 'keen',
  'kind', 'lively', 'loyal', 'lucky', 'lunar', 'mellow', 'merry', 'mighty', 'misty', 'modest',
  'neat', 'nimble', 'noble', 'plucky', 'polite', 'proud', 'quick', 'quiet', 'rapid', 'ready',
  'royal', 'rustic', 'serene', 'sharp', 'silent', 'silver', 'sleek', 'smart', 'snug', 'solar',
];

export const ANIMALS = [
  'otter', 'falcon', 'heron', 'lynx', 'badger', 'puffin', 'dolphin', 'panda', 'koala', 'tiger',
  'lion', 'wolf', 'fox', 'bear', 'owl', 'hawk', 'eagle', 'raven', 'robin', 'swan',
  'crane', 'finch', 'lark', 'wren', 'sparrow', 'kestrel', 'osprey', 'condor', 'ibis', 'toucan',
  'parrot', 'macaw', 'penguin', 'seal', 'orca', 'narwhal', 'marlin', 'salmon', 'trout', 'turtle',
  'gecko', 'iguana', 'newt', 'bison', 'moose', 'elk', 'ibex', 'gazelle', 'zebra', 'giraffe',
  'jaguar', 'puma', 'leopard', 'cheetah', 'ocelot', 'meerkat', 'wombat', 'quokka', 'alpaca', 'hedgehog',
];

/** The names a new team of the folder `cwd` should not take: the saved teams', and those of its runs. */
export function takenTeamNames(cwd: string): Set<string> {
  return new Set([...listTeams(cwd).map((team) => team.name), ...listRuns().filter((run) => sameProject(run.cwd, cwd)).map((run) => run.team)]);
}

/** A name that is not in `taken`. When every pair is, one of them all the same. */
export function randomTeamName(taken: ReadonlySet<string>, random: () => number = Math.random): string {
  const count = ADJECTIVES.length * ANIMALS.length;
  const start = Math.floor(random() * count);
  const at = (place: number): string => `${ADJECTIVES[Math.floor(place / ANIMALS.length)]}-${ANIMALS[place % ANIMALS.length]}`;
  for (let step = 0; step < count; step++) {
    const name = at((start + step) % count);
    if (!taken.has(name)) return name;
  }
  return at(start);
}
