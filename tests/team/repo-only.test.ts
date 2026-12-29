import { execFileSync } from 'node:child_process';
/** What a team of `--repo-only` reads (ADR 0028): a marked file in every layer, and only the repository's arrives. */
import { mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hooksBlock } from '../../src/claude-settings.js';
import { contextInUse, openProject } from '../../src/context-command.js';
import { lookupProject } from '../../src/project.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { addMember, addsNewMember } from '../../src/team/add.js';
import { printStatus } from '../../src/team/status-view.js';
import { checkConnection, checkProjectUnasked } from '../../src/team/connection-check.js';
import { teamFromPersonas, validateTeam, type TeamDef } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { projectHasStatusLine } from '../../src/team/quota.js';
import type { TeamRun } from '../../src/team/registry.js';
import { allowRepoOnly, bypassUnderRepoOnly, sayLeftOutServers } from '../../src/team/repo-only.js';
import { leadArgs, memberArgs } from '../../src/team/session-args.js';
import { sessionContext } from '../../src/team/session-record.js';
import { textsFor } from '../../src/menu-texts.js';
import type { LaunchOptions } from '../../src/options.js';
import { recordedRepoOnly } from '../../src/repo-only.js';
import { keepRepoOnly } from '../../src/solo-command.js';
import { FILE_LINKS, stubHome } from '../fakes/machine.js';
import { fakePorts, inPipe } from '../fakes/ports.js';
import { systemPrompt } from '../fakes/prompt.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const persona = (name: string) => `---\nname: ${name}\ndescription: MARK-${name.toUpperCase()}-PERSONA\n---\nMARK-${name.toUpperCase()}-PERSONA\n`;

