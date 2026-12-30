import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messagesText } from '../../src/message.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { projectPaths, projectStorage, specsTracked } from '../../src/project.js';
import { setGitignore } from '../../src/project-storage.js';
import { runProject } from '../../src/project-command.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { createRun, memberArgs, startTeam } from '../../src/team/launch.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

/** As rein's messages write it: with the system's separator. */
const SPECS = join('.rein', 'specs');

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

/** A git project, its own config home, and `rein project store` run in it. */
function project(root = realpathSync(tmpDir('rein-specs-')), env = { XDG_CONFIG_HOME: tmpDir('rein-config-'), XDG_STATE_HOME: tmpDir('rein-state-') }) {
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' });
  if (!existsSync(join(root, '.git'))) git('init', '-q');
  const out: string[] = [];
  const store = (...argv: string[]) => runProject(['store', ...argv], { activeRuns: () => [] }, root, env, (said) => out.push(...(typeof said === 'string' ? said : messagesText([said])).split('\n')));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const read = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined);
  const seen = () => git('status', '--porcelain', '--untracked-files=all');
  const spec = '.rein/specs/SP-01-a.md';
  /** Tracks the specs and commits one, as the pm does. */
  const commit = () => {
    store('--specs', 'tracked');
    write(spec, 'A.\n');
    git('add', spec);
    git('commit', '-q', '-m', 'spec', '--', spec);
  };
  return { root, env, git, out, store, write, read, seen, spec, commit };
}

