import { MENU_TEXTS } from '../src/menu-texts.js';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizedError, RefusedError, UsageError } from '../src/args.js';
import { textsFor } from '../src/menu-texts.js';
import { loadContext, projectKey } from '../src/context.js';
import { openSessionProject } from '../src/session-project.js';
import { home, reinConfigDir } from '../src/locations.js';
import { prepare } from '../src/launch.js';
import { loadPersonas } from '../src/personas.js';
import { personaText } from './fakes/persona-file.js';
import {
  isProject,
  linkProject,
  lookupProject,
  normalizeRemote,
  projectKeyDir,
  projectPaths,
  projectStorage,
  storageState,
  ignoreReinDir,
} from '../src/project.js';
import { messagesText, type Message } from '../src/message.js';
import { planStorage, setGitignore, setStorage, type StorageOptions } from '../src/project-storage.js';
import { openProject, runContext } from '../src/context-command.js';
import { runProject, storageStatus } from '../src/project-command.js';
import { installMemory } from '../src/memory/install.js';
import { tmpDir } from './fakes/tmp.js';
import { systemPrompt } from './fakes/prompt.js';
import { FILE_LINKS, POSIX_MODES } from './fakes/machine.js';
import { factHash, factsOf, recordAccepted } from '../src/memory/accepted.js';
import { runMemory } from '../src/memory/command.js';
import { wordsOf } from './fakes/memory.js';

/** As rein's messages write them: with the system's separator. */
const IGNORE = join('.rein', '.gitignore');
const SPECS = join('.rein', 'specs');

const URL = 'https://github.com/acme/shop.git';
const PERSONAS = new Set(['developer', 'lead', 'reviewer']);

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'ignore' });
}

/** What follows a file rein puts in a `.rein/` that git ignores. */
const ONLY_HERE = 'rein: git ignores .rein/, so only this machine has the file. To track .rein/:\n  rein project store --no-gitignore';