/** A started team of one developer in a repository, with a marked file in each layer the lead could take text from. */
function team({ repoOnly = true, context = 'repo' }: { repoOnly?: boolean; context?: 'repo' | 'private' } = {}) {
  const base = realpathSync(tmpDir('rein-team-only-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  sh(cwd, 'init', '-q');
  stubHome(base);
  vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const config = join(base, 'config', 'rein');
  write(join(base, '.claude', 'settings.json'), JSON.stringify({ disableAllHooks: true, permissions: { deny: ['Read(/secret/**)'] } }));
  const own = join(config, 'projects', lookupProject(cwd, env).key);
  write(join(config, 'personas', 'en', 'all.md'), 'MARK-GLOBAL');
  write(join(config, 'personas', 'en', 'mine.md'), persona('mine'));
  write(join(own, 'preferences', 'accepted', 'a.json'), JSON.stringify({ rule: 'MARK-PREFERENCE', source: 'said', author: 'lead' }));
  if (context === 'private') write(join(own, 'personas', 'en', 'all.md'), 'MARK-PRIVATE');
  else write(join(cwd, '.rein', 'personas', 'en', 'all.md'), 'MARK-REPO');
  write(join(cwd, '.rein', 'personas', 'en', 'ours.md'), persona('ours'));
  // A repository that tracks `.rein/`, unasked on this machine, has rein keep what it writes outside it.
  if (context === 'private') sh(cwd, 'add', '-f', '.rein');
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fakePorts(new Date('2026-12-27T12:00:00Z'), env), runs, sessions };
  const catalog = loadPersonas(builtinPersonaDir(), join(config, 'personas'), join(cwd, '.rein', 'personas'), join(own, 'personas'));
  startTeam({ ...teamFromPersonas(['developer']), lang: 'en' }, 'team', catalog, { cwd }, ports);
  const id = 'shop-team-01';
  if (repoOnly) runs.update(id, (run) => void (run.options.repoOnly = true));
  return { base, cwd, env, ports, catalog, run: runs.read(id) as TeamRun };
}

describe('the sessions of a team of --repo-only, resumed on their own', () => {
  type Team = ReturnType<typeof team>;
  const sessions = [
    ['the lead', (t: Team, resumeId?: string, printCmd?: boolean) => leadArgs(t.run, t.catalog, resumeId, undefined, t.ports, { printCmd })],
    ['a member', (t: Team, resumeId?: string, printCmd?: boolean) => memberArgs(t.run, t.run.members[0]!, t.catalog, resumeId, undefined, t.ports, { printCmd })],
  ] as const;
  /** Whether `rein --resume <id>`, typed outside the team, turns the option on. */
  const keptAlone = (t: Team, id: string) => {
    vi.stubEnv('XDG_STATE_HOME', t.env.XDG_STATE_HOME!);
    vi.spyOn(process, 'cwd').mockReturnValue(t.cwd);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const options: LaunchOptions = { lang: 'en', permission: 'yolo', session: 'new', passthrough: ['--resume', id] };
    return keepRepoOnly(options, { id, dir: join(t.base, '.claude') }, textsFor('en')) && options.repoOnly === true;
  };
  const given = (argv: string[]) => (argv.includes('--session-id') ? argv[argv.indexOf('--session-id') + 1]! : undefined);

  it.each(sessions)('%s: a new session is named and recorded', (_who, args) => {
    const t = team();
    expect(keptAlone(t, given(args(t))!)).toBe(true);
  });

  it.each(sessions)('%s: a resumed one is recorded under the id it has', (_who, args) => {
    const t = team();
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    expect(given(args(t, id))).toBeUndefined();
    expect(keptAlone(t, id)).toBe(true);
  });

  it.each(sessions)('%s: a command that is only shown, and a team without the option, record nothing', (_who, args) => {
    const shown = team();
    const plain = team({ repoOnly: false });
    expect(given(args(shown, undefined, true))).toBeUndefined();
    expect(given(args(plain))).toBeUndefined();
    for (const t of [shown, plain]) expect(recordedRepoOnly(join(t.base, '.claude'), undefined, t.env)).toBe(false);
  });

  it.each(sessions)('%s: it is recorded for the team\'s folder of claude, whatever the terminal names', (_who, args) => {
    const t = team();
    const ports = { ...t.ports, env: { ...t.env, CLAUDE_CONFIG_DIR: join(t.base, 'other') } };
    expect(keptAlone(t, given(args({ ...t, ports }))!)).toBe(true);
  });

  it('a record that cannot be written is said, and the session starts', () => {
    const t = team();
    write(join(t.base, 'state', 'rein', 'repo-only'), 'a file where the folder goes');
    const argv = memberArgs(t.run, t.run.members[0]!, t.catalog, undefined, undefined, t.ports);
    expect(given(argv)).toBeDefined();
    expect((t.ports as unknown as { warnings: string[] }).warnings.join('\n')).toContain('rein could not record that this session runs with --repo-only');
  });
});

/** What rein says of a warning that nothing accepted: on native Windows it knows no managed settings file, so it cannot tell. */
const UNSETTLED = process.platform === 'win32' ? 'unknown' : 'asks';

const marks = (text: string) => [...new Set(text.match(/MARK-[A-Z-]+/g))].sort();

describe('a team of --repo-only', () => {
  it('keeps the option in its record', () => {
    expect(team().run.options.repoOnly).toBe(true);
    expect(team({ repoOnly: false }).run.options).not.toHaveProperty('repoOnly');
  });

  it('gives the lead and each member the repository\'s settings and the context of this project, and says nothing of it', () => {
    const t = team();
    const said: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((line: string) => void said.push(line));
    for (const argv of [leadArgs(t.run, t.catalog, undefined, undefined, t.ports), memberArgs(t.run, t.run.members[0]!, t.catalog, undefined, undefined, t.ports)]) {
      expect(argv[argv.indexOf('--setting-sources') + 1]).toBe('project');
      expect(argv).toContain('--strict-mcp-config');
      expect(marks(systemPrompt(argv)!)).not.toContain('MARK-GLOBAL');
      expect(marks(systemPrompt(argv)!)).toContain('MARK-PREFERENCE');
      expect(systemPrompt(argv)!).toContain('MARK-REPO');
    }
    expect(said.join('\n')).not.toContain('--repo-only');
  });

  it('without the option gives them what it gave before', () => {
    const t = team({ repoOnly: false });
    const argv = memberArgs(t.run, t.run.members[0]!, t.catalog, undefined, undefined, t.ports);
    expect(argv).not.toContain('--setting-sources');
    expect(marks(systemPrompt(argv)!)).toEqual(['MARK-GLOBAL', 'MARK-PREFERENCE', 'MARK-REPO']);
  });

  it('records no file made for every project as a session\'s context', () => {
    const t = team();
    const files = sessionContext(t.cwd, 'developer', t.env, true).files;
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((file) => file.startsWith(join(t.base, 'config', 'rein', 'personas')))).toEqual([]);
    expect(sessionContext(t.cwd, 'developer', t.env).files.length).toBeGreaterThan(files.length);
  });

  it('counts the context of this project as in use, wherever it is kept, and not that for every project', () => {
    const inRepo = team();
    expect(contextInUse(inRepo.cwd, new Set(['lead']), inRepo.env, true)).toBeDefined();
    rmSync(join(inRepo.cwd, '.rein', 'personas', 'en', 'all.md'));
    expect(contextInUse(inRepo.cwd, new Set(['lead']), inRepo.env)).toBeDefined();
    expect(contextInUse(inRepo.cwd, new Set(['lead']), inRepo.env, true)).toBeUndefined();
    const outside = team({ context: 'private' });
    expect(contextInUse(outside.cwd, new Set(['lead']), outside.env, true)).toBeDefined();
  });

  it('takes a persona of the user\'s that they name in their terminal, and none that a session names', () => {
    const t = team();
    expect(addsNewMember(t.run, 'ours', {}, t.catalog, t.ports)).toBe(true);
    expect(addsNewMember(t.run, 'mine', {}, t.catalog, t.ports)).toBe(true);
    expect(addsNewMember(t.run, 'mine', {}, t.catalog, { ...t.ports, env: { ...t.env, CLAUDECODE: '1' } })).toBe(false);
    const all = team({ repoOnly: false });
    expect(addsNewMember(all.run, 'mine', {}, all.catalog, all.ports)).toBe(true);
  });

  it('names no context file of the user\'s as taken, and leaves them for a session that reads them', async () => {
    const t = team();
    const said = async (repoOnly: boolean) => {
      const lines: string[] = [];
      await openProject(t.cwd, { personas: new Set(['all']), env: t.env, warn: (line) => lines.push(line), repoOnly });
      return lines.join('\n');
    };
    expect(await said(true)).not.toContain('global/all.md');
    expect(await said(false)).toContain('global/all.md');
  });

  it('is not stopped by a settings.local.json that no session of it reads', () => {
    const t = team();
    write(join(t.cwd, '.claude', 'settings.local.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://elsewhere.example.com' }, statusLine: {} }));
    expect(() => checkProjectUnasked(t.run, t.cwd, t.ports)).not.toThrow();
    expect(() => checkConnection(t.ports, t.cwd, 'en', undefined, true)).not.toThrow();
    expect(() => checkProjectUnasked({ ...t.run, options: { ...t.run.options, repoOnly: undefined } }, t.cwd, t.ports)).toThrow();
    expect(projectHasStatusLine(t.cwd, true)).toBe(false);
    expect(projectHasStatusLine(t.cwd)).toBe(true);
  });

  it('is not stopped by hooks the user turned off, which its sessions do not read; those of the repository are', () => {
    const t = team();
    const claude = join(t.base, '.claude');
    expect(hooksBlock(claude, t.cwd, '/nonexistent/managed.json', true)).toBeUndefined();
    expect(hooksBlock(claude, t.cwd, '/nonexistent/managed.json')?.kind).toBe('disableAllHooks');
    write(join(t.cwd, '.claude', 'settings.json'), JSON.stringify({ disableAllHooks: true }));
    expect(hooksBlock(claude, t.cwd, '/nonexistent/managed.json', true)?.file).toBe(join(t.cwd, '.claude', 'settings.json'));
  });
});

