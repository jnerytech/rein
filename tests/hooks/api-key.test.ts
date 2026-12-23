import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { apiKeyCommand } from '../../src/connection.js';
import { write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';
import { WINDOWS } from '../fakes/machine.js';

// The apiKeyHelper rein passes for a user whose settings.json has one (ADR 0012, section 10): a script that
// reads the helper from that file, so the helper's text, which may hold a key, is never in an argument.
// Every key is a fake one.

// By its path, not the current folder's: a test starts in a folder of its own (tests/setup-env.ts).
const script = fileURLToPath(new URL('../../src/hooks/api-key.ts', import.meta.url));

const run = (file: string, address = '') => {
  const out = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script, file, address], { encoding: 'utf8' });
  return { ...out, stdout: out.stdout.replace(/\r\n/g, '\n') };
};

// The helper runs in the system's shell, as Claude Code runs it: `cmd.exe` on Windows.
const FAILS = WINDOWS ? 'echo partial& exit 3' : 'echo partial; exit 3';

describe('the apiKeyHelper script', () => {
  it("prints what the user's helper prints, and exits with its code", () => {
    const dir = tmpDir('rein-helper-');
    write(join(dir, 'ok.json'), JSON.stringify({ apiKeyHelper: 'echo sk-fake-from-helper' }));
    expect(run(join(dir, 'ok.json'))).toMatchObject({ status: 0, stdout: 'sk-fake-from-helper\n' });
    write(join(dir, 'fails.json'), JSON.stringify({ apiKeyHelper: FAILS }));
    expect(run(join(dir, 'fails.json'))).toMatchObject({ status: 3, stdout: 'partial\n' });
  });

  it('fails with a fixed message that holds nothing of the file when there is no helper or the file is damaged', () => {
    const dir = tmpDir('rein-helper-');
    write(join(dir, 'none.json'), '{}');
    write(join(dir, 'bad.json'), '{"apiKeyHelper": "echo sk-fake-in-bad-file"');
    for (const file of ['none.json', 'bad.json', 'missing.json']) {
      const out = run(join(dir, file));
      expect(out.status).toBe(1);
      expect(out.stdout).toBe('');
      expect(out.stderr).toMatch(/^rein: /);
      expect(out.stderr).not.toContain('sk-fake');
    }
  });

  it('gives no key when the address in the file is not the one the session started with, and says to open it again', () => {
    const dir = tmpDir('rein-helper-');
    const gateway = (url: string) => JSON.stringify({ env: { ANTHROPIC_BASE_URL: url }, apiKeyHelper: 'echo sk-fake-from-helper' });
    write(join(dir, 'a.json'), gateway('https://gw.example.com'));
    expect(run(join(dir, 'a.json'), 'https://gw.example.com')).toMatchObject({ status: 0, stdout: 'sk-fake-from-helper\n' });
    // The address changed after the session started (a key that follows an address is the risk), or was added or removed.
    for (const [content, started] of [
      [gateway('https://other.example.com'), 'https://gw.example.com'],
      [gateway('https://gw.example.com'), ''],
      [JSON.stringify({ apiKeyHelper: 'echo sk-fake-from-helper' }), 'https://gw.example.com'],
    ] as const) {
      write(join(dir, 'b.json'), content);
      const out = run(join(dir, 'b.json'), started);
      expect(out.status).toBe(1);
      expect(out.stdout).toBe('');
      expect(out.stderr).toMatch(/Open the session again/);
      expect(out.stderr).not.toContain('sk-fake');
    }
  });

  it('is named by a command that has the path of the file and not the helper', () => {
    const command = apiKeyCommand("/home/me/it's here/settings.json", 'https://gw.example.com', '/usr/bin/node', '/opt/rein/dist/hooks/api-key.js', 'linux');
    expect(command).toBe(`/usr/bin/node /opt/rein/dist/hooks/api-key.js '/home/me/it'\\''s here/settings.json' https://gw.example.com`);
  });
});
