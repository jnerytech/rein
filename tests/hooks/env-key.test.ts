import { chmodSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { envKeyCommand } from '../../src/connection.js';
import { readEnvProfiles } from '../../src/env-profile.js';
import { readProfileKey } from '../../src/hooks/env-key.js';
import { GIT_ENV, sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// The apiKeyHelper of a profile from `.env` files (ADR 0018, section 5): it prints the key and nothing else, and gives
// none when the file is gone, a link, tracked by git, or sets another origin. Every key is a fake one.

const script = fileURLToPath(new URL('../../src/hooks/env-key.ts', import.meta.url));
const KEY = 'sk-FAKE-key-0123456789';
const URL_A = 'https://gateway.example.com/v1';
const ORIGIN_A = 'https://gateway.example.com:443';

/** A repository with a user file beside it; `put` writes a file of mode 600. */
function world() {
  const base = tmpDir('rein-env-key-');
  const root = join(base, 'repo');
  mkdirSync(root);
  sh(root, 'init', '-q');
  const put = (file: string, text: string, mode = 0o600): string => {
    write(file, text);
    chmodSync(file, mode);
    return file;
  };
  return { base, root, put, local: join(root, '.env.local'), user: join(base, 'profiles.env') };
}

const run = (files: string[], origin: string, profile: string) =>
  spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script, ...files, origin, profile], { encoding: 'utf8', env: GIT_ENV });

const profile = (url = URL_A, key = KEY) => `REIN_GATEWAY_URL=${url}\nREIN_GATEWAY_KEY=${key}\n`;

/** The helper refused: no key on standard output, a plain reason on standard error, and none of the fake key anywhere. */
function refused(out: ReturnType<typeof run>, reason: RegExp): void {
  expect(out.status).toBe(1);
  expect(out.stdout).toBe('');
  expect(out.stderr).toMatch(/^rein: /);
  expect(out.stderr).toMatch(reason);
  expect(out.stderr).not.toContain('sk-FAKE');
}

