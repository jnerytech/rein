import { existsSync, mkdirSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UsageError } from '../../src/args.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { refuseHooksOff } from '../../src/team/hooks-check.js';
import { broadAllow, hooksBlock, managedSettingsFile } from '../../src/claude-settings.js';
import { resumeTeam, startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { FILE_LINKS } from '../fakes/machine.js';

// ADR 0013, decision 5: a setting that turns hooks off stops a team that has a quota limit; a team without one is not looked at.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-11T12:00:00Z');

function world() {
  const base = realpathSync(tmpDir('rein-hooks-'));
  const cwd = join(base, 'shop');
  const claude = join(base, 'claude');
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  mkdirSync(claude);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base, CLAUDE_CONFIG_DIR: claude };
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fakePorts(NOW, env), runs, sessions };
  const set = (file: string, data: unknown) => writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  const records = () => (existsSync(join(env.XDG_STATE_HOME!, 'rein', 'teams')) ? readdirSync(join(env.XDG_STATE_HOME!, 'rein', 'teams')) : []);
  return { base, cwd, claude, env, ports, set, records, managed: join(base, 'managed.json') };
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('broadAllow', () => {
  it("finds the broad allow rules in the user's settings, and only those", () => {
    const w = world();
    const file = join(w.claude, 'settings.json');
    expect(broadAllow(w.claude)).toBeUndefined();
    w.set(file, { permissions: { allow: ['Bash(git status:*)', 'Edit(src/**)'] } });
    expect(broadAllow(w.claude)).toBeUndefined();
    w.set(file, { permissions: { allow: ['Read', 'Bash(*)', 'Edit(*)', 'Bash(git status:*)'] } });
    expect(broadAllow(w.claude)).toEqual({ file, rules: ['Bash(*)', 'Edit(*)'] });
    w.set(file, { permissions: { allow: ['Write'] } });
    expect(broadAllow(w.claude)?.rules).toEqual(['Write']);
    // Not an array, not JSON: not set.
    w.set(file, { permissions: { allow: 'Bash(*)' } });
    expect(broadAllow(w.claude)).toBeUndefined();
    w.set(file, '{ nope');
    expect(broadAllow(w.claude)).toBeUndefined();
  });

  it('names a rule that writes anywhere, or inside a persona folder, and not a narrow one (ADR 0017, item 9)', () => {
    const w = world();
    const file = join(w.claude, 'settings.json');
    const folders = ['/repos/shop/.rein/personas', '/home/u/.config/rein/personas'];
    const rules = (...allow: string[]): string[] | undefined => {
      w.set(file, { permissions: { allow } });
      return broadAllow(w.claude, folders, '/repos/shop')?.rules;
    };
    expect(rules('NotebookEdit', 'Write(*)')).toEqual(['NotebookEdit', 'Write(*)']);
    expect(rules('Bash(echo:*)', 'Bash(tee *)', 'Bash(python:*)')).toEqual(['Bash(echo:*)', 'Bash(tee *)', 'Bash(python:*)']);
    expect(rules('Write(.rein/**)', 'Edit(/repos/shop/.rein/personas/en/qa.md)', 'Edit(//home/u/.config/rein/**)')).toEqual([
      'Write(.rein/**)', 'Edit(/repos/shop/.rein/personas/en/qa.md)', 'Edit(//home/u/.config/rein/**)',
    ]);
    expect(rules('Bash(git status)', 'Bash(git diff:*)', 'Bash(echo hi)', 'Write(src/**)', 'Edit(/repos/other/**)', 'Read(*)', 'Bash(npm test:*)')).toBeUndefined();
  });
});

