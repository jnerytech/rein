import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasTmux, newSessionArgs, tmuxEnv } from '../../src/team/tmux.js';
import { LocalizedError, UsageError } from '../../src/args.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { memberArgs } from '../../src/team/session-args.js';
import { parseTeamArgs } from '../../src/team/args.js';
import { checkTeamProfiles, guidedProfile, parseProfiles, profileFilesOf, startMemberProfile } from '../../src/team/profiles.js';
import { migrateRun, RUN_SCHEMA_VERSION } from '../../src/shared/run-record.js';
import { saveProfile, saveTeamProfileChoice } from '../../src/project-answers.js';
import { sh } from '../fakes/repo.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { CONTROL_CHARACTER_NAMES, TMUX } from '../fakes/machine.js';

// ADR 0018, step 3a: a team whose lead and members each have a profile from the `.env` files. Every key is a fake one, the claude is a fake,
// and the run record, the hosts and the commands are searched for it.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-16T12:00:00Z');
const LATER = new Date('2026-12-16T13:00:00Z');
const KEY_A = 'sk-FAKE-team-a-0123456789';
const KEY_B = 'sk-FAKE-team-b-9876543210';
const URL_A = 'https://a.example.com/v1';
const URL_B = 'https://b.example.org';
const URL_C = 'https://c.example.net';

