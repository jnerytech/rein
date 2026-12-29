/**
 * The persona and context files enter the prompt of every later session, so only the persona creator's sessions write them
 * (ADR 0017): every other session rein opens has deny rules on them.
 */
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepare } from '../src/launch.js';
import type { LaunchOptions } from '../src/options.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { lookupProject, notesFolder } from '../src/project.js';
import { teamFromPersonas } from '../src/team/definition.js';
import { absoluteRulePath, personaSettings } from '../src/claude-settings.js';
import { realPorts, type TeamPorts } from '../src/team/ports.js';
import { leadArgs, memberArgs } from '../src/team/session-args.js';
import { startTeam } from '../src/team/start.js';
import { fakePorts } from './fakes/ports.js';
import { tmpDir } from './fakes/tmp.js';

// The Windows paths below are full ones on the machine they describe, which need not be this one.
vi.mock('../src/shared/xdg-folder.js', async (original) => {
  const actual = await original<typeof import('../src/shared/xdg-folder.js')>();
  return { xdgFolder: (value: string | undefined) => actual.xdgFolder(value, true) };
});

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

function sandbox() {
  const base = realpathSync(tmpDir('rein-personas-lock-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  return { base, cwd, env };
}

const denies = (args: string[]): string[] => (JSON.parse(args[args.indexOf('--settings') + 1]!) as { permissions?: { deny?: string[] } }).permissions?.deny ?? [];
const personaRules = (args: string[]): string[] => denies(args).filter((rule) => /\/(personas|context|preferences|review|setup|bring|memory)\/\*\*\)$/.test(rule));

/** What a session is refused of rein's config folder, for the project at `cwd`: the folders of `names`. */
function inConfig(cwd: string, env: NodeJS.ProcessEnv, names: string[]): string[] {
  const config = join(env.XDG_CONFIG_HOME!, 'rein');
  const { key } = lookupProject(cwd, env);
  return names.flatMap((name) => [join(config, name), join(config, 'projects', '*', name), join(config, 'projects', key, name)]);
}

/** The memory's folder rein reads for `cwd`, and the one of the checkout itself. */
const memoryOf = (cwd: string, env: NodeJS.ProcessEnv): string[] => [...new Set([notesFolder({ cwd, options: {} }, env), join(cwd, '.rein', 'memory')])];

/** What every session but the creator's is refused. The creator's is refused `preferencesOnly`. */
function refused(cwd: string, env: NodeJS.ProcessEnv): string[] {
  const folders = [join(cwd, '.rein', 'personas'), ...inConfig(cwd, env, ['personas', 'context', 'preferences', 'review', 'setup', 'bring']), ...memoryOf(cwd, env)];
  return folders.map((folder) => `Edit(${absoluteRulePath(folder)}/**)`);
}

/** The rules for single files, after the folders: the memory's private script and what the user accepted to run. */
const memoryFiles = (cwd: string, env: NodeJS.ProcessEnv): string[] =>
  ['rein-memory.mjs', 'memory-scripts.json'].flatMap((name) => inConfig(cwd, env, [name]).slice(1).map((file) => `Edit(${absoluteRulePath(file)})`));

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('the persona and context files in a single session', () => {
  const session = (persona: string | undefined, t = sandbox()) => {
    const options: LaunchOptions = { ...(persona === undefined ? {} : { persona }), lang: 'en', permission: 'yolo', session: 'new', passthrough: [] };
    return { args: prepare(catalog, options, { cwd: t.cwd, env: t.env }), ...t };
  };

  it.each(['developer', 'lead', undefined])('are refused to %s', (persona) => {
    const { args, cwd, env } = session(persona);
    expect(personaRules(args)).toEqual(refused(cwd, env));
    // A `personas/` folder of the project's own is product source, as in rein's own repository.
    expect(denies(args)).not.toContain(`Edit(${absoluteRulePath(join(cwd, 'personas'))}/**)`);
  });

  it("are the persona creator's to write, but for the preferences", () => {
    const { args, cwd, env } = session('persona-creator');
    expect(personaRules(args)).toEqual(preferencesOnly(cwd, env));
  });

  // `solo` is what a session with a persona in a project gets of rein's; `--plain`, and a persona outside one, get nothing.
  const notes = { permissions: { allow: ['Read(//notes/**)'] } };
  it.each([
    ['--plain', undefined, undefined],
    ['a persona outside a project', 'developer', undefined],
    ['a persona in a project', 'developer', notes],
    ['the persona creator', 'persona-creator', undefined],
  ])("keep the permissions of the user's own --settings: %s", (_, persona, solo) => {
    const own = { allow: ['Bash(ls:*)'], ask: ['Bash(git log:*)'], deny: ['Bash(rm:*)', 'Read(//secret/**)'], defaultMode: 'plan' };
    const t = sandbox();
    const options: LaunchOptions = { ...(persona === undefined ? {} : { persona }), lang: 'en', permission: 'yolo', session: 'new', passthrough: ['--settings', JSON.stringify({ permissions: own })] };
    const args = prepare(catalog, options, { cwd: t.cwd, env: t.env, ...(solo ? { solo } : {}) });
    const { permissions } = JSON.parse(args[args.indexOf('--settings') + 1]!) as { permissions: typeof own };
    const allow = [...own.allow, ...(solo?.permissions.allow ?? [])];
    const folders = persona === 'persona-creator' ? preferencesOnly(t.cwd, t.env) : refused(t.cwd, t.env);
    // The reading copies are the person's alone, to read too (ADR 0034).
    const copies = persona === 'persona-creator' ? [] : ['Edit', 'Read'].flatMap((tool) => inConfig(t.cwd, t.env, ['copies']).map((folder) => `${tool}(${absoluteRulePath(folder)}/**)`));
    expect(permissions).toEqual({ ...own, allow, deny: [...own.deny, ...folders, ...copies, ...memoryFiles(t.cwd, t.env)] });
  });
});

describe('the persona and context files in a team', () => {
  it("are refused to the lead and to a member, and are the recruited persona creator's to write", () => {
    const t = sandbox();
    const fake = fakePorts(new Date('2026-12-25T12:00:00Z'), t.env);
    const { runs, sessions } = realPorts(t.env);
    const ports: TeamPorts = { ...fake, runs, sessions, platform: 'linux', ask: (() => undefined) as unknown as TeamPorts['ask'] };
    startTeam(teamFromPersonas(['developer', 'persona-creator']), 'team', catalog, { cwd: t.cwd }, ports);
    const run = ports.runs.read('shop-team-01');
    const member = (persona: string) => memberArgs(run, run.members.find((m) => m.persona === persona)!, catalog, undefined, undefined, ports);
    // A team also has the deny rule of its own notes' folder (memory/deny.test.ts covers the memory).
    const butMemory = (rules: string[]) => rules.filter((rule) => !rule.endsWith('/memory/**)'));
    expect(butMemory(personaRules(leadArgs(run, catalog, undefined, undefined, ports)))).toEqual(butMemory(refused(t.cwd, t.env)));
    expect(butMemory(personaRules(member('developer')))).toEqual(butMemory(refused(t.cwd, t.env)));
    expect(butMemory(personaRules(member('persona-creator')))).toEqual(butMemory(preferencesOnly(t.cwd, t.env)));
  });
});

/** No session can give the user's yes, the creator's included (ADR 0026). */
const preferencesOnly = (cwd: string, env: NodeJS.ProcessEnv): string[] =>
  [...inConfig(cwd, env, ['preferences', 'review', 'setup', 'bring']), ...memoryOf(cwd, env)].map((folder) => `Edit(${absoluteRulePath(folder)}/**)`);

describe('personaSettings', () => {
  it('writes a folder of Windows as Claude Code matches it, which it does whatever the letter case', () => {
    const { cwd } = sandbox();
    const rules = personaSettings('developer', cwd, { XDG_CONFIG_HOME: 'C:\\Users\\Me\\cfg' })!.permissions.deny;
    expect(rules).toContain('Edit(//c/Users/Me/cfg/rein/personas/**)');
  });

  it("keeps the file tools off the memory's private script and what the user accepted, in every project", () => {
    const { cwd } = sandbox();
    const rules = personaSettings('developer', cwd, { XDG_CONFIG_HOME: 'C:\\Users\\Me\\cfg' }).permissions.deny;
    for (const file of ['rein-memory.mjs', 'memory-scripts.json']) {
      expect(rules).toContain(`Edit(//c/Users/Me/cfg/rein/projects/*/${file})`);
      expect(rules.filter((rule) => rule.endsWith(`/${file})`))).toHaveLength(2);
    }
  });
});
