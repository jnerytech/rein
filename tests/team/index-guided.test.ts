import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeConfigDir } from '../../src/claude-store.js';
import { claudeKey } from '../fakes/claude-key.js';
import { write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { findTeam, saveTeam, teamFromPersonas } from '../../src/team/definition.js';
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
const checks = vi.hoisted(() => ({ asked: [] as unknown[] }));
vi.mock('../../src/team/start-opencode.js', async (original) => ({
  ...(await original<typeof import('../../src/team/start-opencode.js')>()),
  prepareProgramStart: async (def: { members: { program?: string }[] }, place: unknown) => {
    if (!def.members.some((member) => member.program !== undefined)) return undefined;
    checks.asked.push(place);
    throw new Error('nvidia was not allowed');
  },
}));
vi.mock('../../src/session-project.js', async (original) => ({ ...(await original<typeof import('../../src/session-project.js')>()), openSessionProject: async () => {} }));
vi.mock('../../src/launch.js', async (original) => ({ ...(await original<typeof import('../../src/launch.js')>()), endLike: () => {} }));

const { carryOutChoice, runTeam } = await import('../../src/team/index.js');
// A machine with no claude, such as GitHub's, starts no team.
process.env.REIN_CLAUDE_BIN = process.execPath;
// And its members start in yolo only where Claude Code's warning about it was accepted, in a folder it trusts.
process.env.CLAUDE_CONFIG_DIR = tmpDir('rein-guided-claude-');
write(join(claudeConfigDir(), '.claude.json'), JSON.stringify({ projects: { [claudeKey(process.cwd())]: { hasTrustDialogAccepted: true } } }));
write(join(claudeConfigDir(), 'settings.json'), '{"skipDangerousModePermissionPrompt":true}');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const run = { run: 'repo-team-01', cwd: '/work/repo', options: { lang: 'en', repoOnly: false } } as unknown as TeamRun;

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
    await carryOutChoice({ kind: 'start', confirmed: true, def: teamFromPersonas(['tester']), name: 'forge', profile: { name: 'acme' } } as never, catalog, 'en');
    expect(await asked()).toEqual({ team: 'forge', cwd: process.cwd(), flags: { name: 'acme' } });
  });

  it('the menu\'s resume gives the run, so its lead\'s recorded profile', async () => {
    await carryOutChoice({ kind: 'resume', run, context: true } as never, catalog, 'en');
    expect(await asked()).toEqual({ run });
  });

  it('rein team with --profile gives the same as the menu: the name and the flags', async () => {
    await runTeam(['--members', 'tester', '--name', 'forge', '--profile', 'acme'], catalog, 'en');
    expect(await asked()).toEqual({ team: 'forge', cwd: process.cwd(), flags: { name: 'acme' } });
  });
});

describe('the name of a team started with none', () => {
  beforeEach(() => {
    seen.deps = [];
    seen.profile = [];
  });

  /** The name the start goes by, and what it said of it. */
  async function started(...args: string[]): Promise<{ name: string; said: string }> {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    await runTeam([...args, '--profile', 'acme'], catalog, 'en');
    const { team } = (await asked()) as { team: string };
    const lines = said.mock.calls.join('\n');
    said.mockRestore();
    return { name: team, said: lines };
  }

  it.each([['--members', 'tester'], ['--dynamic']])('is a random one, said as it starts (%s)', async (...args) => {
    vi.spyOn(Math, 'random').mockReturnValueOnce(0);
    expect(await started(...args)).toEqual({ name: 'amber-otter', said: 'rein: this team is amber-otter; choose its name with --name' });
  });

  it('is not drawn when --name gives one, or a saved team has its own', async () => {
    expect(await started('--members', 'tester', '--name', 'forge')).toEqual({ name: 'forge', said: '' });
    saveTeam('mine', teamFromPersonas(['tester']), 'user');
    expect(await started('mine')).toEqual({ name: 'mine', said: '' });
  });
});

// ADR 0021, step 2c: the person is asked before the team is saved, its project recorded or its context offered.
describe('a team with a member on opencode that is not accepted', () => {
  const def = { members: [{ name: 'reviewer-01', persona: 'reviewer', program: 'opencode' as const, model: 'nvidia/some-model' }] };
  beforeEach(() => {
    seen.deps = [];
    checks.asked = [];
    saveTeam('mixed', def, 'user');
  });

  it('is asked about and stopped first, by its name and from the menu', async () => {
    await expect(runTeam(['mixed', '--save', 'copy'], catalog, 'en')).rejects.toThrow('nvidia was not allowed');
    await expect(carryOutChoice({ kind: 'start', confirmed: true, def, name: 'mixed' } as never, catalog, 'en')).rejects.toThrow('nvidia was not allowed');
    const place = { team: 'mixed', cwd: process.cwd(), projectFile: undefined };
    expect(checks.asked).toEqual([place, place]);
    expect(seen.deps).toEqual([]);
    expect(findTeam('copy')).toBeUndefined();
  });
});
