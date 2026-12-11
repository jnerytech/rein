import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RefusedError, UsageError } from '../src/args.js';
import { loadContext, projectKey } from '../src/context.js';
import { openSessionProject } from '../src/interactive.js';
import { prepare } from '../src/launch.js';
import { loadPersonas } from '../src/personas.js';
import { personaText } from './fakes/persona-file.js';
import { linkProject, lookupProject, normalizeRemote, openProject, runContext } from '../src/project.js';

const URL = 'https://github.com/acme/shop.git';
const PERSONAS = new Set(['developer', 'lead', 'reviewer']);

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'ignore' });
}

/** A temporary folder with its own config home, and an `openProject` that records what it said and asked. */
function sandbox() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-project-')));
  const env = { XDG_CONFIG_HOME: join(base, 'config') };
  const projects = join(env.XDG_CONFIG_HOME, 'rein', 'projects');
  const said: string[] = [];
  const asked: string[] = [];
  const open = (cwd: string, answer?: boolean) =>
    openProject(cwd, {
      personas: PERSONAS,
      env,
      warn: (line) => said.push(line),
      confirm:
        answer === undefined
          ? undefined
          : async (question) => {
              asked.push(question);
              return answer;
            },
    });
  const repo = (name: string, remote: string | undefined = URL) => {
    const root = join(base, name);
    mkdirSync(root, { recursive: true });
    git(root, 'init', '--quiet');
    if (remote) git(root, 'remote', 'add', 'origin', remote);
    return root;
  };
  const record = (key: string) => JSON.parse(readFileSync(join(projects, key, 'project.json'), 'utf8'));
  const keys = () => (existsSync(projects) ? readdirSync(projects).sort() : []);
  return { base, env, projects, said, asked, open, repo, record, keys, key: (cwd: string) => lookupProject(cwd, env).key };
}

describe('normalizeRemote', () => {
  it.each([
    ['https://github.com/acme/shop.git', 'github.com/acme/shop'],
    ['https://user:to%40ken@github.com/acme/shop', 'github.com/acme/shop'],
    ['https://x-access-token:p@ss@github.com/acme/shop.git/', 'github.com/acme/shop'],
    ['https://github.com/acme/shop.git?token=secret', 'github.com/acme/shop'],
    ['git@github.com:acme/shop.git', 'github.com/acme/shop'],
    ['github.com:acme/shop', 'github.com/acme/shop'],
    ['ssh://git@git.example.com:2222/acme/shop.git', 'git.example.com/acme/shop'],
    ['ssh://git@github.com:22/acme/shop', 'github.com/acme/shop'],
    ['git+ssh://git@[::1]:22/acme/shop', '[::1]/acme/shop'],
    ['https://git.example.com:8443/acme/shop', 'git.example.com:8443/acme/shop'],
    // The host does not mind case; the path may.
    ['https://GitHub.COM/Acme/Shop.git', 'github.com/Acme/Shop'],
    ['git@GitHub.com:Acme/Shop.git', 'github.com/Acme/Shop'],
    ['/srv/Git/Shop.git', '/srv/Git/Shop'],
    ['/srv/git/shop.git', '/srv/git/shop'],
    ['file:///srv/git/shop.git', '/srv/git/shop'],
  ])('%s is %s', (url, expected) => {
    expect(normalizeRemote(url)).toBe(expected);
  });
});

