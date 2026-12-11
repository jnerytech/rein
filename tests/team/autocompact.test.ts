import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalizedError } from '../../src/args.js';
import { parseWindow, resolveWindow } from '../../src/command.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { parseTeamArgs } from '../../src/team/args.js';
import { describeAdd } from '../../src/team/add.js';
import { removeMember } from '../../src/team/commands.js';
import { findTeam, saveTeam, teamFromPersonas, validateTeam, type TeamDef } from '../../src/team/definition.js';
import { addMember, refreshMembers, resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { readSessionRecord } from '../../src/team/session-record.js';
import { stateDir } from '../../src/team/registry.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const personas = new Set(catalog.keys());
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');
const FORMATS = 'Use tokens from 100k (e.g. 200000, 500k, 1M), auto, or off (leave it to Claude Code).';

/** A folder for a team, with its records on disk and everything else faked. */
function sandbox(vars: NodeJS.ProcessEnv = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-window-')));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base, ...vars };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  const start = (def: TeamDef) => startTeam(def, 'team', catalog, { cwd }, ports);
  const run = () => ports.runs.read(RUN);
  /** The window in a `claude` command line, or undefined when it has no --autocompact. */
  const flag = (args: string[]) => (args.includes('--autocompact') ? args[args.indexOf('--autocompact') + 1] : undefined);
  /** The window of the command a member's process runs. */
  const memberWindow = (name: string) => {
    fake.execs.length = 0;
    runMemberSession(RUN, name, catalog, undefined, ports);
    return flag(fake.execs[0]!.args);
  };
  const leadWindow = () => flag(fake.execs[0]!.args);
  const recorded = (name: string) => readSessionRecord(RUN, `${RUN}-${name}`, stateDir(env))?.autocompact;
  return { cwd, env, fake, ports, start, run, memberWindow, leadWindow, recorded };
}

describe('the auto-compact window of a team session', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('is 256000 for every session when nothing chooses one', () => {
    const { start, leadWindow, memberWindow } = sandbox();
    start(teamFromPersonas(['developer']));
    expect(leadWindow()).toBe('256000');
    expect(memberWindow('developer-01')).toBe('256000');
  });

  it("is the member's own, else the team's, else REIN_AUTOCOMPACT's", () => {
    const { start, leadWindow, memberWindow, recorded } = sandbox({ REIN_AUTOCOMPACT: '300k' });
    const def = teamFromPersonas(['developer', 'reviewer', 'tester']);
    def.autocompact = '500k';
    def.lead = { autocompact: '1M' };
    def.members[1]!.autocompact = 'off';
    def.members[2]!.autocompact = 'auto';
    start(def);
    expect(leadWindow()).toBe('1M');
    expect(memberWindow('developer-01')).toBe('500k');
    // "off" leaves the flag out, so Claude Code's own setting applies.
    expect(memberWindow('reviewer-01')).toBeUndefined();
    expect(memberWindow('tester-01')).toBe('auto');
    // What the rein hub reads.
    expect(['developer-01', 'reviewer-01', 'tester-01'].map(recorded)).toEqual(['500k', 'off', 'auto']);

    const env = sandbox({ REIN_AUTOCOMPACT: '300k' });
    env.start(teamFromPersonas(['developer']));
    expect(env.leadWindow()).toBe('300k');
    expect(env.memberWindow('developer-01')).toBe('300k');
  });

  it("of a recruit is the recruits', else the team's, else REIN_AUTOCOMPACT's, else the default", () => {
    const recruit = (def: Partial<TeamDef>, vars: NodeJS.ProcessEnv = {}) => {
      const { start, run, ports, memberWindow } = sandbox(vars);
      start({ members: [], dynamic: {}, ...def });
      addMember(run(), 'developer', {}, catalog, undefined, ports);
      return memberWindow('developer-01');
    };
    const env = { REIN_AUTOCOMPACT: '300k' };
    expect(recruit({ autocompact: '500k', dynamic: { autocompact: '200k' } }, env)).toBe('200k');
    expect(recruit({ autocompact: '500k' }, env)).toBe('500k');
    expect(recruit({}, env)).toBe('300k');
    expect(recruit({})).toBe('256000');
  });

  it("does not take the lead's own window for a recruit", () => {
    const { start, run, ports, memberWindow } = sandbox();
    start({ members: [], dynamic: {}, lead: { autocompact: '1M' } });
    addMember(run(), 'developer', {}, catalog, undefined, ports);
    expect(memberWindow('developer-01')).toBe('256000');
  });

  it('stays the same on resume and refresh, whatever the environment says then', () => {
    const { cwd, env, fake, ports, start, run, memberWindow, leadWindow, recorded } = sandbox({ REIN_AUTOCOMPACT: '300k' });
    const def = teamFromPersonas(['developer']);
    def.lead = { autocompact: '1M' };
    start(def);
    env.REIN_AUTOCOMPACT = 'off';
    const session = run().members[0]!.session;
    fake.claude.save(cwd, session, 'its-conversation', NOW);
    fake.claude.live.set(session, 'idle');
    const stop = fake.host.stop.bind(fake.host);
    fake.host.stop = (id) => {
      fake.claude.live.delete(session);
      return stop(id);
    };

    refreshMembers(run(), ['developer-01'], {}, catalog, ports);
    expect(recorded('developer-01')).toBe('300k');
    expect(memberWindow('developer-01')).toBe('300k');

    fake.execs.length = 0;
    resumeTeam(run(), catalog, { interactive: true }, ports);
    expect(leadWindow()).toBe('1M');
  });

  it("of an added member is its own --autocompact, over the recruits', the team's and REIN_AUTOCOMPACT", () => {
    const { start, run, ports, memberWindow, recorded } = sandbox({ REIN_AUTOCOMPACT: '300k' });
    start({ members: [], dynamic: { autocompact: '200k' }, autocompact: '500k' });
    const window = parseTeamArgs(['add', 'developer', '--autocompact', '1M'], {});
    expect(window).toMatchObject({ kind: 'add', target: 'developer', autocompact: '1M' });
    addMember(run(), 'developer', { autocompact: '1M' }, catalog, undefined, ports);
    addMember(run(), 'reviewer', {}, catalog, undefined, ports);
    expect(memberWindow('developer-01')).toBe('1M');
    expect(recorded('developer-01')).toBe('1M');
    // Only that member's.
    expect(memberWindow('reviewer-01')).toBe('200k');
    expect(run().options.dynamic!.autocompact).toBe('200k');
  });

  it('of a member brought back is the one it had, unless add chooses another', () => {
    const { start, run, ports, memberWindow } = sandbox();
    start({ members: [], dynamic: {} });
    const remove = () => removeMember(run(), 'developer-01', undefined, {}, undefined, ports);
    addMember(run(), 'developer', { autocompact: '1M' }, catalog, undefined, ports);

    remove();
    addMember(run(), 'developer', {}, catalog, undefined, ports);
    expect(memberWindow('developer-01')).toBe('1M');

    remove();
    const shown = describeAdd(run(), 'developer', { autocompact: 'auto' }, catalog, NOW, ports).join('\n');
    expect(shown).toContain('--autocompact auto');
    expect(run().members[0]!.autocompact).toBe('1M');
    addMember(run(), 'developer', { autocompact: 'auto' }, catalog, undefined, ports);
    expect(memberWindow('developer-01')).toBe('auto');
  });

  it('leaves the window as it was when a member could not be brought back with another', () => {
    // A run recorded before windows had no value for the member.
    for (const had of ['500k', undefined]) {
      const { start, run, ports } = sandbox();
      start({ members: [], dynamic: {} });
      addMember(run(), 'developer', {}, catalog, undefined, ports);
      removeMember(run(), 'developer-01', undefined, {}, undefined, ports);
      ports.runs.update(run().run, (latest) => {
        if (had) latest.members[0]!.autocompact = had;
        else delete latest.members[0]!.autocompact;
      });
      // Another process takes the session name right after the leftover check.
      ports.host.start = (id) => {
        (ports as FakePorts).host.sessions.set(id, { spec: { cwd: '/', argv: ['foreign'], env: {} }, state: 'exited' });
        return 'exists';
      };

      expect(() => addMember(run(), 'developer-01', { autocompact: '1M' }, catalog, undefined, ports)).toThrow('was not brought back');
      expect(run().members[0]!.autocompact).toBe(had);
      expect(run().members[0]!.removedAt).toBeDefined();
    }
  });

  it('of recruits can be set with --recruit-autocompact, only in a dynamic team', () => {
    const args = parseTeamArgs(['--dynamic', '--recruit-autocompact=200k'], {});
    expect(args).toMatchObject({ dynamic: true, recruitAutocompact: '200k' });
    expect(() => parseTeamArgs(['--members', 'developer', '--recruit-autocompact', '200k'], {})).toThrow(
      '--recruit-autocompact only applies together with --dynamic.',
    );
  });

  it('refuses a bad window for add or for recruits, naming the flag', () => {
    expect(() => parseTeamArgs(['add', 'developer', '--autocompact', '50k'], {})).toThrow(`"50k" for --autocompact. ${FORMATS}`);
    expect(() => parseTeamArgs(['--dynamic', '--recruit-autocompact', 'x'], {})).toThrow(`"x" for --recruit-autocompact. ${FORMATS}`);
    // Only add takes the flag among the member commands.
    expect(() => parseTeamArgs(['stop', '--autocompact', '1M'], {})).toThrow('Unknown option --autocompact.');
  });

  it('of a bad REIN_AUTOCOMPACT is refused with a message the CLI can word in Portuguese', () => {
    let refused: unknown;
    try {
      resolveWindow({ REIN_AUTOCOMPACT: 'big' });
    } catch (err) {
      refused = err;
    }
    expect(refused).toBeInstanceOf(LocalizedError);
    const { message, localized } = refused as LocalizedError;
    expect(message).toBe(`Invalid auto-compact window "big" in REIN_AUTOCOMPACT. ${FORMATS}`);
    expect(localized(MENU_TEXTS.en)).toBe(message);
    expect(localized(MENU_TEXTS['pt-BR'])).toMatch(/^Janela de auto-compactação inválida "big" em REIN_AUTOCOMPACT\. Use /);
  });

  it('is saved in the team file and used when that team starts', () => {
    const { cwd, env, start, leadWindow, memberWindow, run } = sandbox();
    const def: TeamDef = { ...teamFromPersonas(['developer', 'tester']), autocompact: '500k', dynamic: { autocompact: '200k' } };
    def.lead = { autocompact: '1M' };
    def.members[1]!.autocompact = 'off';
    const userDir = join(env.XDG_CONFIG_HOME!, 'rein', 'teams');
    saveTeam('mine', def, 'user', cwd, userDir);

    start(findTeam('mine', cwd, userDir)!.def);
    expect(leadWindow()).toBe('1M');
    expect(memberWindow('developer-01')).toBe('500k');
    expect(memberWindow('tester-01')).toBeUndefined();
    expect(run().options.dynamic!.autocompact).toBe('200k');
    expect(run().options.autocompact).toBe('500k');
  });

  it('reads the sizes Claude Code takes, and says what it accepts for anything else', () => {
    expect(['200000', '500k', '1M', '1.5m', '100K', 'AUTO', 'Off', 'none', '0', ' 300k ', 200].map((v) => parseWindow(v, 'here'))).toEqual(
      ['200000', '500k', '1M', '1.5m', '100K', 'auto', 'off', 'off', 'off', '300k', '200k'],
    );
    for (const bad of ['', 'big', '99k', '99999', '5000', '-1', '256kb', true]) {
      expect(() => parseWindow(bad, 'here'), String(bad)).toThrow(`Invalid auto-compact window "${String(bad)}" here. ${FORMATS}`);
    }
  });

  it('refuses a bad window in the team file or the flag, naming where it is', () => {
    const bad = (def: Partial<TeamDef>) => () => validateTeam({ ...teamFromPersonas(['developer']), ...def }, personas);
    expect(bad({ autocompact: '50k' })).toThrow(`"50k" for the team. ${FORMATS}`);
    expect(bad({ lead: { autocompact: 'x' } })).toThrow('"x" for the lead.');
    expect(bad({ members: [{ name: 'developer-01', persona: 'developer', autocompact: 'x' }] })).toThrow('for member "developer-01".');
    expect(bad({ dynamic: { autocompact: 'x' } })).toThrow('"x" for recruits.');
    expect(() => parseTeamArgs(['--members', 'developer', '--autocompact', 'x'], {})).toThrow(`"x" for --autocompact. ${FORMATS}`);
    expect(parseTeamArgs(['--members', 'developer', '--autocompact=500k'], {})).toMatchObject({ autocompact: '500k' });
  });

  it('starts nothing with a bad REIN_AUTOCOMPACT, and records no recruit', () => {
    const { env, fake, ports, start, run } = sandbox({ REIN_AUTOCOMPACT: 'big' });
    expect(() => start(teamFromPersonas(['developer']))).toThrow(`"big" in REIN_AUTOCOMPACT. ${FORMATS}`);
    expect(ports.runs.list()).toEqual([]);
    expect(fake.host.starts).toEqual([]);
    expect(fake.execs).toEqual([]);

    // A team that chooses every window does not depend on the variable.
    start({ members: [], dynamic: {}, autocompact: '500k' });
    expect(run().lead.autocompact).toBe('500k');

    const other = sandbox();
    other.start({ members: [], dynamic: {} });
    other.env.REIN_AUTOCOMPACT = 'big';
    expect(() => addMember(other.run(), 'developer', {}, catalog, undefined, other.ports)).toThrow('in REIN_AUTOCOMPACT.');
    expect(other.run().members).toEqual([]);
    expect(env.REIN_AUTOCOMPACT).toBe('big');
  });
});
