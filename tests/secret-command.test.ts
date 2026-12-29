import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseArgs } from '../src/args.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { saidIn } from '../src/say.js';
import { runSecret } from '../src/secret-command.js';
import { startOf } from '../src/secret-run.js';
import { secretsOn } from '../src/secret-switch.js';
import { POSIX_MODES } from './fakes/machine.js';
import { GIT_ENV, sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// The made-up password of these tests: it must be in no output of rein's.
const PASSWORD = 'made-up-Zq7#kd!pw';

let said: string[];
let printed: { out: string; err: string };

beforeEach(() => {
  said = [];
  printed = { out: '', err: '' };
  for (const method of ['log', 'error'] as const) vi.spyOn(console, method).mockImplementation((text: string) => void said.push(text));
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

/** A repository that ignores `.env`, with `env` in it when given. */
function project(env?: string): string {
  const root = tmpDir('rein-secret-');
  sh(root, 'init', '-b', 'main');
  write(join(root, '.gitignore'), '.env\n.env.local\n');
  if (env !== undefined) write(join(root, '.env'), env);
  return root;
}

async function secret(cwd: string, ...argv: string[]): Promise<string> {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  stdout.on('data', (piece: Buffer) => void (printed.out += piece.toString()));
  stderr.on('data', (piece: Buffer) => void (printed.err += piece.toString()));
  await runSecret(argv, { cwd, env: { ...GIT_ENV }, texts: MENU_TEXTS.en, ports: { stdout, stderr } });
  return said.join('\n');
}

/** What a refused command says. */
async function refused(cwd: string, ...argv: string[]): Promise<string> {
  try {
    await secret(cwd, ...argv);
  } catch (err) {
    return saidIn(err, MENU_TEXTS.en);
  }
  throw new Error(`rein secret ${argv.join(' ')} was not refused`);
}

/** A command that prints what `body` returns, with `process.env` in reach. */
const node = (body: string): string[] => ['--', process.execPath, '-e', body];

describe('rein secret, as it is typed', () => {
  const parse = (...argv: string[]) => parseArgs(argv, new Set(['developer']), {});

  it('keeps every word after -- for the command', () => {
    expect(parse('secret', 'run', 'A', '--', 'x', '--pt', '--help', '--profile', 'p', '--no-env')).toEqual({
      action: 'secret',
      argv: ['run', 'A', '--', 'x', '--pt', '--help', '--profile', 'p', '--no-env'],
    });
    expect(parse('--pt', 'secret', 'list')).toEqual({ action: 'secret', argv: ['list'], lang: 'pt-BR' });
  });

  it('shows its help with -h, and its state alone', () => {
    expect(parse('secret')).toEqual({ action: 'secret', argv: [] });
    for (const argv of [['secret', '--help'], ['secret', 'add', '-h']]) expect(parse(...argv)).toEqual({ action: 'help', topic: 'secret' });
    expect(parse('help', 'secret')).toEqual({ action: 'help', topic: 'secret' });
  });

  it('refuses another word, and a run with no command', async () => {
    const root = project('A=1\n');
    expect(await refused(root, 'show')).toContain('Usage: rein secret');
    for (const argv of [['run', 'A'], ['run', 'A', '--'], ['run', '--', 'x'], ['run', '--every', '--', 'x']]) {
      expect(await refused(root, ...argv)).toContain('Usage: rein secret run');
    }
    for (const argv of [['add'], ['add', 'A', 'B'], ['list', 'A']]) expect(await refused(root, ...argv)).toContain('Usage: rein secret');
  });
});

describe('rein secret, on and off', () => {
  /** The command as a person at a terminal of theirs runs it, or as a session does. */
  async function typed(cwd: string, env: NodeJS.ProcessEnv, terminal: boolean, ...argv: string[]): Promise<string> {
    said = [];
    await runSecret(argv, { cwd, env: { ...GIT_ENV, ...env }, texts: MENU_TEXTS.en, terminal });
    return said.join('\n');
  }

  it('is on by default, and a person alone turns it off, for every project', async () => {
    const root = project();
    const env = { XDG_CONFIG_HOME: tmpDir('rein-config-') };
    expect(await typed(root, env, false)).toContain('kept from reading');
    expect(secretsOn(env)).toBe(true);
    for (const [more, terminal] of [[{}, false], [{ CLAUDECODE: '1' }, true], [{ REIN_TEAM_RUN: 'shop-01' }, true]] as const) {
      await expect(typed(root, { ...env, ...more }, terminal, 'off')).rejects.toThrow('Only a person turns this off.');
      expect(secretsOn(env)).toBe(true);
    }
    expect(await typed(root, env, true, 'off')).toContain('like any other file');
    expect(secretsOn(env)).toBe(false);
    expect(await typed(root, env, false, 'on')).toContain('kept from reading');
    expect(secretsOn(env)).toBe(true);
  });

  it('keeps the other choices of config.json, and says a setting that turns hooks off', async () => {
    const root = project();
    const env = { XDG_CONFIG_HOME: tmpDir('rein-config-'), CLAUDE_CONFIG_DIR: tmpDir('rein-claude-') };
    write(join(env.XDG_CONFIG_HOME, 'rein', 'config.json'), '{"log": false}\n');
    await typed(root, env, true, 'off');
    expect(JSON.parse(readFileSync(join(env.XDG_CONFIG_HOME, 'rein', 'config.json'), 'utf8'))).toEqual({ log: false, secrets: false });
    await typed(root, env, true, 'on');
    write(join(root, '.claude', 'settings.json'), '{"disableAllHooks": true}');
    expect(await typed(root, env, true)).not.toContain('only partly guarded');
    write(join(env.CLAUDE_CONFIG_DIR, 'settings.json'), '{"disableAllHooks": true}');
    expect(await typed(root, env, true)).toContain('The passwords of .env are only partly guarded');
  });
});

describe('rein secret list', () => {
  it('says set or empty for each name of both files, and no value', async () => {
    const root = project(`DB_PASSWORD=${PASSWORD}\nAPI_KEY=\nREIN_GATEWAY_KEY=sk-made-up-gateway\n`);
    write(join(root, '.env.local'), 'API_KEY=another-made-up\n');
    const out = await secret(root, 'list');
    expect(out).toMatch(/DB_PASSWORD +set\n +API_KEY +set/);
    for (const value of [PASSWORD, 'another-made-up', 'sk-made-up-gateway', 'REIN_']) expect(out).not.toContain(value);
  });

  it('says there is none', async () => {
    expect(await secret(project(), 'list')).toContain('rein secret add <NAME>');
  });

  it.skipIf(!POSIX_MODES)('does not read a link, and says so', async () => {
    const root = project();
    write(join(root, 'real'), 'A=1\n');
    symlinkSync(join(root, 'real'), join(root, '.env'));
    expect(await secret(root, 'list')).toContain('did not read');
  });
});

describe('rein secret add', () => {
  it('writes the name with no value, the purpose over it, in a file of the person alone', async () => {
    const root = project();
    const out = await secret(root, 'add', 'DB_PASSWORD', '--for', "the shop's database");
    expect(readFileSync(join(root, '.env'), 'utf8')).toBe("# the shop's database\nDB_PASSWORD=\n");
    expect(out).toContain(`${join(root, '.env')}, line 2`);
    if (POSIX_MODES) expect(statSync(join(root, '.env')).mode & 0o777).toBe(0o600);
  });

  it('keeps what is there, its line endings and a last line with no break', async () => {
    const root = project('A=1\r\nB=2');
    await secret(root, 'add', 'C');
    expect(readFileSync(join(root, '.env'), 'utf8')).toBe('A=1\r\nB=2\r\nC=\r\n');
  });

  it.each([`DB_PASSWORD=${PASSWORD}\n`, `export DB_PASSWORD="${PASSWORD}"\n`, `DB_PASSWORD: ${PASSWORD}\n`])('leaves a name that is there: %s', async (text) => {
    const root = project(text);
    const out = await secret(root, 'add', 'DB_PASSWORD');
    expect(out).toContain('already in');
    expect(out).not.toContain(PASSWORD);
    expect(readFileSync(join(root, '.env'), 'utf8')).toBe(text);
  });

  it('refuses a name or a purpose that would write another line', async () => {
    const root = project();
    for (const name of ['db_password', '1A', 'A-B', 'A=1\nB', `A${'B'.repeat(64)}`, 'REIN_GATEWAY_KEY']) await refused(root, 'add', name);
    for (const purpose of ['two\nlines', 'a\rb', 'x'.repeat(201)]) expect(await refused(root, 'add', 'A', `--for=${purpose}`)).toContain('one line');
    expect(existsSync(join(root, '.env'))).toBe(false);
  });

  it('writes nothing that git would see or tracks', async () => {
    const seen = tmpDir('rein-secret-');
    sh(seen, 'init', '-b', 'main');
    expect(await refused(seen, 'add', 'A')).toContain('.gitignore');
    expect(existsSync(join(seen, '.env'))).toBe(false);

    const tracked = project('A=1\n');
    sh(tracked, 'add', '-f', '.env');
    expect(await refused(tracked, 'add', 'B')).toContain('git rm --cached .env');
    expect(readFileSync(join(tracked, '.env'), 'utf8')).toBe('A=1\n');
  });

  it.skipIf(!POSIX_MODES)('does not write through a link', async () => {
    const root = project();
    write(join(root, 'target'), 'A=1\n');
    symlinkSync(join(root, 'target'), join(root, '.env'));
    expect(await refused(root, 'add', 'B')).toContain('link');
    expect(readFileSync(join(root, 'target'), 'utf8')).toBe('A=1\n');
  });

  it('writes outside git, and into the main checkout from a worktree', async () => {
    const plain = tmpDir('rein-secret-');
    await secret(plain, 'add', 'A');
    expect(readFileSync(join(plain, '.env'), 'utf8')).toBe('A=\n');

    const root = project(`DB_PASSWORD=${PASSWORD}\n`);
    sh(root, 'add', '.gitignore');
    sh(root, 'commit', '-m', 'start');
    const worktree = join(tmpDir('rein-secret-'), 'work');
    sh(root, 'worktree', 'add', worktree);
    mkdirSync(join(worktree, 'src'));
    expect(await secret(join(worktree, 'src'), 'list')).toContain('DB_PASSWORD');
    await secret(worktree, 'add', 'B');
    expect(readFileSync(join(root, '.env'), 'utf8')).toBe(`DB_PASSWORD=${PASSWORD}\nB=\n`);
    expect(existsSync(join(worktree, '.env'))).toBe(false);
  });
});

describe('rein secret run', () => {
  const PRINTS = 'const v = process.env.DB_PASSWORD; console.log(v, Buffer.from(v).toString("base64")); console.error("url pw=" + encodeURIComponent(v))';

  it('gives the command the value and hides it in both outputs', async () => {
    const root = project(`DB_PASSWORD="${PASSWORD}"\n`);
    await secret(root, 'run', 'DB_PASSWORD', ...node(PRINTS));
    expect(printed).toEqual({ out: '[secret DB_PASSWORD] [secret DB_PASSWORD]\n', err: 'url pw=[secret DB_PASSWORD]\n' });
    expect(process.exitCode).toBe(0);
    expect(said).toEqual([]);
  });

  it('says which short passwords --all leaves unhidden, and nothing of a port', async () => {
    const root = project('DB_PASSWORD=abc123\nPORT=3000\nAPI_KEY=abc\n');
    const out = await secret(root, 'run', '--all', ...node('0'));
    expect(out).toContain('under 8 characters: DB_PASSWORD.');
    expect(out).not.toContain('abc123');
  });

  it('gives the command only the names asked for, and hides the others too', async () => {
    const root = project(`A=value-of-a-long\nB=value-of-b-long\nURL=postgres://u:in-the-address@db/x\n`);
    await secret(root, 'run', 'A', ...node('console.log(process.env.A, process.env.B ?? "no B", "value-of-b-long", "in-the-address")'));
    expect(printed.out).toBe('[secret A] no B [secret B] [secret URL]\n');
  });

  it('gives every name with --all, and hides those of 8 characters or more', async () => {
    const root = project(`A=value-of-a-long\nPORT=3000\nEMPTY=\nREIN_GATEWAY_KEY=sk-made-up-gateway\n`);
    await secret(root, 'run', '--all', ...node('console.log(process.env.A, process.env.PORT, process.env.EMPTY ?? "unset", process.env.REIN_GATEWAY_KEY ?? "unset", "sk-made-up-gateway")'));
    expect(printed.out).toBe('[secret A] 3000 unset unset [secret REIN_GATEWAY_KEY]\n');
  });

  it('takes .env.local over .env, and hides both', async () => {
    const root = project('A=first-made-up\n');
    write(join(root, '.env.local'), 'A=second-made-up\n');
    await secret(root, 'run', 'A', ...node('console.log(process.env.A === "second-made-up", "first-made-up", process.env.A)'));
    expect(printed.out).toBe('true [secret A] [secret A]\n');
  });

  it('hides a named value from 4 characters, and says when a shorter one is not hidden', async () => {
    const root = project('PIN=1234\nSHORT=abc\n');
    const out = await secret(root, 'run', 'PIN', 'SHORT', ...node('console.log(process.env.PIN, process.env.SHORT)'));
    expect(printed.out).toBe('[secret PIN] abc\n');
    expect(out).toContain('SHORT is shorter than 4 characters');
  });

  it('runs nothing for a name that is missing, empty or rein’s own', async () => {
    const root = project(`A=\nREIN_GATEWAY_KEY=${PASSWORD}\n`);
    expect(await refused(root, 'run', 'NOPE', ...node('console.log("ran")'))).toContain('rein secret add NOPE');
    expect(await refused(root, 'run', 'A', ...node('console.log("ran")'))).toContain('Empty in .env');
    expect(await refused(root, 'run', 'REIN_GATEWAY_KEY', ...node('console.log("ran")'))).toContain("rein's own settings");
    expect(printed).toEqual({ out: '', err: '' });
    expect(said.join('\n')).not.toContain(PASSWORD);
  });

  it('runs the words as they are, with no shell', async () => {
    const root = project('A=1\n');
    await secret(root, 'run', 'A', '--', process.execPath, '-e', 'console.log(JSON.stringify(process.argv.slice(1)))', '$HOME', 'a b', '; echo x', '--pt');
    expect(printed.out).toBe(`${JSON.stringify(['$HOME', 'a b', '; echo x', '--pt'])}\n`);
  });

  it('passes the exit code through', async () => {
    const root = project('A=1\n');
    await secret(root, 'run', 'A', ...node('process.exit(3)'));
    expect(process.exitCode).toBe(3);
  });

  it.skipIf(process.platform === 'win32')('ends by the signal the command ended by', async () => {
    const root = project('A=1\n');
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
    await secret(root, 'run', 'A', ...node('process.kill(process.pid, "SIGTERM")'));
    expect(kill).toHaveBeenCalledWith(process.pid, 'SIGTERM');
    expect(process.exitCode).toBe(143);
  });

  it('says a command that is not there', async () => {
    const root = project(`A=${PASSWORD}\n`);
    expect(await secret(root, 'run', 'A', '--', 'no-such-program-of-rein')).toContain('command not found');
    expect(process.exitCode).toBe(127);
    expect(said.join('\n')).not.toContain(PASSWORD);
  });

  it.skipIf(!POSIX_MODES)('says a file that cannot be run', async () => {
    const root = project('A=1\n');
    write(join(root, 'script.sh'), 'echo hi\n');
    chmodSync(join(root, 'script.sh'), 0o600);
    expect(await secret(root, 'run', 'A', '--', join(root, 'script.sh'))).toContain('could not be started (EACCES)');
    expect(process.exitCode).toBe(126);
  });

  it('gives a batch file of Windows its words as variables of cmd.exe', () => {
    const env = { PATH: 'C:\\node', SystemRoot: 'C:\\Windows', A: 'v' };
    const isFile = (path: string) => path === 'C:\\node\\npm.cmd';
    const start = startOf(['npm', 'run', 'x & echo', '', 'C:\\dir\\'], env, env, 'C:\\project', 'win32', isFile);
    expect(start).toMatchObject({ command: 'C:\\Windows\\System32\\cmd.exe', args: ['/d', '/v:off', '/s', '/c', '""%REIN_RUN_0%" "%REIN_RUN_1%" "%REIN_RUN_2%" "" "%REIN_RUN_4%""'], windowsVerbatimArguments: true });
    expect(start).toMatchObject({ env: { REIN_RUN_0: 'C:\\node\\npm.cmd', REIN_RUN_2: 'x & echo', REIN_RUN_4: 'C:\\dir\\\\', A: 'v' } });
    expect(startOf(['npm', 'say "hi"'], env, env, 'C:\\project', 'win32', isFile)).toBe('argument');
    expect(startOf(['yarn'], env, env, 'C:\\project', 'win32', isFile)).toBe('missing');
  });
});