/** A repository the team runs in, a user file under `XDG_CONFIG_HOME`, and ports that remember what was asked and told. */
function world(terminal = true) {
  const base = tmpDir('rein-team-profiles-');
  const cwd = join(base, 'repo');
  mkdirSync(cwd);
  sh(cwd, 'init', '-q');
  const userFile = join(base, 'config', 'rein', 'profiles.env');
  mkdirSync(join(base, 'config', 'rein'), { recursive: true });
  const ports: FakePorts = fakePorts(NOW, { REIN_LANG: 'en', PATH: '/usr/bin:/bin', XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') });
  const questions: string[] = [];
  let answer = true;
  if (terminal) ports.ask = (question) => (questions.push(question), answer);
  const user = (text: string) => {
    writeFileSync(userFile, text, { mode: 0o600 });
    chmodSync(userFile, 0o600);
  };
  const two = () => user(`REIN_A_GATEWAY_URL=${URL_A}\nREIN_A_GATEWAY_KEY=${KEY_A}\nREIN_B_GATEWAY_URL=${URL_B}\nREIN_B_GATEWAY_KEY=${KEY_B}\n`);
  return { base, cwd, userFile, ports, questions, answer: (value: boolean) => (answer = value), user, two };
}

const run = (ports: FakePorts) => ports.runs.read(ports.runs.list()[0]!.run);
const everything = (value: unknown) => JSON.stringify(value);
const settingsOf = (args: string[]) => JSON.parse(args[args.indexOf('--settings') + 1]!) as { env: Record<string, string>; apiKeyHelper?: string; permissions: { deny: string[] } };

describe('the record, version 5', () => {
  it('writes the profile of the team, the lead and each member, and where each goes, and no key', () => {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a', members: { reviewer: 'b' } } }, w.ports);
    const record = run(w.ports);
    expect(record.options.gateway).toBe('a');
    expect(record.lead.gateway).toBe('a');
    expect(Object.fromEntries(record.members.map((m) => [m.persona, m.gateway]))).toEqual({ tester: 'a', reviewer: 'b' });
    expect(record.options.gateways).toEqual({ a: { host: 'https://a.example.com:443' }, b: { host: 'https://b.example.org:443' } });
    expect(everything(record)).not.toContain(KEY_A);
    expect(everything(record)).not.toContain(KEY_B);
    expect(everything(record)).not.toContain(w.userFile);
  });

  it('a later version is read as newer, with the fields of the profiles in the ones this one knows', () => {
    const raw = { schemaVersion: RUN_SCHEMA_VERSION + 1, run: 'x-01', team: 'x', cwd: '/x', startedAt: NOW.toISOString(), lead: { persona: 'lead', session: 's', gateway: 'a' }, members: [{ name: 'm-01', persona: 'm', session: 's2', host: { kind: 'tmux', id: 't' }, addedAt: NOW.toISOString(), gateway: 'b' }], options: { lang: 'en', permission: 'yolo', gateway: 'a', gateways: { a: { host: 'https://a.example.com:443' } } }, stoppedAt: null };
    const read = migrateRun(raw);
    expect(read.newer).toBe(true);
    expect(read.members[0]!.gateway).toBe('b');
    expect(read.options.gateways).toEqual({ a: { host: 'https://a.example.com:443' } });
  });
});

describe('start', () => {
  it('two members with two profiles at two hosts each get the --settings of their own, and nothing carries a key', () => {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a', members: { reviewer: 'b' } } }, w.ports);
    const record = run(w.ports);
    const lead = settingsOf(w.ports.execs.at(-1)!.args);
    expect(lead.env.ANTHROPIC_BASE_URL).toBe(URL_A);
    const byPersona = (persona: string) => record.members.find((m) => m.persona === persona)!;
    const tester = settingsOf(memberArgs(record, byPersona('tester'), catalog, undefined, undefined, w.ports));
    const reviewer = settingsOf(memberArgs(record, byPersona('reviewer'), catalog, undefined, undefined, w.ports));
    expect(tester.env.ANTHROPIC_BASE_URL).toBe(URL_A);
    expect(reviewer.env.ANTHROPIC_BASE_URL).toBe(URL_B);
    expect(reviewer.apiKeyHelper).toContain('env-key.js');
    expect(reviewer.apiKeyHelper).toContain(w.userFile);
    // The Read and Edit rules of the profile files are for every session of the team.
    for (const settings of [lead, tester, reviewer]) expect(settings.permissions.deny.some((rule) => rule.startsWith('Read(') && rule.includes('profiles.env'))).toBe(true);
    // What reaches the host (tmux), the lead's claude and the record: no key.
    const everyWhere = everything([w.ports.host.starts, w.ports.execs, record, w.ports.warnings, w.ports.info]);
    expect(everyWhere).not.toContain(KEY_A);
    expect(everyWhere).not.toContain(KEY_B);
  });

  it("a member's command line carries the two file paths, from the main checkout, and nothing else of the profile", () => {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    const argv = w.ports.host.starts[0]!.spec.argv;
    const at = argv.indexOf('--files');
    expect(argv.slice(at)).toEqual(['--files', profileFilesOf({ cwd: w.cwd }, w.ports.env).root, w.userFile]);
    expect(argv.slice(at + 1, at + 3)[0]).toBe(resolve(sh(w.cwd, 'rev-parse', '--show-toplevel')));
  });

  it.skipIf(!CONTROL_CHARACTER_NAMES)('a path with a control character is refused, before anything starts', () => {
    const w = world();
    w.two();
    const weird = join(w.base, 'we\nird');
    mkdirSync(weird);
    sh(weird, 'init', '-q');
    expect(() => startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: weird, profile: { name: 'a' } }, w.ports)).toThrow(/control character/);
    expect(w.ports.host.starts).toEqual([]);
  });

  it('a team with no profile is as it was: the files have one, the record has none, and one line says it is not used', () => {
    const w = world();
    w.user(`REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${KEY_A}\n`);
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { noEnv: true } }, w.ports);
    const record = run(w.ports);
    expect(record.options.gateway).toBeUndefined();
    expect(record.options.gateways).toBeUndefined();
    expect(record.lead.gateway).toBeUndefined();
    expect(record.members.every((m) => m.gateway === undefined)).toBe(true);
    expect(w.ports.host.starts[0]!.spec.argv).not.toContain('--files');
    expect(settingsOf(w.ports.execs.at(-1)!.args).apiKeyHelper).toBe('');
    // Later, resuming it does not move it to the profile the files have now.
    w.ports.warnings.length = 0;
    for (const { host } of record.members) w.ports.host.exit(host.id);
    resumeTeam(run(w.ports), catalog, { interactive: true }, w.ports);
    expect(w.ports.warnings.join('\n')).toContain('never moves a team to another account');
    expect(run(w.ports).lead.gateway).toBeUndefined();
  });

  it('a profile with REIN_CONFIG_DIR is refused for a team, naming the profile', () => {
    const w = world();
    w.user(`REIN_A_GATEWAY_URL=${URL_A}\nREIN_A_GATEWAY_KEY=${KEY_A}\nREIN_A_CONFIG_DIR=${join(w.base, 'claude-a')}\n`);
    let thrown: unknown;
    try {
      startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(LocalizedError);
    expect((thrown as LocalizedError).localized(MENU_TEXTS.en)).toContain('Profile a has a Claude Code folder of its own');
    expect((thrown as LocalizedError).localized(MENU_TEXTS['pt-BR'])).toContain('O perfil a tem uma pasta do Claude Code própria');
    expect(w.ports.runs.list()).toEqual([]);
    expect(w.ports.host.starts).toEqual([]);
  });

  it('a team file that names a profile is not used, and the user is told', () => {
    const w = world();
    w.two();
    const def = { ...teamFromPersonas(['tester']), profile: 'b' } as ReturnType<typeof teamFromPersonas>;
    startTeam(def, 'team', catalog, { cwd: w.cwd, profile: { name: 'a' }, projectFile: '/repo/.rein/teams/team.json' }, w.ports);
    expect(run(w.ports).options.gateway).toBe('a');
    expect(w.ports.warnings.join('\n')).toContain('/repo/.rein/teams/team.json names a profile, and it is ignored');
  });

  it('--profiles names a member or a persona of the team, and nothing else', () => {
    const w = world();
    w.two();
    expect(() => startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a', members: { stranger: 'b' } } }, w.ports)).toThrow(UsageError);
    expect(w.ports.runs.list()).toEqual([]);
  });

  it('the first-use question for a project file is asked once at the start, for the profiles the team uses', () => {
    const w = world();
    writeFileSync(join(w.cwd, '.env.local'), `REIN_GATEWAY_URL=${URL_C}\nREIN_GATEWAY_KEY=${KEY_A}\n`, { mode: 0o600 });
    w.user(`REIN_B_GATEWAY_URL=${URL_B}\nREIN_B_GATEWAY_KEY=${KEY_B}\n`);
    startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: w.cwd, profile: { members: { reviewer: 'b' } } }, w.ports);
    expect(w.questions).toHaveLength(1);
    expect(w.questions[0]).toContain(URL_C.replace('https://', 'https://') + ':443');
    expect(run(w.ports).options.gateways).toEqual({ env: { host: 'https://c.example.net:443' }, b: { host: 'https://b.example.org:443' } });
  });

  it('--print-cmd asks nothing, writes nothing and prints no key', () => {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, printCmd: true, profile: { name: 'a' } }, w.ports);
    expect(w.ports.runs.list()).toEqual([]);
    expect(w.questions).toEqual([]);
    const shown = w.ports.info.join('\n');
    expect(shown).toContain('key: set, read from');
    expect(shown).not.toContain(KEY_A);
  });
});

