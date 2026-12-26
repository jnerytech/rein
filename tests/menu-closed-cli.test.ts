import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tmpDir } from './fakes/tmp.js';

// Ctrl+D closes the input, so a menu's question is never answered: the built rein leaves as a cancel does, saying so. A
// preload tells it that its two streams are a terminal, and the key is written to the pipe.
// Skipped until `npm run build` has made dist/.

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const terminal = `data:text/javascript,${encodeURIComponent(
  'for (const s of [process.stdin, process.stdout]) Object.defineProperty(s, "isTTY", { value: true }); process.stdin.setRawMode = () => process.stdin;',
)}`;

describe.skipIf(!existsSync(cli))('a menu closed by Ctrl+D', () => {
  it.each([[[]], [['team']]])('cancels rein %j, says nothing was done, shows the cursor again and warns of nothing', (args) => {
    const base = tmpDir('rein-menu-closed-');
    const env = { PATH: process.env.PATH!, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: base, XDG_STATE_HOME: base, REIN_LANG: 'en', REIN_CLAUDE_BIN: process.execPath };
    const run = spawnSync(process.execPath, ['--import', terminal, cli, ...args], { cwd: base, env, input: '\x04', encoding: 'utf8', timeout: 30_000 });
    expect(run.stdout).toContain('rein');
    expect(run.stderr).not.toContain('top-level await');
    expect(run.stdout).toContain('Cancelled at the end of input (Ctrl+D): nothing was done.');
    expect(run.stdout.lastIndexOf('\u001b[?25h')).toBeGreaterThan(run.stdout.lastIndexOf('\u001b[?25l'));
    expect(run.status).toBe(130);
  });
});