describe('openProject', () => {
  it('records name, path and the normalized origin once, under the computed key', async () => {
    const { repo, open, record, keys, said } = sandbox();
    const root = repo('shop', 'git@github.com:acme/shop.git');
    await open(root);
    await open(root);
    expect(keys()).toEqual([projectKey(root)]);
    expect(record(projectKey(root))).toEqual({ name: 'shop', path: root, remote: 'github.com/acme/shop' });
    expect(said).toEqual([]);
  });

  it('follows the origin, and keeps the fields it does not write', async () => {
    const { repo, open, record, projects } = sandbox();
    const root = repo('shop', '');
    await open(root);
    const key = projectKey(root);
    expect(record(key)).toEqual({ name: 'shop', path: root });

    writeFileSync(join(projects, key, 'project.json'), JSON.stringify({ name: 'shop', path: root, setup: 'declined' }));
    git(root, 'remote', 'add', 'origin', URL);
    await open(root);
    expect(record(key)).toEqual({ name: 'shop', path: root, setup: 'declined', remote: 'github.com/acme/shop' });
  });

  it('works outside git, saying once that a move is not noticed', async () => {
    const { base, open, record, said } = sandbox();
    const root = join(base, 'notes');
    mkdirSync(root);
    await open(root);
    await open(root);
    expect(record(projectKey(root))).toEqual({ name: 'notes', path: root });
    expect(said).toEqual([`rein: ${root} is not in git, so a move is not noticed: after moving it, run: rein context link ${projectKey(root)}`]);
  });

  it('gives two clones two keys, without asking', async () => {
    const { repo, open, keys, asked, key } = sandbox();
    const first = repo('shop');
    const second = repo('other/shop');
    await open(first, true);
    await open(second, true);
    expect(key(first)).not.toBe(key(second));
    expect(keys()).toHaveLength(2);
    expect(asked).toEqual([]);
  });

  it('gives the worktrees of a repository one key', async () => {
    const { base, repo, open, keys, key } = sandbox();
    const root = repo('shop');
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
    git(root, 'worktree', 'add', '--quiet', join(base, 'shop-feature'));
    await open(root);
    await open(join(base, 'shop-feature'));
    expect(key(join(base, 'shop-feature'))).toBe(key(root));
    expect(keys()).toHaveLength(1);
  });

  it('asks about a moved repository once: yes keeps the key, and its path is updated', async () => {
    const { base, repo, open, keys, record, asked, key } = sandbox();
    const was = repo('shop');
    await open(was);
    const old = key(was);
    const now = join(base, 'moved');
    renameSync(was, now);

    await open(now, true);
    await open(now, true);
    expect(asked).toEqual([`Is this the project formerly at ${was}?`]);
    expect(key(now)).toBe(old);
    expect(keys()).toEqual([old]);
    expect(record(old)).toEqual({ name: 'moved', path: now, remote: 'github.com/acme/shop' });

    // A new clone where it used to be computes the same key, which is taken: it gets another.
    const again = repo('shop');
    await open(again, true);
    expect(key(again)).toMatch(/^shop-[0-9a-f]{8}$/);
    expect(key(again)).not.toBe(old);
    expect(record(old).path).toBe(now);
    expect(asked).toHaveLength(1);
  });

  it('gives a moved repository a new key on no, and does not ask again', async () => {
    const { base, repo, open, record, asked, key } = sandbox();
    const was = repo('shop');
    await open(was);
    const old = key(was);
    const now = join(base, 'moved');
    renameSync(was, now);

    await open(now, false);
    await open(now, false);
    expect(asked).toHaveLength(1);
    expect(key(now)).toBe(projectKey(now));
    expect(record(old).path).toBe(was);
  });

  it('neither asks nor merges without anyone to answer, and leaves the question for later', async () => {
    const { base, repo, open, keys, said, asked, key } = sandbox();
    const was = repo('shop');
    await open(was);
    const old = key(was);
    const now = join(base, 'moved');
    renameSync(was, now);

    await open(now);
    expect(key(now)).toBe(projectKey(now));
    expect(keys()).toEqual([old]);
    expect(said).toEqual([`rein: this looks like the project formerly at ${was}; to keep its context, run: rein context link ${old}`]);

    await open(now, true);
    expect(asked).toHaveLength(1);
    expect(key(now)).toBe(old);
  });

  it('asks about the one of several gone folders whose record changed last', async () => {
    const { base, projects, repo, open, asked, key } = sandbox();
    const older = repo('older');
    const newer = repo('newer');
    await open(older);
    await open(newer);
    utimesSync(join(projects, key(older), 'project.json'), new Date(0), new Date(0));
    renameSync(older, join(base, 'gone-1'));
    renameSync(newer, join(base, 'gone-2'));

    await open(repo('shop'), false);
    expect(asked).toEqual([`Is this the project formerly at ${newer}?`]);
  });

  it('leaves a record it cannot read as it is, and says so', async () => {
    const { projects, repo, open, said } = sandbox();
    const root = repo('shop');
    const file = join(projects, projectKey(root), 'project.json');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '{ broken');
    await open(root);
    expect(readFileSync(file, 'utf8')).toBe('{ broken');
    expect(said).toEqual([
      `rein: ignoring ${file}: not a project record; fix or delete it`,
      `rein: could not record this project: ${file}: not a project record; fix or delete it`,
    ]);
  });

  it.each([
    '{ "path": 7 }',
    '{ "path": "/gone", "remote": ["github.com/acme/shop"] }',
    '["/gone"]',
    'null',
  ])('ignores, with a warning, a record like %s', async (content) => {
    const { projects, repo, open, said, asked, key } = sandbox();
    const root = repo('shop');
    const file = join(projects, 'other-00000000', 'project.json');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    await open(root, true);
    expect(key(root)).toBe(projectKey(root));
    expect(asked).toEqual([]);
    expect(said).toEqual([`rein: ignoring ${file}: not a project record; fix or delete it`]);
    expect(readFileSync(file, 'utf8')).toBe(content);
  });
});