describe('add', () => {
  it('a new member inherits the profile of the team', () => {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    const added = addMember(run(w.ports), 'reviewer', {}, catalog, LATER, w.ports);
    expect(added.member.gateway).toBe('a');
    expect(run(w.ports).members.find((m) => m.persona === 'reviewer')!.gateway).toBe('a');
    expect(w.ports.host.starts.at(-1)!.spec.argv).toContain('--files');
  });

  it('--profile gives the new member a profile of its own, and records where it goes', () => {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    const added = addMember(run(w.ports), 'reviewer', { profile: 'b' }, catalog, LATER, w.ports);
    expect(added.member.gateway).toBe('b');
    expect(run(w.ports).options.gateways).toEqual({ a: { host: 'https://a.example.com:443' }, b: { host: 'https://b.example.org:443' } });
    expect(run(w.ports).options.gateway).toBe('a');
  });

  it('a member that is brought back keeps its profile, and --profile does not change it', () => {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a', members: { reviewer: 'b' } } }, w.ports);
    const record = run(w.ports);
    w.ports.runs.update(record.run, (latest) => void (latest.members.find((m) => m.persona === 'reviewer')!.removedAt = NOW.toISOString()));
    w.questions.length = 0;
    expect(() => addMember(run(w.ports), 'reviewer', { profile: 'a' }, catalog, LATER, w.ports)).toThrow(/keeps its profile/);
    expect(w.questions).toEqual([]);
    const back = addMember(run(w.ports), 'reviewer', {}, catalog, LATER, w.ports);
    expect(back.revived).toBe(true);
    expect(back.member.gateway).toBe('b');
  });

  it('a profile with another address under the same name stops the add, in a terminal asks once, and never moves a member alone', () => {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    w.user(`REIN_A_GATEWAY_URL=${URL_C}\nREIN_A_GATEWAY_KEY=${KEY_A}\n`);
    w.answer(false);
    expect(() => addMember(run(w.ports), 'reviewer', {}, catalog, LATER, w.ports)).toThrow(/Profile a stays at https:\/\/a.example.com:443/);
    expect(w.questions).toHaveLength(1);
    expect(w.questions[0]).toContain('https://a.example.com:443');
    expect(w.questions[0]).toContain('https://c.example.net:443');
    expect(w.questions[0]).toContain('the key of the profile goes to https://c.example.net:443');
    expect(run(w.ports).members).toHaveLength(1);
    expect(run(w.ports).options.gateways!.a!.host).toBe('https://a.example.com:443');
  });
});