describe('hooksBlock', () => {
  it('finds disableAllHooks in the Claude folder, the project and the local project settings', () => {
    const w = world();
    expect(hooksBlock(w.claude, w.cwd, undefined)).toBeUndefined();
    for (const file of [join(w.claude, 'settings.json'), join(w.cwd, '.claude', 'settings.json'), join(w.cwd, '.claude', 'settings.local.json')]) {
      w.set(file, { disableAllHooks: true });
      expect(hooksBlock(w.claude, w.cwd, undefined)).toEqual({ kind: 'disableAllHooks', file });
      w.set(file, { disableAllHooks: false });
    }
  });

  it('does not read the project when no folder is given', () => {
    const w = world();
    w.set(join(w.cwd, '.claude', 'settings.json'), { disableAllHooks: true });
    expect(hooksBlock(w.claude, w.cwd, undefined)).toBeDefined();
    expect(hooksBlock(w.claude, undefined, undefined)).toBeUndefined();
    w.set(join(w.claude, 'settings.json'), { disableAllHooks: true });
    expect(hooksBlock(w.claude, undefined, undefined)).toEqual({ kind: 'disableAllHooks', file: join(w.claude, 'settings.json') });
  });

  it('reads the managed file for both settings, and does not read what is not a regular JSON file', () => {
    const w = world();
    w.set(w.managed, { disableAllHooks: true });
    expect(hooksBlock(w.claude, w.cwd, w.managed)).toEqual({ kind: 'disableAllHooks', file: w.managed });
    w.set(w.managed, { allowManagedHooksOnly: true });
    expect(hooksBlock(w.claude, w.cwd, w.managed)).toEqual({ kind: 'allowManagedHooksOnly', file: w.managed });
    w.set(w.managed, { allowManagedHooksOnly: 'yes', disableAllHooks: 1 });
    expect(hooksBlock(w.claude, w.cwd, w.managed)).toBeUndefined();
    // A folder, bad JSON, an array and a file over the cap are "not set".
    mkdirSync(join(w.cwd, '.claude', 'settings.json'));
    w.set(join(w.cwd, '.claude', 'settings.local.json'), '{ nope');
    w.set(w.managed, '[{"disableAllHooks":true}]');
    expect(hooksBlock(w.claude, w.cwd, w.managed)).toBeUndefined();
    w.set(w.managed, JSON.stringify({ disableAllHooks: true, pad: 'x'.repeat(300 * 1024) }));
    expect(hooksBlock(w.claude, w.cwd, w.managed)).toBeUndefined();
  });

  it.skipIf(!FILE_LINKS)('follows a settings file that is a link, as Claude Code does, and ignores one that leads nowhere', () => {
    const w = world();
    const target = join(w.base, 'dotfiles.json');
    w.set(target, { disableAllHooks: true });
    symlinkSync(target, join(w.claude, 'settings.json'));
    expect(hooksBlock(w.claude, w.cwd, undefined)).toEqual({ kind: 'disableAllHooks', file: join(w.claude, 'settings.json') });
    symlinkSync(target, join(w.cwd, '.claude', 'settings.json'));
    symlinkSync(join(w.base, 'nowhere'), join(w.cwd, '.claude', 'settings.local.json'));
    expect(hooksBlock(w.claude, w.cwd, undefined)?.file).toBe(join(w.claude, 'settings.json'));
  });

  it('knows the managed file of linux and macos only', () => {
    expect(managedSettingsFile('linux')).toBe('/etc/claude-code/managed-settings.json');
    expect(managedSettingsFile('darwin')).toContain('ClaudeCode/managed-settings.json');
    expect(managedSettingsFile('win32')).toBeUndefined();
  });
});

describe('refuseHooksOff', () => {
  it('says which file, in the language of the team, and only for a team with a limit', () => {
    const w = world();
    w.set(join(w.claude, 'settings.json'), { disableAllHooks: true });
    expect(() => refuseHooksOff(true, w.cwd, 'en', w.env, w.claude, w.managed)).toThrow(UsageError);
    expect(() => refuseHooksOff(true, w.cwd, 'en', w.env, w.claude, w.managed)).toThrow(/disableAllHooks in .*settings\.json.*quota limit needs them/);
    expect(() => refuseHooksOff(true, w.cwd, 'pt-BR', w.env, w.claude, w.managed)).toThrow(/desligam todos os hooks/);
    expect(() => refuseHooksOff(false, w.cwd, 'en', w.env, w.claude, w.managed)).not.toThrow();
    w.set(join(w.claude, 'settings.json'), {});
    w.set(w.managed, { allowManagedHooksOnly: true });
    expect(() => refuseHooksOff(true, w.cwd, 'en', w.env, w.claude, w.managed)).toThrow(/allowManagedHooksOnly/);
  });
});

describe('start and resume', () => {
  const limited = () => ({ ...teamFromPersonas(['developer']), quota: { limits: { '5h': 80 } } });

  it('does not start a team with a limit while a setting turns hooks off, and leaves no record', () => {
    const w = world();
    w.set(join(w.cwd, '.claude', 'settings.local.json'), { disableAllHooks: true });
    expect(() => startTeam(limited(), 'team', catalog, { cwd: w.cwd }, w.ports)).toThrow(/turn all hooks off/);
    expect(w.records()).toEqual([]);
  });

  it('starts a team without a limit whatever the settings say', () => {
    const w = world();
    w.set(join(w.cwd, '.claude', 'settings.local.json'), { disableAllHooks: true });
    w.set(join(w.claude, 'settings.json'), { disableAllHooks: true });
    startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd: w.cwd }, w.ports);
    expect(w.records().length).toBeGreaterThan(0);
  });

  it('does not resume a team with a limit while a setting turns hooks off, and resumes it once it is not', () => {
    const w = world();
    startTeam(limited(), 'team', catalog, { cwd: w.cwd }, w.ports);
    const [file] = w.records();
    const run = w.ports.runs.read(file!.replace(/\.json$/, ''));
    w.set(join(w.claude, 'settings.json'), { disableAllHooks: true });
    expect(() => resumeTeam(run, catalog, {}, w.ports)).toThrow(/turn all hooks off/);
    w.set(join(w.claude, 'settings.json'), {});
    expect(() => resumeTeam(run, catalog, {}, w.ports)).not.toThrow();
  });
});