describe('linkProject', () => {
  it('points the folder at an existing key, which alone claims it from then on', async () => {
    const { base, env, open, record, key } = sandbox();
    const was = join(base, 'notes');
    const now = join(base, 'notes-2');
    mkdirSync(was);
    await open(was);
    const old = key(was);
    renameSync(was, now);
    await open(now);

    linkProject(now, old, env);
    expect(key(now)).toBe(old);
    expect(record(old)).toEqual({ name: 'notes-2', path: now });
    expect(record(projectKey(now))).toEqual({ name: 'notes-2' });
  });

  it('refuses the key of a folder that still exists, writing nothing', async () => {
    const { env, repo, open, record, key } = sandbox();
    const one = repo('one');
    const two = repo('two');
    await open(one);
    await open(two);
    const taken = key(one);
    const own = key(two);
    expect(() => runContext(['link', taken], PERSONAS, two, env)).toThrow(
      `${taken} belongs to ${one}, which still exists; run it there, or move that folder first`,
    );
    expect([key(one), key(two)]).toEqual([taken, own]);
    expect(record(taken).path).toBe(one);
    // Where it belongs, linking again changes nothing.
    linkProject(one, taken, env);
    expect(key(one)).toBe(taken);
  });

  it('refuses a key that does not exist, writing nothing', async () => {
    const { env, projects, repo, open, keys } = sandbox();
    const root = repo('shop');
    await open(root);
    for (const key of ['shop-00000000', '', '.', '..', '../projects']) {
      expect(() => linkProject(root, key, env)).toThrow(`No project "${key}" in ${projects}.`);
    }
    expect(keys()).toEqual([projectKey(root)]);
  });
});

describe('rein context link', () => {
  it('points the project at the key, and says so', async () => {
    const { base, env, repo, open, record, key } = sandbox();
    const was = repo('shop', '');
    await open(was);
    const old = key(was);
    const now = join(base, 'moved');
    renameSync(was, now);
    const out: string[] = [];

    runContext(['link', old], PERSONAS, now, env, (line) => out.push(line));
    expect(out).toEqual([`rein: ${now} now uses the private context of ${old}.`]);
    expect(key(now)).toBe(old);
    expect(record(old)).toEqual({ name: 'moved', path: now });
  });

  it('refuses a key that does not exist, and any other use', () => {
    const { env, projects, repo } = sandbox();
    const root = repo('shop');
    expect(() => runContext(['link', 'shop-00000000'], PERSONAS, root, env)).toThrow(`No project "shop-00000000" in ${projects}.`);
    for (const argv of [
      ['link'],
      ['link', 'a', 'b'],
      ['status', 'developer', 'x'],
      ['edit'],
      ['edit', '--repo'],
      ['edit', 'all', 'developer'],
      ['edit', 'all', '--repo', '--global'],
      ['edit', 'all', '--nope'],
      ['edit', '--nope'],
      ['promote'],
      ['promote', 'all', '--repo'],
      ['remove', 'all'],
      ['decline', 'all'],
      ['decline', '--nope'],
      ['decline', '--undo', '--undo'],
    ]) {
      expect(() => runContext(argv, PERSONAS, root, env), argv.join(' ')).toThrow(
        'Usage: rein context [status [<persona>]] | edit <all|persona> [--repo|--global] | promote <all|persona> | link <key> | decline [--undo]',
      );
    }
  });
});

