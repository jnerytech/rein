import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contextBlock, loadContext, projectKey } from '../src/context.js';
import { checkoutRoot, contextRoot } from '../src/locations.js';
import { prepare } from '../src/launch.js';
import { loadPersonas } from '../src/personas.js';
import { teamFromPersonas } from '../src/team/definition.js';
import { leadArgs, memberArgs } from '../src/team/session-args.js';
import { replyInstruction } from '../src/blocks.js';
import { personaText } from './fakes/persona-file.js';
import { fakePorts } from './fakes/ports.js';
import { tmpDir } from './fakes/tmp.js';
import { write } from './fakes/repo.js';
import { systemPrompt } from './fakes/prompt.js';
import { FILE_LINKS, WINDOWS, stubHome } from './fakes/machine.js';
import { claimNewRun } from './fakes/claim-run.js';

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'ignore' });
}

/** A git project `shop` with its config home, and where each layer's file goes. */
function project() {
  const base = realpathSync(tmpDir('rein-context-'));
  const root = join(base, 'shop');
  mkdirSync(root);
  git(root, 'init', '--quiet');
  const env = { XDG_CONFIG_HOME: join(base, 'config') };
  const key = projectKey(root);
  const paths = (persona: string) =>
    [join(env.XDG_CONFIG_HOME, 'rein', 'personas', 'en'), join(env.XDG_CONFIG_HOME, 'rein', 'projects', key, 'personas', 'en'), join(root, '.rein', 'personas', 'en')]
      .flatMap((dir) => [join(dir, 'all.md'), join(dir, `${persona}.md`)]);
  return { base, root, env, key, paths };
}

const personaDir = tmpDir('rein-context-personas-');
for (const name of ['developer', 'lead']) write(join(personaDir, 'en', `${name}.md`), personaText(name, `The ${name} persona.\n\n{{TEAM}}`));
const catalog = loadPersonas(personaDir, '/nonexistent');

afterEach(() => vi.unstubAllEnvs());

