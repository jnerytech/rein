/** What a team of `--repo-only` reads (ADR 0028): a marked file in every layer, and only the repository's arrives. */
import { mkdirSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hooksBlock } from '../../src/claude-settings.js';
import { contextInUse } from '../../src/context-command.js';
import { lookupProject } from '../../src/project.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { addsNewMember } from '../../src/team/add.js';
import { checkConnection, checkProjectUnasked } from '../../src/team/connection-check.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { projectHasStatusLine } from '../../src/team/quota.js';
import type { TeamRun } from '../../src/team/registry.js';
import { contextOutOfReach } from '../../src/team/repo-only.js';
import { leadArgs, memberArgs } from '../../src/team/session-args.js';
import { sessionContext } from '../../src/team/session-record.js';
import { stubHome } from '../fakes/machine.js';
import { fakePorts } from '../fakes/ports.js';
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

const marks = (text: string) => [...new Set(text.match(/MARK-[A-Z-]+/g))].sort();

describe('a team of --repo-only', () => {
  it('keeps the option in its record', () => {
    expect(team().run.options.repoOnly).toBe(true);
    expect(team({ repoOnly: false }).run.options).not.toHaveProperty('repoOnly');
  });

  it('gives the lead and each member the repository\'s settings and context alone, and says nothing of it', () => {
    const t = team();
    const said: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((line: string) => void said.push(line));
    for (const argv of [leadArgs(t.run, t.catalog, undefined, undefined, t.ports), memberArgs(t.run, t.run.members[0]!, t.catalog, undefined, undefined, t.ports)]) {
      expect(argv[argv.indexOf('--setting-sources') + 1]).toBe('project');
      expect(argv).toContain('--strict-mcp-config');
      expect(marks(systemPrompt(argv)!)).not.toContain('MARK-GLOBAL');
      expect(marks(systemPrompt(argv)!)).not.toContain('MARK-PREFERENCE');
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

  it('records the repository\'s files alone as a session\'s context', () => {
    const t = team();
    const files = sessionContext(t.cwd, 'developer', t.env, true).files;
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((file) => !file.startsWith(join(t.cwd, '.rein')))).toEqual([]);
    expect(sessionContext(t.cwd, 'developer', t.env).files.length).toBeGreaterThan(files.length);
  });

  it('counts only the repository\'s files as context in use, and offers to write none it could not read', () => {
    const inRepo = team();
    expect(contextInUse(inRepo.cwd, new Set(['lead']), inRepo.env, true)).toBeDefined();
    expect(contextOutOfReach(inRepo.run, inRepo.env)).toBe(false);
    const outside = team({ context: 'private' });
    rmSync(join(outside.base, 'config', 'rein', 'personas', 'en', 'all.md'));
    expect(contextInUse(outside.cwd, new Set(['lead']), outside.env, true)).toBeUndefined();
    expect(contextInUse(outside.cwd, new Set(['lead']), outside.env)).toBeDefined();
    expect(contextOutOfReach(outside.run, outside.env)).toBe(true);
    expect(contextOutOfReach({ ...outside.run, options: { ...outside.run.options, repoOnly: undefined } }, outside.env)).toBe(false);
  });

  it('takes a persona of the user\'s from no command on it', () => {
    const t = team();
    expect(addsNewMember(t.run, 'ours', {}, t.catalog, t.ports)).toBe(true);
    expect(addsNewMember(t.run, 'mine', {}, t.catalog, t.ports)).toBe(false);
    const all = team({ repoOnly: false });
    expect(addsNewMember(all.run, 'mine', {}, all.catalog, all.ports)).toBe(true);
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