describe('rein context decline', () => {
  const run = (argv: string[], cwd: string, env: NodeJS.ProcessEnv) => {
    const out: string[] = [];
    runContext(argv, PERSONAS, cwd, env, (line) => out.push(line));
    return out;
  };

  it('records the refusal for the project, from any of its folders, and takes it back', () => {
    const { env, repo, record, keys, key } = sandbox();
    const root = repo('shop');
    mkdirSync(join(root, 'src'));
    expect(run(['decline'], join(root, 'src'), env)).toEqual([
      `rein: a team's lead will not offer to set up ${root}. Take it back with: rein context decline --undo`,
    ]);
    expect(keys()).toEqual([key(root)]);
    const declined = { name: 'shop', path: root, remote: 'github.com/acme/shop', setup: 'declined' };
    expect(record(key(root))).toEqual(declined);

    expect(run(['decline', '--undo'], root, env)).toEqual([`rein: a team's lead offers to set up ${root} again, while it has no project context.`]);
    expect(record(key(root))).toEqual({ name: 'shop', path: root, remote: 'github.com/acme/shop' });
  });

  it('keeps the other fields of the record', async () => {
    const { env, repo, open, record, key } = sandbox();
    const root = repo('shop');
    mkdirSync(join(root, '.rein', 'context'), { recursive: true });
    writeFileSync(join(root, '.rein', 'context', 'all.md'), 'A rule.');
    await open(root);
    const before = record(key(root));
    expect(before.seenRepo).toBeDefined();
    run(['decline'], root, env);
    expect(record(key(root))).toEqual({ ...before, setup: 'declined' });
  });

  it('has nothing to undo, and writes nothing, when the setup was not declined', () => {
    const { env, repo, keys } = sandbox();
    const root = repo('shop');
    expect(run(['decline', '--undo'], root, env)).toEqual([`rein: the setup of ${root} was not declined; nothing changed.`]);
    expect(keys()).toEqual([]);
  });

  it('refuses in a project that seems to have moved, which stays to be asked about', async () => {
    const { base, env, repo, open, keys, key } = sandbox();
    const was = repo('shop');
    await open(was);
    const old = key(was);
    const now = join(base, 'moved');
    renameSync(was, now);
    expect(() => run(['decline'], now, env)).toThrow(`to keep its context: rein context link ${old}. Nothing changed.`);
    expect(keys()).toEqual([old]);
  });
});

/** A repository, and a `rein context` run in it with `fake` editors: each logs its name and arguments. */
function contextSandbox() {
  const box = sandbox();
  const root = box.repo('shop');
  const log = join(box.base, 'editor.log');
  const fake = (name: string, body = '') => {
    const path = join(box.base, 'bin', name);
    write(path, `#!/bin/sh\necho "${name} $*" >> '${log}'\n${body}\n`);
    chmodSync(path, 0o755);
    return path;
  };
  fake('vi');
  const env = { ...box.env, PATH: `${join(box.base, 'bin')}:${process.env.PATH}` };
  const out: string[] = [];
  const run = (argv: string[], vars: NodeJS.ProcessEnv = {}, cwd = root) =>
    runContext(argv, PERSONAS, cwd, { ...env, ...vars }, (line) => out.push(line));
  const config = join(box.env.XDG_CONFIG_HOME, 'rein');
  const dirs = {
    global: join(config, 'context'),
    project: join(config, 'projects', box.key(root), 'context'),
    repo: join(root, '.rein', 'context'),
  };
  const edited = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
  return { ...box, root, out, run, dirs, fake, edited };
}

