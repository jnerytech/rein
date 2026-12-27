import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { realGit } from '../../src/git-port.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { validateTeam, type MemberDef, type TeamDef } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { isAccepted } from '../../src/team/opencode/consent.js';
import type { Reason } from '../../src/team/opencode/isolation.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { prepareProgramStart } from '../../src/team/start-opencode.js';
import { fakePorts } from '../fakes/ports.js';
import { GIT_ENV, sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// Whether this machine can hide the user's logins is not the test's: each says so itself.
vi.mock('../../src/team/opencode/isolation.js', async (original) => ({ ...(await original<typeof import('../../src/team/opencode/isolation.js')>()), isolationReasons: () => ['platform'] }));

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const MODEL = 'nvidia/some-model';
const HOSTS: Record<string, string> = { nvidia: 'api.nvidia.example', groq: 'api.groq.example' };
const onOpencode = (name: string, persona: string, fields: Partial<MemberDef> = {}): MemberDef => ({ name, persona, program: 'opencode', model: MODEL, ...fields });
const teamOf = (...members: MemberDef[]): TeamDef => ({ members, lang: 'en' });

/** A project, and the answers of a person at its questions: a yes to each, unless `answer` says otherwise. */
function project({ git = true, vars = {} as NodeJS.ProcessEnv, answer = (_question: string): boolean => true } = {}) {
  const base = realpathSync(tmpDir('rein-start-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base, PATH: process.env.PATH, ...GIT_ENV, ...vars };
  const fake = fakePorts(new Date(), env);
  const { runs, sessions } = realPorts(env);
  const asked: string[] = [];
  const ports: TeamPorts = { ...fake, runs, sessions, ask: (question) => (asked.push(question), answer(question)), ...(git ? { git: realGit(env) } : {}) };
  if (git) {
    sh(cwd, 'init', '-q', '-b', 'main');
    write(join(cwd, 'a.txt'), 'a');
    sh(cwd, 'add', '.');
    sh(cwd, 'commit', '-q', '-m', 'a');
  }
  const servers: string[] = [];
  const hosts = { ...HOSTS };
  const prepare = (def: TeamDef, { reasons = ['platform'] as Reason[], projectFile = undefined as string | undefined } = {}) => {
    validateTeam(def, new Set(catalog.keys()));
    const addressesOf = async ({ provider }: { provider: string }): Promise<string[]> => {
      servers.push(provider);
      if (!hosts[provider]) throw new Error(`the provider "${provider}" has no login here`);
      return [hosts[provider]];
    };
    return prepareProgramStart(def, { team: 'team', cwd, projectFile }, ports, addressesOf, () => reasons);
  };
  /** Nothing of a team: no record, session, branch or worktree. */
  const untouched = (): void => {
    expect(runs.list()).toEqual([]);
    expect(fake.host.starts).toEqual([]);
    expect(readdirSync(cwd).filter((name) => name !== '.git')).toEqual(git ? ['a.txt'] : []);
    if (git) expect(execFileSync('git', ['branch', '--format=%(refname:short)'], { cwd, encoding: 'utf8' }).trim()).toBe('main');
  };
  return { cwd, env, fake, ports, runs, asked, servers, hosts, prepare, untouched };
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('what is asked before a team with members on opencode is made', () => {
  it('says what the file asks for before the first question, and asks once for each provider', async () => {
    const said: number[] = [];
    const p = project({ answer: () => (said.push(p.fake.warnings.length), true) });
    const def = teamOf(onOpencode('reviewer-01', 'reviewer'), onOpencode('tester-01', 'tester'), onOpencode('docs-01', 'tech-writer', { model: 'groq/fast' }));
    await p.prepare(def, { projectFile: '.rein/teams/x.json' });
    expect(p.servers).toEqual(['nvidia', 'groq']);
    // The limits of this system, then each company.
    expect(p.asked).toHaveLength(3);
    expect(p.asked[1]).toContain('api.nvidia.example');
    expect(p.asked[2]).toContain('api.groq.example');
    expect(said[0]).toBe(3);
    expect(p.fake.warnings[0]).toContain("the project's team file (.rein/teams/x.json) has reviewer-01 on opencode, with the model nvidia/some-model");
    p.untouched();
  });

  it('says before the first question that the mode of the team is not for them, unless that is yolo', async () => {
    const said: string[][] = [];
    const p = project({ answer: () => (said.push([...p.fake.warnings]), true) });
    const line = 'rein: The Claude Code sessions run in default mode. A member on opencode does not follow it: it runs without asking, within the limits rein sets for it.';
    await p.prepare({ ...teamOf(onOpencode('reviewer-01', 'reviewer')), permission: 'default' });
    expect(said[0]).toContain(line);
    await p.prepare(teamOf(onOpencode('reviewer-01', 'reviewer')));
    expect(p.fake.warnings.filter((w) => w === line)).toHaveLength(1);
  });

  it('asks nothing again, and says so, until the address changes', async () => {
    const p = project();
    const def = teamOf(onOpencode('reviewer-01', 'reviewer'));
    await p.prepare(def, { reasons: [] });
    expect(p.asked).toHaveLength(1);
    await p.prepare(def, { reasons: [] });
    expect(p.asked).toHaveLength(1);
    expect(p.fake.warnings.at(-1)).toContain('nvidia (api.nvidia.example) was accepted before in this project');
    p.hosts.nvidia = 'elsewhere.example';
    await p.prepare(def, { reasons: [] });
    expect(p.asked).toHaveLength(2);
    expect(p.asked[1]).toContain('elsewhere.example');
  });

  it('makes nothing after a no, and keeps the yes to another company', async () => {
    const p = project({ answer: (question) => !question.includes('groq') });
    const def = teamOf(onOpencode('reviewer-01', 'reviewer'), onOpencode('docs-01', 'tech-writer', { model: 'groq/fast' }));
    await expect(p.prepare(def, { reasons: [] })).rejects.toThrow(/groq was not allowed\. docs-01 runs on opencode, so the team was not started/);
    p.untouched();
    expect(isAccepted(p.cwd, 'nvidia', 'api.nvidia.example', p.env)).toBe(true);
    expect(isAccepted(p.cwd, 'groq', 'api.groq.example', p.env)).toBe(false);
  });

  it('makes nothing, and asks for no provider, when one has no login', async () => {
    const p = project();
    const def = teamOf(onOpencode('reviewer-01', 'reviewer'), onOpencode('docs-01', 'tech-writer', { model: 'other/m' }));
    await expect(p.prepare(def, { reasons: [] })).rejects.toThrow(/"other" has no login here.*docs-01/);
    expect(p.asked).toEqual([]);
    p.untouched();
  });

  it('refuses inside a session what nobody accepted, with the command for a person', async () => {
    const p = project({ vars: { CLAUDECODE: '1' } });
    const def = teamOf(onOpencode('reviewer-01', 'reviewer'));
    await expect(p.prepare(def, { reasons: [] })).rejects.toThrow('rein team team');
    await expect(p.prepare(def)).rejects.toThrow('rein team team');
    expect(p.asked).toEqual([]);
    p.untouched();
  });

  it('starts no server without the hub, or without a place for an isolated member', async () => {
    const off = project({ vars: { REIN_HUB: 'off' } });
    await expect(off.prepare(teamOf(onOpencode('reviewer-01', 'reviewer')))).rejects.toThrow('without the hub');
    const noGit = project({ git: false });
    await expect(noGit.prepare(teamOf(onOpencode('reviewer-01', 'reviewer')), { reasons: [] })).rejects.toThrow('needs a team with worktrees');
    expect([...off.servers, ...noGit.servers, ...off.asked, ...noGit.asked]).toEqual([]);
  });

  it('checks nothing for a team that is all on Claude Code', async () => {
    const p = project({ vars: { REIN_HUB: 'off' } });
    expect(await p.prepare(teamOf({ name: 'reviewer-01', persona: 'reviewer' }))).toBeUndefined();
    expect(p.fake.warnings).toEqual([]);
  });
});

describe('the start of a team with members on opencode', () => {
  const DEF: TeamDef = { ...teamOf({ name: 'tester-01', persona: 'tester' }, onOpencode('reviewer-01', 'reviewer', { effort: 'low' })), model: 'opus', effort: 'max', tier: 'high', autocompact: '500k' };

  it.each([true, false])("records its own model and session, and nothing of the team's Claude settings (own repository: %s)", (ownRepository) => {
    const p = project();
    // Making the folder of an isolated member needs a machine that can: here only the record is looked at.
    if (ownRepository) p.fake.host.failNextStart(new Error('not here'));
    const claimed = vi.spyOn(p.ports.runs, 'claim');
    try {
      startTeam(DEF, 'team', catalog, { cwd: p.cwd, programs: { ownRepository } }, p.ports);
    } catch (err) {
      if (!ownRepository) throw err;
    }
    const { members } = claimed.mock.calls[0]![0];
    const [claude, other] = members;
    expect(other).toMatchObject({ name: 'reviewer-01', model: MODEL, effort: 'low', autocompact: 'off', program: { name: 'opencode', session: expect.stringMatching(/^ses_/) } });
    for (const key of ['pinned', 'gateway']) expect(other).not.toHaveProperty(key);
    // The reviewer works in the project's folder: only a repository of its own gives it one.
    if (ownRepository) expect(other!.worktree).toMatchObject({ own: true, branch: `rein/${RUN}/reviewer-01` });
    else expect(other!.worktree).toBeUndefined();
    expect(claude).toMatchObject({ model: 'opus', effort: 'max' });
    expect(claude).not.toHaveProperty('program');
  });

  it('starts both, each in its session', () => {
    const p = project();
    startTeam(DEF, 'team', catalog, { cwd: p.cwd, programs: { ownRepository: false } }, p.ports);
    expect(p.fake.host.starts.map((one) => one.id)).toEqual(p.runs.read(RUN).members.map((member) => member.host.id));
  });

  it('does not start one whose checks were not made', () => {
    const p = project();
    expect(() => startTeam(DEF, 'team', catalog, { cwd: p.cwd }, p.ports)).toThrow('reviewer-01');
    p.untouched();
  });

  it('takes no profile for such a member', () => {
    const p = project();
    const profile = { members: { 'reviewer-01': 'acme' } };
    expect(() => startTeam(DEF, 'team', catalog, { cwd: p.cwd, profile, programs: { ownRepository: false } }, p.ports)).toThrow('reviewer-01');
    p.untouched();
  });

  it('shows with --print-cmd what it would run, and what it did not check', () => {
    const p = project();
    startTeam(DEF, 'team', catalog, { cwd: p.cwd, printCmd: true }, p.ports);
    const shown = p.fake.info.join('\n');
    expect(shown).toContain('Not checked with --print-cmd, for reviewer-01');
    expect(shown).toContain('opencode --model nvidia/some-model');
    expect(p.asked).toEqual([]);
    expect(p.runs.list()).toEqual([]);
    expect(p.fake.host.starts).toEqual([]);
  });
});