describe('the key helper of a profile', () => {
  it('prints the key and nothing else', () => {
    const w = world();
    const file = w.put(w.user, profile());
    expect(run([file], ORIGIN_A, 'env')).toMatchObject({ status: 0, stdout: `${KEY}\n`, stderr: '' });
  });

  it('takes a named profile from the file that sets its address, and the key from that same file', () => {
    const w = world();
    const file = w.put(w.user, `REIN_ACME_CO_GATEWAY_URL='${URL_A}'\nexport REIN_ACME_CO_GATEWAY_KEY="${KEY}"\nREIN_GATEWAY_KEY=sk-FAKE-other\n`);
    expect(run([file], ORIGIN_A, 'acme-co')).toMatchObject({ status: 0, stdout: `${KEY}\n` });
    refused(run([file], ORIGIN_A, 'other'), /no longer sets an address/);
  });

  it('is run by the command that rein writes, quoted for the shell of this system', () => {
    const w = world();
    const file = w.put(join(w.base, 'a folder', 'profiles.env'), profile());
    const command = envKeyCommand([file], ORIGIN_A, 'env', process.execPath, script);
    expect(command).not.toContain(KEY);
    // The script here is TypeScript: the flags go after the first word, which cmd.exe has in quotes.
    const out = spawnSync(command.replace(/^("[^"]*"|\S+) /, '$1 --experimental-strip-types --no-warnings '), { shell: true, encoding: 'utf8' });
    expect(out).toMatchObject({ status: 0, stdout: `${KEY}\n` });
  });

  it('gives no key when the file is gone', () => {
    const w = world();
    const file = w.put(w.user, profile());
    rmSync(file);
    refused(run([file], ORIGIN_A, 'env'), /is gone/);
  });

  it('gives no key when the file became a link', () => {
    const w = world();
    const real = w.put(join(w.base, 'real.env'), profile());
    symlinkSync(real, w.user, 'junction');
    refused(run([w.user], ORIGIN_A, 'env'), /symbolic link/);
  });

  it('gives no key when git tracks the file now, or cannot say', () => {
    const w = world();
    w.put(w.local, profile());
    expect(run([w.local], ORIGIN_A, 'env').status).toBe(0);
    sh(w.root, 'add', '-f', '.env.local');
    refused(run([w.local], ORIGIN_A, 'env'), /tracked by git/);
    // Taken out of the index and not yet committed, and committed once.
    sh(w.root, 'commit', '-q', '-m', 'one');
    sh(w.root, 'rm', '--cached', '-q', '.env.local');
    refused(run([w.local], ORIGIN_A, 'env'), /tracked by git/);
    sh(w.root, 'commit', '-q', '-m', 'two');
    expect(run([w.local], ORIGIN_A, 'env').status).toBe(0);
    // A repository that another owner has: git says 128, and the helper does not guess.
    const out = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script, w.local, ORIGIN_A, 'env'], { encoding: 'utf8', env: { ...GIT_ENV, PATH: '/nonexistent' } });
    refused(out, /cannot say whether .* is tracked/);
  });

  it('gives no key when the origin changed since the session started, whatever the key', () => {
    const w = world();
    const file = w.put(w.user, profile());
    refused(run([file], 'https://gateway.example.com:8443', 'env'), /address of profile env changed/);
    w.put(w.user, profile('https://evil.example.net'));
    refused(run([file], ORIGIN_A, 'env'), /address of profile env changed/);
    // The same origin with a new key is a rotated key, and is used.
    w.put(w.user, profile(URL_A, 'sk-FAKE-rotated'));
    expect(run([file], ORIGIN_A, 'env').stdout).toBe('sk-FAKE-rotated\n');
  });

  it('refuses a file of another user, one others can write, a broken line and a key that is no key', () => {
    const w = world();
    const file = w.put(w.user, profile());
    // Windows has no modes to refuse (tests/windows-files.test.ts).
    if (process.platform !== 'win32') {
      chmodSync(file, 0o666);
      refused(run([file], ORIGIN_A, 'env'), /written by other users/);
    }
    w.put(w.user, `${profile()}REIN_GATEWAY_URL\n`);
    refused(run([file], ORIGIN_A, 'env'), /Line 3 .* is not a NAME=value line/);
    w.put(w.user, profile(URL_A, 'has space'));
    refused(run([file], ORIGIN_A, 'env'), /is not printable ASCII/);
    w.put(w.user, `REIN_GATEWAY_URL=${URL_A}\n`);
    refused(run([file], ORIGIN_A, 'env'), /has no key/);
  });

  it('needs the files, the origin and the profile', () => {
    refused(spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script], { encoding: 'utf8' }), /needs the files/);
  });

  it('reads what the reader of the session start reads: the same origin and the same key', () => {
    const w = world();
    const cases: Array<[string, string]> = [
      [`REIN_GATEWAY_URL=http://localhost:8080/v1\nREIN_GATEWAY_KEY='${KEY}'\n`, KEY],
      [`\uFEFFexport REIN_GATEWAY_URL="${URL_A}"\r\nREIN_GATEWAY_KEY=${KEY}\r\n# a comment\r\n`, KEY],
      [`REIN_GATEWAY_URL=https://BÜCHER.example/x\nREIN_GATEWAY_KEY=${KEY}\nREIN_GATEWAY_KEY=sk-FAKE-last\n`, 'sk-FAKE-last'],
      ['REIN_GATEWAY_URL=https://gateway.example.com:444\nREIN_GATEWAY_KEY="sk-FAKE-with\'quote"\n', "sk-FAKE-with'quote"],
    ];
    for (const [text, key] of cases) {
      w.put(w.user, text);
      const read = readEnvProfiles({ root: w.root, userFile: w.user, env: GIT_ENV });
      const out = run([w.user], read.profiles[0]!.origin!.text, 'env');
      expect(out).toMatchObject({ status: 0, stdout: `${key}\n` });
    }
  });

  it('is importable by rein for token mode, with the same answers', () => {
    const w = world();
    const file = w.put(w.user, profile());
    expect(readProfileKey([file], ORIGIN_A, 'env', GIT_ENV)).toEqual({ key: KEY });
    expect(readProfileKey([file], 'https://other.example:443', 'env', GIT_ENV)).toMatchObject({ refused: expect.stringContaining('changed') });
  });
});