describe('rein context edit', () => {
  it.each([
    [[], 'project'],
    [['--repo'], 'repo'],
    [['--global'], 'global'],
  ] as const)('opens the file of its layer, creating it: %j', (flags, layer) => {
    const { root, out, run, dirs, fake, edited } = contextSandbox();
    const file = join(dirs[layer], 'developer.md');
    mkdirSync(join(root, 'src'));

    run(['edit', 'developer', ...flags], { EDITOR: fake('ed', 'echo Rule. >> "$1"') }, join(root, 'src'));
    expect(edited()).toEqual([`ed ${file}`]);
    expect(readFileSync(file, 'utf8')).toBe('Rule.\n');
    expect(out).toEqual([`rein: editing ${file}`]);
  });

  it('leaves what a file has, and takes the flag before the name', () => {
    const { run, dirs, fake, edited } = contextSandbox();
    const file = join(dirs.repo, 'all.md');
    write(file, 'Use pnpm.\n');

    run(['edit', '--repo', 'all'], { EDITOR: fake('ed') });
    expect(edited()).toEqual([`ed ${file}`]);
    expect(readFileSync(file, 'utf8')).toBe('Use pnpm.\n');
  });

  it('runs VISUAL with its arguments, else EDITOR, else vi', () => {
    const { run, dirs, fake, edited } = contextSandbox();
    const file = join(dirs.project, 'all.md');
    const visual = `${fake('visual')} --wait`;
    const editor = fake('ed');

    run(['edit', 'all'], { VISUAL: visual, EDITOR: editor });
    run(['edit', 'all'], { VISUAL: '', EDITOR: editor });
    run(['edit', 'all'], { VISUAL: undefined, EDITOR: undefined });
    expect(edited()).toEqual([`visual --wait ${file}`, `ed ${file}`, `vi ${file}`]);
  });

  it.each([
    ['nothing written', 'true'],
    ['only blank lines written', 'echo >> "$1"'],
    ['the file removed', 'rm "$1"'],
  ])('leaves no trace of a new file with %s', (_case, body) => {
    const { root, base, out, run, dirs, fake } = contextSandbox();
    const editor = fake('ed', body);

    run(['edit', 'all'], { EDITOR: editor });
    run(['edit', 'all', '--repo'], { EDITOR: editor });
    run(['edit', 'all', '--global'], { EDITOR: editor });
    expect(existsSync(join(base, 'config'))).toBe(false);
    expect(existsSync(join(root, '.rein'))).toBe(false);
    expect(out).toContain(`rein: nothing written, so ${join(dirs.repo, 'all.md')} was removed.`);
  });

  it('keeps the folders it did not make, or that something else is in', () => {
    const { root, run, dirs, fake } = contextSandbox();
    mkdirSync(join(root, '.rein'));
    run(['edit', 'all', '--repo'], { EDITOR: fake('ed') });
    expect(readdirSync(join(root, '.rein'))).toEqual([]);

    run(['edit', 'all'], { EDITOR: fake('other', 'echo x > "$(dirname "$1")/developer.md"') });
    expect(readdirSync(dirs.project)).toEqual(['developer.md']);
  });

  it('never removes a file that was there, even empty', () => {
    const { run, dirs, fake, out } = contextSandbox();
    const file = join(dirs.repo, 'all.md');
    write(file, '');

    run(['edit', 'all', '--repo'], { EDITOR: fake('ed') });
    expect(readFileSync(file, 'utf8')).toBe('');
    expect(out).toEqual([`rein: editing ${file}`]);
  });

  it('says so when the editor fails, and still leaves no empty file', () => {
    const { run, fake, dirs } = contextSandbox();
    const editor = fake('broken', 'exit 3');
    expect(() => run(['edit', 'all'], { EDITOR: editor })).toThrow(`the editor "${editor}" failed`);
    expect(existsSync(dirs.project)).toBe(false);
  });

  it('refuses a persona that does not exist, opening and creating nothing', () => {
    const { run, dirs, edited } = contextSandbox();
    for (const command of ['edit', 'promote']) {
      expect(() => run([command, 'nobody'])).toThrow(UsageError);
      expect(() => run([command, '../all'])).toThrow('Unknown persona "../all". Available: all, developer, lead, reviewer.');
    }
    expect(edited()).toEqual([]);
    expect(existsSync(dirs.project)).toBe(false);
  });

  it('records the project of a private file, so it is found after the folder moves', () => {
    const { base, env, root, run, fake, record, keys, key } = contextSandbox();
    const old = key(root);

    run(['edit', 'all', '--repo'], { EDITOR: fake('ed', 'echo Rule. >> "$1"') });
    run(['edit', 'all', '--global'], { EDITOR: fake('ed', 'echo Rule. >> "$1"') });
    expect(keys()).toEqual([]);

    run(['edit', 'all'], { EDITOR: fake('ed', 'echo Rule. >> "$1"') });
    expect(record(old)).toEqual({ name: 'shop', path: root, remote: 'github.com/acme/shop' });
    renameSync(root, join(base, 'moved'));
    expect(lookupProject(join(base, 'moved'), env).moved).toEqual({ key: old, path: root });
  });

  it('records it when the editor fails after writing', () => {
    const { root, run, fake, record, key } = contextSandbox();
    expect(() => run(['edit', 'all'], { EDITOR: fake('ed', 'echo Rule. >> "$1"; exit 1') })).toThrow('failed');
    expect(record(key(root)).path).toBe(root);
  });

  it('says once that a folder outside git is not followed when it moves', async () => {
    const { base, env, open, said, record, key } = sandbox();
    const root = join(base, 'notes');
    mkdirSync(root);
    const out: string[] = [];

    runContext(['edit', 'all'], PERSONAS, root, { ...env, EDITOR: 'echo Rule. >>', PATH: process.env.PATH }, (line) => out.push(line));
    expect(record(key(root))).toEqual({ name: 'notes', path: root });
    expect(out.at(-1)).toContain('is not in git, so a move is not noticed');
    await open(root);
    expect(said).toEqual([]);
  });

  it('warns that a moved project may have its files under another key', async () => {
    const { base, env, repo, open, key } = sandbox();
    const was = repo('shop');
    await open(was);
    const old = key(was);
    renameSync(was, join(base, 'moved'));
    const out: string[] = [];

    const moved = join(base, 'moved');
    runContext(['edit', 'all'], PERSONAS, moved, { ...env, EDITOR: 'echo Rule. >>', PATH: process.env.PATH }, (line) => out.push(line));
    expect(out[0]).toBe(`This looks like the project formerly at ${was}; to keep its context: rein context link ${old}`);
    // Recording it now would end the question of whether it is that project.
    expect(lookupProject(moved, env).moved?.key).toBe(old);
  });
});