describe('the API of a profile in the record (ADR 0019, section 9)', () => {
  const openaiA = `REIN_A_GATEWAY_URL=${URL_A}\nREIN_A_GATEWAY_KEY=${KEY_A}\nREIN_A_GATEWAY_API=openai\nREIN_A_MODEL_SONNET=nemo\n`;
  const plainB = `REIN_B_GATEWAY_URL=${URL_B}\nREIN_B_GATEWAY_KEY=${KEY_B}\n`;

  it('an openai profile records api openai next to its host, an anthropic one records the host alone, and no key', () => {
    const w = world();
    w.user(openaiA + plainB);
    startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a', members: { reviewer: 'b' } } }, w.ports);
    const record = run(w.ports);
    expect(record.options.gateways).toEqual({ a: { host: 'https://a.example.com:443', api: 'openai' }, b: { host: 'https://b.example.org:443' } });
    expect(everything(record)).not.toContain(KEY_A);
  });

  it('a refresh at the same address records only a changed API, and asks nothing', () => {
    const w = world();
    w.user(openaiA + plainB);
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    expect(checkTeamProfiles(run(w.ports), ['a'], w.ports)).toEqual({});
    w.user(`REIN_A_GATEWAY_URL=${URL_A}\nREIN_A_GATEWAY_KEY=${KEY_A}\n${plainB}`);
    expect(checkTeamProfiles(run(w.ports), ['a'], w.ports)).toEqual({ a: { host: 'https://a.example.com:443' } });
    expect(w.questions).toEqual([]);
  });
});