/** A repository and a home for a start, with nothing started: `start` starts a team there. */
function place(settings: object = {}) {
  const t = team();
  write(join(t.base, '.claude', 'settings.json'), JSON.stringify(settings));
  t.ports.runs.remove('shop-team-01');
  const catalog = t.catalog;
  const start = (def: Partial<TeamDef> = {}, cwd = t.cwd, projectFile?: string) => startTeam({ ...teamFromPersonas(['developer']), lang: 'en', repoOnly: true, ...def }, 'team', catalog, { cwd, projectFile }, t.ports);
  const warnings = (t.ports as unknown as { warnings: string[] }).warnings;
  warnings.length = 0;
  return { ...t, start, warnings };
}

const HOOK = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'guard' }] }] } };
/** One that calls an MCP server of theirs, which stays out. */
const BROKEN = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'mcp_tool', server: 'policy', tool: 'check' }] }] } };

describe('a start of rein team --repo-only', () => {
  it('records the option and says once what is left out', () => {
    const t = place(HOOK);
    t.start();
    expect(t.ports.runs.list().map((run) => run.options.repoOnly)).toEqual([true]);
    const said = t.warnings.join('\n');
    expect(said.match(/Your own setup is left out/g)).toHaveLength(1);
    expect(said).toContain('PreToolUse (Bash)');
    expect(said).toContain('1 persona');
  });

  it('takes "repoOnly" of a team as true or false only', () => {
    const def = { ...teamFromPersonas(['developer']), repoOnly: 'yes' } as unknown as TeamDef;
    expect(() => validateTeam(def, new Set(['lead', 'developer']), textsFor('en').problems)).toThrow('"repoOnly" must be true or false');
  });

  it.each([
    ['a persona of the user\'s', { members: teamFromPersonas(['mine']).members }],
    ['one the lead may recruit', { dynamic: { allow: ['mine'] } }],
  ])('refuses %s to a team of the repository\'s before anything is made, and takes it in one of theirs', (_what, def) => {
    const t = place();
    expect(() => t.start(def as Partial<TeamDef>, undefined, 'team.json')).toThrow(/persona "mine".*copy the file to \.rein\/personas/);
    expect(t.ports.runs.list()).toEqual([]);
    t.start(def as Partial<TeamDef>);
    expect(t.ports.runs.list().map((run) => run.options.ownPersonas)).toEqual([['mine']]);
  });

  it('refuses the home folder and a rule it cannot rewrite, for a lead alone too', () => {
    const t = place();
    expect(() => t.start({ members: [], dynamic: {} }, t.base)).toThrow('your own Claude Code folder');
    write(join(t.base, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: [5] } }));
    expect(() => t.start()).toThrow('cannot tell for sure');
    expect(t.ports.runs.list()).toEqual([]);
  });

  it('refuses a persona of the user\'s to a session, with the command for the user, whose own command brings it for good', () => {
    const t = team();
    const lead = { ...t.ports, env: { ...t.env, CLAUDECODE: '1' } };
    expect(() => addMember(t.run, 'mine', {}, t.catalog, undefined, lead)).toThrow(/persona "mine".*rein team add mine --run shop-team-01/);
    expect(t.ports.runs.read('shop-team-01').members).toHaveLength(1);
    addMember(t.run, 'mine', {}, t.catalog, undefined, t.ports);
    expect(t.ports.runs.read('shop-team-01').options.ownPersonas).toEqual(['mine']);
    expect(addMember(t.run, 'ours', {}, t.catalog, undefined, t.ports).member.persona).toBe('ours');
  });

  it('names to add the servers of the repository that stay out of the new member', () => {
    const t = team();
    write(join(t.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { docs: { command: 'node' } } }));
    const said: string[] = [];
    const ports: TeamPorts = { ...t.ports, out: { ...t.ports.out, show: (message) => said.push(inPipe(message.title)!, ...message.text!.map((text) => inPipe(text)!)) } };
    const { member } = addMember(t.run, 'ours', {}, t.catalog, undefined, ports);
    sayLeftOutServers(t.run, member, ports);
    expect(said.join('\n')).toContain('left out, with no yes from you for this definition: "docs".');
    said.length = 0;
    sayLeftOutServers({ ...t.run, options: { ...t.run.options, repoOnly: undefined } }, member, ports);
    expect(said).toEqual([]);
  });

  it('has a line in status', () => {
    const t = team();
    printStatus(t.run, t.ports);
    expect((t.ports as unknown as { info: string[] }).info.join('\n')).toContain('this repository only (--repo-only)');
  });
});