/** A temporary folder with its own config home, and an `openProject` that records what it said and asked. */
function sandbox() {
  const base = realpathSync(tmpDir('rein-project-'));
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
    // Slashes after the colon of an scp-like address and at either side of `.git` are not part of the path.
    ['git@github.com:///acme/shop///', 'github.com/acme/shop'],
    ['https://github.com/acme/shop//.git//', 'github.com/acme/shop'],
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

  it('quotes the key of a folder with a space in the command it suggests, which then works as one word', async () => {
    const { base, open, said } = sandbox();
    const root = join(base, 'my notes');
    mkdirSync(root);
    await open(root);
    expect(said.join('\n')).toContain(`run: rein context link '${projectKey(root)}'`);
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
      `rein: Could not record this project: ${file}: not a project record; fix or delete it`,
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
    expect(() => runContext(['link', taken], PERSONAS, two, env, undefined, true)).toThrow(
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

describe('the commands that change the context, inside a session and with no terminal (ADR 0015, section 1)', () => {
  it.each([['edit', 'all'], ['promote', 'all'], ['link', 'shop-00000000'], ['decline', '--undo']])('refuses %s with CLAUDECODE, and with no terminal, before it does anything', (command, argument) => {
    const { env, repo } = sandbox();
    const root = repo('shop', '');
    const out: string[] = [];
    const before = readdirSync(root);
    const refusal = (work: () => void): unknown => {
      try {
        work();
      } catch (err) {
        return [(err as Error).constructor, (err as Error).message];
      }
      return undefined;
    };
    expect(refusal(() => runContext([command!, argument!], PERSONAS, root, { ...env, CLAUDECODE: '1', EDITOR: 'false' }, (line) => out.push(line), true))).toEqual([RefusedError, `rein context ${command} changes what later sessions read, so it does not run inside a Claude Code session. Run it in a terminal of your own. Nothing changed.`]);
    expect(refusal(() => runContext([command!, argument!], PERSONAS, root, { ...env, EDITOR: 'false' }, (line) => out.push(line), false))).toEqual([RefusedError, `rein context ${command} needs a terminal, to ask you before anything changes. Run it in one. Nothing changed.`]);
    expect(out).toEqual([]);
    expect(readdirSync(root)).toEqual(before);
  });

  it('refuses decline too, and a caller that leaves the terminal out is taken as having none', () => {
    const { env, repo } = sandbox();
    const root = repo('shop', '');
    expect(() => runContext(['decline'], PERSONAS, root, { ...env, CLAUDECODE: '1' }, () => {}, true)).toThrow('does not run inside a Claude Code session');
    expect(() => runContext(['decline'], PERSONAS, root, env)).toThrow('needs a terminal');
  });

  it('leaves status to a session, which only reads', () => {
    const { env, repo } = sandbox();
    const root = repo('shop', '');
    const out: string[] = [];
    runContext(['status'], PERSONAS, root, { ...env, CLAUDECODE: '1' }, (line) => out.push(line), false);
    expect(out.length).toBeGreaterThan(0);
  });

  it('prints status in the language asked for', () => {
    const { env, repo } = sandbox();
    const out: string[] = [];
    runContext(['status'], PERSONAS, repo('shop', ''), env, (line) => out.push(line), false, { texts: MENU_TEXTS['pt-BR'] });
    expect(out.join('\n')).toMatch(/^Projeto: [\s\S]*^Raiz: [\s\S]*\(nenhum arquivo\)[\s\S]*^Contexto composto por persona:\n {2}demais personas +0 linhas$/m);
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

    runContext(['link', old], PERSONAS, now, env, (line) => out.push(line), true);
    expect(out).toEqual([`rein: ${now} now uses the private context of ${old}.`]);
    expect(key(now)).toBe(old);
    expect(record(old)).toEqual({ name: 'moved', path: now });
  });

  it('refuses a key that does not exist, and any other use', () => {
    const { env, projects, repo } = sandbox();
    const root = repo('shop');
    expect(() => runContext(['link', 'shop-00000000'], PERSONAS, root, env, undefined, true)).toThrow(`No project "shop-00000000" in ${projects}.`);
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
      expect(() => runContext(argv, PERSONAS, root, env, undefined, true), argv.join(' ')).toThrow(
        'Usage: rein context [status [<persona>]] | new [<all|persona>...] [--repo|--project|--global] | review | edit <all|persona> [--repo|--project|--global] | promote <all|persona> [--replace] | link <key> | decline [--undo]',
      );
    }
  });
});

describe('rein context decline', () => {
  const run = (argv: string[], cwd: string, env: NodeJS.ProcessEnv) => {
    const out: string[] = [];
    runContext(argv, PERSONAS, cwd, env, (line) => out.push(line), true);
    return out;
  };

  it('records the refusal for the project, from any of its folders, and takes it back', () => {
    const { env, repo, record, keys, key } = sandbox();
    const root = repo('shop');
    mkdirSync(join(root, 'src'));
    expect(run(['decline'], join(root, 'src'), env)).toEqual([
      `rein: A team's lead will not offer to set up ${root}.`,
      'To take it back:',
      '  rein context decline --undo',
    ]);
    expect(keys()).toEqual([key(root)]);
    const declined = { name: 'shop', path: root, remote: 'github.com/acme/shop', setup: 'declined' };
    expect(record(key(root))).toEqual(declined);

    expect(run(['decline', '--undo'], root, env)).toEqual([`rein: A team's lead offers to set up ${root} again, while it has no project context.`]);
    expect(record(key(root))).toEqual({ name: 'shop', path: root, remote: 'github.com/acme/shop' });
  });

  it('keeps the other fields of the record', async () => {
    const { env, repo, open, record, key } = sandbox();
    const root = repo('shop');
    mkdirSync(join(root, '.rein', 'personas', 'en'), { recursive: true });
    writeFileSync(join(root, '.rein', 'personas', 'en', 'all.md'), 'A rule.');
    await open(root);
    const before = record(key(root));
    expect(before.seenRepo).toBeDefined();
    run(['decline'], root, env);
    expect(record(key(root))).toEqual({ ...before, setup: 'declined' });
  });

  it('has nothing to undo, and writes nothing, when the setup was not declined', () => {
    const { env, repo, keys } = sandbox();
    const root = repo('shop');
    expect(run(['decline', '--undo'], root, env)).toEqual([`rein: The setup of ${root} was not declined; nothing changed.`]);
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

/** An EDITOR that writes a rule in the file, on every system: Node running a script of `dir`. */
function appendsRule(dir: string): string {
  const script = join(dir, 'rule.mjs');
  write(script, "import { appendFileSync } from 'node:fs';\nappendFileSync(process.argv[2], 'Rule.\\n');\n");
  return `"${process.execPath}" "${script}"`;
}

/** A repository, and a `rein context` run in it with `fake` editors: each logs its name and arguments. */
function contextSandbox() {
  const box = sandbox();
  const root = box.repo('shop');
  const log = join(box.base, 'editor.log');
  const fake = (name: string, body = '') => {
    const path = join(box.base, 'bin', name);
    write(path, `#!/bin/sh\necho "${name} $*" >> '${log}'\n${body}\n`);
    chmodSync(path, 0o755);
    // Windows runs no script: the `.cmd` beside it, which starting `path` finds, hands it to the `sh` of Git for Windows.
    if (process.platform === 'win32') write(`${path}.cmd`, `@"${join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/sh.exe')}" "%~dpn0" %*\r\n`);
    return path;
  };
  fake('vi');
  const env = { ...box.env, PATH: `${join(box.base, 'bin')}${delimiter}${process.env.PATH}`, SystemRoot: process.env.SystemRoot };
  const out: string[] = [];
  // `done` stands for the person pressing Enter after the editor; `null`, for nobody to ask.
  const run = (argv: string[], vars: NodeJS.ProcessEnv = {}, cwd = root, done: (() => void) | null = () => {}) =>
    runContext(argv, PERSONAS, cwd, { ...env, ...vars }, (line) => out.push(line), true, { done: done ?? undefined });
  const config = join(box.env.XDG_CONFIG_HOME, 'rein');
  const dirs = {
    global: join(config, 'personas', 'en'),
    project: join(config, 'projects', box.key(root), 'personas', 'en'),
    repo: join(root, '.rein', 'personas', 'en'),
  };
  const edited = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
  return { ...box, root, out, run, dirs, fake, edited };
}

describe('rein context edit', () => {
  it.each([
    [[], 'repo'],
    [['--repo'], 'repo'],
    [['--project'], 'project'],
    [['--global'], 'global'],
  ] as const)('opens the file of its layer, creating it: %j', (flags, layer) => {
    const { root, out, run, dirs, fake, edited } = contextSandbox();
    const file = join(dirs[layer], 'developer.md');
    mkdirSync(join(root, 'src'));

    run(['edit', 'developer', ...flags], { EDITOR: fake('ed', 'echo Rule. >> "$1"') }, join(root, 'src'));
    expect(edited()).toEqual([`ed ${file}`]);
    expect(readFileSync(file, 'utf8')).toBe('Rule.\n');
    expect(out).toEqual([`rein: Editing ${file}`, ...(layer === 'repo' ? [ONLY_HERE] : [])]);
  });

  it('leaves what a file has, and takes the flag before the name', () => {
    const { run, dirs, fake, edited } = contextSandbox();
    const file = join(dirs.repo, 'all.md');
    write(file, 'Use pnpm.\n');

    run(['edit', '--repo', 'all'], { EDITOR: fake('ed') });
    expect(edited()).toEqual([`ed ${file}`]);
    expect(readFileSync(file, 'utf8')).toBe('Use pnpm.\n');
  });

  it('says where a private file for this project is when the default no longer opens it', () => {
    const { out, run, dirs, fake } = contextSandbox();
    write(join(dirs.project, 'developer.md'), 'Old.\n');
    run(['edit', 'developer'], { EDITOR: fake('ed') });
    expect(out[0]).toBe(`rein: You also have a private file for this project, ${join(dirs.project, 'developer.md')}: edit it with --project.`);
    out.length = 0;
    run(['edit', 'developer', '--project'], { EDITOR: fake('ed') });
    expect(out.join('\n')).not.toContain('also have');
  });

  it('runs VISUAL with its arguments, else EDITOR, else vi (on Windows, Notepad, which no test starts)', () => {
    const { run, dirs, fake, edited } = contextSandbox();
    const file = join(dirs.repo, 'all.md');
    const visual = `${fake('visual')} --wait`;
    const editor = fake('ed');

    run(['edit', 'all'], { VISUAL: visual, EDITOR: editor });
    run(['edit', 'all'], { VISUAL: '', EDITOR: editor });
    const windows = process.platform === 'win32';
    if (!windows) run(['edit', 'all'], { VISUAL: undefined, EDITOR: undefined });
    expect(edited()).toEqual([`visual --wait ${file}`, `ed ${file}`, ...(windows ? [] : [`vi ${file}`])]);
  });

  it('refuses an editor that fails as a user mistake, not a crash', () => {
    const { run, fake } = contextSandbox();
    const failed = (): unknown => {
      try {
        run(['edit', 'all'], { EDITOR: fake('bad', 'exit 3') });
      } catch (err) {
        return err;
      }
    };
    expect(failed()).toBeInstanceOf(RefusedError);
    expect((failed() as Error).message).toContain('check VISUAL and EDITOR');
  });

  it('refuses a record it cannot read as a user mistake, not a crash', () => {
    const { env, repo, projects } = sandbox();
    const root = repo('shop');
    const key = 'shop-0000';
    mkdirSync(join(projects, key), { recursive: true });
    writeFileSync(join(projects, key, 'project.json'), '[]');
    const failed = (): unknown => {
      try {
        linkProject(root, key, env);
      } catch (err) {
        return err;
      }
    };
    expect(failed()).toBeInstanceOf(RefusedError);
    expect((failed() as Error).message).toContain('not a project record; fix or delete it');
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
    expect(out).toContain(`rein: Nothing written, so ${join(dirs.repo, 'all.md')} was removed.`);
  });

  // Notepad on Windows 11, or `code` without `--wait`: the editor returns and the person is still typing.
  it('keeps a new file until the person says the editor is done, and judges what is there then', () => {
    const { run, out, dirs, fake } = contextSandbox();
    const file = join(dirs.repo, 'all.md');
    let asked = 0;
    run(['edit', 'all', '--repo'], { EDITOR: fake('gui') }, undefined, () => {
      asked++;
      expect(existsSync(file)).toBe(true);
      writeFileSync(file, 'Written after the editor returned.\n');
    });
    expect(asked).toBe(1);
    expect(readFileSync(file, 'utf8')).toBe('Written after the editor returned.\n');
    expect(out.join('\n')).not.toContain('was removed');
  });

  it('removes a new empty file only after it asked, and keeps it when nobody can be asked', () => {
    const { run, dirs, fake } = contextSandbox();
    const file = join(dirs.repo, 'all.md');
    run(['edit', 'all', '--repo'], { EDITOR: fake('ed') }, undefined, null);
    expect(readFileSync(file, 'utf8')).toBe('');
    rmSync(file);
    let there: boolean | undefined;
    run(['edit', 'all', '--repo'], { EDITOR: fake('ed') }, undefined, () => (there = existsSync(file)));
    expect(there).toBe(true);
    expect(existsSync(file)).toBe(false);
  });

  it('asks after every edit on Windows, and elsewhere only before a removal', () => {
    const { run, fake } = contextSandbox();
    let asked = 0;
    const editor = fake('ed', 'echo Rule. >> "$1"');
    run(['edit', 'all', '--repo'], { EDITOR: editor }, undefined, () => asked++);
    run(['edit', 'all', '--repo'], { EDITOR: editor }, undefined, () => asked++);
    expect(asked).toBe(process.platform === 'win32' ? 2 : 0);
  });

  it('does not ask after an editor that failed: nothing is open then', () => {
    const { run, dirs, fake } = contextSandbox();
    let asked = 0;
    expect(() => run(['edit', 'all', '--repo'], { EDITOR: fake('bad', 'exit 3') }, undefined, () => asked++)).toThrow('failed');
    expect(asked).toBe(0);
    expect(existsSync(join(dirs.repo, 'all.md'))).toBe(false);
  });

  it('keeps the folders it did not make, or that something else is in', () => {
    const { root, run, dirs, fake } = contextSandbox();
    mkdirSync(join(root, '.rein'));
    run(['edit', 'all', '--repo'], { EDITOR: fake('ed') });
    expect(readdirSync(join(root, '.rein'))).toEqual([]);

    run(['edit', 'all', '--project'], { EDITOR: fake('other', 'echo x > "$(dirname "$1")/developer.md"') });
    expect(readdirSync(dirs.project)).toEqual(['developer.md']);
  });

  it('never removes a file that was there, even empty', () => {
    const { run, dirs, fake, out } = contextSandbox();
    const file = join(dirs.repo, 'all.md');
    write(file, '');

    run(['edit', 'all', '--repo'], { EDITOR: fake('ed') });
    expect(readFileSync(file, 'utf8')).toBe('');
    expect(out).toEqual([`rein: Editing ${file}`, ONLY_HERE]);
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
    // What was edited by hand is recorded as seen, in every layer (the project too, so a change outside rein is noticed).
    expect(record(old).seenContext).toEqual({ 'repo/all.md': expect.any(String), 'global/all.md': expect.any(String) });

    run(['edit', 'all', '--project'], { EDITOR: fake('ed', 'echo Rule. >> "$1"') });
    expect(record(old)).toMatchObject({ name: 'shop', path: root, remote: 'github.com/acme/shop' });
    expect(Object.keys(record(old).seenContext!).sort()).toEqual(['global/all.md', 'project/all.md', 'repo/all.md']);
    renameSync(root, join(base, 'moved'));
    expect(lookupProject(join(base, 'moved'), env).moved).toEqual({ key: old, path: root });
  });

  it('records it when the editor fails after writing', () => {
    const { root, run, fake, record, key } = contextSandbox();
    expect(() => run(['edit', 'all', '--project'], { EDITOR: fake('ed', 'echo Rule. >> "$1"; exit 1') })).toThrow('failed');
    expect(record(key(root)).path).toBe(root);
  });

  it('says once that a folder outside git is not followed when it moves', async () => {
    const { base, env, open, said, record, key } = sandbox();
    const root = join(base, 'notes');
    mkdirSync(root);
    const out: string[] = [];

    runContext(['edit', 'all', '--project'], PERSONAS, root, { ...env, EDITOR: appendsRule(base), PATH: process.env.PATH }, (line) => out.push(line), true);
    expect(record(key(root))).toMatchObject({ name: 'notes', path: root });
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
    runContext(['edit', 'all', '--project'], PERSONAS, moved, { ...env, EDITOR: appendsRule(base), PATH: process.env.PATH }, (line) => out.push(line), true);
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
    expect(out).toEqual([`rein: Moved ${from} to ${to}.`, ONLY_HERE]);
    expect(loadContext(root, key(root), 'developer', env).files.map((f) => [f.layer, f.path])).toEqual([['repo', to]]);
  });

  it('says the repository shares a promoted file once this machine tracks .rein/', () => {
    const { env, root, out, run, dirs } = contextSandbox();
    setGitignore(root, false, { env });
    write(join(dirs.project, 'all.md'), 'Mine.\n');

    run(['promote', 'all']);
    expect(out).toEqual([`rein: Moved ${join(dirs.project, 'all.md')} to ${join(dirs.repo, 'all.md')}. The repository shares it now: review it before you commit.`]);
    expect(existsSync(join(root, '.rein', '.gitignore'))).toBe(false);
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

  it.skipIf(!FILE_LINKS)('does not write through a link left at the target', () => {
    const { base, run, dirs } = contextSandbox();
    const from = join(dirs.project, 'all.md');
    const to = join(dirs.repo, 'all.md');
    const elsewhere = join(base, 'elsewhere.md');
    write(from, 'Mine.\n');
    mkdirSync(dirs.repo, { recursive: true });
    symlinkSync(elsewhere, to);

    expect(() => run(['promote', 'all'])).toThrow(`${to} is a symbolic link`);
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

  it('--replace takes the place of the repository file, and its text is not new to the user', async () => {
    const { root, run, dirs, out, open, said, projects, key } = contextSandbox();
    const from = join(dirs.project, 'all.md');
    const to = join(dirs.repo, 'all.md');
    write(from, 'Approved.\n');
    write(to, 'Old.\n');

    run(['promote', 'all', '--replace']);
    expect(existsSync(from)).toBe(false);
    expect(readFileSync(to, 'utf8')).toBe('Approved.\n');
    expect(out.slice(-2)).toEqual([`rein: Moved ${from} to ${to}, replacing the file there.`, ONLY_HERE]);
    expect(JSON.parse(readFileSync(join(projects, key(root), 'project.json'), 'utf8')).seenRepo['.rein/personas/en/all.md']).toHaveLength(1);
    // A session that opens now has nothing new to be told about.
    await open(root);
    expect(said).toEqual([]);
  });

  it('--replace keeps the mode of the file it moves', () => {
    const { run, dirs } = contextSandbox();
    const from = join(dirs.project, 'all.md');
    const to = join(dirs.repo, 'all.md');
    write(from, 'Approved.\n');
    write(to, 'Old.\n');
    chmodSync(from, 0o600);
    run(['promote', 'all', '--replace']);
    if (POSIX_MODES) expect(statSync(to).mode & 0o777).toBe(0o600);
  });

  it.skipIf(!FILE_LINKS)('--replace does not write through a link put where the temporary file used to be', () => {
    const { root, run, dirs } = contextSandbox();
    const from = join(dirs.project, 'all.md');
    const to = join(dirs.repo, 'all.md');
    const outside = mkdtempSync(join(tmpdir(), 'rein-outside-'));
    const victim = join(outside, 'victim.txt');
    write(victim, 'untouched');
    write(from, 'Approved.\n');
    write(to, 'Old.\n');
    symlinkSync(victim, `${to}.${process.pid}.tmp`);
    run(['promote', 'all', '--replace']);
    expect(readFileSync(victim, 'utf8')).toBe('untouched');
    expect(readFileSync(to, 'utf8')).toBe('Approved.\n');
    rmSync(outside, { recursive: true, force: true });
    expect(existsSync(root)).toBe(true);
  });

  it('--replace writes into the main checkout, from a worktree too, and keeps the hashes it had', () => {
    const { root, run, dirs, base, projects, key } = contextSandbox();
    write(join(root, 'f'), 'x');
    git(root, 'add', 'f');
    git(root, 'commit', '--quiet', '-m', 'init');
    const tree = join(base, 'tree');
    git(root, 'worktree', 'add', '--quiet', tree);
    write(join(dirs.project, 'all.md'), 'New.\n');
    write(join(projects, key(root), 'project.json'), JSON.stringify({ path: root, seenRepo: { '.rein/personas/en/all.md': ['old'] } }));

    run(['promote', 'all', '--replace'], {}, tree);
    expect(readFileSync(join(dirs.repo, 'all.md'), 'utf8')).toBe('New.\n');
    expect(existsSync(join(tree, '.rein'))).toBe(false);
    const seen = JSON.parse(readFileSync(join(projects, key(root), 'project.json'), 'utf8')).seenRepo['.rein/personas/en/all.md'];
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe('old');
  });

  it('--replace works with no file in the repository, and refuses a .rein that is a link', () => {
    const { base, root, run, dirs } = contextSandbox();
    write(join(dirs.project, 'all.md'), 'Mine.\n');
    run(['promote', 'all', '--replace']);
    expect(readFileSync(join(dirs.repo, 'all.md'), 'utf8')).toBe('Mine.\n');

    write(join(dirs.project, 'developer.md'), 'Dev.\n');
    const elsewhere = join(base, 'elsewhere');
    mkdirSync(elsewhere);
    rmSync(dirs.repo, { recursive: true });
    symlinkSync(elsewhere, dirs.repo, 'junction');
    expect(() => run(['promote', 'developer', '--replace'])).toThrow(RefusedError);
    expect(readdirSync(elsewhere)).toEqual([]);
    expect(existsSync(join(dirs.project, 'developer.md'))).toBe(true);
    expect(root).toBeTruthy();
  });
});

describe('rein context through links in the user\'s layers', () => {
  it.skipIf(!FILE_LINKS).each(['global', 'project'] as const)('refuses to edit the %s file through a link at personas, en or the file, writing and opening nothing', (layer) => {
    for (const via of ['personas', 'en', 'file'] as const) {
      const { base, run, fake, edited, dirs } = contextSandbox();
      const elsewhere = join(base, 'elsewhere');
      mkdirSync(join(elsewhere, 'personas', 'en'), { recursive: true });
      write(join(elsewhere, 'target.md'), 'TARGET\n');
      const en = dirs[layer];
      if (via === 'personas') {
        mkdirSync(join(en, '..', '..'), { recursive: true });
        symlinkSync(join(elsewhere, 'personas'), join(en, '..'), 'junction');
      } else if (via === 'en') {
        mkdirSync(join(en, '..'), { recursive: true });
        symlinkSync(join(elsewhere, 'personas', 'en'), en, 'junction');
      } else {
        mkdirSync(en, { recursive: true });
        symlinkSync(join(elsewhere, 'target.md'), join(en, 'developer.md'));
      }
      expect(() => run(['edit', 'developer', `--${layer}`], { EDITOR: fake('ed', 'echo Rule. >> "$1"') })).toThrow(/is a symbolic link, and rein does not write through one/);
      expect(readdirSync(join(elsewhere, 'personas', 'en'))).toEqual([]);
      expect(readFileSync(join(elsewhere, 'target.md'), 'utf8')).toBe('TARGET\n');
      expect(edited()).toEqual([]);
    }
  });

  it('lets through a layer whose root is a link of the user\'s own, such as a dotfiles folder', () => {
    const { base, run, fake, dirs } = contextSandbox();
    const dotfiles = join(base, 'dotfiles');
    mkdirSync(dotfiles);
    const root = join(dirs.global, '..', '..');
    mkdirSync(join(root, '..'), { recursive: true });
    symlinkSync(dotfiles, root, 'junction');
    run(['edit', 'developer', '--global'], { EDITOR: fake('ed', 'echo Rule. >> "$1"') });
    expect(readFileSync(join(dotfiles, 'personas', 'en', 'developer.md'), 'utf8')).toBe('Rule.\n');
  });
});

describe('rein context through links in .rein', () => {
  /** The repository's `.rein` set up so that `via` (`.rein`, `personas` or `en`) is a link to a folder elsewhere. */
  const linked = (via: 'en' | 'personas' | 'rein') => {
    const box = contextSandbox();
    const elsewhere = join(box.base, 'elsewhere');
    mkdirSync(join(elsewhere, 'personas', 'en'), { recursive: true });
    const rein = join(box.root, '.rein');
    if (via === 'rein') symlinkSync(elsewhere, rein, 'junction');
    else if (via === 'personas') {
      mkdirSync(rein, { recursive: true });
      symlinkSync(join(elsewhere, 'personas'), join(rein, 'personas'), 'junction');
    } else {
      mkdirSync(join(rein, 'personas'), { recursive: true });
      symlinkSync(join(elsewhere, 'personas', 'en'), box.dirs.repo, 'junction');
    }
    return { ...box, elsewhere };
  };

  it.each(['en', 'personas', 'rein'] as const)('refuses to edit the repository\'s file through a link at %s, writing and opening nothing', (via) => {
    const { run, fake, edited, elsewhere } = linked(via);
    expect(() => run(['edit', 'developer', '--repo'], { EDITOR: fake('ed', 'echo Rule. >> "$1"') })).toThrow(/is a symbolic link, and rein does not write through one/);
    expect(readdirSync(join(elsewhere, 'personas', 'en'))).toEqual([]);
    expect(edited()).toEqual([]);
  });

  it.each(['en', 'personas', 'rein'] as const)('refuses to promote through a link at %s, and keeps the private file', (via) => {
    const { run, dirs, elsewhere } = linked(via);
    write(join(dirs.project, 'all.md'), 'Mine.\n');
    expect(() => run(['promote', 'all'])).toThrow(RefusedError);
    expect(() => run(['promote', 'all'])).toThrow(/is a symbolic link, and rein does not write through one\. Nothing changed\./);
    expect(readdirSync(join(elsewhere, 'personas', 'en'))).toEqual([]);
    expect(readFileSync(join(dirs.project, 'all.md'), 'utf8')).toBe('Mine.\n');
  });

  it.skipIf(!FILE_LINKS)('does not announce a repository file that is a link', async () => {
    const { base, repo, open, said } = sandbox();
    const root = repo('shop');
    write(join(base, 'secret.md'), 'PRIVATE KEY');
    mkdirSync(join(root, '.rein', 'personas', 'en'), { recursive: true });
    symlinkSync(join(base, 'secret.md'), join(root, '.rein', 'personas', 'en', 'all.md'));
    await open(root);
    expect(said).toEqual([]);
  });
});

describe('new repository context', () => {
  /** The one line of what to review, with each file and its length. */
  const notice = (...files: [file: string, lines: string][]) =>
    `rein: new or changed, so review them: ${files.map(([file, lines]) => `${file} (${lines})`).join(', ')}. See: rein context status`;

  it('is announced when new or changed, once, and its hash recorded', async () => {
    const { repo, open, said, record, key } = sandbox();
    const root = repo('shop');
    const all = join(root, '.rein', 'personas', 'en', 'all.md');
    write(all, 'one\ntwo\n');
    write(join(root, '.rein', 'personas', 'en', 'developer.md'), 'three');
    // Neither is a persona, so no session loads them and none is announced.
    write(join(root, '.rein', 'personas', 'en', 'README.md'), 'about this folder');
    write(join(root, '.rein', 'personas', 'en', 'notes.md'), 'not a persona');

    await open(root);
    expect(said).toEqual([notice(['.rein/personas/en/all.md', '2 lines'], ['.rein/personas/en/developer.md', '1 line'])]);
    const seen = record(key(root)).seenRepo;
    const hash = (text: string) => createHash('sha256').update(text).digest('hex');
    expect(seen).toEqual({
      '.rein/personas/en/all.md': [hash('one\ntwo')],
      '.rein/personas/en/developer.md': [hash('three')],
    });

    said.length = 0;
    await open(root);
    expect(said).toEqual([]);

    write(all, 'one\nchanged\n');
    await open(root);
    expect(said).toEqual([notice(['.rein/personas/en/all.md', '2 lines'])]);
    expect(record(key(root)).seenRepo).toEqual({
      '.rein/personas/en/all.md': [hash('one\ntwo'), hash('one\nchanged')],
      '.rein/personas/en/developer.md': [hash('three')],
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
    write(join(root, '.rein', 'personas', 'en', 'all.md'), 'main rule');
    write(join(worktree, '.rein', 'personas', 'en', 'all.md'), 'branch rule');

    for (const checkout of [root, worktree, root, worktree]) await open(checkout);
    expect(said).toEqual([notice(['.rein/personas/en/all.md', '1 line']), notice(['.rein/personas/en/all.md', '1 line'])]);
  });

  it('is not repeated for what rein 0.22 recorded as a single hash', async () => {
    const { repo, open, said, projects, key } = sandbox();
    const root = repo('shop');
    await open(root);
    write(join(root, '.rein', 'personas', 'en', 'all.md'), 'rule');
    const seenRepo = { '.rein/personas/en/all.md': createHash('sha256').update('rule').digest('hex') };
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
    write(join(worktree, '.rein', 'personas', 'en', 'all.md'), 'branch rule');
    await open(root);
    expect(said).toEqual([]);
    await open(worktree);
    expect(said).toEqual([notice(['.rein/personas/en/all.md', '1 line'])]);
  });

  it('is announced without recording while the move question is open', async () => {
    const { base, repo, open, said, keys } = sandbox();
    const was = repo('shop');
    await open(was);
    const now = join(base, 'moved');
    renameSync(was, now);
    write(join(now, '.rein', 'personas', 'en', 'all.md'), 'rule');
    const before = keys();

    await open(now);
    expect(said).toContain(notice(['.rein/personas/en/all.md', '1 line']));
    expect(keys()).toEqual(before);
  });

  it('goes to the old key when the answer is that the project moved', async () => {
    const { base, repo, open, record, said, key } = sandbox();
    const was = repo('shop');
    write(join(was, '.rein', 'personas', 'en', 'all.md'), 'rule');
    await open(was);
    const old = key(was);
    const now = join(base, 'moved');
    renameSync(was, now);
    said.length = 0;

    await open(now, true);
    expect(said).toEqual([]);
    expect(Object.keys(record(old).seenRepo)).toEqual(['.rein/personas/en/all.md']);
  });
});

describe('rein context status', () => {
  function shop() {
    const box = sandbox();
    const root = box.repo('shop');
    const key = projectKey(root);
    const config = join(box.env.XDG_CONFIG_HOME, 'rein');
    const dirs = { global: join(config, 'personas', 'en'), project: join(config, 'projects', key, 'personas', 'en'), repo: join(root, '.rein', 'personas', 'en') };
    const status = (...argv: string[]) => {
      const out: string[] = [];
      runContext(argv, PERSONAS, root, box.env, (line) => out.push(line), true);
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
    runContext([], PERSONAS, now, env, (line) => out.push(line), true);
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

    await openSessionProject(now, new Map(), 'en', { env: { ...env, REIN_CLAUDE_BIN: process.execPath }, tty: false, answer });
    await openSessionProject(now, new Map(), 'en', { env: { ...env, REIN_CLAUDE_BIN: process.execPath, REIN_TEAM_RUN: 'shop-team-01' }, tty: true, answer });
    expect(answer).not.toHaveBeenCalled();
    await openSessionProject(now, new Map(), 'en', { env: { ...env, REIN_CLAUDE_BIN: process.execPath }, tty: true, answer });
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

    await openSessionProject(now, new Map(), 'pt-BR', { env: { ...env, REIN_CLAUDE_BIN: process.execPath }, tty: false, answer });
    expect(said.mock.calls.flat().join('\n')).toContain(`rein: este parece ser o projeto que ficava em ${was}; para manter o contexto dele, rode: rein context link `);
    await openSessionProject(now, new Map(), 'pt-BR', { env: { ...env, REIN_CLAUDE_BIN: process.execPath }, tty: true, answer });
    expect(answer).toHaveBeenCalledExactlyOnceWith(`Este é o projeto que ficava em ${was}?`);
  });

  it('reads the private context of the key recorded for its folder', async () => {
    const { base, env, projects, repo, open, key } = sandbox();
    const personas = join(base, 'personas');
    mkdirSync(join(personas, 'en'), { recursive: true });
    writeFileSync(join(personas, 'en', 'developer.md'), personaText('developer', 'The developer.'));
    const was = repo('shop');
    await open(was);
    mkdirSync(join(projects, key(was), 'personas', 'en'), { recursive: true });
    writeFileSync(join(projects, key(was), 'personas', 'en', 'all.md'), 'PRIVATE RULE');
    const now = join(base, 'moved');
    renameSync(was, now);
    await open(now, true);

    const options = { persona: 'developer', lang: 'en', permission: 'yolo', session: 'new', name: 'x', passthrough: [] } as const;
    const args = prepare(loadPersonas(personas, '/nonexistent'), { ...options, passthrough: [] }, { cwd: now, env });
    expect(systemPrompt(args)).toMatch(/^The developer\.\n\n## Plain words\n.*\n\nPasswords and keys [^\n]*\n\n## Project context\n.*\n.*\n\nPRIVATE RULE\n\nReply to the user in the language they write in,[^\n]*$/);
  });
});

const NO_RUNS: Pick<StorageOptions, 'activeRuns'> = { activeRuns: () => [] };
const NO_RUNS_TEXTS: Pick<StorageOptions, 'activeRuns' | 'texts'> = { ...NO_RUNS, texts: textsFor('pt-BR').storage };

/** What a command says, as the lines of a pipe: a line as it is, a message in its parts. */
const linesOf = (messages: readonly Message[]): string[] => messagesText(messages).split('\n');
const asLines = (said: string | Message): string[] => (typeof said === 'string' ? said.split('\n') : linesOf([said]));

/** A repository with files in both places of a project's context and ADRs. */
function storeSandbox() {
  const box = sandbox();
  const root = box.repo('shop');
  const key = box.key(root);
  const keyDir = projectKeyDir(key, box.env);
  const repoDir = join(root, '.rein');
  const opts = (more: Partial<StorageOptions> = {}): StorageOptions => ({ ...NO_RUNS, env: box.env, ...more });
  const set = (mode: 'repo' | 'external', more: Partial<StorageOptions> = {}) => linesOf(setStorage(root, mode, opts(more)));
  const seed = () => {
    write(join(keyDir, 'personas', 'en', 'all.md'), 'All.\n');
    write(join(keyDir, 'personas', 'en', 'developer.md'), 'Dev.\n');
    write(join(keyDir, 'adr', '0001-first.md'), 'ADR one.\n');
    write(join(keyDir, 'adr', 'sub', '0002-nested.md'), 'ADR two.\n');
  };
  const mode = () => projectStorage(root, box.env).mode;
  return { ...box, root, key, keyDir, repoDir, opts, set, seed, mode };
}

describe('rein project store, where rein installed the memory', () => {
  it('says to install again when git starts or stops seeing .rein/, and only then', () => {
    const { root, env, repoDir } = storeSandbox();
    const out: string[] = [];
    const run = (...argv: string[]) => runProject(['store', ...argv], NO_RUNS, root, env, (said) => out.push(...asLines(said)));
    const said = () => out.splice(0).filter((line) => line.includes('rein memory install'));
    run('repo', '--no-gitignore');
    expect(said()).toEqual([]);
    run('--gitignore');
    expect(said()).toEqual([]);
    installMemory(root, { env });
    expect(existsSync(join(repoDir, '.gitignore'))).toBe(true);
    run('--gitignore');
    expect(said()).toEqual([]);
    run('--no-gitignore');
    expect(said()).toEqual(['    rein memory install']);
    run('external');
    expect(said()).toEqual([]);
  });
});

describe('rein project store --board', () => {
  const config = (repoDir: string) => JSON.parse(readFileSync(join(repoDir, 'config.json'), 'utf8')) as object;
  const project = (root: string, env: NodeJS.ProcessEnv, more: Partial<StorageOptions> = {}) => {
    const out: string[] = [];
    const run = (...argv: string[]) => runProject(['store', ...argv], { ...NO_RUNS, ...more }, root, env, (said) => out.push(...asLines(said)));
    return { out, run };
  };

  it('records which board the teams get, beside the other keys, and shows it', () => {
    const { root, env, repoDir } = storeSandbox();
    const { out, run } = project(root, env);
    run('external');
    run('--board', 'project');
    expect(config(repoDir)).toEqual({ storage: 'external', board: 'project' });
    expect(out).toContain('Board: one per project.');
    expect(out.at(-1)).toBe('    rein project store --board run');
    run();
    expect(out.join('\n')).toMatch(/board +one per project/);
    run('repo', '--board', 'run');
    expect(config(repoDir)).toEqual({ storage: 'repo', board: 'run' });
  });

  it("refuses another word, and while another team runs: the caller's own apart", () => {
    const { root, env, repoDir } = storeSandbox();
    const running = { activeRuns: () => ['shop-team-01'] };
    expect(() => project(root, env).run('--board', 'team')).toThrow(LocalizedError);
    expect(() => project(root, env).run('--board')).toThrow(LocalizedError);
    expect(() => project(root, env, running).run('--board', 'project')).toThrow('shop-team-01 is running');
    expect(existsSync(join(repoDir, 'config.json'))).toBe(false);
    project(root, { ...env, REIN_TEAM_RUN: 'shop-team-01' }, running).run('--board', 'project');
    expect(config(repoDir)).toEqual({ board: 'project' });
  });

  it('takes a value it does not know as one board per team, and says so', () => {
    const { root, env, repoDir } = storeSandbox();
    write(join(repoDir, 'config.json'), '{"board":"shared"}');
    const { out, run } = project(root, env);
    run();
    expect(out.join('\n')).toContain('"board" must be "run" or "project"');
    expect(out.join('\n')).toMatch(/board +one per team/);
  });
});

describe('rein project store: specs, board archives and the project board', () => {
  const files = ['specs/SP-01-a.md', 'boards/shop-team-01.md', 'board/board.md'];
  const seed = (dir: string) => files.forEach((file) => write(join(dir, file), `${file}\n`));
  const there = (dir: string) => files.filter((file) => existsSync(join(dir, file)));
  const status = (root: string) => execFileSync('git', ['-C', root, 'status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' });

  it('moves them both ways, ignored by git before anything gets into .rein/', () => {
    const { root, keyDir, repoDir, set } = storeSandbox();
    set('external');
    seed(keyDir);
    const lines = set('repo');
    expect(there(repoDir)).toEqual(files);
    expect(there(keyDir)).toEqual([]);
    expect(lines[0]).toBe('3 files moved: kept in the repository (.rein/) now.');
    // Even with `.rein/` tracked, each folder keeps itself out.
    rmSync(join(repoDir, '.gitignore'));
    expect(status(root)).not.toMatch(/specs|boards?\//);
    set('external');
    expect(there(keyDir)).toEqual(files);
    expect(there(repoDir)).toEqual([]);
    expect(existsSync(join(repoDir, 'specs', '.gitignore'))).toBe(true);
  });

  it('removes the folders a move leaves empty, up to the folder it moved and never that one or one above', () => {
    const { keyDir, repoDir, set } = storeSandbox();
    set('external');
    write(join(keyDir, 'specs', 'old', 'deep', 'SP-02.md'), 'Old.\n');
    write(join(keyDir, 'adr', 'sub', '0002.md'), 'Nested.\n');
    set('repo');
    set('external');
    // Emptied: what was between each file and the folder of its kind.
    expect(existsSync(join(repoDir, 'specs', 'old'))).toBe(false);
    expect(existsSync(join(repoDir, 'adr', 'sub'))).toBe(false);
    expect(readdirSync(join(repoDir, 'adr'))).toEqual([]);
    expect(existsSync(join(repoDir, 'specs'))).toBe(true);
    expect(existsSync(repoDir)).toBe(true);
  });

  // ADR 0023, section 1d: the notes go with the other files; each place may have an index of its own.
  it('moves the team notes, writing the index again from what is in each place', () => {
    const { keyDir, repoDir, set } = storeSandbox();
    const note = (dir: string, name: string) => {
      write(join(dir, 'memory', `${name}.md`), `---\nname: ${name}\ndescription: about ${name}\n---\ntext\n`);
      write(join(dir, 'memory', 'MEMORY.md'), `- [${name}](${name}.md) — about ${name}\n`);
    };
    const index = (dir: string) => readFileSync(join(dir, 'memory', 'MEMORY.md'), 'utf8');
    set('external');
    note(keyDir, 'private');
    // Left here by a team that ran while the files moved.
    write(join(repoDir, 'memory', '.gitignore'), '*\n');
    note(repoDir, 'left');
    set('repo');
    expect(index(repoDir)).toBe('# Team notes\n\n- [left](left.md) — about left (source: written before reviews; no check)\n- [private](private.md) — about private (source: written before reviews; no check)\n');
    expect(existsSync(join(keyDir, 'memory', 'private.md'))).toBe(false);
    expect(existsSync(join(keyDir, 'memory', 'MEMORY.md'))).toBe(false);
    set('external');
    expect(index(keyDir)).toContain('- [private](private.md)');
    expect(existsSync(join(repoDir, 'memory', 'MEMORY.md'))).toBe(false);
  });

  it('takes out of the repository no note that git tracks', () => {
    const { root, keyDir, repoDir, set } = storeSandbox();
    write(join(repoDir, 'memory', '.gitignore'), '*\n');
    write(join(repoDir, 'memory', 'theirs.md'), 'theirs');
    execFileSync('git', ['-C', root, 'add', '-f', '.rein/memory/theirs.md']);
    set('external');
    expect(existsSync(join(repoDir, 'memory', 'theirs.md'))).toBe(true);
    expect(existsSync(join(keyDir, 'memory', 'theirs.md'))).toBe(false);
    expect(existsSync(join(repoDir, 'memory', 'MEMORY.md'))).toBe(false);
  });

  // ADR 0011, section 2: the research reports follow the rules of the specs.
  it('moves the research reports both ways, and leaves a committed one in the repository', () => {
    const { root, keyDir, repoDir, set, env } = storeSandbox();
    set('external');
    expect(projectPaths(root, env).research).toBe(join(keyDir, 'research'));
    write(join(keyDir, 'research', '2026-01-02-mine.md'), 'mine');
    set('repo');
    expect(projectPaths(root, env).research).toBe(join(repoDir, 'research'));
    expect(readFileSync(join(repoDir, 'research', '2026-01-02-mine.md'), 'utf8')).toBe('mine');
    expect(execFileSync('git', ['-C', root, 'status', '--porcelain', '--untracked-files=all', '.rein/research'], { encoding: 'utf8' })).toBe('');
    write(join(repoDir, 'research', '2026-01-01-theirs.md'), 'theirs');
    execFileSync('git', ['-C', root, 'add', '-f', '.rein/research/2026-01-01-theirs.md']);
    set('external');
    expect(readdirSync(join(keyDir, 'research'))).toEqual(['2026-01-02-mine.md']);
    expect(readdirSync(join(repoDir, 'research')).sort()).toEqual(['.gitignore', '2026-01-01-theirs.md']);
  });

  it('keeps the research outside a folder that lets git see it, and says where it is and how much there is', () => {
    const { root, keyDir, repoDir, env } = storeSandbox();
    write(join(repoDir, 'research', '.gitignore'), '*\n');
    write(join(repoDir, 'research', '2026-01-02-mine.md'), 'mine');
    const research = () => linesOf(storageStatus(root, env)).join('\n');
    expect(research()).toMatch(new RegExp(`research +1 in ${RegExp.escape(join('.rein', 'research'))}`));
    write(join(repoDir, 'research', '.gitignore'), '!*\n');
    expect(projectPaths(root, env, () => {}).research).toBe(join(keyDir, 'research'));
    expect(research()).toContain('rein: .rein/research/.gitignore does not ignore everything there');
  });

  it('takes nothing out of a notes folder that is a submodule', () => {
    const { root, keyDir, repoDir, set } = storeSandbox();
    const other = tmpDir('rein-notes-sub-');
    git(other, 'init', '--quiet');
    write(join(other, 'theirs.md'), 'theirs');
    git(other, 'add', '.');
    git(other, 'commit', '--quiet', '-m', 'one');
    git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', other, '.rein/memory');
    set('external');
    expect(existsSync(join(repoDir, 'memory', 'theirs.md'))).toBe(true);
    expect(existsSync(join(repoDir, 'memory', '.git'))).toBe(true);
    expect(existsSync(join(keyDir, 'memory'))).toBe(false);
  });

  it('leaves what is in a folder the repository lets through: it is not rein\'s', () => {
    const { keyDir, repoDir, set } = storeSandbox();
    write(join(repoDir, 'specs', '.gitignore'), '*.tmp\n');
    write(join(repoDir, 'specs', 'theirs.md'), 'theirs');
    write(join(keyDir, 'specs', 'SP-01-a.md'), 'mine');
    set('external');
    expect(readFileSync(join(repoDir, 'specs', 'theirs.md'), 'utf8')).toBe('theirs');
    expect(existsSync(join(keyDir, 'specs', 'theirs.md'))).toBe(false);
    set('repo');
    expect(existsSync(join(keyDir, 'specs', 'SP-01-a.md'))).toBe(true);
  });

  it('on Windows leaves a spec and a note the repository committed, whatever capitals git has it under', () => {
    const real = process.platform;
    const { root, keyDir, repoDir, set } = storeSandbox();
    write(join(repoDir, 'specs', 'theirs.md'), 'theirs');
    write(join(repoDir, 'memory', 'theirs.md'), 'theirs');
    // And the other way round: capitals on the disk, small letters in git.
    write(join(repoDir, 'specs', 'Upper.md'), 'theirs');
    // As after a folder and a file were renamed in capitals alone: git keeps the old ones.
    const blob = execFileSync('git', ['hash-object', '-w', join(repoDir, 'specs', 'theirs.md')], { cwd: root, encoding: 'utf8' }).trim();
    execFileSync('git', ['update-index', '--add', '--cacheinfo', `100644,${blob},.rein/Specs/Theirs.md`], { cwd: root });
    execFileSync('git', ['update-index', '--add', '--cacheinfo', `100644,${blob},.rein/memory/Theirs.md`], { cwd: root });
    execFileSync('git', ['update-index', '--add', '--cacheinfo', `100644,${blob},.rein/specs/upper.md`], { cwd: root });
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      set('external');
    } finally {
      Object.defineProperty(process, 'platform', { value: real, configurable: true });
    }
    expect(readFileSync(join(repoDir, 'specs', 'theirs.md'), 'utf8')).toBe('theirs');
    expect(existsSync(join(keyDir, 'specs', 'theirs.md'))).toBe(false);
    expect(readFileSync(join(repoDir, 'specs', 'Upper.md'), 'utf8')).toBe('theirs');
    expect(readFileSync(join(repoDir, 'memory', 'theirs.md'), 'utf8')).toBe('theirs');
    expect(existsSync(join(keyDir, 'memory', 'theirs.md'))).toBe(false);
  });

  it('leaves the specs and the project board while the caller\'s own team runs, and says so', () => {
    const { root, keyDir, repoDir, env, set } = storeSandbox();
    set('external');
    seed(keyDir);
    const lines = linesOf(setStorage(root, 'repo', { activeRuns: () => ['shop-team-02'], env: { ...env, REIN_TEAM_RUN: 'shop-team-02' } }));
    expect(there(repoDir)).toEqual(['boards/shop-team-01.md']);
    expect(there(keyDir)).toEqual(['specs/SP-01-a.md', 'board/board.md']);
    expect(lines).toContain('rein: Left in place while this team runs: specs, board.');
    expect(lines).toContain('    rein project store repo');
  });

  it('refuses a spec that is in both places, and a linked folder, changing nothing', () => {
    const { base, keyDir, repoDir, set } = storeSandbox();
    set('external');
    seed(keyDir);
    write(join(repoDir, 'specs', 'SP-01-a.md'), 'other');
    expect(() => set('repo')).toThrow('A file exists in both places');
    expect(there(keyDir)).toEqual(files);

    rmSync(join(repoDir, 'specs'), { recursive: true });
    mkdirSync(join(base, 'elsewhere'));
    symlinkSync(join(base, 'elsewhere'), join(repoDir, 'boards'), 'junction');
    expect(() => set('repo')).toThrow('is a symbolic link');
    expect(there(keyDir)).toEqual(files);
  });
});

describe('a session opening in a project', () => {
  const status = (root: string) => execFileSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' });

  it('writes .rein/.gitignore in repo mode, so git sees nothing of what the session writes', async () => {
    const { repo, open } = sandbox();
    const root = repo('shop');
    await open(root);
    expect(readFileSync(join(root, '.rein', '.gitignore'), 'utf8').startsWith('# Written by rein\n')).toBe(true);
    write(join(root, '.rein', 'adr', '0001-first.md'), 'ADR.\n');
    expect(status(root)).toBe('');
  });

  it('writes nothing outside git, in external mode, or once this machine tracks .rein/', async () => {
    const { base, env, repo, open } = sandbox();
    const plain = join(base, 'plain');
    mkdirSync(plain);
    await open(plain);
    expect(existsSync(join(plain, '.rein'))).toBe(false);

    const external = repo('external');
    write(join(external, '.rein', 'config.json'), '{"storage":"external"}');
    await open(external);
    expect(existsSync(join(external, '.rein', '.gitignore'))).toBe(false);

    const tracked = repo('tracked');
    setGitignore(tracked, false, { env });
    await open(tracked);
    expect(existsSync(join(tracked, '.rein'))).toBe(false);
  });
});

describe('isProject', () => {
  it('is true in a git repository (a linked worktree too) and under a folder with .rein/, false elsewhere', () => {
    const { base, repo, root } = (() => {
      const box = sandbox();
      return { ...box, root: box.repo('shop') };
    })();
    expect(isProject(root)).toBe(true);
    write(join(root, 'f'), 'x');
    git(root, 'add', 'f');
    git(root, 'commit', '--quiet', '-m', 'init');
    git(root, 'worktree', 'add', '--quiet', join(base, 'tree'));
    expect(isProject(join(base, 'tree'))).toBe(true);
    mkdirSync(join(root, 'src'));
    expect(isProject(join(root, 'src'))).toBe(true);

    const plain = join(base, 'plain');
    mkdirSync(join(plain, 'sub'), { recursive: true });
    expect(isProject(plain)).toBe(false);
    mkdirSync(join(plain, '.rein'));
    expect(isProject(join(plain, 'sub'))).toBe(true);
    expect(repo).toBeTypeOf('function');
  });
});

describe('storageState', () => {
  it('reports the mode in use, what the file asks for and what git says, writing nothing', () => {
    const { root, env, repoDir, keys } = storeSandbox();
    // No file yet: what is reported is the `.gitignore` rein writes before its first file there.
    expect(storageState(root, env)).toMatchObject({ root, mode: 'repo', filesIn: 'repo', ignore: 'ignored', ignoreFile: 'rein', notes: [] });
    expect(existsSync(repoDir)).toBe(false);
    write(join(repoDir, 'config.json'), '{"storage":"external"}');
    write(join(repoDir, '.gitignore'), '*\n');
    expect(storageState(root, env)).toMatchObject({ mode: 'external', filesIn: 'external', ignore: 'ignored', ignoreFile: 'edited' });
    expect(keys()).toEqual([]);
  });

  it('works outside a project, as external', () => {
    const { base, env } = sandbox();
    const plain = join(base, 'plain');
    mkdirSync(plain);
    expect(storageState(plain, env)).toMatchObject({ mode: 'external', ignore: 'tracked', ignoreFile: 'none' });
  });
});

describe('setStorage', () => {
  it('moves context and ADRs into the repository, writes the choice, and deletes the old files last', () => {
    const { root, env, keyDir, repoDir, set, seed, mode, keys } = storeSandbox();
    seed();
    const lines = set('repo');
    expect(readFileSync(join(repoDir, 'personas', 'en', 'all.md'), 'utf8')).toBe('All.\n');
    expect(readFileSync(join(repoDir, 'personas', 'en', 'developer.md'), 'utf8')).toBe('Dev.\n');
    expect(readFileSync(join(repoDir, 'adr', 'sub', '0002-nested.md'), 'utf8')).toBe('ADR two.\n');
    expect(JSON.parse(readFileSync(join(repoDir, 'config.json'), 'utf8'))).toEqual({ storage: 'repo' });
    expect(readFileSync(join(repoDir, '.gitignore'), 'utf8').startsWith('# Written by rein\n')).toBe(true);
    expect(execFileSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('');
    expect(keys()).toEqual([basename(keyDir)]);
    expect(readdirSync(join(keyDir, 'personas', 'en'))).toEqual([]);
    expect(existsSync(join(keyDir, 'adr', 'sub'))).toBe(false);
    expect(mode()).toBe('repo');
    expect(projectStorage(root, env).notes).toEqual([]);
    expect(lines[0]).toBe('4 files moved: kept in the repository (.rein/) now.');
    expect(lines).toContain(`    ${join('personas', 'en', 'all.md')}`);
    expect(lines).toContain(`  From ${keyDir} to .rein/.`);
    expect(lines.some((l) => l.includes('git sees them'))).toBe(false);
  });

  it('asks for no commit of a removal of files git never had, as after the undo it offers', () => {
    const { set, seed } = storeSandbox();
    seed();
    set('external');
    expect(set('repo', { gitignore: false })).toContain('    rein project store external --gitignore');
    const undone = set('external', { gitignore: true });
    expect(undone).not.toContain(`  ${textsFor('en').storage.commitRemoval}`);
    expect(undone).not.toContain('    git commit');
  });

  it('lists apart, and says so, the files that moved into a .rein/ git sees and that git does not', () => {
    const { keyDir, set, seed } = storeSandbox();
    const EN = textsFor('en').storage;
    seed();
    set('external');
    write(join(keyDir, 'specs', 'SP-01-a.md'), 'A.\n');
    write(join(keyDir, 'research', '2026-01-01-b.md'), 'B.\n');
    const lines = set('repo', { gitignore: false, share: [join(keyDir, 'personas', 'en', 'all.md')] });
    const apart = lines.indexOf(EN.movedOutOfGit);
    expect(apart).toBeGreaterThan(lines.indexOf(`  ${EN.gitSeesThem}`));
    expect(lines.slice(apart, apart + 5)).toEqual([EN.movedOutOfGit, '', `    ${join('specs', 'SP-01-a.md')}`, `    ${join('research', '2026-01-01-b.md')}`, '']);
    // And not among those the next commit takes.
    expect(lines.slice(0, apart).join('\n')).not.toMatch(/SP-01|2026-01-01/);
  });

  it('says how to hide again, not how to undo, where only the flag can be taken back', () => {
    const { set, seed } = storeSandbox();
    const EN = textsFor('en').storage;
    seed();
    const lines = set('repo', { gitignore: false });
    expect(lines).toContain(`  ${EN.hideAgain}`);
    expect(lines).not.toContain(`  ${EN.undoBeforeCommit}`);
  });

  const persona = (name: string) => `---\nname: ${name}\ndescription: ${name}\n---\nThe ${name} persona.\n`;

  it('moves the personas of the project with the context, in every language, and back', () => {
    const { keyDir, repoDir, set, seed } = storeSandbox();
    seed();
    const own = [join('personas', 'en', 'maintainer.md'), join('personas', 'pt-BR', 'qa.md')];
    own.forEach((file) => write(join(keyDir, file), persona('x')));
    const lines = set('repo');
    for (const file of own) {
      expect([existsSync(join(repoDir, file)), existsSync(join(keyDir, file))]).toEqual([true, false]);
      expect(lines).toContain(`    ${file}`);
    }
    set('external');
    for (const file of own) expect([existsSync(join(repoDir, file)), existsSync(join(keyDir, file))]).toEqual([false, true]);
  });

  it('offers a persona that stayed outside to a repository that already has the files, and moves it on a yes alone', () => {
    const { root, keyDir, repoDir, set, env } = storeSandbox();
    // As after a switch by a rein that moved only the context.
    set('repo', { gitignore: false });
    const from = join(keyDir, 'personas', 'en', 'maintainer.md');
    write(from, persona('maintainer'));
    expect(planStorage(root, 'repo', { ...NO_RUNS, env }).exposed.map((move) => move.from)).toContain(from);
    expect(set('repo')).toContain(`    ${from}`);
    expect(existsSync(from)).toBe(true);
    set('repo', { share: [from] });
    expect([existsSync(join(repoDir, 'personas', 'en', 'maintainer.md')), existsSync(from)]).toEqual([true, false]);
  });

  it('takes no persona that git tracks out of the repository', () => {
    const { root, keyDir, repoDir, set } = storeSandbox();
    set('repo', { gitignore: false });
    write(join(repoDir, 'personas', 'en', 'theirs.md'), persona('theirs'));
    write(join(repoDir, 'personas', 'en', 'mine.md'), persona('mine'));
    git(root, 'add', '.rein/personas/en/theirs.md');
    git(root, 'commit', '--quiet', '-m', 'share');
    set('external');
    expect(existsSync(join(repoDir, 'personas', 'en', 'theirs.md'))).toBe(true);
    expect(existsSync(join(keyDir, 'personas', 'en', 'theirs.md'))).toBe(false);
    expect(existsSync(join(keyDir, 'personas', 'en', 'mine.md'))).toBe(true);
  });

  it('moves them back, keeping the other keys of config.json, and says to commit the removal', () => {
    const { root, keyDir, repoDir, set, seed, mode } = storeSandbox();
    seed();
    set('repo', { gitignore: false });
    write(join(repoDir, 'config.json'), JSON.stringify({ storage: 'repo', other: 1 }));
    git(root, 'add', '.rein/adr');
    git(root, 'commit', '--quiet', '-m', 'share');
    const lines = set('external');
    expect(readFileSync(join(keyDir, 'personas', 'en', 'all.md'), 'utf8')).toBe('All.\n');
    expect(readFileSync(join(keyDir, 'adr', 'sub', '0002-nested.md'), 'utf8')).toBe('ADR two.\n');
    expect(existsSync(join(repoDir, 'personas', 'en', 'all.md'))).toBe(false);
    expect(JSON.parse(readFileSync(join(repoDir, 'config.json'), 'utf8'))).toEqual({ storage: 'external', other: 1 });
    expect(mode()).toBe('external');
    expect(lines).toContain('  They are gone from the repository: commit the removal.');
    expect(lines).toContain('    git commit');
    expect(lines.at(-1)).toBe('    rein project store repo');
  });

  it('records that this machine tracks .rein/ with --no-gitignore, and writes its .gitignore no more', () => {
    const { root, env, repoDir, set, seed, record, key } = storeSandbox();
    seed();
    const lines = set('repo', { gitignore: false });
    expect(record(key).tracking).toEqual({ rein: true });
    expect(existsSync(join(repoDir, '.gitignore'))).toBe(false);
    expect(lines).toContain('  git sees .rein/ on this machine now.');
    expect(lines).toContain('  git sees them: the next commit takes them.');
    expect(lines).toContain('    rein project store --gitignore');
    set('repo');
    ignoreReinDir(root, env);
    expect(existsSync(join(repoDir, '.gitignore'))).toBe(false);
    // --gitignore takes the choice back.
    set('repo', { gitignore: true });
    expect(record(key).tracking).toBeUndefined();
  });

  it('gathers the files kept outside a tracked .rein/ into it, and leaves the repository\'s own there on the way out', () => {
    const { root, keyDir, repoDir, set, seed } = storeSandbox();
    write(join(repoDir, 'personas', 'en', 'team.md'), 'Shared.\n');
    git(root, 'add', '.rein/personas/en/team.md');
    git(root, 'commit', '--quiet', '-m', 'share');
    seed();
    // A tracked clone this machine chose nothing for: the switch out moves nothing of the repository's.
    expect(set('external')[0]).toBe("This project's files are kept outside the repository now; there was nothing to move.");
    expect(readFileSync(join(repoDir, 'personas', 'en', 'team.md'), 'utf8')).toBe('Shared.\n');
    const kept = set('repo');
    expect(kept).toContain('rein: This repository keeps .rein/ in git, so rein keeps your context and ADRs outside it.');
    expect(kept).toContain('    rein project store --no-gitignore');
    expect(existsSync(join(repoDir, 'personas', 'en', 'all.md'))).toBe(false);
    set('repo', { gitignore: false });
    // git sees .rein/ now: the ADRs move, the context that may be private waits for a yes.
    expect(existsSync(join(repoDir, 'personas', 'en', 'all.md'))).toBe(false);
    expect(existsSync(join(repoDir, 'adr', '0001-first.md'))).toBe(true);
    set('repo', { share: [join(keyDir, 'personas', 'en', 'all.md')] });
    expect(readFileSync(join(repoDir, 'personas', 'en', 'all.md'), 'utf8')).toBe('All.\n');
    expect(existsSync(join(keyDir, 'personas', 'en', 'all.md'))).toBe(false);
    expect(existsSync(join(keyDir, 'personas', 'en', 'developer.md'))).toBe(true);
  });

  it('with nothing to move, writes the choice and says so; to the mode in use it only applies the options', () => {
    const { repoDir, set, mode } = storeSandbox();
    expect(set('external')).toEqual(["This project's files are kept outside the repository now; there was nothing to move.", '', '  To undo:', '    rein project store repo']);
    // The choice is written even when it is the mode in use: the lead reads the file as the answer.
    expect(JSON.parse(readFileSync(join(repoDir, 'config.json'), 'utf8'))).toEqual({ storage: 'external' });
    expect(set('repo')).toEqual(["This project's files are kept in the repository (.rein/) now; there was nothing to move.", '', '  To undo:', '    rein project store external']);
    expect(mode()).toBe('repo');
    // Nothing changes, so there is nothing to undo.
    expect(set('repo')).toEqual(["This project's files are kept in the repository (.rein/) already."]);
  });

  it('refuses every collision at once and changes nothing', () => {
    const { keyDir, repoDir, set, seed, mode } = storeSandbox();
    seed();
    write(join(repoDir, 'personas', 'en', 'all.md'), 'Theirs.\n');
    write(join(repoDir, 'adr', '0001-first.md'), 'Theirs too.\n');
    let message = '';
    try {
      set('repo');
    } catch (err) {
      expect(err).toBeInstanceOf(RefusedError);
      message = (err as Error).message;
    }
    expect(message).toContain(join(keyDir, 'personas', 'en', 'all.md'));
    expect(message).toContain(join('.rein', 'adr', '0001-first.md'));
    expect(message).not.toContain('developer.md');
    expect(message.endsWith('Nothing moved.')).toBe(true);
    expect(readFileSync(join(keyDir, 'personas', 'en', 'developer.md'), 'utf8')).toBe('Dev.\n');
    expect(existsSync(join(repoDir, 'personas', 'en', 'developer.md'))).toBe(false);
    expect(existsSync(join(repoDir, 'config.json'))).toBe(false);
    expect(mode()).toBe('repo');
  });

  it('sees duplicates left by a stop during the deletion as collisions', () => {
    const { keyDir, set, seed } = storeSandbox();
    seed();
    set('repo');
    // The old file that a crash would have left in place.
    write(join(keyDir, 'personas', 'en', 'all.md'), 'All.\n');
    expect(() => set('external')).toThrow(join(keyDir, 'personas', 'en', 'all.md'));
  });

  it.skipIf(!POSIX_MODES)('removes the copies it made when one fails, leaving the old mode whole', () => {
    if (process.getuid?.() === 0) return; // root reads anything
    const { keyDir, repoDir, set, seed, mode } = storeSandbox();
    seed();
    set('external');
    chmodSync(join(keyDir, 'adr', '0001-first.md'), 0o000);
    write(join(repoDir, 'config.json'), '{"storage":"external"}');
    expect(() => set('repo')).toThrow();
    chmodSync(join(keyDir, 'adr', '0001-first.md'), 0o644);
    expect(existsSync(join(repoDir, 'personas', 'en', 'all.md'))).toBe(false);
    expect(JSON.parse(readFileSync(join(repoDir, 'config.json'), 'utf8'))).toEqual({ storage: 'external' });
    expect(readFileSync(join(keyDir, 'personas', 'en', 'all.md'), 'utf8')).toBe('All.\n');
    expect(mode()).toBe('external');
  });

  it.skipIf(!POSIX_MODES)('removes the copies when the choice cannot be written', () => {
    if (process.getuid?.() === 0) return;
    const { keyDir, repoDir, set, seed, mode } = storeSandbox();
    seed();
    mkdirSync(join(repoDir, 'personas', 'en'), { recursive: true });
    mkdirSync(join(repoDir, 'adr'), { recursive: true });
    write(join(repoDir, '.gitignore'), '*\n');
    chmodSync(repoDir, 0o555);
    try {
      expect(() => set('repo')).toThrow();
    } finally {
      chmodSync(repoDir, 0o755);
    }
    expect(readdirSync(join(repoDir, 'personas', 'en'))).toEqual([]);
    expect(existsSync(join(repoDir, 'config.json'))).toBe(false);
    expect(readFileSync(join(keyDir, 'personas', 'en', 'all.md'), 'utf8')).toBe('All.\n');
    expect(mode()).toBe('repo');
  });

  it('refuses while a team of the project runs, naming it, but not for the caller\'s own', () => {
    const { set, seed, keyDir, mode } = storeSandbox();
    seed();
    const running = { activeRuns: () => ['shop-team-01', 'shop-other-01'] };
    expect(() => set('repo', running)).toThrow('shop-team-01, shop-other-01 are running: run rein team stop shop-team-01 and rein team stop shop-other-01 first. Nothing changed.');
    expect(() => set('repo', { activeRuns: () => ['shop-team-01'] })).toThrow('shop-team-01 is running: run rein team stop shop-team-01 first.');
    expect(() => planStorage(storeSandbox().root, 'repo', { activeRuns: () => ['x-01'] })).toThrow(RefusedError);
    expect(readFileSync(join(keyDir, 'personas', 'en', 'all.md'), 'utf8')).toBe('All.\n');

    // The lead asks from inside its own team (REIN_TEAM_RUN): that one does not count; another one does.
    const own = { activeRuns: () => ['shop-team-01'], env: { ...storeSandbox().env, REIN_TEAM_RUN: 'shop-team-01' } };
    const mine = storeSandbox();
    mine.seed();
    expect(() => setStorage(mine.root, 'repo', { ...own, env: { ...mine.env, REIN_TEAM_RUN: 'shop-team-01' } })).not.toThrow();
    const other = storeSandbox();
    expect(() => setStorage(other.root, 'repo', { activeRuns: () => ['shop-team-01', 'shop-other-01'], env: { ...other.env, REIN_TEAM_RUN: 'shop-team-01' } })).toThrow('shop-other-01 is running');
  });

  it('asks for a refresh only when the caller\'s own team has active members, and the place changed', () => {
    const asked = (members: number, mode: 'repo' | 'external', seeded = true) => {
      const box = storeSandbox();
      if (seeded) box.seed();
      const env = { ...box.env, REIN_TEAM_RUN: 'shop-team-01' };
      return linesOf(setStorage(box.root, mode, { activeRuns: () => ['shop-team-01'], activeMembers: () => members, env }));
    };
    const line = 'rein: The members of shop-team-01 still read the files in the old place.';
    expect(asked(2, 'repo')).toContain(line);
    expect(asked(0, 'repo')).not.toContain(line);
    expect(asked(2, 'repo', false)).not.toContain(line);
  });

  it('succeeds without a refresh line when the caller\'s own run has no record, or the count fails', () => {
    for (const count of [() => 0, () => { throw new Error('No team run "shop-team-01"'); }]) {
      const box = storeSandbox();
      box.seed();
      const env = { ...box.env, REIN_TEAM_RUN: 'shop-team-01' };
      const lines = linesOf(setStorage(box.root, 'repo', { activeRuns: () => [], activeMembers: count, env }));
      expect(lines.some((l) => l.includes('refresh'))).toBe(false);
      expect(readFileSync(join(box.repoDir, 'personas', 'en', 'all.md'), 'utf8')).toBe('All.\n');
      expect(existsSync(join(box.keyDir, 'personas', 'en', 'all.md'))).toBe(false);
    }
  });

  it('holds the project lock: a second switch refuses while another rein has it', () => {
    const { root, keyDir, env } = storeSandbox();
    mkdirSync(keyDir, { recursive: true });
    writeFileSync(join(keyDir, 'store.lock'), String(process.pid));
    expect(() => setStorage(root, 'repo', { ...NO_RUNS, env, lockTimeoutMs: 100 })).toThrow(
      `Another rein is switching this project's files (it holds ${join(keyDir, 'store.lock')}); try again in a moment. Nothing changed.`,
    );
    rmSync(join(keyDir, 'store.lock'));
    expect(() => setStorage(root, 'repo', { ...NO_RUNS, env })).not.toThrow();
    expect(existsSync(join(keyDir, 'store.lock'))).toBe(false);
  });

  it.skipIf(!FILE_LINKS)('refuses a .rein folder or file that is a link, and a link among the files it would move', () => {
    const { base, root, keyDir, repoDir, set, seed } = storeSandbox();
    seed();
    const elsewhere = join(base, 'elsewhere');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(root, '.rein'), 'junction');
    expect(() => set('repo')).toThrow('is a symbolic link');
    expect(readdirSync(elsewhere)).toEqual([]);
    rmSync(repoDir);

    mkdirSync(repoDir);
    symlinkSync(elsewhere, join(repoDir, 'adr'), 'junction');
    expect(() => set('repo')).toThrow('is a symbolic link');
    expect(readdirSync(elsewhere)).toEqual([]);
    rmSync(join(repoDir, 'adr'));

    symlinkSync(join(keyDir, 'personas', 'en', 'all.md'), join(keyDir, 'personas', 'en', 'link.md'));
    expect(() => set('repo')).toThrow(`${join(keyDir, 'personas', 'en', 'link.md')} is a symbolic link, and rein does not move one.`);
    expect(existsSync(join(repoDir, 'personas', 'en'))).toBe(false);
  });

  it('refuses outside a project, and a config.json it cannot read, changing nothing', () => {
    const { base, env, root, repoDir, set } = storeSandbox();
    const plain = join(base, 'plain');
    mkdirSync(plain);
    expect(() => setStorage(plain, 'repo', { ...NO_RUNS, env })).toThrow('is not in a project');
    write(join(repoDir, 'config.json'), '{nope');
    expect(() => set('repo')).toThrow('not valid JSON');
    expect(readFileSync(join(repoDir, 'config.json'), 'utf8')).toBe('{nope');
    expect(root).toBeTruthy();
  });

  it('--gitignore writes .rein/.gitignore once, never touches the user\'s .gitignore, and says what stays tracked', () => {
    const { root, repoDir, set } = storeSandbox();
    write(join(root, '.gitignore'), 'node_modules\n');
    write(join(repoDir, 'teams', 'a.json'), '{}');
    write(join(repoDir, 'personas', 'x.md'), 'x');
    git(root, 'add', '-f', '.rein/teams/a.json');
    git(root, 'commit', '--quiet', '-m', 'track');

    const lines = set('external', { gitignore: true });
    const file = join(repoDir, '.gitignore');
    expect(readFileSync(file, 'utf8')).toBe('# Written by rein\n# git ignores .rein/ on this machine. To track it: rein project store --no-gitignore\n*\n');
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe('node_modules\n');
    expect(lines).toContain('    .rein/teams/a.json');
    expect(lines).toContain('    git rm -r --cached .rein');
    expect(lines.filter((l) => l.includes('leave git too'))).toHaveLength(1);
    expect(storageState(root, process.env).ignoreFile).toBe('rein');

    expect(set('external', { gitignore: true })).toContain(`  ${IGNORE} is there already; left as it is.`);
  });

  it('--gitignore with nothing tracked or shared says only that it wrote the file', () => {
    const { root, repoDir, set, env } = storeSandbox();
    // Nothing was chosen on this machine before, so the way back says nothing of .gitignore.
    expect(set('external', { gitignore: true })).toEqual(["This project's files are kept outside the repository now; there was nothing to move.", '', `  git ignores .rein/ now: rein wrote ${IGNORE}.`, '', '  To undo:', '    rein project store repo']);
    expect(storageState(root, env).ignore).toBe('ignored');
  });

  it('--no-gitignore deletes the file only when its first line is rein\'s, else refuses naming it', () => {
    const { root, repoDir, set, env } = storeSandbox();
    set('external', { gitignore: true });
    expect(set('external', { gitignore: false })).toContain(`  git sees .rein/ now: rein deleted ${IGNORE}.`);
    expect(existsSync(join(repoDir, '.gitignore'))).toBe(false);
    expect(storageState(root, env).ignore).toBe('tracked');

    write(join(repoDir, '.gitignore'), '*\n# mine\n');
    expect(() => set('external', { gitignore: false })).toThrow(`${IGNORE} is not the file rein wrote`);
    expect(readFileSync(join(repoDir, '.gitignore'), 'utf8')).toBe('*\n# mine\n');
  });

  it('does not say "review them" when the new .rein/ is ignored', () => {
    const { set, seed } = storeSandbox();
    seed();
    const lines = set('repo');
    expect(lines.some((l) => l.includes('git sees them'))).toBe(false);
  });
});

describe('names that rein project store lists from a folder', () => {
  // Windows has no such names.
  it.skipIf(process.platform === 'win32')('reach the terminal with no control character, moved or in the way', () => {
    const { keyDir, repoDir, set } = storeSandbox();
    const name = '\u001b[2Jx.md';
    write(join(repoDir, 'adr', name), 'ADR.\n');
    expect(set('external')).toContain(`    ${join('adr', '?[2Jx.md')}`);
    write(join(repoDir, 'adr', name), 'Another.\n');
    expect(() => set('repo')).toThrow(`  ${join(keyDir, 'adr', '?[2Jx.md')}\n  ${join('.rein', 'adr', '?[2Jx.md')}`);
  });
});

describe('private context where git sees .rein/', () => {
  const EN = textsFor('en').storage;
  /** A sandbox with context and ADRs outside, and `run`, which answers `rein project store` as a terminal would. */
  function privateSandbox() {
    const box = storeSandbox();
    box.seed();
    const all = join(box.keyDir, 'personas', 'en', 'all.md');
    const developer = join(box.keyDir, 'personas', 'en', 'developer.md');
    const asked: string[] = [];
    const run = (argv: string[], answer?: boolean, env: NodeJS.ProcessEnv = box.env) => {
      const out: string[] = [];
      const ask = (question: string) => (asked.push(question), answer!);
      const terminal = answer === undefined ? undefined : { ask, words: textsFor('en').connection };
      runProject(['store', ...argv], { ...NO_RUNS, terminal }, box.root, env, (said) => out.push(...asLines(said)));
      return out;
    };
    const inRepo = (name: string) => existsSync(join(box.repoDir, 'personas', 'en', `${name}.md`));
    return { ...box, all, developer, asked, run, inRepo };
  }

  it('is not suggested for a move by --no-gitignore: only the ADRs are', () => {
    const p = privateSandbox();
    const out = p.run(['--no-gitignore']);
    expect(out[0]).toBe(EN.tracksNow);
    for (const line of [`rein: ${EN.adrStillOutside}`, `rein: ${EN.privateStays}`, `    ${p.all}`, `    ${p.developer}`, '    rein project store repo']) expect(out).toContain(line);
  });

  it.each([['nobody to ask', undefined], ['a no', false]])('stays outside with %s, and the ADRs move', (_case, answer) => {
    const p = privateSandbox();
    p.run(['--no-gitignore']);
    const out = p.run(['repo'], answer);
    expect([p.inRepo('all'), p.inRepo('developer'), existsSync(p.all), existsSync(p.developer)]).toEqual([false, false, true, true]);
    expect(existsSync(join(p.repoDir, 'adr', '0001-first.md'))).toBe(true);
    for (const line of [`rein: ${EN.privateStays}`, `    ${p.all}`, `    ${p.developer}`]) expect(out).toContain(line);
  });

  it('moves after a yes to the files it names, and is never asked about from inside a session', () => {
    const p = privateSandbox();
    p.run(['--no-gitignore']);
    p.run(['repo'], true, { ...p.env, CLAUDECODE: '1' });
    expect([p.asked, p.inRepo('all')]).toEqual([[], false]);
    p.run(['repo'], true);
    expect(p.asked).toHaveLength(1);
    // Where they are is said once, and each file by the name it has in both places.
    expect(p.asked[0]).toContain(`From ${p.keyDir} to .rein/:\n  ${join('personas', 'en', 'all.md')}\n`);
    expect([p.inRepo('all'), p.inRepo('developer'), existsSync(p.all)]).toEqual([true, true, false]);
  });

  it('takes the yes of the language it asks in', () => {
    const p = privateSandbox();
    p.run(['--no-gitignore']);
    const hints: string[] = [];
    const ask = (_question: string, hint: string, yes: readonly string[]) => (hints.push(hint), yes.includes('sim'));
    const pt = textsFor('pt-BR');
    runProject(['store', 'repo'], { ...NO_RUNS, texts: pt.storage, terminal: { ask, words: pt.connection } }, p.root, p.env, () => {});
    expect([hints, p.inRepo('all')]).toEqual([['Digite s e aperte Enter. Só Enter quer dizer não.'], true]);
  });

  it('names every file of the context folders the next commit takes, a persona of the user\'s too', () => {
    const p = privateSandbox();
    p.run(['repo']);
    write(join(p.repoDir, 'personas', 'en', 'mine.md'), 'My rules.\n');
    write(join(p.repoDir, 'personas', 'pt-BR', 'lead.md'), 'Minhas.\n');
    const out = p.run(['--no-gitignore']);
    for (const file of [['en', 'all.md'], ['en', 'mine.md'], ['pt-BR', 'lead.md']]) expect(out).toContain(`    ${join('personas', ...file)}`);
  });

  // Windows has no such names.
  it.skipIf(process.platform === 'win32')('shows no control character of a name in the folder it lists', () => {
    const p = privateSandbox();
    p.run(['repo']);
    write(join(p.repoDir, 'personas', 'en', '\u001b[2Jx.md'), 'x\n');
    expect(p.run(['--no-gitignore'])).toContain(`    ${join('personas', 'en', '?[2Jx.md')}`);
  });

  it('asks nothing while another rule still hides .rein/', () => {
    const p = privateSandbox();
    write(join(p.root, '.gitignore'), '.rein/\n');
    p.run(['repo']);
    p.run(['external']);
    p.run(['repo', '--gitignore']);
    p.run(['external']);
    p.run(['repo', '--no-gitignore'], false);
    expect([p.asked, p.inRepo('all')]).toEqual([[], true]);
  });

  /** A fact, an archived one, one with an e-mail address and one with a key, kept outside, and `.rein/` shown to git. */
  function factSandbox() {
    const p = privateSandbox();
    const memory = join(p.keyDir, 'memory');
    const fact = (folder: string, name: string, body: string) => write(join(memory, folder, `${name}.md`), `---\ndescription: about ${name}\n---\n\n${body}\n`);
    fact('facts', 'build', 'npm run build');
    fact('archive', 'old', 'npm run old');
    fact('facts', 'contact', 'Ask ana@example.com');
    fact('facts', 'token', `The token is ghp_${'a1B2'.repeat(9)}`);
    write(join(memory, 'inbox', 'one.md'), 'A candidate.\n');
    write(join(memory, 'INDEX.md'), '# Facts\n');
    p.run(['--no-gitignore']);
    const at = (where: string, path: string) => existsSync(join(where, ...path.split('/')));
    return { ...p, memory, shared: join(p.repoDir, 'memory'), at };
  }
  const indexed = (folder: string) => [...readFileSync(join(folder, 'INDEX.md'), 'utf8').matchAll(/^- \[([^\]]+)\]/gm)].map((found) => found[1]);

  it.each([['nobody to ask', undefined], ['a no', false]])('keeps the facts outside with %s, and moves what git does not see of the memory', (_case, answer) => {
    const p = factSandbox();
    const out = p.run(['repo'], answer);
    expect([p.at(p.memory, 'facts/build.md'), p.at(p.memory, 'archive/old.md'), p.at(p.shared, 'facts/build.md'), p.at(p.shared, 'archive/old.md')]).toEqual([true, true, false, false]);
    expect(p.at(p.shared, 'inbox/one.md')).toBe(true);
    expect([p.at(p.shared, 'INDEX.md'), indexed(p.memory)]).toEqual([false, ['build']]);
    expect(out).toContain(`    ${join(p.memory, 'facts', 'build.md')}`);
  });

  it('asks one question for the facts and the context, with the line of what is personal, and never moves a key', () => {
    const p = factSandbox();
    const out = p.run(['repo'], true);
    expect(p.asked).toHaveLength(1);
    for (const name of ['all.md', 'build.md', 'old.md']) expect(p.asked[0]).toContain(name);
    expect(p.asked[0]).toContain(`${join('memory', 'facts', 'contact.md')} ${EN.personalAt(5)}`);
    expect(p.asked[0]).not.toContain('token.md');
    expect([p.inRepo('all'), p.at(p.shared, 'facts/build.md'), p.at(p.shared, 'archive/old.md'), p.at(p.shared, 'facts/contact.md')]).toEqual([true, true, true, true]);
    expect([p.at(p.memory, 'facts/token.md'), p.at(p.shared, 'facts/token.md')]).toEqual([true, false]);
    for (const line of [`rein: ${EN.unfitStays}`, `    ${join(p.memory, 'facts', 'token.md')}:5`, `rein: ${EN.factsDoNotLoad}`, '    rein memory status']) expect(out).toContain(line);
    // The index lists no fact with something personal, moved or not.
    expect([indexed(p.shared), p.at(p.memory, 'INDEX.md')]).toEqual([['build'], false]);
  });

  it('keeps what was accepted of a fact left outside, which loads again once moved, with no other question', () => {
    const p = factSandbox();
    const read = (folder: string) => factsOf(folder, p.key, p.env);
    const hash = factHash(readFileSync(join(p.memory, 'facts', 'build.md'), 'utf8'));
    recordAccepted(p.key, new Map([['build', hash]]), p.env);
    p.run(['repo'], false);
    expect(read(p.shared).accepted).toEqual([]);
    p.run(['repo'], true);
    expect(read(p.shared).accepted.map((one) => one.name)).toEqual(['build']);
    // And back out, where sessions read them again.
    p.run(['external']);
    expect(read(p.memory).accepted.map((one) => one.name)).toEqual(['build']);
    expect([p.at(p.memory, 'facts/token.md'), p.at(p.memory, 'facts/contact.md')]).toEqual([true, true]);
  });

  it('counts in rein memory status the facts left outside, until there are none', () => {
    const p = factSandbox();
    const status = () => wordsOf(...runMemory(['status'], p.root, p.env));
    p.run(['repo'], false);
    expect(status()).toContain(`3 facts are outside the repository, in ${join(p.memory, 'facts')}, and no session here loads them.`);
    p.run(['repo'], true);
    expect(status()).toContain(`1 fact is outside the repository, in ${join(p.memory, 'facts')}, and no session here loads it.`);
    write(join(p.memory, 'facts', 'token.md'), 'No token now.\n');
    p.run(['repo'], true);
    expect(status()).not.toContain('outside the repository');
  });

  it('takes the memory back and forth, with git\'s attributes written anew where it needs them', () => {
    const p = privateSandbox();
    const fact = (base: string) => join(base, 'memory', 'facts', 'build.md');
    write(fact(p.keyDir), 'npm run build\n');
    const attributes = join(p.repoDir, 'memory', '.gitattributes');
    for (const [mode, there] of [['repo', p.repoDir], ['external', p.keyDir], ['repo', p.repoDir]] as const) {
      p.run([mode]);
      expect([p.mode(), readFileSync(fact(there), 'utf8')]).toEqual([mode, 'npm run build\n']);
    }
    expect(readFileSync(attributes, 'utf8')).toBe('INDEX.md merge=union\n');
  });

  it('leaves attributes changed by hand where they are, and says so', () => {
    const p = privateSandbox();
    write(join(p.keyDir, 'memory', 'facts', 'build.md'), 'npm run build\n');
    p.run(['repo']);
    const attributes = join(p.repoDir, 'memory', '.gitattributes');
    write(attributes, 'INDEX.md merge=union\n*.md eol=lf\n');
    const said = `rein: ${EN.attributesStay(join('.rein', 'memory', '.gitattributes'))}`;
    expect(p.run(['external'])).toContain(said);
    expect(p.run(['repo'])).not.toContain(said);
    expect(readFileSync(attributes, 'utf8')).toBe('INDEX.md merge=union\n*.md eol=lf\n');
  });

  it('moves the facts with no question while git sees none of them', () => {
    const p = privateSandbox();
    write(join(p.keyDir, 'memory', 'facts', 'contact.md'), 'Ask ana@example.com\n');
    p.run(['repo'], false);
    expect([p.asked, existsSync(join(p.repoDir, 'memory', 'facts', 'contact.md'))]).toEqual([[], true]);
  });

  it('is asked about too when the same command stops the ignoring, and not while git sees none of it', () => {
    const p = privateSandbox();
    p.run(['repo', '--no-gitignore'], false);
    expect([p.asked.length, p.inRepo('all')]).toEqual([1, false]);
    const hidden = privateSandbox();
    hidden.run(['repo'], false);
    expect([hidden.asked, hidden.inRepo('all'), hidden.inRepo('developer')]).toEqual([[], true, true]);
  });

  it('names the context git is about to see: moved while hidden, then shown', () => {
    const p = privateSandbox();
    p.run(['repo']);
    expect(p.run(['--no-gitignore'])).toEqual([
      EN.deletedIgnore(join('.rein', '.gitignore')),
      '',
      `    ${join('personas', 'en', 'all.md')}`,
      `    ${join('personas', 'en', 'developer.md')}`,
      '',
      `  ${EN.gitSeesThem}`,
      '',
      `  ${EN.reviewAndCommit}`,
      '    git status .rein',
      '    git add .rein',
      '    git commit',
      '',
      `  ${EN.undo}`,
      '    rein project store --gitignore',
    ]);
  });

  it('names it for `store repo --no-gitignore` in repo mode too, without what git tracks', () => {
    const p = privateSandbox();
    p.run(['repo']);
    git(p.root, 'add', '--force', '.rein/personas/en/all.md');
    git(p.root, 'commit', '--quiet', '-m', 'share');
    const out = p.run(['repo', '--no-gitignore']);
    expect(out).toContain(`  ${EN.gitSeesThem}`);
    expect(out).toContain(`    ${join('personas', 'en', 'developer.md')}`);
    expect(out).not.toContain(`    ${join('personas', 'en', 'all.md')}`);
  });
});

describe('setGitignore', () => {
  it('changes only .rein/.gitignore: the stored choice and the files stay', () => {
    const { root, env, repoDir } = storeSandbox();
    write(join(repoDir, 'config.json'), '{"storage":"repo"}');
    const lines = linesOf(setGitignore(root, true, { env }));
    expect(lines[0]).toBe(`git ignores .rein/ now: rein wrote ${IGNORE}.`);
    expect(JSON.parse(readFileSync(join(repoDir, 'config.json'), 'utf8'))).toEqual({ storage: 'repo' });
    expect(linesOf(setGitignore(root, false, { env }))).toEqual([`git sees .rein/ now: rein deleted ${IGNORE}.`, '', '  To undo:', '    rein project store --gitignore']);
    write(join(repoDir, '.gitignore'), 'mine\n');
    expect(() => setGitignore(root, false, { env })).toThrow('is not the file rein wrote');
    expect(JSON.parse(readFileSync(join(repoDir, 'config.json'), 'utf8'))).toEqual({ storage: 'repo' });
  });

  it('refuses outside a project', () => {
    const { base, env } = storeSandbox();
    const plain = join(base, 'plain');
    mkdirSync(plain);
    expect(() => setGitignore(plain, true, { env })).toThrow('is not in a project');
  });

  it('says when another rule still ignores .rein/ after rein deletes its file', () => {
    const { root, env, repoDir } = storeSandbox();
    write(join(root, '.gitignore'), 'node_modules\n.rein/\n');
    setGitignore(root, true, { env });
    expect(storageState(root, env)).toMatchObject({ ignore: 'ignored', ignoreFile: 'rein' });
    expect(storageState(root, env).otherRule).toBeUndefined();
    expect(linesOf(setGitignore(root, false, { env }))).toEqual([`rein deleted ${IGNORE}, but git still ignores .rein/ by another rule (.gitignore:2); rein does not edit it.`]);
    expect(existsSync(join(repoDir, '.gitignore'))).toBe(false);
    expect(setGitignore(root, true, { env, texts: textsFor('pt-BR').storage }).length).toBeGreaterThan(0);
    expect(linesOf(setGitignore(root, false, { env, texts: textsFor('pt-BR').storage }))).toEqual([
      `O rein apagou ${IGNORE}, mas o git ainda ignora o .rein/ por outra regra (.gitignore:2); o rein não mexe nela.`,
    ]);
  });

  it('records the choice with no file there yet, and names what is still outside', () => {
    const { root, env, keyDir, repoDir, seed, record, key } = storeSandbox();
    seed();
    expect(linesOf(setGitignore(root, false, { env }))).toEqual([
      'git sees .rein/ on this machine now.',
      '',
      '  To undo:',
      '    rein project store --gitignore',
      '',
      'rein: Some ADRs are still outside the repository.',
      '',
      '  To move them into .rein/:',
      '    rein project store repo',
      '',
      'rein: These private files stay outside the repository, since git would see them in .rein/.',
      '',
      `    ${join(keyDir, 'personas', 'en', 'all.md')}`,
      `    ${join(keyDir, 'personas', 'en', 'developer.md')}`,
      '',
      '  To move them too, and say yes when asked:',
      '    rein project store repo',
    ]);
    expect(record(key).tracking).toEqual({ rein: true });
    expect(existsSync(repoDir)).toBe(false);
  });

  it('storageState names the rule when rein has no file of its own and .rein/ is ignored', () => {
    const { root, env } = storeSandbox();
    expect(storageState(root, env).otherRule).toBeUndefined();
    write(join(root, '.gitignore'), '.rein/\n');
    expect(storageState(root, env)).toMatchObject({ ignore: 'ignored', ignoreFile: 'none', otherRule: '.gitignore:1' });
  });
});

describe('storageState with a rule only on this machine', () => {
  it('marks the rule of .git/info/exclude and of a global excludes file, not one of the repository', () => {
    const { root, env, base } = storeSandbox();
    expect(storageState(root, env).otherLocal).toBeUndefined();

    write(join(root, '.gitignore'), '.rein/\n');
    expect(storageState(root, env)).toMatchObject({ ignore: 'ignored', otherRule: '.gitignore:1' });
    expect(storageState(root, env).otherLocal).toBeUndefined();

    rmSync(join(root, '.gitignore'));
    write(join(root, '.git', 'info', 'exclude'), '.rein/\n');
    expect(storageState(root, env)).toMatchObject({ ignore: 'ignored', otherRule: '.git/info/exclude:1', otherLocal: true });

    write(join(root, '.git', 'info', 'exclude'), '');
    const global = join(base, 'global-ignore');
    write(global, '.rein/\n');
    git(root, 'config', 'core.excludesFile', global);
    expect(storageState(root, env)).toMatchObject({ ignore: 'ignored', otherRule: `${global}:1`, otherLocal: true });
  });

  it('is no longer "only here" once rein writes its own file', () => {
    const { root, env } = storeSandbox();
    write(join(root, '.git', 'info', 'exclude'), '.rein/\n');
    expect(storageState(root, env).otherLocal).toBe(true);
    setGitignore(root, true, { env });
    const state = storageState(root, env);
    expect(state).toMatchObject({ ignore: 'ignored', ignoreFile: 'rein' });
    expect(state.otherRule).toBeUndefined();
    expect(state.otherLocal).toBeUndefined();
  });
});

describe('rein project store in pt-BR', () => {
  const texts = textsFor('pt-BR').storage;

  it('says every line and refusal in the language, with paths from the project root', () => {
    const { root, env, keyDir, repoDir, seed, opts } = storeSandbox();
    seed();
    const lines = linesOf(setStorage(root, 'repo', opts({ texts, gitignore: true })));
    expect(lines[0]).toBe('4 arquivos movidos: agora ficam no repositório (.rein/).');
    expect(lines).toContain(`    ${join('personas', 'en', 'all.md')}`);
    expect(lines).toContain(`  De ${keyDir} para .rein/.`);
    expect(lines).toContain(`  O git ignora o .rein/ agora: o rein escreveu ${IGNORE}.`);
    const shownAgain = linesOf(setGitignore(root, false, { env, texts }));
    for (const line of [`O git vê o .rein/ agora: o rein apagou ${IGNORE}.`, `    ${join('personas', 'en', 'all.md')}`, `  ${texts.gitSeesThem}`, `  ${texts.reviewAndCommit}`]) expect(shownAgain).toContain(line);
    expect(linesOf(setStorage(root, 'repo', opts({ texts })))).toEqual(['Os arquivos deste projeto já ficam no repositório (.rein/).']);

    write(join(repoDir, '.gitignore'), 'mine\n');
    expect(() => setGitignore(root, false, { env, texts })).toThrow(`${IGNORE} não é o arquivo que o rein escreveu`);
    expect(() => setStorage(root, 'external', opts({ texts, activeRuns: () => ['shop-a-01', 'shop-b-01'] }))).toThrow(
      'Estão rodando: shop-a-01, shop-b-01. Rode rein team stop shop-a-01 e rein team stop shop-b-01 primeiro. Nada mudou.',
    );
    write(join(keyDir, 'personas', 'en', 'all.md'), 'x');
    write(join(repoDir, 'personas', 'en', 'all.md'), 'y');
    expect(() => setStorage(root, 'external', opts({ texts }))).toThrow('Existe um arquivo nos dois lugares; una à mão e tente de novo:');
  });

  it('words a project that is not one, an unreadable config and a link', () => {
    const { base, root, env, repoDir, opts } = storeSandbox();
    const plain = join(base, 'plain');
    mkdirSync(plain);
    expect(() => setStorage(plain, 'repo', opts({ texts }))).toThrow('não está em um projeto');
    write(join(repoDir, 'config.json'), '{nope');
    expect(() => setStorage(root, 'repo', opts({ texts }))).toThrow('JSON inválido');
    rmSync(join(repoDir, 'config.json'));
    mkdirSync(join(base, 'out'));
    symlinkSync(join(base, 'out'), join(repoDir, 'adr'), 'junction');
    expect(() => setStorage(root, 'repo', opts({ texts }))).toThrow('é um link simbólico, e o rein não escreve através de um. Nada mudou.');
    // The ADR folder is a link, so the files stay outside, and the status says so.
    const status = linesOf(storageStatus(root, env, texts));
    expect(status[0]).toBe('Os arquivos deste projeto ficam fora do repositório.');
    expect(status.join('\n')).toContain('o rein guarda o seu contexto e os ADRs fora dele');
  });

  it('rein project store takes --pt and --lang, and the usage error is worded too', () => {
    const { root, env } = storeSandbox();
    const out: string[] = [];
    runProject(['store'], NO_RUNS_TEXTS, root, env, (said) => out.push(...asLines(said)));
    expect(out.join('\n')).toMatch(/git +ignora o \.rein\//);
    expect(() => runProject(['nope'], NO_RUNS_TEXTS, root, env)).toThrow(LocalizedError);
    expect(() => runProject(['nope'], NO_RUNS_TEXTS, root, env)).toThrow('Uso: rein project store');
  });
});

describe('rein project store', () => {
  function command() {
    const box = storeSandbox();
    const out: string[] = [];
    const run = (argv: string[], cwd = box.root) => runProject(argv, NO_RUNS, cwd, box.env, (said) => out.push(...asLines(said)));
    return { ...box, out, run };
  }

  it('with no mode shows the mode, git\'s view of .rein/ and the files each mode holds', () => {
    const { run, out, seed, keyDir, repoDir, env } = command();
    seed();
    write(join(repoDir, 'personas', 'en', 'all.md'), 'x');
    write(join(repoDir, 'teams', 'review.json'), '{}');
    write(join(repoDir, 'teams', 'build.json'), '{}');
    write(join(reinConfigDir(env), 'teams', 'mine.json'), '{}');
    run(['store']);
    const row = (name: string, value: string) => `    ${name.padEnd('team files here'.length)}  ${value}`;
    expect(out).toEqual([
      "This project's files are kept in the repository (.rein/).",
      '',
      row('git', 'ignores .rein/'),
      row('specs', `ignored in git, in ${SPECS}`),
      row('board', 'one per team'),
      row('research', `0 in ${join('.rein', 'research')}`),
      row('team files here', `build, review (${join('.rein', 'teams')})`),
      row('your team files', `mine (${join(reinConfigDir(env), 'teams')})`),
      row('in .rein/', 'context 1, ADRs 0, personas 0'),
      row('outside', `context 2, ADRs 2, personas 0, in ${keyDir}`),
      '',
      `  Worktrees of new teams: ${join(repoDir, 'worktrees')} (the default).`,
      '',
      '  To move the files:',
      '    rein project store external',
    ]);
  });

  it('with a mode does the switch and prints exactly what setStorage returns', () => {
    const { run, out, root, seed, opts } = command();
    seed();
    setStorage(root, 'external', opts());
    const expected = setStorage(root, 'repo', opts());
    setStorage(root, 'external', opts());
    run(['store', 'repo']);
    expect(out).toEqual(linesOf(expected));
  });

  it('works from a subfolder, and from a worktree it writes in the main checkout', () => {
    const { run, root, base, repoDir, seed } = command();
    seed();
    write(join(root, 'f'), 'x');
    git(root, 'add', 'f');
    git(root, 'commit', '--quiet', '-m', 'init');
    git(root, 'worktree', 'add', '--quiet', join(base, 'tree'));
    run(['store', 'repo'], join(base, 'tree'));
    expect(existsSync(join(repoDir, 'personas', 'en', 'all.md'))).toBe(true);
    expect(existsSync(join(base, 'tree', '.rein'))).toBe(false);
  });

  it('refuses a plain folder, and a wrong command line, with the usage', () => {
    const { run, base } = command();
    const plain = join(base, 'plain');
    mkdirSync(plain);
    expect(() => run(['store', 'repo'], plain)).toThrow(RefusedError);
    expect(() => run(['store'], plain)).toThrow(RefusedError);
    for (const argv of [[], ['nope'], ['store', 'both'], ['store', 'repo', 'external'], ['store', 'repo', '--nope'], ['store', 'repo', '--gitignore', '--no-gitignore']]) {
      expect(() => run(argv), argv.join(' ')).toThrow('Usage: rein project store [repo|external] [--gitignore|--no-gitignore]');
      expect(() => run(argv), argv.join(' ')).toThrow(UsageError);
    }
  });

  it('reports a status that says why the files are outside a tracked .rein/', () => {
    const { run, out, root, repoDir } = command();
    write(join(repoDir, 'config.json'), '{"storage":"repo"}');
    git(root, 'add', '.rein/config.json');
    run(['store']);
    expect(out[0]).toBe("This project's files are kept outside the repository.");
    expect(out).toContain('rein: This repository keeps .rein/ in git, so rein keeps your context and ADRs outside it.');
    expect(out).toContain('    rein project store --no-gitignore');
    expect(storageStatus).toBeTypeOf('function');
  });
});