describe('resume and refresh', () => {
  /** A started team whose files then say another address for `a`. */
  function moved() {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    for (const { host } of run(w.ports).members) w.ports.host.exit(host.id);
    w.ports.host.starts.length = 0;
    w.user(`REIN_A_GATEWAY_URL=${URL_C}\nREIN_A_GATEWAY_KEY=${KEY_A}\n`);
    return w;
  }

  it('the same address goes on, with a new key and no question', () => {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    for (const { host } of run(w.ports).members) w.ports.host.exit(host.id);
    w.ports.host.starts.length = 0;
    w.user(`REIN_A_GATEWAY_URL=${URL_A}\nREIN_A_GATEWAY_KEY=sk-FAKE-new-key-1111111111\nREIN_B_GATEWAY_URL=${URL_B}\nREIN_B_GATEWAY_KEY=${KEY_B}\n`);
    resumeTeam(run(w.ports), catalog, { interactive: true }, w.ports);
    expect(w.questions).toEqual([]);
    expect(w.ports.host.starts).toHaveLength(1);
  });

  it('a host that changed stops the resume where there is no terminal, and starts nothing', () => {
    const w = moved();
    expect(() => resumeTeam(run(w.ports), catalog, { interactive: true }, { ...w.ports, ask: undefined })).toThrow(/Profile a is at https:\/\/c.example.net:443 now/);
    expect(w.ports.host.starts).toEqual([]);
    expect(run(w.ports).options.gateways!.a!.host).toBe('https://a.example.com:443');
  });

  it('a "no" stops the resume, a "yes" records the new address and starts the member', () => {
    const w = moved();
    w.answer(false);
    expect(() => resumeTeam(run(w.ports), catalog, { interactive: true }, w.ports)).toThrow(/Profile a stays at https:\/\/a.example.com:443/);
    expect(w.ports.host.starts).toEqual([]);
    expect(run(w.ports).options.gateways!.a!.host).toBe('https://a.example.com:443');
    w.answer(true);
    resumeTeam(run(w.ports), catalog, { interactive: true }, w.ports);
    expect(run(w.ports).options.gateways!.a!.host).toBe('https://c.example.net:443');
    expect(w.ports.host.starts).toHaveLength(1);
  });

  it('refresh stops for a host that changed, and nothing is stopped', () => {
    const w = moved();
    w.answer(false);
    const member = run(w.ports).members[0]!;
    expect(() => refreshMembers(run(w.ports), [member.name], {}, catalog, w.ports)).toThrow(/stays at/);
    expect(w.ports.host.starts).toEqual([]);
  });

  it('a profile that is gone from the files stops the resume, naming it', () => {
    const w = moved();
    w.user('');
    expect(() => resumeTeam(run(w.ports), catalog, { interactive: true }, w.ports)).toThrow(/No profile named a/);
    expect(w.ports.host.starts).toEqual([]);
  });

  it('a key that is gone stops it, naming the file', () => {
    const w = moved();
    w.user(`REIN_A_GATEWAY_URL=${URL_A}\n`);
    let thrown: unknown;
    try {
      resumeTeam(run(w.ports), catalog, { interactive: true }, w.ports);
    } catch (err) {
      thrown = err;
    }
    expect((thrown as LocalizedError).localized(MENU_TEXTS.en)).toContain('Profile a cannot be used');
    expect((thrown as LocalizedError).localized(MENU_TEXTS.en)).toContain(w.userFile);
  });
});

describe("the member's process", () => {
  const files = (w: ReturnType<typeof world>) => ({ root: sh(w.cwd, 'rev-parse', '--show-toplevel').trim(), userFile: w.userFile });

  function started(mode = '') {
    const w = world();
    w.user(`REIN_A_GATEWAY_URL=${URL_A}\nREIN_A_GATEWAY_KEY=${KEY_A}\n${mode}`);
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    w.ports.execs.length = 0;
    return w;
  }

  it('in helper mode the key is nowhere in what it starts claude with, and the terminal names of a key are taken out', () => {
    const w = started();
    runMemberSession(run(w.ports).run, 'tester-01', catalog, undefined, w.ports, files(w));
    const { args, hooks } = w.ports.execs.at(-1)!;
    expect(settingsOf(args).env.ANTHROPIC_BASE_URL).toBe(URL_A);
    expect(settingsOf(args).apiKeyHelper).toContain('env-key.js');
    expect(everything([args, hooks])).not.toContain(KEY_A);
    expect(hooks!.env).not.toHaveProperty('ANTHROPIC_AUTH_TOKEN');
  });

  it('in token mode the key is in the environment of claude, and in no argument', () => {
    const w = started('REIN_A_KEY_MODE=token\n');
    runMemberSession(run(w.ports).run, 'tester-01', catalog, undefined, w.ports, files(w));
    const { args, hooks } = w.ports.execs.at(-1)!;
    expect(hooks!.env).toMatchObject({ ANTHROPIC_AUTH_TOKEN: KEY_A });
    expect(everything(args)).not.toContain(KEY_A);
    expect(settingsOf(args).apiKeyHelper).toBe('');
    // The record, the commands of the host and rein's own words never held it.
    expect(everything([run(w.ports), w.ports.host.starts, w.ports.warnings, w.ports.info])).not.toContain(KEY_A);
  });

  it('a token team has no background mode, in the lead and in a member, at the start and at a resume; a helper team has', () => {
    const off = (exec: { args: string[]; hooks?: { env?: Record<string, string | undefined> } }) => [
      (settingsOf(exec.args) as { disableAgentView?: boolean }).disableAgentView,
      exec.hooks!.env!.CLAUDE_CODE_DISABLE_AGENT_VIEW,
    ];
    for (const [mode, expected] of [['REIN_A_KEY_MODE=token\n', [true, '1']], ['', [undefined, undefined]]] as const) {
      const w = world();
      w.user(`REIN_A_GATEWAY_URL=${URL_A}\nREIN_A_GATEWAY_KEY=${KEY_A}\n${mode}`);
      startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
      expect(off(w.ports.execs.at(-1)!)).toEqual(expected);
      runMemberSession(run(w.ports).run, 'tester-01', catalog, undefined, w.ports, files(w));
      expect(off(w.ports.execs.at(-1)!)).toEqual(expected);
      for (const { host } of run(w.ports).members) w.ports.host.exit(host.id);
      w.ports.execs.length = 0;
      resumeTeam(run(w.ports), catalog, { interactive: true }, w.ports);
      expect(off(w.ports.execs.at(-1)!)).toEqual(expected);
    }
  });

  it('a start with another address than the record stops with one line, at every start', () => {
    const w = started();
    w.user(`REIN_A_GATEWAY_URL=${URL_C}\nREIN_A_GATEWAY_KEY=${KEY_A}\n`);
    for (let i = 0; i < 2; i++) {
      let thrown: unknown;
      try {
        runMemberSession(run(w.ports).run, 'tester-01', catalog, undefined, w.ports, files(w));
      } catch (err) {
        thrown = err;
      }
      expect((thrown as LocalizedError).localized(MENU_TEXTS.en)).toContain('https://a.example.com:443');
      expect((thrown as LocalizedError).localized(MENU_TEXTS.en)).toContain('https://c.example.net:443');
    }
    expect(w.ports.execs).toEqual([]);
  });

  it('a member with a profile and no file paths on its command line does not start', () => {
    const w = started();
    expect(() => runMemberSession(run(w.ports).run, 'tester-01', catalog, undefined, w.ports)).toThrow(/names no profile files/);
    expect(w.ports.execs).toEqual([]);
  });
});

