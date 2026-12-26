import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalizedError } from '../../src/args.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { setTeam } from '../../src/team/set.js';
import type { TeamRun } from '../../src/shared/run-record.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0012, section 3 and decision 13: a team with no profile does not change its account, though the settings.json of
// its Claude Code folder does. Fake host, fake `claude`, fake keys and addresses.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-11T12:00:00Z');
const KEY = 'sk-fake-key-1234';
const RUN = 'repo-team-01';

const gateway = (url: string) => ({ env: { ANTHROPIC_BASE_URL: url }, apiKeyHelper: `echo ${KEY}` });
const bedrock = (url: string) => ({ env: { CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_BEDROCK_BASE_URL: url } });
const FIRST = 'https://gateway.example.com';
const OTHER = 'https://other.example.com';

interface Fixture {
  cwd: string;
  folder: string;
  ports: FakePorts;
  asked: string[];
}

/** A team of one member, started in a folder with `settings`, its sessions stopped since. */
function team(settings: object, answer: boolean | 'no terminal' = true): Fixture {
  const base = realpathSync(tmpDir('rein-account-change-'));
  const cwd = join(base, 'repo');
  mkdirSync(cwd);
  const folder = join(base, 'claude');
  mkdirSync(folder);
  const env: NodeJS.ProcessEnv = { XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), CLAUDE_CONFIG_DIR: folder };
  const ports = fakePorts(NOW, env);
  const asked: string[] = [];
  const f = { cwd, folder, ports, asked };
  write(f, settings);
  startTeam(teamFromPersonas(['reviewer']), 'team', catalog, { cwd }, ports);
  for (const m of record(f).members) ports.host.stop(m.host.id);
  ports.ask = answer === 'no terminal' ? undefined : (question) => (asked.push(question), answer);
  ports.host.starts.length = 0;
  ports.execs.length = 0;
  return f;
}

const write = (f: Pick<Fixture, 'folder'>, settings: object) => writeFileSync(join(f.folder, 'settings.json'), JSON.stringify(settings));
const record = (f: Fixture): TeamRun => f.ports.runs.read(RUN);
const resume = (f: Fixture) => resumeTeam(record(f), catalog, { interactive: true }, f.ports);

/** Every command that must not go on in another account, and a member's own process. */
const others = (f: Fixture): [string, () => void][] => [
  ['add', () => addMember(record(f), 'developer', {}, catalog, NOW, f.ports)],
  ['refresh', () => refreshMembers(record(f), [record(f).members[0]!.name], {}, catalog, f.ports)],
  ['set --tier', () => setTeam(record(f), { tier: 'high' }, catalog, f.ports)],
  ['the member', () => runMemberSession(RUN, 'reviewer-01', catalog, undefined, f.ports)],
];

function stopped(run: () => void, lang: 'en' | 'pt-BR' = 'en'): string {
  try {
    run();
  } catch (err) {
    if (err instanceof LocalizedError) return err.localized(MENU_TEXTS[lang]);
    throw err;
  }
  throw new Error('did not stop');
}

function expectNothingStarted(f: Fixture, before: TeamRun): void {
  expect(record(f)).toEqual(before);
  expect(f.ports.host.starts).toEqual([]);
  expect(f.ports.execs).toEqual([]);
}