describe('rein project store --specs (ADR 0011, section 3)', () => {
  it('has git see the specs, and nothing else of .rein/', () => {
    const { root, env, store, write, read, seen, spec, out } = project();
    store('--specs', 'ignored');
    write(spec, 'A.\n');
    write('.rein/personas/en/all.md', 'Mine.\n');
    expect(seen()).toBe('');

    store('--specs', 'tracked');
    expect(out).toContain(`Specs: tracked in git, in ${SPECS}.`);
    expect(seen()).toBe(`?? ${spec}\n`);
    expect(read('.rein/.gitignore')).toMatch(/^# Written by rein\n(#.*\n)*\*\n!specs\/\n!specs\/\*\*\n$/);
    expect(read('.rein/specs/.gitignore')).toBeUndefined();
    expect(JSON.parse(read('.rein/config.json')!)).toEqual({ specs: 'tracked' });
    expect(specsTracked(root, env)).toBe(true);

    store('--specs', 'ignored');
    expect(seen()).toBe('');
    expect(read('.rein/.gitignore')).not.toContain('!specs');
    expect(specsTracked(root, env)).toBe(false);
  });

  it('does not take committed specs for a repository that keeps .rein/ in git, and says how to untrack them', () => {
    const { root, env, commit, store, out } = project();
    commit();
    expect(projectStorage(root, env)).toMatchObject({ filesIn: 'repo', notes: [] });
    store();
    expect(out.join('\n')).toMatch(/git +ignores \.rein\//);
    store('--specs', 'ignored');
    expect(out).toContain('    git rm --cached -r .rein/specs');
  });

  it('keeps them tracked through --no-gitignore and --gitignore, and never asks to untrack them', () => {
    const { root, env, commit, read, spec } = project();
    commit();
    setGitignore(root, false, { env });
    expect(read('.rein/.gitignore')).toBeUndefined();
    const lines = setGitignore(root, true, { env });
    expect(read('.rein/.gitignore')).toContain('!specs/**');
    expect(messagesText(lines)).not.toContain(spec);
    expect(specsTracked(root, env)).toBe(true);
  });

  it('refuses when a rule of the user would still hide them, and changes nothing', () => {
    const { store, write, read } = project();
    store('--specs', 'ignored');
    write('.gitignore', '.rein/\n');
    const before = [read('.rein/.gitignore'), read('.rein/specs/.gitignore'), read('.rein/config.json')];
    expect(() => store('--specs', 'tracked')).toThrow('.gitignore:1 keeps .rein/specs/ out of git');
    expect([read('.rein/.gitignore'), read('.rein/specs/.gitignore'), read('.rein/config.json')]).toEqual(before);
  });

  it('refuses outside git and in external mode, before moving anything', () => {
    const { store, read } = project();
    expect(() => store('external', '--specs', 'tracked')).toThrow('git can only track the specs');
    expect(read('.rein/config.json')).toBeUndefined();
    store('external');
    expect(() => store('--specs', 'tracked')).toThrow('git can only track the specs');

    const plain = tmpDir('rein-plain-');
    mkdirSync(join(plain, '.rein'));
    expect(() => runProject(['store', '--specs', 'tracked'], { activeRuns: () => [] }, plain, { XDG_CONFIG_HOME: tmpDir('rein-config-') })).toThrow(
      'git can only track the specs',
    );
  });

  it('stays ignored for a clone that chose nothing, whose committed specs no switch takes out', () => {
    const first = project();
    first.commit();
    const root = join(realpathSync(tmpDir('rein-clone-')), 'clone');
    // Git for Windows would otherwise check the files out with CRLF.
    execFileSync('git', ['clone', '-q', '-c', 'core.autocrlf=false', first.root, root]);
    const clone = project(root);
    clone.write('.rein/config.json', '{"specs":"tracked"}');
    expect(specsTracked(clone.root, clone.env)).toBe(false);
    clone.store();
    expect(clone.out).toContain('    rein project store --specs tracked');
    expect(clone.out.join('\n')).toContain(`ignored in git, in ${SPECS}`);

    clone.write('.rein/specs/SP-02-mine.md', 'B.\n');
    clone.store('external');
    expect(clone.read(clone.spec)).toBe('A.\n');
    expect(clone.read('.rein/specs/SP-02-mine.md')).toBeUndefined();
    expect(clone.seen()).toBe('');
  });

  it('moves them out with a switch to external on the machine that chose, and says to untrack them', () => {
    const { commit, store, read, spec, out, root, env } = project();
    commit();
    store('external');
    expect(read(spec)).toBeUndefined();
    expect(readFileSync(join(projectPaths(root, env).specs, 'SP-01-a.md'), 'utf8')).toBe('A.\n');
    expect(out).toContain('    git rm --cached -r .rein/specs');

    store('repo');
    expect(read(spec)).toBe('A.\n');
    expect(read('.rein/specs/.gitignore')).toBeUndefined();
    expect(read('.rein/.gitignore')).toContain('!specs/**');
  });
});

describe("tracked specs in a team", () => {
  /** What the member with `persona` of a new team in `root` is told. */
  const prompt = (root: string, env: NodeJS.ProcessEnv, persona: string) => {
    const ports = fakePorts(new Date('2026-12-10T12:00:00Z'), env);
    const run = createRun(teamFromPersonas([persona]), 'team', root, {}, ports);
    return memberArgs(run, run.members[0]!, catalog, undefined, undefined, ports).join('\n');
  };

  it('are committed by the pm, who alone is told how, only while git tracks them', () => {
    const { root, env, store } = project();
    expect(prompt(root, env, 'pm')).not.toContain('## Tracked specs');
    store('--specs', 'tracked');
    expect(prompt(root, env, 'pm')).toContain(`git -C ${root} rev-parse -q --verify MERGE_HEAD`);
    expect(prompt(root, env, 'developer')).not.toContain('## Tracked specs');
  });

  it('get a folder with no .gitignore when the lead starts', () => {
    const { root, env, store, read } = project();
    store('--specs', 'tracked');
    startTeam(teamFromPersonas(['pm']), 'team', catalog, { cwd: root }, fakePorts(new Date('2026-12-10T12:00:00Z'), env));
    expect(existsSync(join(root, '.rein', 'specs'))).toBe(true);
    expect(read('.rein/specs/.gitignore')).toBeUndefined();
  });
});
