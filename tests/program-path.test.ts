import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { delimiter, join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeBin, claudeProgram } from '../src/claude-bin.js';
import { claudeVersion } from '../src/claude-cli.js';
import { gitProgram } from '../src/hooks/env-key.js';
import { chain } from '../src/hooks/quota-meter.js';
import { runGit } from '../src/locations.js';
import { programPath } from '../src/program-path.js';
import { readTerminalMode } from '../src/team/pane-resume.js';
import { displayInPane } from '../src/team/quota-watch.js';
import { TmuxHost } from '../src/team/tmux-host.js';
import { hasTmux, requireTmux } from '../src/team/tmux.js';
import { WINDOWS } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// A relative or empty entry of PATH stands for a folder of a project: rein starts no program from one.

/** A folder with a file of each name that leaves a mark when something runs it. */
function plant(...names: string[]): { dir: string; ran: () => boolean } {
  const dir = tmpDir('rein-planted-');
  const marker = join(dir, 'ran');
  for (const name of names) writeFileSync(join(dir, name), `#!/bin/sh\n: > '${marker}'\n`, { mode: 0o755 });
  return { dir, ran: () => existsSync(marker) };
}

/** A folder, to name in full in PATH, with a program `name` that is the shell script `body`. */
function installed(name: string, body: string): string {
  const dir = tmpDir('rein-installed-');
  writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return dir;
}

describe('programPath', () => {
  it.skipIf(WINDOWS)('takes the first one in a folder that PATH names in full, and no other', () => {
    const { dir } = plant('tool');
    const first = installed('tool', 'exit 0');
    const second = installed('tool', 'exit 0');
    const notRunnable = installed('tool', 'exit 0');
    chmodSync(join(notRunnable, 'tool'), 0o644);
    const folder = tmpDir('rein-folder-');
    mkdirSync(join(folder, 'tool'));
    const before = process.cwd();
    process.chdir(dir);
    try {
      const PATH = ['.', '', 'bin', notRunnable, folder, first, second].join(':');
      expect(programPath('tool', { PATH }, 'linux')).toBe(join(first, 'tool'));
      expect(programPath('tool', { PATH: '.::' }, 'darwin')).toBeUndefined();
      expect(programPath('tool', { PATH: '' }, 'linux')).toBeUndefined();
    } finally {
      process.chdir(before);
    }
  });

  it.skipIf(WINDOWS)('looks where the system does when there is no PATH', () => {
    expect(programPath('sh', {}, 'linux')).toMatch(/^\/(usr\/)?bin\/sh$/);
  });

  it('leaves the name to Windows while no entry of its PATH is relative', () => {
    expect(programPath('git', { Path: 'C:\\bin;D:\\tools;' }, 'win32')).toBe('git');
    expect(programPath('git', { Path: '.;C:\\nowhere-rein' }, 'win32')).toBeUndefined();
    expect(programPath('git', { Path: 'tools' }, 'win32')).toBeUndefined();
    // Of two spellings of the variable Node gives the program the first by code unit, however they are listed.
    expect(programPath('git', { Path: '.', PATH: 'C:\\bin' }, 'win32')).toBe('git');
    expect(programPath('git', { path: 'C:\\bin', Path: '.' }, 'win32')).toBeUndefined();
  });

  it.runIf(WINDOWS)('gives the full path on Windows when PATH has a relative entry', () => {
    const dir = tmpDir('rein-windows-path-');
    writeFileSync(join(dir, 'git.exe'), '');
    expect(programPath('git', { Path: `.;${dir}` }, 'win32')).toBe(win32.join(dir, 'git.exe'));
    expect(gitProgram({ Path: `.;${dir}` }, 'win32')).toBe(win32.join(dir, 'git.exe'));
  });

  it('is repeated in the key helper, which runs alone, for git', () => {
    const PATH = process.env.PATH ?? '';
    const cases: [NodeJS.ProcessEnv, NodeJS.Platform][] = [
      [{ PATH }, process.platform],
      [{ PATH: `.${delimiter}${PATH}` }, process.platform],
      [{ PATH: '.' }, process.platform],
      [{ PATH: '' }, 'linux'],
      [{}, 'linux'],
      [{ Path: 'C:\\x;D:\\y' }, 'win32'],
      [{ Path: '.;C:\\x' }, 'win32'],
      [{ path: '"C:\\a b";tools' }, 'win32'],
      [{ Path: '.', PATH: 'C:\\x' }, 'win32'],
      [{ path: 'C:\\x', Path: '.' }, 'win32'],
    ];
    for (const [env, platform] of cases) expect(gitProgram(env, platform), JSON.stringify([env, platform])).toBe(programPath('git', env, platform));
  });
});

