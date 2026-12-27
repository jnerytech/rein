import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { saveTeamProfileChoice } from '../../src/project-answers.js';
import { describeAdd } from '../../src/team/add.js';
import { checkAutoStart } from '../../src/team/auto-check.js';
import { teamFromPersonas, type TeamDef } from '../../src/team/definition.js';
import { addMember, resumeTeam, startTeam } from '../../src/team/launch.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { sh } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// A team in auto mode whose sessions go through a gateway: said before the first question, and refused where it cannot work.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-27T12:00:00Z');
const KEY = 'sk-FAKE-auto-0123456789';
const t = MENU_TEXTS.en.connection;

/** A repository, the user's Claude Code folder (with `address` in its settings) and a profile of each kind. */
function world(address?: string) {
  const base = tmpDir('rein-auto-');
  const cwd = join(base, 'repo');
  const claude = join(base, 'claude');
  const config = join(base, 'config', 'rein');
  for (const dir of [cwd, claude, config]) mkdirSync(dir, { recursive: true });
  sh(cwd, 'init', '-q');
  if (address) writeFileSync(join(claude, 'settings.json'), JSON.stringify({ apiKeyHelper: 'true', env: { ANTHROPIC_BASE_URL: address } }));
  const ports: FakePorts = fakePorts(NOW, { REIN_LANG: 'en', PATH: '/usr/bin:/bin', CLAUDE_CONFIG_DIR: claude, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') });
  const questions: string[] = [];
  ports.ask = (question) => (questions.push(question), true);
  const profiles = () => {
    const file = join(config, 'profiles.env');
    const lines = [`REIN_CORP_GATEWAY_URL=https://corp.example.com`, `REIN_CORP_GATEWAY_KEY=${KEY}`, 'REIN_NIM_GATEWAY_URL=https://nim.example.com/v1', `REIN_NIM_GATEWAY_KEY=${KEY}`, 'REIN_NIM_GATEWAY_API=openai', 'REIN_NIM_MODEL_OPUS=big', 'REIN_ANT_GATEWAY_URL=https://api.anthropic.com', `REIN_ANT_GATEWAY_KEY=${KEY}`];
    writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
  };
  const team = (permission: TeamDef['permission'] = 'auto'): TeamDef => ({ ...teamFromPersonas(['tester', 'reviewer']), permission });
  const check = (def: TeamDef, profile = {}) => checkAutoStart(def, { team: 'team', cwd, profile }, ports);
  return { cwd, ports, questions, profiles, team, check };
}

describe('the start of a team in auto mode', () => {
  it('names the gateway of the Claude Code folder and how to try it, with nothing asked', () => {
    const w = world('https://user-gateway.example.com/v1');
    w.check(w.team());
    expect(w.ports.warnings).toEqual([`rein: ${t.autoGatewayTeam('user-gateway.example.com', ['rein --plain --mode auto'])}`]);
    expect(w.questions).toEqual([]);
  });

  it.each([undefined, 'https://api.anthropic.com'])('says nothing when the sessions go straight to Anthropic (%s)', (address) => {
    const w = world(address);
    w.check(w.team());
    expect(w.ports.warnings).toEqual([]);
  });

  it.each(['yolo', 'acceptEdits', 'default', 'plan'] as const)('says nothing in %s mode, which has no such check', (mode) => {
    const w = world('https://user-gateway.example.com');
    w.check(w.team(mode));
    expect(w.ports.warnings).toEqual([]);
  });

  it('counts the profile of the team, of one member and of the saved choice, and never shows the key', () => {
    const w = world();
    w.profiles();
    w.check(w.team(), { name: 'corp' });
    w.check(w.team(), { noEnv: true, members: { reviewer: 'corp' } });
    saveTeamProfileChoice(w.cwd, 'team', { default: 'corp', byMember: {} }, w.ports.env);
    w.check(w.team());
    expect(w.ports.warnings).toEqual(Array.from({ length: 3 }, () => `rein: ${t.autoGatewayTeam('corp.example.com', ['rein --plain --mode auto --profile corp'])}`));
    expect(w.ports.warnings.join()).not.toContain(KEY);
  });

  it('tries the folder with no profile where a session alone would take one', () => {
    const w = world('https://user-gateway.example.com');
    w.profiles();
    w.check(w.team(), { noEnv: true });
    expect(w.ports.warnings[0]).toContain('run rein --plain --mode auto --no-env, ask');
  });

  it('refuses a profile of the OpenAI API, also for one member', () => {
    const w = world();
    w.profiles();
    expect(() => w.check(w.team(), { name: 'nim' })).toThrow(t.autoOpenai('nim'));
    expect(() => w.check(w.team(), { name: 'ant', members: { tester: 'nim' } })).toThrow(t.autoOpenai('nim'));
    w.check(w.team(), { name: 'ant' });
    expect(w.ports.warnings).toEqual([]);
  });

  it('is a comment of --print-cmd, which stops for nothing', () => {
    const w = world();
    w.profiles();
    startTeam(w.team(), 'team', catalog, { cwd: w.cwd, printCmd: true, profile: { name: 'corp' } }, w.ports);
    expect(w.ports.info.join('\n')).toContain(`# ${t.autoGatewayTeam('corp.example.com', ['rein --plain --mode auto --profile corp'])}`);
    startTeam(w.team(), 'team', catalog, { cwd: w.cwd, printCmd: true, profile: { name: 'nim' } }, w.ports);
    expect(w.ports.info.join('\n')).toContain(`# ${t.willStop(t.autoOpenai('nim'))}`);
  });
});

describe('a team in auto mode that runs', () => {
  const started = (profile: string) => {
    const w = world();
    w.profiles();
    startTeam(w.team(), 'team', catalog, { cwd: w.cwd, profile: { name: profile } }, w.ports);
    const run = () => w.ports.runs.read(w.ports.runs.list()[0]!.run);
    w.ports.warnings.length = 0;
    return { ...w, run };
  };

  it('refuses a new member on a profile of the OpenAI API before it asks or records anything', () => {
    const w = started('ant');
    const asked = w.questions.length;
    expect(() => addMember(w.run(), 'architect', { profile: 'nim' }, catalog, NOW, w.ports)).toThrow(t.autoOpenai('nim'));
    expect(w.questions).toHaveLength(asked);
    expect(w.run().members).toHaveLength(2);
  });

  it('says in --print-cmd of an add what the add would say or refuse', () => {
    const w = started('ant');
    describeAdd(w.run(), 'architect', { profile: 'corp' }, catalog, NOW, w.ports);
    describeAdd(w.run(), 'architect', { profile: 'nim' }, catalog, NOW, w.ports);
    const said = w.ports.info.join('\n');
    expect(said).toContain('# corp.example.com may not let the safety check');
    expect(said).toContain(`# ${t.willStop(t.autoOpenai('nim'))}`);
    expect(w.run().members).toHaveLength(2);
  });

  it('says it of a new member with a gateway of its own, and not of one on the profile of the team', () => {
    const w = started('ant');
    addMember(w.run(), 'architect', { profile: 'corp' }, catalog, NOW, w.ports);
    expect(w.ports.warnings.filter((line) => line.includes('corp.example.com may not'))).toHaveLength(1);
    const same = started('corp');
    addMember(same.run(), 'architect', {}, catalog, NOW, same.ports);
    expect(same.ports.warnings.join('\n')).not.toContain('auto mode');
  });

  it('comes back with a word of what to do, also where a new start is refused', () => {
    const w = started('nim');
    resumeTeam(w.run(), catalog, { interactive: true }, w.ports);
    expect(w.ports.warnings).toContain(`rein: ${t.autoOpenaiResumed('nim')}`);
  });
});