describe('the account a team with no profile started in', () => {
  it.each([
    ['a gateway', gateway('https://user:pass@gateway.example.com/team-a?x=1'), { kind: 'gateway', origin: 'https://gateway.example.com:443' }],
    ['a provider', bedrock('https://bedrock.example.com:8443/v1'), { kind: 'CLAUDE_CODE_USE_BEDROCK', origin: 'https://bedrock.example.com:8443' }],
    ['a key at Anthropic', { apiKeyHelper: `echo ${KEY}` }, { kind: 'apiKeyHelper', origin: '' }],
    ['a sign-in', {}, { kind: 'claude.ai', origin: '' }],
  ])('is recorded as its kind and address, never a key, a user or a path: %s', (_name, settings, expected) => {
    // A gateway with a user in it is refused at a start, so the record of the first case is made from the plain one.
    const plain = JSON.stringify(settings).includes('user:pass') ? gateway(`${FIRST}/team-a`) : settings;
    const f = team(plain);
    expect(record(f).options.profile).toMatchObject(expected);
    expect(JSON.stringify(record(f))).not.toContain(KEY);
  });

  it.each([
    ['another gateway', gateway(FIRST), gateway(OTHER), ['https://gateway.example.com:443', 'https://other.example.com:443']],
    ['another port', gateway(FIRST), gateway(`${FIRST}:8443`), [':443', ':8443']],
  ])('stops add, refresh, set and the member at %s, saying to resume in a terminal', (_name, first, now, says) => {
    const f = team(first);
    write(f, now);
    const before = record(f);
    for (const [command, act] of others(f)) {
      const said = stopped(act);
      for (const part of [...says, 'rein team resume']) expect(said, command).toContain(part);
    }
    expect(f.asked).toEqual([]);
    expectNothingStarted(f, before);
  });

  it.each([
    ['a gateway turned into a sign-in', gateway(FIRST), {}],
    ['a sign-in turned into a gateway', {}, gateway(FIRST)],
    ['a gateway that lost https', gateway('https://localhost:8080'), gateway('http://localhost:8080')],
    ['one provider turned into another', bedrock(FIRST), { env: { CLAUDE_CODE_USE_VERTEX: '1' } }],
    ['another address of the provider', bedrock(FIRST), bedrock(OTHER)],
  ])('stops every command without a question at %s', (_name, first, now) => {
    const f = team(first);
    write(f, now);
    const before = record(f);
    for (const [command, act] of [['resume', () => resume(f)] as const, ...others(f)]) expect(stopped(act), command).toContain('does not change its account');
    expect(stopped(() => resume(f), 'pt-BR')).toContain('não troca de conta');
    expect(f.asked).toEqual([]);
    expectNothingStarted(f, before);
  });

  it('asks once at a resume in a terminal when the gateway moved, records a yes and does not ask again', () => {
    const f = team(gateway(FIRST));
    write(f, gateway(OTHER));
    resume(f);
    expect(f.asked).toHaveLength(1);
    expect(f.asked[0]).toContain('https://gateway.example.com:443');
    expect(f.asked[0]).toContain('https://other.example.com:443');
    expect(record(f).options.profile).toMatchObject({ kind: 'gateway', origin: 'https://other.example.com:443' });
    expect(record(f).options.account).toBe('gateway other.example.com');
    for (const m of record(f).members) f.ports.host.stop(m.host.id);
    resume(f);
    expect(f.asked).toHaveLength(1);
  });

  it.each([
    ['a no', false],
    ['no terminal to ask in', 'no terminal'],
  ] as const)('writes and starts nothing after %s', (_name, answer) => {
    const f = team(gateway(FIRST), answer);
    write(f, gateway(OTHER));
    const before = record(f);
    expect(stopped(() => resume(f))).toContain('https://gateway.example.com:443');
    expectNothingStarted(f, before);
  });

  it.each([
    ['a new key and model', gateway(FIRST), { ...gateway(FIRST), apiKeyHelper: 'echo another', model: 'opus' }],
    ['another path of the same gateway', gateway(`${FIRST}/a`), gateway(`${FIRST}/b`)],
    ['the sign-in replaced by a token', {}, { env: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-fake-token' } }],
  ])('goes on with %s', (_name, first, now) => {
    const f = team(first);
    write(f, now);
    resume(f);
    expect(f.asked).toEqual([]);
    expect(f.ports.host.starts).toHaveLength(1);
  });

  it('names the sessions still open, which keep the old address', () => {
    const f = team(gateway(FIRST));
    resume(f);
    f.ports.claude.live.set(record(f).lead.session, 'idle');
    f.ports.warnings.length = 0;
    write(f, gateway(OTHER));
    resume(f);
    const said = f.ports.warnings.join('\n');
    expect(said).toContain(`rein team refresh ${RUN} reviewer-01`);
    expect(said).toContain(`close it, then rein team resume ${RUN}`);
  });

  it('keeps the name of a Foundry resource, and no more of an address put in its place', () => {
    const foundry = (resource: string) => ({ env: { CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_RESOURCE: resource } });
    expect(record(team(foundry('my-resource'))).options.profile!.origin).toBe('my-resource');
    expect(record(team(foundry('https://user:secret@foundry.example.com/x'))).options.profile!.origin).toBe('https://foundry.example.com:443');
  });

  it('says what --print-cmd of a resume would do, and writes nothing', () => {
    const f = team(gateway(FIRST));
    write(f, gateway(OTHER));
    const before = record(f);
    resumeTeam(record(f), catalog, { interactive: true, printCmd: true }, f.ports);
    expect(f.ports.info.join('\n')).toContain('https://other.example.com:443');
    expect(f.asked).toEqual([]);
    expectNothingStarted(f, before);
  });
});

describe('a record from before rein kept the account', () => {
  const old = (answer: boolean | 'no terminal'): Fixture => {
    const f = team(gateway(FIRST), answer);
    f.ports.runs.update(RUN, (latest) => {
      delete latest.options.profile!.kind;
      delete latest.options.profile!.origin;
    });
    return f;
  };
  const found = { kind: 'gateway', origin: 'https://gateway.example.com:443' };

  it('is asked about once at a resume, which says what the folder has and records a yes', () => {
    const f = old(true);
    resume(f);
    expect(f.asked).toHaveLength(1);
    expect(f.asked[0]).toContain('does not say which account');
    expect(f.asked[0]).toContain(found.origin);
    expect(record(f).options.profile).toMatchObject(found);
  });

  it('stops a resume on a no, and nothing is written', () => {
    const f = old(false);
    const before = record(f);
    expect(stopped(() => resume(f))).toContain('you answered no');
    expectNothingStarted(f, before);
  });

  it('goes on where nobody can be asked, saying so, and records what the folder has', () => {
    const f = old('no terminal');
    resume(f);
    expect(f.ports.warnings.join('\n')).toContain('does not say which account');
    expect(record(f).options.profile).toMatchObject(found);
    expect(f.ports.host.starts).toHaveLength(1);
  });

  it('goes on at add, refresh, set and in the member, which record nothing', () => {
    const f = old(true);
    for (const [, act] of others(f)) act();
    expect(f.asked).toEqual([]);
    expect(record(f).options.profile!.kind).toBeUndefined();
  });
});
