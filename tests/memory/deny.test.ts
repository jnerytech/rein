/**
 * What every session rein opens is kept from with its file tools (ADR 0026, sections 1 and 5): the project's memory,
 * which the notes tool and a review write, and rein's record of which facts the user accepted.
 */
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { absoluteRulePath, denyRules } from '../../src/claude-settings.js';
import { prepare } from '../../src/launch.js';
import type { LaunchOptions } from '../../src/options.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { lookupProject } from '../../src/project.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { leadArgs, memberArgs } from '../../src/team/session-args.js';
import { fakePorts } from '../fakes/ports.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

function project() {
  const base = realpathSync(tmpDir('rein-deny-'));
  const root = join(base, 'shop');
  write(join(root, 'README.md'), 'shop\n');
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, 'add', '.');
  sh(root, 'commit', '-q', '-m', 'start');
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  return { base, root, env };
}

const denies = (args: string[]): string[] => (JSON.parse(args[args.indexOf('--settings') + 1]!) as { permissions?: { deny?: string[] } }).permissions?.deny ?? [];
const edit = (folder: string): string => `Edit(${absoluteRulePath(folder)}/**)`;

/** The rules every session of the project at `root` has, its memory being in `memory`. */
function kept(root: string, env: NodeJS.ProcessEnv, memory: string): string[] {
  const { key } = lookupProject(root, env);
  return [edit(memory), edit(join(env.XDG_CONFIG_HOME!, 'rein', 'projects', key, 'review')), edit(join(env.XDG_CONFIG_HOME!, 'rein', 'projects', '*', 'review'))];
}

const single = (persona: string | undefined, cwd: string, env: NodeJS.ProcessEnv): string[] => {
  const options: LaunchOptions = { ...(persona ? { persona } : {}), lang: 'en', permission: 'yolo', session: 'new', passthrough: [] };
  return denies(prepare(catalog, options, { cwd, env }));
};

it('a deny rule is written for the path as it is and for each spelling of its accents, once each', () => {
  expect(denyRules('Edit', '/home/ana/shop', '/**')).toEqual(['Edit(//home/ana/shop/**)']);
  expect(denyRules('Read', '/c\u00f3digo/k')).toEqual(['Read(//c\u00f3digo/k)', 'Read(//co\u0301digo/k)']);
  expect(denyRules('Read', '/co\u0301digo/k')).toEqual(['Read(//co\u0301digo/k)', 'Read(//c\u00f3digo/k)']);
  expect(denyRules('Read', '/c\u00f3digo/a\u0301rea')).toHaveLength(3);
});

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('the memory and the record of the user’s yes are not the file tools’ to write', () => {
  it.each(['developer', 'persona-creator', undefined])('of a single session: %s', (persona) => {
    const p = project();
    expect(single(persona, p.root, p.env)).toEqual(expect.arrayContaining(kept(p.root, p.env, join(p.root, '.rein', 'memory'))));
  });

  // ADR 0034: no agent works from a copy. The persona creator still writes some, under the guard of its session.
  it('nor the reading copies its to read or write, but for the persona creator', () => {
    const p = project();
    const { key } = lookupProject(p.root, p.env);
    const config = join(p.env.XDG_CONFIG_HOME!, 'rein');
    const copies = [join(config, 'copies'), join(config, 'projects', '*', 'copies'), join(config, 'projects', key, 'copies')].flatMap((folder) => [edit(folder), edit(folder).replace('Edit', 'Read')]);
    for (const persona of ['developer', undefined]) expect(single(persona, p.root, p.env)).toEqual(expect.arrayContaining(copies));
    expect(single('persona-creator', p.root, p.env).filter((rule) => rule.includes('/copies/'))).toEqual([]);
  });

  it('in a worktree, neither the main checkout’s folder nor the worktree’s copy', () => {
    const p = project();
    const tree = join(p.base, 'tree');
    sh(p.root, 'worktree', 'add', '-q', tree, '-b', 'other');
    expect(single('developer', tree, p.env)).toEqual(expect.arrayContaining([...kept(p.root, p.env, join(p.root, '.rein', 'memory')), edit(join(tree, '.rein', 'memory'))]));
  });

  it('where the project keeps its files outside, the folder there too', () => {
    const p = project();
    write(join(p.root, '.rein', 'config.json'), JSON.stringify({ storage: 'external' }));
    const { key } = lookupProject(p.root, p.env);
    const outside = join(p.env.XDG_CONFIG_HOME!, 'rein', 'projects', key, 'memory');
    mkdirSync(outside, { recursive: true });
    expect(single('developer', p.root, p.env)).toEqual(expect.arrayContaining(kept(p.root, p.env, outside)));
  });

  it('of a team’s lead and members, the persona creator among them', () => {
    const p = project();
    const fake = fakePorts(new Date('2026-12-25T12:00:00Z'), p.env);
    const { runs, sessions } = realPorts(p.env);
    const ports: TeamPorts = { ...fake, runs, sessions, platform: 'linux', ask: (() => undefined) as unknown as TeamPorts['ask'] };
    startTeam(teamFromPersonas(['developer', 'persona-creator']), 'team', catalog, { cwd: p.root }, ports);
    const run = ports.runs.read('shop-team-01');
    const rules = kept(p.root, p.env, join(p.root, '.rein', 'memory'));
    expect(denies(leadArgs(run, catalog, undefined, undefined, ports))).toEqual(expect.arrayContaining(rules));
    for (const member of run.members) expect(denies(memberArgs(run, member, catalog, undefined, undefined, ports))).toEqual(expect.arrayContaining(rules));
  });
});
