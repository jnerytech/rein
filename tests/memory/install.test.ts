/**
 * The installation of rein's memory files in a repository (ADR 0026, section 4): each rule for the files and each row of
 * the two tables, in repositories made for the test.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shellQuote } from '../../src/fs-util.js';
import { runMemory } from '../../src/memory/command.js';
import { installMemory, memorySource, otherSkills, PAST, setMemoryEverywhere, SKILL_FILES, SCRIPT_PATH, SCRIPT_SOURCE, tellOldSkills, uninstallMemory, versionOf } from '../../src/memory/install.js';
import { installAtStart, type MemoryIo, reviewPreferences, sayOldSkills } from '../../src/memory/start.js';
import type { Message } from '../../src/message.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { lookupProject, projectKeyDir } from '../../src/project.js';
import { withProjectLock } from '../../src/project-storage.js';
import { writeStorage } from '../../src/storage.js';
import { FILE_LINKS } from '../fakes/machine.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';
import { wordsOf } from '../fakes/memory.js';

const fsMock = vi.hoisted(() => ({ beforeChmod: undefined as ((file: string) => void) | undefined }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const chmodSync = (...args: Parameters<typeof fs.chmodSync>): void => {
    fsMock.beforeChmod?.(String(args[0]));
    fs.chmodSync(...args);
  };
  return { ...fs, chmodSync };
});

const LOCAL = '.claude/settings.local.json';
const SHARED = '.claude/settings.json';
const SKILLS = SKILL_FILES.map(([path]) => path);
const SHOWN = `\${CLAUDE_PROJECT_DIR}/${SCRIPT_PATH}`;
const source = (name: string): string => readFileSync(join(memorySource(), name), 'utf8');

/** A repository with one commit, and rein's folders outside it. `shown`: the user lets git see `.rein/`. */
function sandbox({ shown = false } = {}) {
  const base = realpathSync(tmpDir('rein-memory-'));
  const root = join(base, 'shop');
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  write(join(root, 'README.md'), 'shop\n');
  sh(root, 'init', '-q', '-b', 'main');
  if (shown) write(join(root, '.rein', '.gitignore'), '# mine\n');
  sh(root, 'add', '.');
  sh(root, 'commit', '-q', '-m', 'start');
  const own = () => projectKeyDir(lookupProject(root, env).key, env);
  return {
    base,
    root,
    env,
    own,
    install: (asked = false) => installMemory(root, { env, asked }),
    uninstall: () => uninstallMemory(root, { env }),
    has: (path: string) => existsSync(join(root, path)),
    text: (path: string) => readFileSync(join(root, path), 'utf8'),
    json: (path: string) => JSON.parse(readFileSync(join(root, path), 'utf8')) as { hooks?: { SessionStart?: { hooks: { command: string; args: string[] }[] }[] } } & Record<string, unknown>,
    // Without the line of the test's own `.rein/.gitignore`, which some tests change.
    status: () => sh(root, 'status', '--porcelain', '--untracked-files=all').replace(/^.*\.rein\/\.gitignore\n?/m, ''),
    exclude: () => (existsSync(join(root, '.git', 'info', 'exclude')) ? readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8') : ''),
  };
}

/** What the entry says: silent where there is no `node`. */
const quiet = (script: string): string => `command -v node >/dev/null 2>&1 && node ${script} || true`;
/** The entry of this machine's own script. */
const privateEntry = (script: string): object => (process.platform === 'win32' ? { type: 'command', command: 'node', args: [script] } : { type: 'command', command: quiet(shellQuote(script)) });
const scripts = (settings: ReturnType<ReturnType<typeof sandbox>['json']>): string[] => (settings.hooks?.SessionStart ?? []).flatMap((entry) => entry.hooks.map((hook) => [hook.command, ...(hook.args ?? [])].join(' ')));

afterEach(() => vi.restoreAllMocks());

describe('with .rein/ hidden from git, the default', () => {
  it('writes the skills and a private script, and nothing shows in git', () => {
    const t = sandbox();
    const head = sh(t.root, 'rev-parse', 'HEAD');
    const script = join(t.own(), 'rein-memory.mjs');
    expect(t.install()).toEqual({ hidden: true, written: [...SKILLS, script, LOCAL], left: [] });
    for (const [path, from] of SKILL_FILES) expect(t.text(path)).toBe(source(from));
    expect(readFileSync(script, 'utf8')).toBe(source(SCRIPT_SOURCE));
    // The script is not in the project: a merge replaces a file git's exclude file names, with no word.
    expect(t.has(SCRIPT_PATH)).toBe(false);
    expect(t.json(LOCAL)).toEqual({ hooks: { SessionStart: [{ hooks: [privateEntry(script)] }] } });
    expect(t.has(SHARED)).toBe(false);
    expect(t.status()).toBe('');
    expect(t.exclude()).toContain(['/.claude/skills/remember/SKILL.md', '/.claude/skills/memory-curate/SKILL.md', `/${LOCAL}`, '# <<< rein'].join('\n'));
    expect(t.exclude()).not.toContain('rein-memory.mjs');
    expect(sh(t.root, 'rev-parse', 'HEAD')).toBe(head);
  });

  it("keeps the user's lines of the exclude file, names its own once, and takes only those out", () => {
    const t = sandbox();
    writeFileSync(join(t.root, '.git', 'info', 'exclude'), '# mine\n*.log');
    t.install();
    t.install(true);
    expect(t.exclude().split('\n').filter((line) => line === `/${LOCAL}`)).toHaveLength(1);
    expect(t.exclude()).toMatch(/^# mine\n\*\.log\n# >>> rein/);
    t.uninstall();
    expect(t.exclude()).toBe('# mine\n*.log\n');
  });

  it.skipIf(!FILE_LINKS)('writes nothing in a project whose exclude file is a link', () => {
    const t = sandbox();
    const file = join(t.root, '.git', 'info', 'exclude');
    rmSync(file, { force: true });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(join(t.base, 'elsewhere'), 'keep\n');
    symlinkSync(join(t.base, 'elsewhere'), file, 'file');
    expect(t.install()).toEqual({ hidden: true, written: [], left: [{ path: file, why: 'link' }] });
    expect(t.has('.claude')).toBe(false);
    expect(readFileSync(join(t.base, 'elsewhere'), 'utf8')).toBe('keep\n');
  });

  // A file where the folder goes is a write that fails on every system, as a read-only `.git` does.
  it('takes out the skill of an earlier rein with its folder, and leaves one the user changed', () => {
    const old = '.claude/skills/memory-review/SKILL.md';
    const p = sandbox();
    const theirs = readFileSync(join(import.meta.dirname, '../fixtures/memory-review/skill-0.64.0.md'), 'utf8');
    write(join(p.root, old), theirs);
    p.install();
    expect(p.has('.claude/skills/memory-review')).toBe(false);
    write(join(p.root, old), `${theirs}Mine.\n`);
    p.install();
    expect(p.text(old)).toContain('Mine.');
  });

  it('writes nothing when the exclude file cannot be written, names it and does not try again by itself', () => {
    const t = sandbox();
    const info = join(t.root, '.git', 'info');
    rmSync(info, { recursive: true, force: true });
    writeFileSync(info, '');
    expect(t.install()).toEqual({ hidden: true, written: [], left: [{ path: join(info, 'exclude'), why: 'failed' }] });
    expect(t.has('.claude')).toBe(false);
    expect(t.status()).toBe('');
    expect(t.install()).toEqual({ skipped: 'installed-before' });
  });

  // git shares a repository among a group by the mode of its files.
  it.skipIf(process.platform === 'win32')('keeps the mode of the exclude file and of a settings file', () => {
    const t = sandbox();
    const files = [join(t.root, '.git', 'info', 'exclude'), join(t.root, LOCAL)];
    write(files[0]!, '# mine\n');
    write(files[1]!, '{}\n');
    for (const file of files) chmodSync(file, 0o664);
    t.install();
    for (const file of files) expect(statSync(file).mode & 0o777).toBe(0o664);
    t.uninstall();
    expect(statSync(files[0]!).mode & 0o777).toBe(0o664);
  });

  it.skipIf(process.platform === 'win32')('never has a private settings file open to others while it writes it', () => {
    const t = sandbox();
    write(join(t.root, LOCAL), '{"env":{"TOKEN":"x"}}\n');
    chmodSync(join(t.root, LOCAL), 0o600);
    const before = process.umask(0o022);
    const seen: number[] = [];
    fsMock.beforeChmod = (file) => {
      if (file.endsWith('settings.local.json')) seen.push(statSync(file).mode & 0o777);
    };
    try {
      t.install();
    } finally {
      process.umask(before);
      fsMock.beforeChmod = undefined;
    }
    expect(seen).toEqual([0o600]);
    expect(statSync(join(t.root, LOCAL)).mode & 0o777).toBe(0o600);
  });

  it('uses the exclude file and the folder of the main checkout from a linked worktree', () => {
    const t = sandbox();
    const linked = join(t.base, 'linked');
    sh(t.root, 'worktree', 'add', '-q', '-b', 'side', linked);
    installMemory(linked, { env: t.env });
    expect(t.has(LOCAL)).toBe(true);
    expect(t.status()).toBe('');
    expect(sh(linked, 'status', '--porcelain')).toBe('');
  });

  it('leaves a settings file that git tracks, and names it', () => {
    const t = sandbox();
    write(join(t.root, LOCAL), '{}\n');
    sh(t.root, 'add', '-f', LOCAL);
    sh(t.root, 'commit', '-q', '-m', 'theirs');
    expect(t.install()).toMatchObject({ left: [{ path: LOCAL, why: 'tracked' }] });
    expect(t.text(LOCAL)).toBe('{}\n');
    expect(t.status()).toBe('');
  });
});

describe('with .rein/ seen by git', () => {
  it('writes nothing until the user asks', () => {
    const t = sandbox({ shown: true });
    expect(t.install()).toEqual({ skipped: 'git-sees' });
    expect(t.has('.claude')).toBe(false);
    expect(t.install(true)).toMatchObject({ hidden: false, left: [] });
  });

  it('takes out an entry it wrote in the earlier form', () => {
    const t = sandbox({ shown: true });
    t.install(true);
    write(join(t.root, SHARED), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node', args: [SHOWN] }] }] } }));
    t.uninstall();
    expect(t.has(SHARED)).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('has an entry that runs the script, and is silent where there is no node', () => {
    const t = sandbox({ shown: true });
    t.install(true);
    const { command } = t.json(SHARED).hooks!.SessionStart![0]!.hooks[0]!;
    write(join(t.root, SCRIPT_PATH), 'console.log("ran")\n');
    const run = (path: string) => spawnSync('/bin/sh', ['-c', command], { env: { PATH: path, CLAUDE_PROJECT_DIR: t.root }, encoding: 'utf8' });
    expect(run(dirname(process.execPath))).toMatchObject({ status: 0, stdout: 'ran\n', stderr: '' });
    expect(run(t.base)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('writes the script and the entry in the project, for the user to commit', () => {
    const t = sandbox({ shown: true });
    expect(t.install(true)).toEqual({ hidden: false, written: [...SKILLS, SCRIPT_PATH, SHARED], left: [] });
    expect(t.text(SCRIPT_PATH)).toBe(source(SCRIPT_SOURCE));
    expect(scripts(t.json(SHARED))).toEqual([quiet(`"${SHOWN}"`)]);
    expect(t.exclude()).not.toContain('rein');
    expect(t.status().split('\n').sort()).toEqual([...SKILLS, SCRIPT_PATH, SHARED].map((path) => `?? ${path}`).sort());
    expect(sh(t.root, 'diff', '--cached', '--name-only')).toBe('');
  });

  it('moves the files when the choice changes and the user asks', () => {
    const t = sandbox({ shown: true });
    t.install(true);
    rmSync(join(t.root, '.rein', '.gitignore'));
    expect(t.install(true)).toMatchObject({ hidden: true, left: [] });
    expect(t.has(SCRIPT_PATH)).toBe(false);
    expect(t.has(SHARED)).toBe(false);
    expect(t.json(LOCAL).hooks!.SessionStart![0]!.hooks).toEqual([privateEntry(join(t.own(), 'rein-memory.mjs'))]);
    expect(t.status()).toBe('');
    write(join(t.root, '.rein', '.gitignore'), '# mine\n');
    expect(t.install(true)).toMatchObject({ hidden: false, left: [] });
    expect(t.has(LOCAL)).toBe(false);
    expect(existsSync(join(t.own(), 'rein-memory.mjs'))).toBe(false);
    expect(scripts(t.json(SHARED))).toEqual([quiet(`"${SHOWN}"`)]);
    expect(t.exclude()).not.toContain('rein');
  });

  it('keeps a script that an entry it may not change still runs', () => {
    const t = sandbox({ shown: true });
    t.install(true);
    sh(t.root, 'add', '-f', SHARED);
    sh(t.root, 'commit', '-q', '-m', 'entry');
    rmSync(join(t.root, '.rein', '.gitignore'));
    expect(t.install(true)).toMatchObject({ hidden: true, left: [] });
    expect(t.has(SCRIPT_PATH)).toBe(true);
    expect(t.has(LOCAL)).toBe(false);
  });

  it("adds no second entry where a colleague's committed one already runs the script", () => {
    const t = sandbox();
    write(join(t.root, SHARED), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node', args: [SHOWN] }] }] } }));
    write(join(t.root, SCRIPT_PATH), source(SCRIPT_SOURCE));
    sh(t.root, 'add', '-f', SHARED, SCRIPT_PATH);
    sh(t.root, 'commit', '-q', '-m', 'memory');
    t.install();
    expect(t.has(LOCAL)).toBe(false);
    expect(t.status()).toBe('');
  });
});

describe('a file that is not rein’s', () => {
  it('stays, and rein names it; no entry runs a script that is not rein’s', () => {
    const t = sandbox({ shown: true });
    write(join(t.root, SCRIPT_PATH), 'console.log("mine")\n');
    write(join(t.root, SKILLS[0]!), 'my skill\n');
    expect(t.install(true)).toEqual({ hidden: false, written: [SKILLS[1]!], left: [{ path: SKILLS[0], why: 'changed' }, { path: SCRIPT_PATH, why: 'changed' }] });
    expect(t.text(SCRIPT_PATH)).toBe('console.log("mine")\n');
    expect(t.has(SHARED)).toBe(false);
  });

  // Hidden, rein's own script is elsewhere: what a committed entry runs in the project is still said.
  it('is named when an entry that came with the repository runs it', () => {
    const t = sandbox();
    write(join(t.root, SHARED), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node', args: [SHOWN] }] }] } }));
    write(join(t.root, SCRIPT_PATH), 'console.log("mine")\n');
    sh(t.root, 'add', '-f', SHARED, SCRIPT_PATH);
    sh(t.root, 'commit', '-q', '-m', 'theirs');
    expect(t.install()).toMatchObject({ hidden: true, left: [{ path: SCRIPT_PATH, why: 'changed' }] });
    expect(t.has(LOCAL)).toBe(false);
  });

  it.each([SHARED, LOCAL])('is named when %s runs a script of that name in a way rein does not write', (path) => {
    for (const shown of [false, true]) {
      const t = sandbox({ shown });
      write(join(t.root, path), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'sh ./rein-memory.mjs' }] }] } }));
      expect(t.install(true)).toMatchObject({ left: [{ path, why: 'changed' }] });
    }
  });

  it('keeps a version rein wrote, whatever the line ends git gave it', () => {
    const t = sandbox({ shown: true });
    write(join(t.root, SCRIPT_PATH), source(SCRIPT_SOURCE).replaceAll('\n', '\r\n'));
    expect(t.install(true)).toMatchObject({ left: [] });
    expect(t.text(SCRIPT_PATH)).toContain('\r\n');
  });

  it('is not reached through a link', () => {
    const t = sandbox();
    const outside = join(t.base, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(t.root, '.claude'), 'junction');
    expect(t.install()).toMatchObject({ written: [join(t.own(), 'rein-memory.mjs')], left: [...SKILLS.map((path) => ({ path, why: 'link' })), { path: LOCAL, why: 'link' }] });
    expect(existsSync(join(outside, 'skills'))).toBe(false);
  });
});

describe('the settings file', () => {
  it('gets one entry, and keeps the rest and its indent, with no allow rule', () => {
    const t = sandbox({ shown: true });
    const mine = { permissions: { deny: ['Read(./.env)'] }, hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo hi' }] }], Stop: [] } };
    write(join(t.root, SHARED), JSON.stringify(mine, null, '\t'));
    t.install(true);
    const now = t.json(SHARED);
    expect(now.permissions).toEqual(mine.permissions);
    expect(now.hooks).toMatchObject({ Stop: [], SessionStart: [mine.hooks.SessionStart[0], { hooks: [{ command: quiet(`"${SHOWN}"`) }] }] });
    expect(t.text(SHARED)).toContain('\n\t"permissions"');
    t.uninstall();
    expect(t.json(SHARED)).toEqual(mine);
  });

  it('gets the entry when it starts with a byte order mark, which Windows PowerShell writes', () => {
    const t = sandbox({ shown: true });
    write(join(t.root, SHARED), '\uFEFF{"hooks":{}}');
    expect(t.install(true)).toMatchObject({ left: [] });
    expect(scripts(t.json(SHARED))).toHaveLength(1);
  });

  it.each(['<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> side\n', '// mine\n{}\n', '[]\n', '{"hooks":{"SessionStart":{}}}\n'])('is left alone when rein cannot read it, the rest is installed: %j', (bad) => {
    const t = sandbox({ shown: true });
    write(join(t.root, SHARED), bad);
    expect(t.install(true)).toEqual({ hidden: false, written: [...SKILLS, SCRIPT_PATH], left: [{ path: SHARED, why: 'unreadable' }] });
    expect(t.text(SHARED)).toBe(bad);
  });
});

describe('when rein installs by itself', () => {
  it('writes the same on any branch, in a merge and beside other changes, and stages nothing', () => {
    const t = sandbox({ shown: true });
    sh(t.root, 'checkout', '-q', '-b', 'feature');
    write(join(t.root, 'staged.txt'), 'a');
    sh(t.root, 'add', 'staged.txt');
    write(join(t.root, 'README.md'), 'changed\n');
    write(join(t.root, '.git', 'MERGE_HEAD'), `${sh(t.root, 'rev-parse', 'HEAD')}\n`);
    expect(t.install(true)).toMatchObject({ left: [] });
    expect(sh(t.root, 'diff', '--cached', '--name-only')).toBe('staged.txt');
    expect(t.text('README.md')).toBe('changed\n');
  });

  it('writes the files where a rule of the project ignores .claude/', () => {
    const t = sandbox({ shown: true });
    write(join(t.root, '.gitignore'), '.claude/\n');
    expect(t.install(true)).toMatchObject({ written: [...SKILLS, SCRIPT_PATH, SHARED], left: [] });
  });

  it('installs nothing outside git, or with the files of rein kept outside', () => {
    const t = sandbox();
    const plain = join(t.base, 'plain');
    mkdirSync(plain);
    expect(installMemory(plain, { env: t.env })).toEqual({ skipped: 'not-git' });
    writeStorage(t.root, 'external');
    expect(t.install()).toEqual({ skipped: 'external' });
    expect(t.has('.claude')).toBe(false);
  });

  it('never comes back by itself, until the user asks', () => {
    const t = sandbox();
    t.install();
    rmSync(join(t.root, '.claude'), { recursive: true });
    expect(t.install()).toEqual({ skipped: 'installed-before' });
    expect(t.has('.claude')).toBe(false);
    expect(t.install(true)).toMatchObject({ left: [] });
    expect(t.has(LOCAL)).toBe(true);
  });

  it('does not come back after an uninstall', () => {
    const t = sandbox({ shown: true });
    t.install(true);
    expect(t.uninstall()).toEqual({ removed: [SHARED, ...SKILLS, SCRIPT_PATH], left: [] });
    expect(t.has('.claude')).toBe(false);
    expect(t.status()).toBe('');
    expect(t.install()).toEqual({ skipped: 'off' });
    expect(t.install(true)).toMatchObject({ left: [] });
  });

  it('installs nowhere new after uninstall --all-projects, and again after install', () => {
    const t = sandbox();
    setMemoryEverywhere(false, t.env);
    expect(t.install()).toEqual({ skipped: 'off' });
    setMemoryEverywhere(true, t.env);
    expect(t.install()).toMatchObject({ left: [] });
  });

  it('installs nothing in a clone where a colleague had it and took it out', () => {
    const t = sandbox();
    write(join(t.root, SCRIPT_PATH), source(SCRIPT_SOURCE));
    sh(t.root, 'add', SCRIPT_PATH);
    sh(t.root, 'commit', '-q', '-m', 'memory');
    sh(t.root, 'rm', '-q', SCRIPT_PATH);
    sh(t.root, 'commit', '-q', '-m', 'no memory');
    expect(t.install()).toEqual({ skipped: 'removed-in-git' });
    expect(t.has('.claude')).toBe(false);
  });

  it('keeps on uninstall what the user changed, and names it', () => {
    const t = sandbox({ shown: true });
    t.install(true);
    write(join(t.root, SKILLS[0]!), 'mine now\n');
    expect(t.uninstall()).toEqual({ removed: [SHARED, SKILLS[1]!, SCRIPT_PATH], left: [{ path: SKILLS[0], why: 'changed' }] });
    expect(t.text(SKILLS[0]!)).toBe('mine now\n');
  });

  it('takes the private script out too', () => {
    const t = sandbox();
    t.install();
    t.uninstall();
    expect(existsSync(join(t.own(), 'rein-memory.mjs'))).toBe(false);
    expect(t.has('.claude')).toBe(false);
    expect(t.status()).toBe('');
  });
});

describe('the versions rein shipped', () => {
  const REPO = fileURLToPath(new URL('../../', import.meta.url));
  const git = (args: string[], input = ''): string => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', input });
  const tags = (() => {
    try {
      return git(['tag', '--list', 'v*']).split('\n').filter(Boolean);
    } catch {
      return [];
    }
  })();

  // The checkout of a push on GitHub has no tags; the one of a release has them all, and publishes nothing when this fails.
  it.skipIf(!tags.length).each(Object.keys(PAST))('are all known: %s', (name) => {
    const now = [...SKILL_FILES.map(([, from]) => from), SCRIPT_SOURCE].includes(name) ? [versionOf(source(name))] : [];
    const known = [...now, ...(PAST[name] ?? [])];
    const found = git(['cat-file', '--batch-check=%(objectname) %(objecttype)'], tags.map((tag) => `${tag}:mods/rein-memory/${name}\n`).join(''));
    const blobs = new Set([...found.matchAll(/^(\w+) blob$/gm)].map(([, blob]) => blob!));
    expect(blobs.size).toBeGreaterThan(0);
    const missing = [...blobs].map((blob) => versionOf(git(['cat-file', 'blob', blob]))).filter((version) => !known.includes(version));
    expect(missing, `add these to PAST['${name}'] in src/memory/install.ts`).toEqual([]);
  });
});

describe('an older script of rein’s, at a later start', () => {
  const OLD = '// the script of before\n';
  const SHIPPED = PAST[SCRIPT_SOURCE]!;
  beforeEach(() => {
    PAST[SCRIPT_SOURCE] = [...SHIPPED, versionOf(OLD)];
  });
  afterEach(() => {
    PAST[SCRIPT_SOURCE] = SHIPPED;
  });

  function installed(options = {}) {
    const t = sandbox(options);
    t.install();
    return { ...t, script: join(t.own(), 'rein-memory.mjs') };
  }

  it('is brought up to date in the private folder, with nothing else written', () => {
    const t = installed();
    const settings = t.text(LOCAL);
    writeFileSync(t.script, OLD);
    expect(t.install()).toEqual({ skipped: 'installed-before' });
    expect(readFileSync(t.script, 'utf8')).toBe(source(SCRIPT_SOURCE));
    expect(t.text(LOCAL)).toBe(settings);
    expect(t.status()).toBe('');
  });

  it('is left as it is once the project keeps its files outside the repository', () => {
    const t = installed();
    writeFileSync(t.script, OLD);
    writeStorage(t.root, 'external');
    expect(t.install()).toEqual({ skipped: 'external' });
    expect(readFileSync(t.script, 'utf8')).toBe(OLD);
  });

  it.each([
    ['one that somebody changed', `${OLD}// mine\n`],
    ['one whose line ends changed', OLD.replaceAll('\n', '\r\n')],
  ])('leaves alone %s', (_, text) => {
    const t = installed();
    writeFileSync(t.script, text);
    t.install();
    expect(readFileSync(t.script, 'utf8')).toBe(text);
  });

  it('does not come back when it is gone', () => {
    const t = installed();
    rmSync(t.script);
    t.install();
    expect(existsSync(t.script)).toBe(false);
  });

  it.skipIf(!FILE_LINKS)('is not written through a link', () => {
    const t = installed();
    const target = join(t.base, 'target.mjs');
    writeFileSync(target, OLD);
    rmSync(t.script);
    symlinkSync(target, t.script, 'file');
    t.install();
    expect(readFileSync(target, 'utf8')).toBe(OLD);
  });

  it('stays while rein installs nothing by itself', () => {
    const t = installed();
    writeFileSync(t.script, OLD);
    setMemoryEverywhere(false, t.env);
    t.install();
    expect(readFileSync(t.script, 'utf8')).toBe(OLD);
  });

  it('is never touched where git sees it: `rein memory` and `rein memory status` name it', async () => {
    const t = installed({ shown: true });
    write(join(t.root, SCRIPT_PATH), OLD);
    t.install();
    expect(t.text(SCRIPT_PATH)).toBe(OLD);
    const older = MENU_TEXTS.en.memory.script.older(join(t.root, SCRIPT_PATH));
    expect(runMemory(['status'], t.root, t.env)).toContainEqual(older);
    const said: Message[] = [];
    const no = async () => 'no' as const;
    const io: MemoryIo = { interactive: false, out: () => {}, ask: no, askPreference: no, askFacts: no, askAgain: no, askJudge: async () => 'later', show: (message) => said.push(message) };
    await reviewPreferences(t.root, t.env, MENU_TEXTS.en.memory, io);
    expect(said).toContainEqual(older);
    t.install(true);
    expect(runMemory(['status'], t.root, t.env)).not.toContainEqual(older);
  });
});

describe("the user's own .claude folder", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['a home folder under git', (root: string, env: NodeJS.ProcessEnv) => (vi.stubEnv('HOME', root), vi.stubEnv('USERPROFILE', root), env)],
    ["a project whose .claude is Claude Code's folder", (root: string, env: NodeJS.ProcessEnv) => ({ ...env, CLAUDE_CONFIG_DIR: join(root, '.claude') })],
  ])('gets nothing: %s', (_, make) => {
    const t = sandbox();
    const env = make(t.root, t.env);
    for (const asked of [false, true]) expect(installMemory(t.root, { env, asked })).toEqual({ skipped: 'user-folder' });
    expect(t.has('.claude')).toBe(false);
  });
});

describe('an entry whose path leaves the private folders', () => {
  it.each(['..', '../../elsewhere'])("is not taken for rein's: projects/%s", (way) => {
    const t = sandbox();
    const script = `${join(t.env.XDG_CONFIG_HOME!, 'rein', 'projects')}/${way}/rein-memory.mjs`;
    write(join(t.root, LOCAL), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node', args: [script] }] }] } }));
    expect(t.install()).toMatchObject({ left: [{ path: LOCAL, why: 'changed' }] });
    t.uninstall();
    expect(scripts(t.json(LOCAL))).toEqual([`node ${script}`]);
  });
});

describe('two at once', () => {
  it("takes nothing out while another session holds the project's lock", () => {
    const t = sandbox();
    t.install();
    const { key } = lookupProject(t.root, t.env);
    expect(() => withProjectLock(key, t.env, () => t.uninstall())).toThrow(/store\.lock/);
    expect(t.has(LOCAL)).toBe(true);
  });
});


describe('the skills of an earlier rein, or edited ones', () => {
  const OLD = '---\nname: remember\n---\nthe skill of before\n';
  const [remember, curate] = SKILLS as [string, string];
  const SHIPPED = PAST['skills/remember/SKILL.md']!;
  beforeEach(() => {
    PAST['skills/remember/SKILL.md'] = [...SHIPPED, versionOf(OLD)];
  });
  afterEach(() => {
    PAST['skills/remember/SKILL.md'] = SHIPPED;
  });

  function installed() {
    const t = sandbox();
    t.install();
    const status = (): string => wordsOf(...runMemory(['status'], t.root, t.env));
    return { ...t, said: status };
  }

  it('are not named while they are today’s', () => {
    const t = installed();
    expect(otherSkills(t.root, { env: t.env })).toEqual({ old: [], edited: [] });
    expect(tellOldSkills(t.root, t.env, '1.0.0')).toBe(false);
    expect(t.said()).not.toContain('skills');
  });

  it('are named old by `rein memory status`, which replaces nothing, and `install` writes them anew', () => {
    const t = installed();
    write(join(t.root, remember), OLD);
    expect(otherSkills(t.root, { env: t.env })).toEqual({ old: [remember], edited: [] });
    expect(t.said()).toContain(wordsOf(MENU_TEXTS.en.memory.skills.older([remember])));
    expect(t.text(remember)).toBe(OLD);
    t.install(true);
    expect(t.text(remember)).toBe(source('skills/remember/SKILL.md'));
  });

  it('are said apart where git tracks them, since they show as changed', () => {
    const t = installed();
    write(join(t.root, remember), OLD);
    sh(t.root, 'add', '-f', remember);
    sh(t.root, 'commit', '-q', '-m', 'the skill of before');
    const said = wordsOf(...runMemory(['install'], t.root, t.env));
    expect(said).toContain(MENU_TEXTS.en.memory.install.changed([]).title);
    expect(said).toContain(remember);
    expect(said).not.toContain('git does not see these files');
    expect(t.status()).toContain(`M ${remember}`);
    // Once written, there is nothing more to say of it.
    expect(wordsOf(...runMemory(['install'], t.root, t.env))).not.toContain('git tracks');
  });

  it('are said to be edited, not old, and are left as they are', () => {
    const t = installed();
    write(join(t.root, curate), 'mine\n');
    expect(otherSkills(t.root, { env: t.env })).toEqual({ old: [], edited: [curate] });
    expect(t.said()).toContain(MENU_TEXTS.en.memory.skills.edited([curate]).title);
    expect(tellOldSkills(t.root, t.env, '1.0.0')).toBe(false);
    t.install(true);
    expect(t.text(curate)).toBe('mine\n');
  });

  it('are the project’s own, and not named, where rein never installed', () => {
    const t = sandbox();
    write(join(t.root, curate), 'mine\n');
    expect(otherSkills(t.root, { env: t.env })).toEqual({ old: [], edited: [] });
  });

  const PERSON = (said: string[]): MemoryIo => ({
    interactive: true,
    out: (line) => said.push(line),
    ask: async () => 'later',
    askPreference: async () => 'later',
    askFacts: async () => 'later',
    askAgain: async () => 'later',
    askJudge: async () => 'later',
    show: () => {},
  });

  it('are said by a start at a terminal, in one line, and not twice', () => {
    const t = installed();
    write(join(t.root, remember), OLD);
    const said: string[] = [];
    sayOldSkills(t.root, t.env, MENU_TEXTS.en.memory, [], PERSON(said));
    sayOldSkills(t.root, t.env, MENU_TEXTS.en.memory, [], PERSON(said));
    expect(said).toEqual([`rein: ${MENU_TEXTS.en.memory.skills.start}`]);
  });

  describe('at the first start on a machine', () => {
    // The curator's skill has had one text so far.
    beforeEach(() => {
      PAST['skills/memory-curate/SKILL.md'] = [versionOf(OLD)];
    });
    afterEach(() => {
      delete PAST['skills/memory-curate/SKILL.md'];
    });

    it('leave a copy that git tracks, and write anew one that it does not', () => {
      const t = sandbox();
      write(join(t.root, remember), OLD);
      sh(t.root, 'add', remember);
      sh(t.root, 'commit', '-q', '-m', 'the skill of before');
      write(join(t.root, curate), OLD);
      const said: string[] = [];
      const start = (): void => {
        installAtStart(t.root, t.env, MENU_TEXTS.en.memory, [], () => {});
        sayOldSkills(t.root, t.env, MENU_TEXTS.en.memory, [], PERSON(said));
      };
      start();
      expect([t.text(remember), t.text(curate)]).toEqual([OLD, source('skills/memory-curate/SKILL.md')]);
      expect(t.status()).toBe('');
      start();
      expect(said).toEqual([`rein: ${MENU_TEXTS.en.memory.skills.start}`]);
      // Their command writes it.
      t.install(true);
      expect(t.text(remember)).toBe(source('skills/remember/SKILL.md'));
    });

    it('say nothing of a copy that the start itself wrote anew', () => {
      const t = sandbox();
      write(join(t.root, remember), OLD);
      const said: string[] = [];
      installAtStart(t.root, t.env, MENU_TEXTS.en.memory, [], () => {});
      sayOldSkills(t.root, t.env, MENU_TEXTS.en.memory, [], PERSON(said));
      expect(said).toEqual([]);
    });
  });

  it('are said at a start once for each version of rein', () => {
    const t = installed();
    write(join(t.root, remember), OLD);
    expect([tellOldSkills(t.root, t.env, '1.0.0'), tellOldSkills(t.root, t.env, '1.0.0'), tellOldSkills(t.root, t.env, '1.1.0')]).toEqual([true, false, true]);
    // What the record held before stays.
    expect(t.install()).toEqual({ skipped: 'installed-before' });
  });
});
