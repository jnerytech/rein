import { beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import type { TeamRun } from '../../src/team/registry.js';
import type { OfferDeps } from '../../src/team/context-offer.js';

// ADR 0018: each way into the guided context session of a team hands it the profile of that way: a start the lead's, a resume the recorded one.

const seen: { deps: OfferDeps[]; profile: unknown[] } = { deps: [], profile: [] };

vi.mock('../../src/team/context-offer.js', () => ({
  offerSetup: async (_personas: string[], deps: OfferDeps) => (seen.deps.push(deps), { code: 0 }),
  offerUpdate: async (_run: unknown, deps: OfferDeps) => (seen.deps.push(deps), { code: 0 }),
}));
vi.mock('../../src/team/profiles.js', async (original) => ({ ...(await original<typeof import('../../src/team/profiles.js')>()), guidedProfile: (from: unknown) => (seen.profile.push(from), undefined) }));
vi.mock('../../src/context-session.js', () => ({ guidedContextSession: async (_n: string[], _c: unknown, _l: unknown, profileOf: () => unknown) => (profileOf(), { end: { code: 0 }, kept: [] }) }));
vi.mock('../../src/interactive.js', async (original) => ({ ...(await original<typeof import('../../src/interactive.js')>()), openSessionProject: async () => {} }));
vi.mock('../../src/launch.js', async (original) => ({ ...(await original<typeof import('../../src/launch.js')>()), endLike: () => {} }));

const { carryOutChoice, runTeam } = await import('../../src/team/index.js');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const run = { run: 'repo-team-01', cwd: '/work/repo', options: { lang: 'en' } } as unknown as TeamRun;

/** Runs the session the offer was given, as the offer does, and returns what the profile was asked for. */
async function asked(): Promise<unknown> {
  seen.profile = [];
  await seen.deps.at(-1)!.session(['all']);
  expect(seen.profile).toHaveLength(1);
  return seen.profile[0];
}

describe('the profile of the guided session, by the way into it', () => {
  beforeEach(() => {
    seen.deps = [];
    seen.profile = [];
  });

  it('the menu\'s start gives the team, its choice of profile and the folder', async () => {
    await carryOutChoice({ kind: 'start', confirmed: true, def: teamFromPersonas(['tester']), name: 'forge', profile: { name: 'anima' } } as never, catalog, 'en');
    expect(await asked()).toEqual({ team: 'forge', cwd: process.cwd(), flags: { name: 'anima' } });
  });

  it('the menu\'s resume gives the run, so its lead\'s recorded profile', async () => {
    await carryOutChoice({ kind: 'resume', run, context: true } as never, catalog, 'en');
    expect(await asked()).toEqual({ run });
  });

  it('rein team with --profile gives the same as the menu: the name and the flags', async () => {
    await runTeam(['--members', 'tester', '--name', 'forge', '--profile', 'anima'], catalog, 'en');
    expect(await asked()).toEqual({ team: 'forge', cwd: process.cwd(), flags: { name: 'anima' } });
  });
});