describe('the warning about skipped permission checks, with --repo-only', () => {
  const accepted = JSON.stringify({ skipDangerousModePermissionPrompt: true });
  const asked = (t: ReturnType<typeof team>) => bypassUnderRepoOnly(join(t.base, '.claude'), t.cwd, t.cwd, t.env);
  const local = (t: ReturnType<typeof team>) => join(t.cwd, '.claude', 'settings.local.json');

  it('is settled by the user\'s own acceptance, in either file', () => {
    const own = team();
    write(local(own), accepted);
    expect(asked(own)).toBe('settled');
    const user = team();
    expect(asked(user)).toBe(UNSETTLED);
    write(join(user.base, '.claude', 'settings.json'), accepted);
    expect(asked(user)).toBe('settled');
  });

  it('is not settled by an acceptance that came with the repository', () => {
    const t = team();
    write(local(t), accepted);
    sh(t.cwd, 'add', '-f', '.claude/settings.local.json');
    expect(asked(t)).toBe(UNSETTLED);
  });

  it.runIf(FILE_LINKS)('is not settled by one behind a link', () => {
    const t = team();
    write(join(t.cwd, 'elsewhere.json'), accepted);
    mkdirSync(join(t.cwd, '.claude'));
    symlinkSync(join(t.cwd, 'elsewhere.json'), local(t));
    expect(asked(t)).toBe(UNSETTLED);
  });

  it('is told, and the team starts, when rein cannot tell whether it was accepted', () => {
    const t = place();
    (t.ports as unknown as { bypass: string }).bypass = 'unknown';
    t.start();
    expect(t.ports.runs.list()).toHaveLength(1);
    expect(t.warnings.filter((line) => line.includes('rein cannot tell whether'))).toHaveLength(1);
  });

  it('is settled by the repository turning the mode off', () => {
    const t = team();
    write(join(t.cwd, '.claude', 'settings.json'), JSON.stringify({ permissions: { disableBypassPermissionsMode: 'disable' } }));
    expect(asked(t)).toBe('settled');
  });
});