describe('rein context promote', () => {
  it('moves the private file into the repository, where sessions read it', () => {
    const { env, root, out, run, dirs, key } = contextSandbox();
    const from = join(dirs.project, 'developer.md');
    const to = join(dirs.repo, 'developer.md');
    write(from, 'Run the tests.\n');

    run(['promote', 'developer']);
    expect(existsSync(from)).toBe(false);
    expect(readFileSync(to, 'utf8')).toBe('Run the tests.\n');
    expect(out).toEqual([`rein: moved ${from} to ${to}. The repository shares it now: review it before you commit.`]);
    expect(loadContext(root, key(root), 'developer', env).files.map((f) => [f.layer, f.path])).toEqual([['repo', to]]);
  });

  it('refuses when the repository already has the file, changing neither', () => {
    const { run, dirs } = contextSandbox();
    const from = join(dirs.project, 'all.md');
    const to = join(dirs.repo, 'all.md');
    write(from, 'Mine.\n');
    write(to, 'Theirs.\n');

    expect(() => run(['promote', 'all'])).toThrow(`${to} already exists: merge ${from} into it by hand. Nothing changed.`);
    expect(() => run(['promote', 'all'])).toThrow(RefusedError);
    expect(readFileSync(from, 'utf8')).toBe('Mine.\n');
    expect(readFileSync(to, 'utf8')).toBe('Theirs.\n');
  });

  it('does not write through a link left at the target', () => {
    const { base, run, dirs } = contextSandbox();
    const from = join(dirs.project, 'all.md');
    const to = join(dirs.repo, 'all.md');
    const elsewhere = join(base, 'elsewhere.md');
    write(from, 'Mine.\n');
    mkdirSync(dirs.repo, { recursive: true });
    symlinkSync(elsewhere, to);

    expect(() => run(['promote', 'all'])).toThrow('already exists');
    expect(lstatSync(to).isSymbolicLink()).toBe(true);
    expect(existsSync(elsewhere)).toBe(false);
    expect(existsSync(from)).toBe(true);
  });

  it('refuses when there is no private file, creating nothing', () => {
    const { root, run, dirs } = contextSandbox();
    expect(() => run(['promote', 'all'])).toThrow(`Nothing to promote: there is no ${join(dirs.project, 'all.md')}.`);
    expect(() => run(['promote', 'all'])).toThrow(RefusedError);
    expect(existsSync(join(root, '.rein'))).toBe(false);
  });
});

