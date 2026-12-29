/** Whether rein's guard of `.env` runs where a setting turns hooks off, and what is said where it does not (ADR 0037, section 3). */
import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { absoluteRulePath } from '../src/claude-settings.js';
import { envDenyRules, hooksOff, hooksOffMessage, hooksOffToSay, type HooksSession } from '../src/hooks-off.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { sayHooksOff } from '../src/team/hooks-check.js';
import type { TeamRun } from '../src/team/registry.js';
import { fakePorts } from './fakes/ports.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const OFF = { disableAllHooks: true };
const HOOKS = { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'theirs' }] }] } };
const REPOSITORY = '.claude/settings.json';
const LOCAL = '.claude/settings.local.json';

/** A repository with `files`, committed but for the local settings, and the person's `settings.json`. */
function world(files: Record<string, object | string>, user: object = {}) {
  const base = tmpDir('rein-hooks-off-');
  const [repo, claude, managed] = [join(base, 'shop'), join(base, 'claude'), join(base, 'managed.json')];
  mkdirSync(repo);
  sh(repo, 'init', '--quiet');
  for (const [path, value] of Object.entries(files)) write(join(repo, path), typeof value === 'string' ? value : JSON.stringify(value));
  sh(repo, 'add', '--all', '--', ':!.claude/settings.local.json');
  write(join(claude, 'settings.json'), JSON.stringify(user));
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: base, CLAUDE_CONFIG_DIR: claude, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') };
  const state = (more: Partial<HooksSession> = {}) => hooksOff({ cwd: repo, env, managed, ...more });
  return { repo, claude, managed, env, state };
}

describe('the state of the hooks', () => {
  it('is on where nothing turns them off', () => {
    expect(world({ [REPOSITORY]: HOOKS }).state()).toBeUndefined();
  });

  it.each([false, true])('is kept on where the repository turns them off and has none of its own (isolated: %s)', (repoOnly) => {
    const files = { [REPOSITORY]: { ...OFF, hooks: {}, enabledPlugins: { 'a@b': false } }, '.claude/agents/one.md': '---\nname: one\n---\nhooks: are named in the text only', '.claude/skills/two/SKILL.md': '# no header' };
    expect(world(files).state({ repoOnly })).toBeUndefined();
  });

  it.each<[string, Record<string, object | string>]>([
    ['hooks', { [REPOSITORY]: { ...OFF, ...HOOKS } }],
    ['a status line', { [REPOSITORY]: { ...OFF, statusLine: { type: 'command', command: 'x' } } }],
    ['a command for @', { [REPOSITORY]: { ...OFF, fileSuggestion: { type: 'command', command: 'x' } } }],
    ['a plugin', { [REPOSITORY]: { ...OFF, enabledPlugins: { 'a@b': true } } }],
    ['an agent with hooks', { [REPOSITORY]: OFF, '.claude/agents/deep/one.md': '---\nname: one\nhooks:\n  Stop: []\n---\n' }],
    ['a skill with hooks', { [REPOSITORY]: OFF, '.claude/skills/two/SKILL.md': '\uFEFF---\r\nhooks: {}\r\n---\r\n' }],
    ['a plugin among its skills', { [REPOSITORY]: OFF, '.claude/skills/two/.claude-plugin/plugin.json': '{}' }],
  ])('is off, by the repository, where turning them on would start %s of its own', (_, files) => {
    const { repo, state } = world(files);
    expect(state()).toEqual({ whose: 'repository', file: join(repo, REPOSITORY) });
  });

  it('is off where a link among its skills leads elsewhere', () => {
    const { repo, state } = world({ [REPOSITORY]: OFF, '.claude/skills/two/SKILL.md': '' });
    symlinkSync(join(repo, '.claude/skills/two'), join(repo, '.claude/skills/three'), 'junction');
    expect(state()).toBeDefined();
  });

  it("is off by the person: their own file, with the repository's too, and a local file that is surely theirs", () => {
    const own = world({}, OFF);
    const byUser = { whose: 'person', file: join(own.claude, 'settings.json') };
    expect(own.state()).toEqual(byUser);
    // An isolated session does not read it, so the guard runs.
    expect(own.state({ repoOnly: true })).toBeUndefined();
    const both = world({ [REPOSITORY]: OFF }, OFF);
    for (const repoOnly of [false, true]) expect(both.state({ repoOnly })).toEqual({ whose: 'person', file: join(both.claude, 'settings.json') });
    const local = world({ [LOCAL]: OFF });
    expect(local.state()).toEqual({ whose: 'person', file: join(local.repo, LOCAL) });
    expect(local.state({ repoOnly: true })).toBeUndefined();
  });

  it('takes a local file that git has for the repository\'s', () => {
    const { repo, state } = world({ [LOCAL]: OFF });
    sh(repo, 'add', '--force', LOCAL);
    expect(state()).toBeUndefined();
    write(join(repo, LOCAL), JSON.stringify({ ...OFF, ...HOOKS }));
    expect(state()).toMatchObject({ whose: 'repository' });
  });

  it('leaves a local file in a folder without git, which may be the person\'s', () => {
    const { repo, state } = world({ [LOCAL]: OFF });
    rmSync(join(repo, '.git'), { recursive: true });
    expect(state()).toEqual({ whose: 'unknown', file: join(repo, LOCAL) });
  });

  it("is on where the person's local file says so, whatever the other files say", () => {
    expect(world({ [LOCAL]: { disableAllHooks: false }, [REPOSITORY]: { ...OFF, ...HOOKS } }, OFF).state()).toBeUndefined();
  });

  it.each(['a/.claude/skills/s/SKILL.md', 'a/b/c/.claude/agents/s.md'])('finds a hook in %s for a session in a/b', (path) => {
    const { repo, state } = world({ 'a/b/.claude/settings.json': OFF, [path]: '---\nhooks: {}\n---' });
    expect(state({ cwd: join(repo, 'a', 'b') })).toEqual({ whose: 'repository', file: join(repo, 'a/b', REPOSITORY) });
  });

  it('stops nothing for a message alone when a file is not JSON', () => {
    const { repo, env, state } = world({ [REPOSITORY]: '{ nope' });
    expect(() => state()).toThrow('not valid JSON');
    expect(hooksOffToSay({ cwd: repo, env })).toBeUndefined();
  });

  it.each([OFF, { allowManagedHooksOnly: true }])('is off by the company, whatever else is there: %j', (policy) => {
    const { managed, state } = world({ [REPOSITORY]: OFF });
    write(managed, JSON.stringify(policy));
    expect(state()).toEqual({ whose: 'company', file: managed });
  });

  it('counts only the files that a typed --setting-sources has claude read', () => {
    const { state } = world({ [REPOSITORY]: OFF });
    expect(state({ passthrough: ['--setting-sources', 'user'] })).toBeUndefined();
    expect(state({ passthrough: ['--setting-sources=user,project'] })).toBeUndefined();
  });

  it("is on in an isolated session where a guard of the person's already keeps them on", () => {
    expect(world({ [REPOSITORY]: { ...OFF, ...HOOKS } }, HOOKS).state({ repoOnly: true })).toBeUndefined();
  });
});