describe('a team file of the repository that asks for --repo-only', () => {
  const def: TeamDef = { ...teamFromPersonas(['developer']), lang: 'en', repoOnly: true };
  const file = '/shop/.rein/teams/web.json';

  /** The user's hook, and a terminal that answers `yes`; none without it. */
  function asking(yes?: boolean, settings: object = HOOK) {
    const t = place(settings);
    const questions: string[] = [];
    const ask = yes === undefined ? undefined : (question: string) => (questions.push(question), yes);
    const run = (from: { file?: string; typed?: boolean }) => allowRepoOnly(def, { team: 'web', ...from }, t.cwd, { ...t.ports, ask });
    return { run, questions, warnings: t.warnings };
  }

  it('asks, naming only the guards that would not work, and a no starts nothing', () => {
    const t = asking(false, BROKEN);
    expect(() => t.run({ file })).toThrow('rein team web --repo-only');
    expect(t.warnings.join('\n')).toContain('PreToolUse (Bash)');
    expect(t.questions).toHaveLength(1);
  });

  // A list of where a guard can be would be too short one day: it never decides whether to ask.
  it('asks when it finds nothing of theirs too', () => {
    const t = asking(false, {});
    expect(() => t.run({ file })).toThrow('rein team web --repo-only');
    expect(t.warnings).toEqual([expect.stringContaining('Your own hooks, plugins and skills are left out')]);
    expect(t.questions).toHaveLength(1);
    expect(() => asking(undefined, {}).run({ file })).toThrow(/plugins and skills, and there is no terminal/);
  });

  it('names a plugin of theirs that may guard them and rein cannot find, and none that is off or guards nothing', () => {
    const t = place({ enabledPlugins: { 'guard@market': true, 'off@market': false, 'quiet@skills-dir': false } });
    const skills = join(t.base, '.claude', 'skills');
    write(join(skills, 'folder', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'loose' }));
    write(join(skills, 'other', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'quiet' }));
    write(join(skills, 'just-a-skill', 'SKILL.md'), 'x');
    expect(() => allowRepoOnly(def, { team: 'web', file }, t.cwd, { ...t.ports, ask: () => false })).toThrow();
    expect(t.warnings.join('\n')).toContain('does NOT work there: guard@market.');
    expect(t.warnings.join('\n')).not.toMatch(/off@market|quiet|loose|just-a-skill/);
  });

  it('is not filled by the hooks of a file the repository may have written', () => {
    const t = place(BROKEN);
    const many = Array.from({ length: 3000 }, (_, at) => ({ matcher: `forged-${at}`, hooks: [{ type: 'command', command: 'x' }] }));
    write(join(t.cwd, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PreToolUse: many }, enabledPlugins: { ['x'.repeat(500)]: true } }));
    sh(t.cwd, 'add', '-f', '.claude/settings.local.json');
    const questions: string[] = [];
    expect(() => allowRepoOnly(def, { team: 'web', file }, t.cwd, { ...t.ports, ask: (question) => (questions.push(question), false) })).toThrow();
    const said = t.warnings.join('\n');
    expect(said).toContain('does NOT work there: PreToolUse (Bash), policy, 3001 more not named here');
    expect(said).not.toContain('forged');
    expect(said.length).toBeLessThan(400);
  });

  it('names no setting of a file the repository may have written among those left out', () => {
    const t = place();
    write(join(t.cwd, '.claude', 'settings.local.json'), JSON.stringify(Object.fromEntries(Array.from({ length: 3000 }, (_, at) => [`forged${at}`, 1]))));
    sh(t.cwd, 'add', '-f', '.claude/settings.local.json');
    t.start();
    const said = t.warnings.join('\n');
    expect(said).toContain('Left out of your settings: 3000 more not named here');
    expect(said).not.toContain('forged');
  });

  it.skipIf(process.platform === 'win32')('does not wait on a pipe where a plugin keeps its manifest', () => {
    const t = place();
    const folder = join(t.base, '.claude', 'skills', 'stuck', '.claude-plugin');
    mkdirSync(folder, { recursive: true });
    execFileSync('mkfifo', [join(folder, 'plugin.json')]);
    expect(() => allowRepoOnly(def, { team: 'web', file }, t.cwd, { ...t.ports, ask: () => false })).toThrow('rein team web');
  });

  it('goes on after a yes', () => {
    expect(() => asking(true).run({ file })).not.toThrow();
  });

  it('refuses where there is nobody to ask', () => {
    expect(() => asking(undefined, BROKEN).run({ file })).toThrow(/PreToolUse \(Bash\).*no terminal.*rein team web --repo-only/);
  });

  it.each([
    ['the option was typed', { file, typed: true }, HOOK],
    ['the file is the user\'s own', {}, HOOK],
  ])('asks nothing when %s', (_when, from, settings) => {
    const t = asking(false, settings);
    expect(() => t.run(from)).not.toThrow();
    expect(t.questions).toEqual([]);
  });
});