describe('new repository context', () => {
  const notice = (file: string, lines: string, sessions = 'every session') =>
    `rein: the repository adds project context ${file} (${lines}). It applies to ${sessions} here. Review it before you continue.`;

  it('is announced when new or changed, once, and its hash recorded', async () => {
    const { repo, open, said, record, key } = sandbox();
    const root = repo('shop');
    const all = join(root, '.rein', 'context', 'all.md');
    write(all, 'one\ntwo\n');
    write(join(root, '.rein', 'context', 'developer.md'), 'three');
    // Neither is a persona, so no session loads them and none is announced.
    write(join(root, '.rein', 'context', 'README.md'), 'about this folder');
    write(join(root, '.rein', 'context', 'notes.md'), 'not a persona');

    await open(root);
    expect(said).toEqual([notice('.rein/context/all.md', '2 lines'), notice('.rein/context/developer.md', '1 line', 'every developer session')]);
    const seen = record(key(root)).seenRepo;
    const hash = (text: string) => createHash('sha256').update(text).digest('hex');
    expect(seen).toEqual({
      '.rein/context/all.md': [hash('one\ntwo')],
      '.rein/context/developer.md': [hash('three')],
    });

    said.length = 0;
    await open(root);
    expect(said).toEqual([]);

    write(all, 'one\nchanged\n');
    await open(root);
    expect(said).toEqual([notice('.rein/context/all.md', '2 lines')]);
    expect(record(key(root)).seenRepo).toEqual({
      '.rein/context/all.md': [hash('one\ntwo'), hash('one\nchanged')],
      '.rein/context/developer.md': [hash('three')],
    });

    // Going back to a content already seen is no news.
    said.length = 0;
    write(all, 'one\ntwo\n');
    await open(root);
    expect(said).toEqual([]);
  });

  it('is told once per content when worktrees differ, however often they alternate', async () => {
    const { base, repo, open, said } = sandbox();
    const root = repo('shop');
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
    const worktree = join(base, 'feature');
    git(root, 'worktree', 'add', '--quiet', worktree);
    write(join(root, '.rein', 'context', 'all.md'), 'main rule');
    write(join(worktree, '.rein', 'context', 'all.md'), 'branch rule');

    for (const checkout of [root, worktree, root, worktree]) await open(checkout);
    expect(said).toEqual([notice('.rein/context/all.md', '1 line'), notice('.rein/context/all.md', '1 line')]);
  });

  it('is not repeated for what rein 0.22 recorded as a single hash', async () => {
    const { repo, open, said, projects, key } = sandbox();
    const root = repo('shop');
    await open(root);
    write(join(root, '.rein', 'context', 'all.md'), 'rule');
    const seenRepo = { '.rein/context/all.md': createHash('sha256').update('rule').digest('hex') };
    writeFileSync(join(projects, key(root), 'project.json'), JSON.stringify({ name: 'shop', path: root, seenRepo }));

    await open(root);
    expect(said).toEqual([]);
  });

  it('is that of the checkout the session opens in', async () => {
    const { base, repo, open, said } = sandbox();
    const root = repo('shop');
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
    const worktree = join(base, 'feature');
    git(root, 'worktree', 'add', '--quiet', worktree);
    write(join(worktree, '.rein', 'context', 'all.md'), 'branch rule');
    await open(root);
    expect(said).toEqual([]);
    await open(worktree);
    expect(said).toEqual([notice('.rein/context/all.md', '1 line')]);
  });

  it('is announced without recording while the move question is open', async () => {
    const { base, repo, open, said, keys } = sandbox();
    const was = repo('shop');
    await open(was);
    const now = join(base, 'moved');
    renameSync(was, now);
    write(join(now, '.rein', 'context', 'all.md'), 'rule');
    const before = keys();

    await open(now);
    expect(said).toContain(notice('.rein/context/all.md', '1 line'));
    expect(keys()).toEqual(before);
  });

  it('goes to the old key when the answer is that the project moved', async () => {
    const { base, repo, open, record, said, key } = sandbox();
    const was = repo('shop');
    write(join(was, '.rein', 'context', 'all.md'), 'rule');
    await open(was);
    const old = key(was);
    const now = join(base, 'moved');
    renameSync(was, now);
    said.length = 0;

    await open(now, true);
    expect(said).toEqual([]);
    expect(Object.keys(record(old).seenRepo)).toEqual(['.rein/context/all.md']);
  });
});