describe('a terminal key of a profile no one asked for', () => {
  const X = 'REIN_X_GATEWAY_KEY';

  it('is out of the tmux environment, the lead and a member with no profile', () => {
    expect(tmuxEnv({ PATH: '/bin', [X]: KEY_A })).toEqual({ PATH: '/bin' });
    const w = world();
    w.ports.env[X] = KEY_A;
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { noEnv: true } }, w.ports);
    expect(w.ports.execs.at(-1)!.hooks!.env).toMatchObject({ [X]: undefined });
    w.ports.execs.length = 0;
    runMemberSession(run(w.ports).run, 'tester-01', catalog, undefined, w.ports);
    expect(w.ports.execs.at(-1)!.hooks!.env).toMatchObject({ [X]: undefined });
    expect(everything(w.ports.host.starts)).not.toContain(KEY_A);
  });
});

describe('a real tmux server', () => {
  it.skipIf(!TMUX || !hasTmux())('holds no key after a member of a token profile starts, in the server or in the session', () => {
    const w = world();
    w.user(`REIN_A_GATEWAY_URL=${URL_A}\nREIN_A_GATEWAY_KEY=${KEY_A}\nREIN_A_KEY_MODE=token\n`);
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    const { spec } = w.ports.host.starts[0]!;
    // Its own socket and temporary folder: the user's tmux is never reached. The command is `sleep`, so only the environment is looked at.
    // Short: macOS takes 103 characters for the path of tmux's socket.
    const dir = tmpDir('rein-t-');
    const env = { PATH: process.env.PATH!, TMUX_TMPDIR: dir };
    const tmux = (...args: string[]) => spawnSync('tmux', ['-L', 'rein-profiles-test', ...args], { env, encoding: 'utf8' });
    try {
      const made = tmux(...newSessionArgs('probe', ['sleep', '30'], spec.env));
      expect(made.status).toBe(0);
      const shown = [tmux('show-environment', '-g'), tmux('show-environment', '-t', 'probe'), tmux('list-sessions'), tmux('list-panes', '-a', '-F', '#{pane_start_command}')].map((r) => r.stdout + r.stderr).join('\n');
      expect(shown).toContain('REIN_LANG');
      expect(shown).not.toContain(KEY_A);
      expect(shown).not.toContain('ANTHROPIC_AUTH_TOKEN=sk');
    } finally {
      tmux('kill-server');
    }
  });
});

