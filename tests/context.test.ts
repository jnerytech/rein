import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkoutRoot, contextRoot, loadContext, projectKey } from '../src/context.js';
import { prepare } from '../src/launch.js';
import { loadPersonas } from '../src/personas.js';
import { teamFromPersonas } from '../src/team/definition.js';
import { claimNewRun } from '../src/team/launch.js';
import { leadArgs, memberArgs } from '../src/team/session-args.js';
import { fakePorts } from './fakes/ports.js';

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'ignore' });
}

/** A git project `shop` with its config home, and where each layer's file goes. */
function project() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-context-')));
  const root = join(base, 'shop');
  mkdirSync(root);
  git(root, 'init', '--quiet');
  const env = { XDG_CONFIG_HOME: join(base, 'config') };
  const key = projectKey(root);
  const paths = (persona: string) =>
    [join(env.XDG_CONFIG_HOME, 'rein', 'context'), join(env.XDG_CONFIG_HOME, 'rein', 'projects', key, 'context'), join(root, '.rein', 'context')]
      .flatMap((dir) => [join(dir, 'all.md'), join(dir, `${persona}.md`)]);
  return { base, root, env, key, paths };
}

const personaDir = mkdtempSync(join(tmpdir(), 'rein-context-personas-'));
for (const name of ['developer', 'lead']) write(join(personaDir, 'en', `${name}.md`), `The ${name} persona.\n\n{{TEAM}}`);
const catalog = loadPersonas(personaDir, '/nonexistent');

function prompt(args: string[]): string | undefined {
  const i = args.indexOf('--append-system-prompt');
  return i < 0 ? undefined : args[i + 1];
}

describe('projectKey', () => {
  it('is the folder name and 8 hex of the sha256 of its path', () => {
    // Pinned: users' files are found by this name.
    expect(projectKey('/nonexistent/src/shop')).toBe('shop-4d36aa06');
  });

  it('names a bare repository in a dot folder after the folder above, and hashes the repository', () => {
    const { base, root } = project();
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
    const proj = join(base, 'proj');
    const bare = join(proj, '.bare');
    git(base, 'clone', '--quiet', '--bare', root, bare);
    writeFileSync(join(proj, '.git'), 'gitdir: ./.bare\n');
    git(proj, 'worktree', 'add', '--quiet', join(proj, 'main'), '-b', 'feature');
    const hash = createHash('sha256').update(bare).digest('hex').slice(0, 8);

    for (const cwd of [proj, join(proj, 'main')]) expect(projectKey(contextRoot(cwd))).toBe(`proj-${hash}`);
  });

  it('keeps the dot of any other folder', () => {
    const { base } = project();
    const plain = join(base, '.notes');
    mkdirSync(plain);
    const repo = join(base, '.dotfiles');
    git(base, 'init', '--quiet', repo);
    expect(projectKey(plain)).toMatch(/^\.notes-[0-9a-f]{8}$/);
    expect(projectKey(repo)).toMatch(/^\.dotfiles-[0-9a-f]{8}$/);
  });

  it('is the same through a link to the folder', () => {
    const { base, root, key } = project();
    symlinkSync(root, join(base, 'link'));
    expect(projectKey(join(base, 'link'))).toBe(key);
  });
});