describe('rein context status', () => {
  function shop() {
    const box = sandbox();
    const root = box.repo('shop');
    const key = projectKey(root);
    const config = join(box.env.XDG_CONFIG_HOME, 'rein');
    const dirs = { global: join(config, 'context'), project: join(config, 'projects', key, 'context'), repo: join(root, '.rein', 'context') };
    const status = (...argv: string[]) => {
      const out: string[] = [];
      runContext(argv, PERSONAS, root, box.env, (line) => out.push(line));
      return out;
    };
    return { ...box, root, key, dirs, status };
  }

  it('is what `rein context` shows: key, root, each layer\'s files and the size per persona', () => {
    const { root, key, dirs, status, keys } = shop();
    write(join(dirs.global, 'all.md'), 'a\nb');
    write(join(dirs.repo, 'developer.md'), Array(90).fill('rule').join('\n'));
    write(join(dirs.repo, 'lead.md'), 'c');
    write(join(dirs.repo, 'notes.md'), 'not a persona');

    expect(status()).toEqual([
      `Project: ${key}`,
      `Root:    ${root}`,
      '',
      `global   ${dirs.global}`,
      '         all.md          2 lines',
      `project  ${dirs.project}`,
      '         (no files)',
      `repo     ${dirs.repo}`,
      '         developer.md   90 lines',
      '         lead.md         1 line',
      '',
      'Composed context per persona:',
      '  developer          92 lines  (over 80: consider trimming it)',
      '  lead                3 lines',
      '  any other persona   2 lines',
    ]);
    expect(status('status')).toEqual(status());
    // Looking writes nothing.
    expect(keys()).toEqual([]);
  });

  it('for one persona, shows only the files its sessions load', () => {
    const { key, root, dirs, status } = shop();
    write(join(dirs.global, 'all.md'), 'a');
    write(join(dirs.project, 'reviewer.md'), 'b');
    write(join(dirs.repo, 'developer.md'), 'x'.repeat(64 * 1024 + 1));

    expect(status('status', 'developer')).toEqual([
      `Project: ${key}`,
      `Root:    ${root}`,
      '',
      `global   ${dirs.global}`,
      '         all.md          1 line',
      `project  ${dirs.project}`,
      '         (no files)',
      `repo     ${dirs.repo}`,
      '         developer.md   skipped: over 64 KB',
      '',
      'Composed context per persona:',
      '  developer           1 line',
    ]);
  });

  it('refuses a persona that does not exist, and says when the project seems to have moved', async () => {
    const { base, env, root, status, open, key: oldKey } = shop();
    expect(() => status('status', 'nobody')).toThrow('Unknown persona "nobody"');
    await open(root);
    const now = join(base, 'moved');
    renameSync(root, now);
    const out: string[] = [];
    runContext([], PERSONAS, now, env, (line) => out.push(line));
    expect(out).toContain(`This looks like the project formerly at ${root}; to keep its context: rein context link ${oldKey}`);
  });
});

describe('a session', () => {
  afterEach(() => vi.restoreAllMocks());

  it('asks only from a terminal, and never in a team session', async () => {
    const { base, env, repo, open } = sandbox();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const was = repo('shop');
    await open(was);
    const now = join(base, 'moved');
    renameSync(was, now);
    const answer = vi.fn(async () => true);

    await openSessionProject(now, new Map(), 'en', env, false, answer);
    await openSessionProject(now, new Map(), 'en', { ...env, REIN_TEAM_RUN: 'shop-team-01' }, true, answer);
    expect(answer).not.toHaveBeenCalled();
    await openSessionProject(now, new Map(), 'en', env, true, answer);
    expect(answer).toHaveBeenCalledExactlyOnceWith(`Is this the project formerly at ${was}?`);
  });

  it('asks and tells about a moved project in the session\'s language', async () => {
    const { base, env, repo, open } = sandbox();
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const was = repo('shop');
    await open(was);
    const now = join(base, 'moved');
    renameSync(was, now);
    const answer = vi.fn(async () => false);

    await openSessionProject(now, new Map(), 'pt-BR', env, false, answer);
    expect(said.mock.calls.flat().join('\n')).toContain(`rein: este parece ser o projeto que ficava em ${was}; para manter o contexto dele, rode: rein context link `);
    await openSessionProject(now, new Map(), 'pt-BR', env, true, answer);
    expect(answer).toHaveBeenCalledExactlyOnceWith(`Este é o projeto que ficava em ${was}?`);
  });

  it('reads the private context of the key recorded for its folder', async () => {
    const { base, env, projects, repo, open, key } = sandbox();
    const personas = join(base, 'personas');
    mkdirSync(join(personas, 'en'), { recursive: true });
    writeFileSync(join(personas, 'en', 'developer.md'), personaText('developer', 'The developer.'));
    const was = repo('shop');
    await open(was);
    mkdirSync(join(projects, key(was), 'context'));
    writeFileSync(join(projects, key(was), 'context', 'all.md'), 'PRIVATE RULE');
    const now = join(base, 'moved');
    renameSync(was, now);
    await open(now, true);

    const options = { persona: 'developer', lang: 'en', permission: 'yolo', session: 'new', name: 'x', passthrough: [] } as const;
    const args = prepare(loadPersonas(personas, '/nonexistent'), { ...options, passthrough: [] }, { cwd: now, env });
    expect(args[args.indexOf('--append-system-prompt') + 1]).toMatch(/^The developer\.\n\n## Project context\n.*\n\nPRIVATE RULE$/);
  });
});