describe('the arguments', () => {
  it('start reads --profile, --no-env and --profiles', () => {
    expect(parseTeamArgs(['--members', 'tester', '--profile', 'a', '--profiles', 'reviewer=b,tester-01=c'], {})).toMatchObject({ profile: { name: 'a', members: { reviewer: 'b', 'tester-01': 'c' } } });
    expect(parseTeamArgs(['--members', 'tester', '--no-env'], {})).toMatchObject({ profile: { noEnv: true } });
  });

  it('add reads --profile', () => {
    expect(parseTeamArgs(['add', 'reviewer', '--profile', 'b'], {})).toMatchObject({ kind: 'add', target: 'reviewer', profile: 'b' });
  });

  it('--profiles refuses an entry that is not name=profile', () => {
    expect(() => parseProfiles('reviewer', MENU_TEXTS.en)).toThrow(UsageError);
    expect(() => parseProfiles('a=b=c', MENU_TEXTS.en)).toThrow(UsageError);
  });

  it('the internal member command reads the file paths, before the event', () => {
    expect(parseTeamArgs(['member', 'r1', 'tester', '--files', '/repo', '/home/u/profiles.env', '--refreshed'], {})).toEqual({ kind: 'member', run: 'r1', member: 'tester', revived: false, refreshed: true, files: { root: '/repo', userFile: '/home/u/profiles.env' } });
    expect(() => parseTeamArgs(['member', 'r1', 'tester', '--files', '/repo'], {})).toThrow(UsageError);
  });

  it('a member name beats its persona, a flag beats the saved choice, and the team comes last', () => {
    const saved = { byMember: { tester: 's-persona', 'tester-01': 's-member' } };
    expect(startMemberProfile('tester', 'tester-01', { members: { 'tester-01': 'f-member', tester: 'f-persona' } }, saved, 'team')).toBe('f-member');
    expect(startMemberProfile('tester', 'tester-01', { members: { tester: 'f-persona' } }, saved, 'team')).toBe('f-persona');
    expect(startMemberProfile('tester', 'tester-01', {}, saved, 'team')).toBe('s-member');
    expect(startMemberProfile('reviewer', 'reviewer-01', {}, saved, 'team')).toBe('team');
  });
});

describe('the profile `rein profile use` saved for the project', () => {
  const start = (w: ReturnType<typeof world>, profile?: { name?: string; noEnv?: boolean }) =>
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, ...(profile ? { profile } : {}) }, w.ports);
  const baseOf = (w: ReturnType<typeof world>) => settingsOf(w.ports.execs.at(-1)!.args).env.ANTHROPIC_BASE_URL;

  it('is the profile of the lead and the members of a team started without --profile', () => {
    const w = world();
    w.two();
    saveProfile(w.cwd, 'b', w.ports.env);
    start(w);
    const record = run(w.ports);
    expect(record.options.gateway).toBe('b');
    expect(record.lead.gateway).toBe('b');
    expect(record.members.map((m) => m.gateway)).toEqual(['b']);
    // Not the user's own account: the lead's claude is told the gateway.
    expect(baseOf(w)).toBe(URL_B);
  });

  it('comes after --profile and the choice saved for the team, and before the files', () => {
    const w = world();
    w.two();
    saveProfile(w.cwd, 'b', w.ports.env);
    saveTeamProfileChoice(w.cwd, 'team', { default: 'a', byMember: {} }, w.ports.env);
    start(w);
    expect(run(w.ports).options.gateway).toBe('a');
    const flagged = world();
    flagged.two();
    saveProfile(flagged.cwd, 'b', flagged.ports.env);
    start(flagged, { name: 'a' });
    expect(run(flagged.ports).options.gateway).toBe('a');
  });

  it('is skipped by --no-env, and a project with none saved starts a team with no profile as before', () => {
    const w = world();
    w.two();
    saveProfile(w.cwd, 'b', w.ports.env);
    start(w, { noEnv: true });
    expect(run(w.ports).options.gateway).toBeUndefined();
    expect(run(w.ports).lead.gateway).toBeUndefined();
    const none = world();
    start(none);
    expect(run(none.ports).options.gateway).toBeUndefined();
  });

  it('is the profile of the guided session before a team starts', () => {
    const w = world();
    w.two();
    saveProfile(w.cwd, 'b', w.ports.env);
    expect(guidedProfile({ team: 'team', cwd: w.cwd, flags: {} }, w.ports, MENU_TEXTS.en)?.name).toBe('b');
  });
});