describe('the rules in the place of the guard', () => {
  it('are for the files of passwords, but a name that git tracks and an example', () => {
    const { repo, env } = world({ '.env.example': 'A=', 'apps/web/.env.test': 'A=1' });
    write(join(repo, '.env'), 'A=1');
    const rules = envDenyRules(repo, env);
    expect(rules).toContain(`Read(${absoluteRulePath(repo)}/**/.env)`);
    expect(rules).toContain(`Read(${absoluteRulePath(repo)}/**/.env.local)`);
    // Or `cp .env.example .env` would be refused too.
    expect(rules.join(' ')).not.toContain('Edit(');
    expect(rules.join(' ')).not.toMatch(/env\.test|example|env\.\*\)/);
  });
});

describe('what is said', () => {
  it.each(['en', 'pt-BR'] as const)('is what is lost, what holds and what to do, in %s', (lang) => {
    const t = MENU_TEXTS[lang].secret;
    for (const whose of ['person', 'company', 'repository', 'unknown'] as const) {
      const { title, text } = hooksOffMessage({ whose, file: '/shop/x.json' }, t, 'developer-01');
      expect(title).toContain('/shop/x.json');
      expect(title).toContain('developer-01');
      expect(text).toEqual([t.stillHolds, t.unguardedWhy[whose]]);
    }
  });

  it("is said once for a team's folder, and by name for a member whose own folder differs", () => {
    const { repo, env } = world({ [REPOSITORY]: { ...OFF, ...HOOKS } });
    const other = world({ [REPOSITORY]: { ...OFF, ...HOOKS } }).repo;
    const shown: string[] = [];
    const ports = fakePorts(new Date(), env);
    ports.out = { ...ports.out, show: ({ title }) => void shown.push(String(title)) };
    const member = (name: string, path?: string, program?: string) => ({ name, ...(path ? { worktree: { cwd: path } } : {}), ...(program ? { program } : {}) });
    const say = (cwd: string, ...members: object[]) => {
      shown.length = 0;
      sayHooksOff({ cwd, options: { lang: 'en' } } as unknown as TeamRun, members as TeamRun['members'], ports);
      return shown;
    };
    expect(say(repo, member('developer-01'), member('developer-02', other))).toEqual([expect.not.stringContaining('developer')]);
    const calm = world({}).repo;
    expect(say(calm, member('developer-01'), member('developer-02', other), member('developer-03', other, 'opencode'))).toEqual([expect.stringContaining('for developer-02')]);
  });
});