describe.skipIf(WINDOWS)('a program that a project planted, with "." in PATH', () => {
  const real = process.env.PATH ?? '';
  let before: string;
  let planted: ReturnType<typeof plant>;
  let server: Server | undefined;

  beforeEach(() => {
    before = process.cwd();
    planted = plant('tmux', 'git', 'claude', 'sh', 'stty');
    process.chdir(planted.dir);
  });
  afterEach(() => {
    process.chdir(before);
    vi.unstubAllEnvs();
    server?.close();
    server = undefined;
  });

  const path = (...folders: string[]) => vi.stubEnv('PATH', ['.', ...folders].join(':'));

  it('is not the git that rein runs', () => {
    path(real);
    const result = runGit(planted.dir, ['--version']);
    expect(planted.ran()).toBe(false);
    expect(result).toMatchObject({ ok: true, out: expect.stringMatching(/^git version /) });
    path();
    expect(runGit(planted.dir, ['--version'])).toMatchObject({ ok: false, status: null, err: 'git was not found in a folder that PATH names in full' });
    expect(planted.ran()).toBe(false);
  });

  it('is not the git that the key helper asks', () => {
    const repo = tmpDir('rein-planted-repo-');
    sh(repo, 'init', '-q');
    const file = join(repo, '.env.local');
    write(file, 'REIN_GATEWAY_URL=https://gateway.example.com/v1\nREIN_GATEWAY_KEY=sk-FAKE-key\n');
    chmodSync(file, 0o600);
    const script = fileURLToPath(new URL('../src/hooks/env-key.ts', import.meta.url));
    const run = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script, file, 'https://gateway.example.com:443', 'env'], {
      cwd: planted.dir,
      encoding: 'utf8',
      env: { ...process.env, PATH: `.:${real}` },
    });
    expect(planted.ran()).toBe(false);
    expect(run).toMatchObject({ status: 0, stdout: 'sk-FAKE-key\n' });
  });

  it('is not the stty that reads the mode of a pane', async () => {
    path(tmpDir('rein-empty-'));
    expect(await readTerminalMode()).toBeUndefined();
    expect(planted.ran()).toBe(false);
  });

  it('is not the claude that rein runs', () => {
    const bin = installed('claude', "echo '2.1.349 (Claude Code)'");
    path(bin);
    expect(claudeVersion('claude')).toBe('2.1.349');
    expect(planted.ran()).toBe(false);
    expect(claudeBin()).toBe(join(bin, 'claude'));
    path(tmpDir('rein-empty-'));
    expect(claudeBin()).toBe('claude');
    expect(claudeVersion(claudeBin())).toBeUndefined();
    expect(() => claudeProgram('claude')).toThrow('"claude" not found');
    expect(planted.ran()).toBe(false);
  });

  it('is not the tmux that rein asks, and without a tmux only a start fails', () => {
    path(tmpDir('rein-empty-'));
    const host = new TmuxHost();
    expect(hasTmux()).toBe(false);
    expect(host.probe('rein-x')).toBe('absent');
    expect(host.stop('rein-x')).toBe(false);
    expect(host.stopIfExited('rein-x')).toBe(false);
    expect(() => requireTmux()).toThrow('Install it');
    expect(() => host.start('rein-x', { cwd: planted.dir, argv: ['sleep', '1'], env: {} })).toThrow('found no tmux in a folder that PATH names in full');
    expect(planted.ran()).toBe(false);
  });

  it('is not the tmux that shows a notice', async () => {
    const log = join(tmpDir('rein-notice-'), 'args');
    path(installed('tmux', `printf '%s\\n' "$@" > '${log}'`));
    const socket = join(tmpDir('rein-sock-'), 's');
    server = createServer();
    await new Promise<void>((listening) => server!.listen(socket, listening));
    displayInPane({ socket, pane: '%1' }, 'a notice');
    expect(planted.ran()).toBe(false);
    expect(readFileSync(log, 'utf8')).toContain('a notice');
  });

  it("is not the sh that runs the person's status line", async () => {
    path(real);
    expect(await chain('echo mine', '')).toBe('mine');
    expect(planted.ran()).toBe(false);
  });
});