describe('a choice saved for a team whose profile is gone', () => {
  const texts = MENU_TEXTS.en;
  const said = (work: () => unknown): string => {
    try {
      work();
    } catch (err) {
      return (err as LocalizedError).localized(texts);
    }
    return '';
  };

  it('for one member: says which, and --profiles is a way out', () => {
    const w = world();
    w.two();
    saveTeamProfileChoice(w.cwd, 'team', { byMember: { tester: 'gone' } }, w.ports.env);
    const start = (members?: Record<string, string>) => startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a', ...(members ? { members } : {}) } }, w.ports);
    const text = said(() => start());
    expect(text).toBe(texts.profileSession.unknownForMember('tester-01', 'gone', ['a', 'b']));
    expect(text).toContain('--profiles tester-01=');
    start({ 'tester-01': 'b' });
    expect(run(w.ports).members[0]!.gateway).toBe('b');
  });

  it('for the team: the guided session before the start says the same as the start', () => {
    const w = world();
    w.two();
    saveTeamProfileChoice(w.cwd, 'team', { default: 'gone', byMember: {} }, w.ports.env);
    const expected = texts.profileSession.unknownForTeam('gone', ['a', 'b']);
    expect(said(() => guidedProfile({ team: 'team', cwd: w.cwd, flags: {} }, w.ports, texts))).toBe(expected);
    expect(said(() => startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd }, w.ports))).toBe(expected);
  });
});

describe('the profile of the guided context session before a team starts or comes back', () => {
  const texts = MENU_TEXTS.en;

  it('gives the openai profile of a start as it is: the guided session starts its own translator', () => {
    const w = world();
    w.user(`REIN_A_GATEWAY_URL=${URL_A}\nREIN_A_GATEWAY_KEY=${KEY_A}\nREIN_A_GATEWAY_API=openai\nREIN_A_MODEL_SONNET=m\n`);
    const session = guidedProfile({ team: 'team', cwd: w.cwd, flags: { name: 'a' } }, w.ports, texts);
    expect(session).toMatchObject({ name: 'a', mode: 'translator' });
    expect(session?.localKey).toBeUndefined();
  });

  it('a start picks the lead\'s profile: --profile, else none when the files have none', () => {
    const w = world();
    w.two();
    const session = guidedProfile({ team: 'team', cwd: w.cwd, flags: { name: 'b' } }, w.ports, texts);
    expect(session?.name).toBe('b');
    expect(session?.origin.text).toBe('https://b.example.org:443');
    expect(w.ports.warnings.join('\n')).toContain('b');
    expect(w.ports.warnings.join('\n')).not.toContain(KEY_B);
    expect(guidedProfile({ team: 'team', cwd: w.cwd, flags: { noEnv: true } }, w.ports, texts)).toBeUndefined();
  });

  it('a resume reads the lead\'s recorded profile, and a lead with none gets none', () => {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    expect(guidedProfile({ run: run(w.ports) }, w.ports, texts)?.name).toBe('a');
    const plain = world();
    plain.two();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: plain.cwd, profile: { noEnv: true } }, plain.ports);
    expect(guidedProfile({ run: run(plain.ports) }, plain.ports, texts)).toBeUndefined();
  });

  it('a resume stops, without sending the key, when the profile moved to another address', () => {
    const w = world();
    w.two();
    startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd: w.cwd, profile: { name: 'a' } }, w.ports);
    w.user(`REIN_A_GATEWAY_URL=${URL_C}\nREIN_A_GATEWAY_KEY=${KEY_A}\n`);
    expect(() => guidedProfile({ run: run(w.ports) }, w.ports, texts)).toThrow(LocalizedError);
    try {
      guidedProfile({ run: run(w.ports) }, w.ports, texts);
    } catch (err) {
      // Words for the person who asked for --context, not for a member that did not start.
      expect((err as LocalizedError).localized(texts)).toContain('the context session did not open');
      expect(JSON.stringify((err as LocalizedError).localized(MENU_TEXTS['pt-BR']))).toContain('sessão de contexto');
    }
  });
});