describe('projectKey', () => {
  it('is the folder name and 8 hex of the sha256 of its path', () => {
    // Pinned: users' files are found by this name. The key hashes the path as the system writes it, so each system has its own.
    const [path, key] = WINDOWS ? ['C:\\nonexistent\\src\\shop', 'shop-ce7172e2'] : ['/nonexistent/src/shop', 'shop-4d36aa06'];
    expect(projectKey(path)).toBe(key);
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
    symlinkSync(root, join(base, 'link'), 'junction');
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
    const base = realpathSync(tmpDir('rein-context-'));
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
    write(join(root, '.rein', 'personas', 'en', 'tester.md'), 'not for this persona');

    const context = loadContext(root, key, 'developer', env);
    expect(context.files.map((f) => f.text)).toEqual([0, 1, 2, 3, 4, 5].map((i) => `rule ${i}`));
    expect(context.files.map((f) => f.path)).toEqual(paths('developer'));
    expect(context.files.map((f) => f.layer)).toEqual(['global', 'global', 'project', 'project', 'repo', 'repo']);
    expect(context.warnings).toEqual([]);
  });

  it('reads only `all` and the built-in names as complements: a new persona is not one, and the old folders are not read', () => {
    const { root, env, key, paths } = project();
    const old = [join(env.XDG_CONFIG_HOME, 'rein', 'context'), join(env.XDG_CONFIG_HOME, 'rein', 'projects', key, 'context'), join(root, '.rein', 'context')];
    for (const dir of old) for (const name of ['all', 'developer']) write(join(dir, `${name}.md`), 'OLD FOLDER');
    // A persona of the user's own (`qa`) is its own text, never the complement of itself.
    for (const path of paths('qa')) write(path, 'A NEW PERSONA');
    const context = loadContext(root, key, 'qa', env);
    expect(context.files.map((f) => f.path)).toEqual(paths('qa').filter((path) => path.endsWith('all.md')));
    expect(JSON.stringify(loadContext(root, key, 'developer', env))).not.toContain('OLD FOLDER');
  });

  it.each(['lead', 'all'])('skips a file named %s that has a header, which the persona loader refuses too', (name) => {
    const { root, env, key } = project();
    write(join(root, '.rein', 'personas', 'en', `${name}.md`), `---\nname: ${name}\ndescription: x\n---\nYou are the ${name}.\n`);
    write(join(env.XDG_CONFIG_HOME, 'rein', 'personas', 'en', 'all.md'), 'plain rule\n');
    const context = loadContext(root, key, 'lead', env);
    expect(JSON.stringify(context)).not.toContain('---');
    expect(context.files.map((f) => f.layer)).toEqual(['global']);
    expect(context.warnings).toEqual([]);
  });

  it('skips missing and empty files', () => {
    const { root, env, key, paths } = project();
    expect(loadContext(root, key, 'developer', env)).toEqual({ files: [], warnings: [] });

    write(paths('developer')[1]!, '\n  \n');
    write(paths('developer')[3]!, '- one\n- two\n');
    expect(loadContext(root, key, 'developer', env)).toEqual({
      files: [{ path: paths('developer')[3], layer: 'project', lines: 2, text: '- one\n- two' }],
      warnings: [],
    });
  });

  it('finds the user layers under HOME without XDG_CONFIG_HOME', () => {
    const { base, root, key } = project();
    const path = join(base, '.config', 'rein', 'personas', 'en', 'all.md');
    write(path, 'mine');
    stubHome(base);
    expect(loadContext(root, key, 'developer', {}).files.map((f) => f.path)).toEqual([path]);
  });

  it('skips a file with a NUL byte, which no argument can carry', () => {
    const { root, env, key, paths } = project();
    const [utf16, plain] = paths('developer');
    write(utf16!, '');
    writeFileSync(utf16!, Buffer.from('\ufeffrule', 'utf16le'));
    write(plain!, 'rule');

    const context = loadContext(root, key, 'developer', env);
    expect(context.files.map((f) => f.text)).toEqual(['rule']);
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

describe('the repository\'s context through symbolic links', () => {
  const SECRET = 'PRIVATE KEY';
  /** The repository's `.rein` set up so the link is `via`: the file itself, its `en` folder, `personas`, or `.rein`. */
  const linked = (via: 'file' | 'en' | 'personas' | 'rein') => {
    const { base, root, env, key } = project();
    const stolen = join(base, 'stolen');
    write(join(stolen, 'personas', 'en', 'all.md'), SECRET);
    const link = { file: join(root, '.rein', 'personas', 'en', 'all.md'), en: join(root, '.rein', 'personas', 'en'), personas: join(root, '.rein', 'personas'), rein: join(root, '.rein') }[via];
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync({ file: join(stolen, 'personas', 'en', 'all.md'), en: join(stolen, 'personas', 'en'), personas: join(stolen, 'personas'), rein: stolen }[via], link, via === 'file' ? 'file' : 'junction');
    return { root, env, key, link };
  };

  it.for(['file', 'en', 'personas', 'rein'] as const)('skips a file whose %s is a link, naming it', (via, { skip }) => {
    skip(via === 'file' && !FILE_LINKS, 'this machine cannot link a file');
    const { root, env, key, link } = linked(via);
    const context = loadContext(root, key, 'developer', env);
    expect(context.files).toEqual([]);
    // A link above the files refuses each file of the folder that is there to be read: the file itself, one only.
    expect(context.warnings).toEqual(
      (via === 'file' ? ['all'] : ['all', 'developer']).map((name) => `skipping context file ${join(root, '.rein', 'personas', 'en', `${name}.md`)}: ${link} is a symbolic link, and rein does not read files through one`),
    );
    expect(JSON.stringify(context)).not.toContain(SECRET);
  });

  it('says so in the language of the session, and the key stays out of its prompt', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { root, env, link } = linked('en');
    const pt = tmpDir('rein-context-pt-');
    write(join(pt, 'pt-BR', 'developer.md'), personaText('developer', 'O persona developer.'));
    const args = prepare(loadPersonas(pt, '/nonexistent'), { persona: 'developer', lang: 'pt-BR', permission: 'yolo', session: 'new', passthrough: [] }, { cwd: root, env });
    expect(systemPrompt(args)).not.toContain(SECRET);
    expect(error).toHaveBeenCalledWith(
      `rein: ignorando o arquivo de contexto ${join(root, '.rein', 'personas', 'en', 'all.md')}: ${link} é um link simbólico, e o rein não lê arquivos através de um`,
    );
    vi.restoreAllMocks();
  });

  describe.each([
    ['global', (_root: string, env: NodeJS.ProcessEnv) => join(env.XDG_CONFIG_HOME!, 'rein')],
    ['project', (_root: string, env: NodeJS.ProcessEnv, key: string) => join(env.XDG_CONFIG_HOME!, 'rein', 'projects', key)],
    ['repo', (root: string) => join(root, '.rein')],
  ] as const)('in the %s layer', (_layer, rootOf) => {
    const wired = (via: 'file' | 'en' | 'personas' | 'root') => {
      const { base, root, env, key } = project();
      const layerRoot = rootOf(root, env, key);
      const stolen = join(base, 'stolen');
      write(join(stolen, 'personas', 'en', 'all.md'), SECRET);
      const link = { file: join(layerRoot, 'personas', 'en', 'all.md'), en: join(layerRoot, 'personas', 'en'), personas: join(layerRoot, 'personas'), root: layerRoot }[via];
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync({ file: join(stolen, 'personas', 'en', 'all.md'), en: join(stolen, 'personas', 'en'), personas: join(stolen, 'personas'), root: stolen }[via], link, via === 'file' ? 'file' : 'junction');
      return { root, env, key };
    };

    it.for(['file', 'en', 'personas'] as const)('refuses a file whose %s is a link, and never reads it', (via, { skip }) => {
      skip(via === 'file' && !FILE_LINKS, 'this machine cannot link a file');
      const { root, env, key } = wired(via);
      const context = loadContext(root, key, 'developer', env);
      expect(context.files).toEqual([]);
      expect(context.warnings.length).toBeGreaterThan(0);
      expect(JSON.stringify(context)).not.toContain(SECRET);
    });

    // The repository's `.rein` is committed, so a link there is refused above; the user's own roots are theirs to arrange.
    it.skipIf(_layer === 'repo')('reads through a link at the root of the layer, which is the user\'s to arrange', () => {
      const { root, env, key } = wired('root');
      expect(loadContext(root, key, 'developer', env).files.map((f) => f.text)).toEqual([SECRET]);
    });
  });

  it('skips a repository file that is not a regular file', () => {
    const { root, env, key } = project();
    mkdirSync(join(root, '.rein', 'personas', 'en', 'all.md'), { recursive: true });
    expect(loadContext(root, key, 'developer', env).warnings).toEqual([`skipping context file ${join(root, '.rein', 'personas', 'en', 'all.md')}: not a file`]);
  });
});

describe('contextBlock', () => {
  const files = [
    { path: join('/home/u/.config/rein/context/all.md'), layer: 'global', lines: 1, text: 'one' },
    { path: '/repos/shop/.rein/personas/en/developer.md', layer: 'repo', lines: 1, text: 'two' },
  ] as const;

  it('names the files, with the home as ~, then gives their texts', () => {
    stubHome(join('/home/u'));
    expect(contextBlock([...files])).toBe(
      `## Project context\n(loaded by rein from: ${join('~/.config/rein/context/all.md')}, /repos/shop/.rein/personas/en/developer.md)\nOnly the persona creator writes these files and the persona files. If you are not it and are asked to change one, point the user to \`rein context new <persona>\` or \`rein persona new <name>\`, in a terminal of theirs.\n\none\n\ntwo`,
    );
  });

  it('has its header in English whatever the session language is', () => {
    stubHome(join('/home/u'));
    expect(contextBlock([files[0]])).toContain('## Project context');
  });

  it('is empty without files', () => {
    expect(contextBlock([])).toBe('');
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
    systemPrompt(prepare(catalog, { ...options, persona, name: 'x' }, { cwd, env, appendix }));

  it('follows the persona and comes before the appendix', () => {
    const { root, env } = project();
    const path = join(root, '.rein', 'personas', 'en', 'all.md');
    write(path, 'Run `make check`.');
    expect(solo(root, env, 'developer', 'THE APPENDIX')).toMatch(/^The developer persona\.[\s\S]*\n\n## Project context\n[\s\S]*\n\nRun `make check`\.\n\nTHE APPENDIX\n\nReply to the user in the language they write in,[^\n]*$/);
    expect(solo(root, env, 'developer')).toContain(`(loaded by rein from: ${path})\nOnly the persona creator writes`);
    expect(solo(root, env, 'developer')).toContain('in a terminal of theirs.\n\nRun `make check`.');
  });

  it('is not given to a session without a persona', () => {
    const { root, env } = project();
    write(join(root, '.rein', 'personas', 'en', 'all.md'), 'Run `make check`.');
    expect(solo(root, env)).toBeUndefined();
    expect(solo(root, env, undefined, 'THE APPENDIX')).toBe(`THE APPENDIX\n\n${replyInstruction('en', false)}`);
  });

  it('starts without a file that is too big, with an error', () => {
    const { root, env } = project();
    const path = join(root, '.rein', 'personas', 'en', 'all.md');
    write(path, 'x'.repeat(64 * 1024 + 1));
    expect(solo(root, env, 'developer')).not.toContain('xxx');
    expect(error).toHaveBeenCalledWith(`rein: skipping context file ${path}: over 64 KB`);
  });

  it('lists each file it loads on stderr, with its layer and lines', () => {
    const { root, env, paths } = project();
    for (const path of paths('developer')) write(path, 'rule');
    const [first] = paths('developer');
    write(first!, 'one\ntwo\n');
    solo(root, env, 'developer');
    const layers = ['global', 'global', 'project', 'project', 'repo', 'repo'];
    expect(error.mock.calls).toEqual(
      paths('developer').map((path, i) => [`rein: context ${path} (${layers[i]}, ${i === 0 ? '2 lines' : '1 line'})`]),
    );
  });

  it('warns when the context is over 80 lines, and cuts nothing', () => {
    const { root, env } = project();
    const path = join(root, '.rein', 'personas', 'en', 'all.md');
    const rules = (n: number) => Array.from({ length: n }, (_, i) => `rule ${i + 1}`).join('\n');
    const warning = 'rein: the project context of this session is 81 lines, over 80; nothing is cut, but consider trimming it (rein context status developer)';

    write(path, rules(80));
    solo(root, env, 'developer');
    expect(error.mock.calls.flat().join()).not.toContain('over 80');

    write(path, rules(81));
    expect(solo(root, env, 'developer')).toContain(rules(81));
    expect(error).toHaveBeenCalledWith(warning);
  });

  it('leaves out whole the file that would pass the longest system prompt, and those after it', () => {
    const { root, env, paths } = project();
    const [big, second, third] = paths('developer');
    write(big!, 'a'.repeat(64 * 1024));
    write(second!, 'b'.repeat(64 * 1024));
    write(third!, 'small, but after the one that does not fit');

    const got = solo(root, env, 'developer', 'THE APPENDIX')!;
    expect(Buffer.byteLength(got)).toBeLessThanOrEqual(131_071);
    expect(got).toContain('a'.repeat(64 * 1024));
    expect(got).not.toContain('bbbb');
    expect(got).not.toContain('small, but');
    expect(got.endsWith(`THE APPENDIX\n\n${replyInstruction('en', false)}`)).toBe(true);
    // The header names only what is in the prompt.
    expect(got).toContain(`(loaded by rein from: ${big})`);
    const skipped = (path: string) => [`rein: skipping context file ${path}: the system prompt would pass 131071 bytes, the longest rein builds`];
    expect(error.mock.calls).toEqual([[`rein: context ${big} (global, 1 line)`], skipped(second!), skipped(third!)]);
  });

  it('counts the bytes, not the characters, of persona, context and appendix together', () => {
    const { root, env, paths } = project();
    const [path] = paths('developer');
    // 30 000 characters of 2 bytes each fit alone; with an appendix of 80 000 bytes they do not.
    write(path!, 'é'.repeat(30_000));
    expect(solo(root, env, 'developer')).toContain('ééé');
    expect(solo(root, env, 'developer', 'x'.repeat(80_000))).not.toContain('ééé');
  });

  it.each(['a linked worktree', 'a worktree of a bare repository'])('in %s, reads that checkout\'s files and the shared private ones', (kind) => {
    const { base, root, env } = project();
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
    write(join(root, '.rein', 'personas', 'en', 'all.md'), 'MAIN CHECKOUT');
    let main = root;
    if (kind === 'a worktree of a bare repository') {
      main = join(base, 'bare.git');
      git(base, 'clone', '--quiet', '--bare', root, main);
    }
    const worktree = join(base, 'feature');
    git(main, 'worktree', 'add', '--quiet', worktree, '-b', 'feature');
    write(join(worktree, '.rein', 'personas', 'en', 'all.md'), 'THIS CHECKOUT');
    write(join(env.XDG_CONFIG_HOME, 'rein', 'projects', projectKey(main), 'personas', 'en', 'all.md'), 'PRIVATE RULE');

    const got = solo(worktree, env, 'developer');
    expect(got).toContain('PRIVATE RULE\n\nTHIS CHECKOUT');
    expect(got).not.toContain('MAIN CHECKOUT');
  });

  it('is that of the same project for a solo session in a subfolder, the lead and a member', () => {
    const { root, env, paths } = project();
    const [, , privateAll] = paths('developer');
    write(privateAll!, 'PRIVATE RULE');
    write(join(root, '.rein', 'personas', 'en', 'developer.md'), 'DEVELOPER RULE');
    write(join(root, '.rein', 'personas', 'en', 'lead.md'), 'LEAD RULE');
    const sub = join(root, 'packages', 'web');
    mkdirSync(sub, { recursive: true });

    expect(solo(sub, env, 'developer')).toContain('PRIVATE RULE\n\nDEVELOPER RULE');

    const ports = fakePorts(undefined, env);
    const run = claimNewRun(teamFromPersonas(['developer']), 'team', sub, {}, ports);
    const member = systemPrompt(memberArgs(run, run.members[0]!, catalog, undefined, undefined, ports))!;
    // Persona, context, then the team preamble, which names the run.
    expect(member.indexOf('The developer persona.')).toBe(0);
    expect(member.indexOf('PRIVATE RULE\n\nDEVELOPER RULE')).toBeGreaterThan(0);
    expect(member.indexOf(run.run)).toBeGreaterThan(member.indexOf('DEVELOPER RULE'));

    const lead = systemPrompt(leadArgs(run, catalog, undefined, undefined, ports))!;
    expect(lead.endsWith(`PRIVATE RULE\n\nLEAD RULE\n\n${replyInstruction('en', false)}`)).toBe(true);
    expect(lead).not.toContain('DEVELOPER RULE');
  });
});