describe('contextRoot', () => {
  it('is the main worktree for a subfolder and for every worktree', () => {
    const { base, root } = project();
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
    git(root, 'worktree', 'add', '--quiet', join(base, 'shop-feature'));
    mkdirSync(join(root, 'packages', 'web', '.rein'), { recursive: true });
    for (const cwd of [root, join(root, 'packages', 'web'), join(base, 'shop-feature'), join(root, '.git')]) {
      expect(contextRoot(cwd)).toBe(root);
    }
  });

  it('shares a submodule\'s main checkout with its worktrees, apart from the repository around it', () => {
    const { base, root } = project();
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
    const outer = join(base, 'outer');
    mkdirSync(outer);
    git(outer, 'init', '--quiet');
    git(outer, '-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', root, 'lib');
    const lib = join(outer, 'lib');
    git(lib, 'worktree', 'add', '--quiet', join(base, 'lib-feature'));

    expect(contextRoot(lib)).toBe(lib);
    expect(contextRoot(join(base, 'lib-feature'))).toBe(lib);
    expect(checkoutRoot(join(base, 'lib-feature'))).toBe(join(base, 'lib-feature'));
  });

  it('is each checkout with --separate-git-dir, where git records no main worktree', () => {
    const { base } = project();
    const apart = join(base, 'apart');
    git(base, 'init', '--quiet', `--separate-git-dir=${join(base, 'stored.git')}`, apart);
    git(apart, 'commit', '--quiet', '--allow-empty', '-m', 'init');
    git(apart, 'worktree', 'add', '--quiet', join(base, 'apart-feature'));

    expect(contextRoot(apart)).toBe(apart);
    expect(contextRoot(join(base, 'apart-feature'))).toBe(join(base, 'apart-feature'));
  });

  it('is a bare repository itself for all its worktrees', () => {
    const { base, root } = project();
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
    const bare = join(base, 'bare.git');
    git(base, 'clone', '--quiet', '--bare', root, bare);
    git(bare, 'worktree', 'add', '--quiet', join(base, 'one'), '-b', 'one');
    git(bare, 'worktree', 'add', '--quiet', join(base, 'two'), '-b', 'two');

    expect(contextRoot(join(base, 'one'))).toBe(bare);
    expect(contextRoot(join(base, 'two'))).toBe(bare);
  });

  it('ignores the variables that point git at another repository', () => {
    const { root } = project();
    const other = project().root;
    vi.stubEnv('GIT_DIR', join(other, '.git'));
    vi.stubEnv('GIT_WORK_TREE', other);
    vi.stubEnv('GIT_COMMON_DIR', join(other, '.git'));
    try {
      expect(contextRoot(root)).toBe(root);
      expect(checkoutRoot(root)).toBe(root);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('is the nearest folder with .rein outside git, else the folder itself', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-context-')));
    const sub = join(base, 'notes', 'drafts');
    mkdirSync(sub, { recursive: true });
    expect(contextRoot(sub)).toBe(sub);
    mkdirSync(join(base, 'notes', '.rein'));
    expect(contextRoot(sub)).toBe(join(base, 'notes'));
  });
});

describe('loadContext', () => {
  it('reads the 6 files from general to specific, `all` before the persona', () => {
    const { root, env, key, paths } = project();
    // Written backwards, so the order cannot come from the disk.
    [...paths('developer').entries()].reverse().forEach(([i, path]) => write(path, `rule ${i}\n`));
    write(join(root, '.rein', 'context', 'tester.md'), 'not for this persona');

    const context = loadContext(root, key, 'developer', env);
    expect(context.text).toBe('rule 0\n\nrule 1\n\nrule 2\n\nrule 3\n\nrule 4\n\nrule 5');
    expect(context.files.map((f) => f.path)).toEqual(paths('developer'));
    expect(context.files.map((f) => f.layer)).toEqual(['global', 'global', 'project', 'project', 'repo', 'repo']);
    expect(context.warnings).toEqual([]);
  });

  it('skips missing and empty files', () => {
    const { root, env, key, paths } = project();
    expect(loadContext(root, key, 'developer', env)).toEqual({ text: '', files: [], warnings: [] });

    write(paths('developer')[1]!, '\n  \n');
    write(paths('developer')[3]!, '- one\n- two\n');
    expect(loadContext(root, key, 'developer', env)).toEqual({
      text: '- one\n- two',
      files: [{ path: paths('developer')[3], layer: 'project', lines: 2 }],
      warnings: [],
    });
  });

  it('finds the user layers under HOME without XDG_CONFIG_HOME', () => {
    const { base, root, key } = project();
    const path = join(base, '.config', 'rein', 'context', 'all.md');
    write(path, 'mine');
    expect(loadContext(root, key, 'developer', { HOME: base }).files.map((f) => f.path)).toEqual([path]);
  });

  it('skips a file with a NUL byte, which no argument can carry', () => {
    const { root, env, key, paths } = project();
    const [utf16, plain] = paths('developer');
    write(utf16!, '');
    writeFileSync(utf16!, Buffer.from('\ufeffrule', 'utf16le'));
    write(plain!, 'rule');

    const context = loadContext(root, key, 'developer', env);
    expect(context.text).toBe('rule');
    expect(context.warnings).toEqual([`skipping context file ${utf16}: has a NUL byte`]);
  });

  it('skips a file over 64 KB, or one that is not a file, and says so', () => {
    const { root, env, key, paths } = project();
    const [big, atLimit, folder] = paths('developer');
    write(big!, 'x'.repeat(64 * 1024 + 1));
    write(atLimit!, 'y'.repeat(64 * 1024));
    mkdirSync(folder!, { recursive: true });

    const context = loadContext(root, key, 'developer', env);
    expect(context.files.map((f) => f.path)).toEqual([atLimit]);
    expect(context.warnings).toEqual([`skipping context file ${big}: over 64 KB`, `skipping context file ${folder}: not a file`]);
  });
});

describe('project context in a session', () => {
  let error: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    error = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const options = { lang: 'en', permission: 'yolo', session: 'new', passthrough: [] as string[] } as const;
  const solo = (cwd: string, env: NodeJS.ProcessEnv, persona?: string, appendix?: string) =>
    prompt(prepare(catalog, { ...options, persona, name: 'x' }, { cwd, env, appendix }));

  it('follows the persona and comes before the appendix', () => {
    const { root, env } = project();
    write(join(root, '.rein', 'context', 'all.md'), 'Run `make check`.');
    expect(solo(root, env, 'developer', 'THE APPENDIX')).toMatch(/^The developer persona\.[\s\S]*\n\nRun `make check`\.\n\nTHE APPENDIX$/);
  });

  it('is not given to a session without a persona', () => {
    const { root, env } = project();
    write(join(root, '.rein', 'context', 'all.md'), 'Run `make check`.');
    expect(solo(root, env)).toBeUndefined();
    expect(solo(root, env, undefined, 'THE APPENDIX')).toBe('THE APPENDIX');
  });

  it('starts without a file that is too big, with an error', () => {
    const { root, env } = project();
    const path = join(root, '.rein', 'context', 'all.md');
    write(path, 'x'.repeat(64 * 1024 + 1));
    expect(solo(root, env, 'developer')).not.toContain('xxx');
    expect(error).toHaveBeenCalledWith(`rein: skipping context file ${path}: over 64 KB`);
  });

  it('names each file it takes from the repository on stderr, and only those', () => {
    const { root, env, paths } = project();
    for (const path of paths('developer')) write(path, 'rule');
    solo(root, env, 'developer');
    expect(error.mock.calls).toEqual(paths('developer').slice(4).map((path) => [`rein: using project context ${path}`]));
  });

  it.each(['a linked worktree', 'a worktree of a bare repository'])('in %s, reads that checkout\'s files and the shared private ones', (kind) => {
    const { base, root, env } = project();
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
    write(join(root, '.rein', 'context', 'all.md'), 'MAIN CHECKOUT');
    let main = root;
    if (kind === 'a worktree of a bare repository') {
      main = join(base, 'bare.git');
      git(base, 'clone', '--quiet', '--bare', root, main);
    }
    const worktree = join(base, 'feature');
    git(main, 'worktree', 'add', '--quiet', worktree, '-b', 'feature');
    write(join(worktree, '.rein', 'context', 'all.md'), 'THIS CHECKOUT');
    write(join(env.XDG_CONFIG_HOME, 'rein', 'projects', projectKey(main), 'context', 'all.md'), 'PRIVATE RULE');

    const got = solo(worktree, env, 'developer');
    expect(got).toContain('PRIVATE RULE\n\nTHIS CHECKOUT');
    expect(got).not.toContain('MAIN CHECKOUT');
  });

  it('is that of the same project for a solo session in a subfolder, the lead and a member', () => {
    const { root, env, paths } = project();
    const [, , privateAll] = paths('developer');
    write(privateAll!, 'PRIVATE RULE');
    write(join(root, '.rein', 'context', 'developer.md'), 'DEVELOPER RULE');
    write(join(root, '.rein', 'context', 'lead.md'), 'LEAD RULE');
    const sub = join(root, 'packages', 'web');
    mkdirSync(sub, { recursive: true });

    expect(solo(sub, env, 'developer')).toContain('PRIVATE RULE\n\nDEVELOPER RULE');

    const ports = fakePorts(undefined, env);
    const run = claimNewRun(teamFromPersonas(['developer']), 'team', sub, {}, ports);
    const member = prompt(memberArgs(run, run.members[0]!, catalog, undefined, undefined, ports))!;
    // Persona, context, then the team preamble, which names the run.
    expect(member.indexOf('The developer persona.')).toBe(0);
    expect(member.indexOf('PRIVATE RULE\n\nDEVELOPER RULE')).toBeGreaterThan(0);
    expect(member.indexOf(run.run)).toBeGreaterThan(member.indexOf('DEVELOPER RULE'));

    const lead = prompt(leadArgs(run, catalog, undefined, undefined, ports))!;
    expect(lead.endsWith('PRIVATE RULE\n\nLEAD RULE')).toBe(true);
    expect(lead).not.toContain('DEVELOPER RULE');
  });
});
