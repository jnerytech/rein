#!/usr/bin/env node
// Writes the declarations the hub is type-checked against (mods/rein-hub/.claude-plugin/types, not in git) on a
// machine with no Claude account. Claude Code writes them when a session at a terminal loads the mod: this opens one
// with a home of its own, a key that is none and an address where nothing listens, waits for the files and ends it.
// Linux only, as the terminal comes from util-linux `script`; elsewhere `claude --plugin-dir mods/rein-hub` writes them.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'linux') {
  console.error('hub-types: Linux only. Load the mod once with `claude --plugin-dir mods/rein-hub` instead.');
  process.exit(1);
}

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const types = join(root, 'mods', 'rein-hub', '.claude-plugin', 'types');
const written = ['claude-code/index.d.ts', 'claude-code-mcp/index.d.ts', 'claude-code-tools/index.d.ts', 'tsconfig.json'];
// An older copy must not pass for a new one.
rmSync(types, { recursive: true, force: true });

const home = mkdtempSync(join(tmpdir(), 'rein-hub-types-'));
const log = join(home, 'session.log');
const key = 'no-account';
// What a first session would ask: the theme, the key and whether this folder is trusted.
writeFileSync(
  join(home, '.claude.json'),
  JSON.stringify({
    hasCompletedOnboarding: true,
    theme: 'dark',
    customApiKeyResponses: { approved: [key], rejected: [] },
    projects: { [root]: { hasTrustDialogAccepted: true } },
  }),
);
// Only these variables, so no login and no setting of the machine's reaches the session.
const env = {
  PATH: process.env.PATH,
  HOME: home,
  TERM: 'xterm-256color',
  ANTHROPIC_API_KEY: key,
  ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  DISABLE_AUTOUPDATER: '1',
};
// By its full path, not by PATH: util-linux puts it there.
const session = spawn('/usr/bin/script', ['-qefc', 'claude --plugin-dir mods/rein-hub', log], {
  cwd: root,
  env,
  detached: true,
  stdio: 'ignore',
});
let ended = false;
const exit = new Promise((resolve) => {
  session.once('error', resolve).once('exit', resolve);
}).then(() => (ended = true));

const complete = () => written.every((file) => existsSync(join(types, file)));
for (let waited = 0; !complete() && !ended && waited < 60_000; waited += 200) await sleep(200);
// The last file may still be on its way to the disk.
await sleep(1000);

const ok = complete();
if (!ok) console.error(existsSync(log) ? readFileSync(log, 'utf8').slice(-2000) : 'hub-types: `script` did not start.');
// The whole group, which is this script's own: it was started detached.
if (!ended) process.kill(-session.pid, 'SIGTERM');
await exit;
rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(ok ? `hub-types: written to ${types}` : 'hub-types: Claude Code did not write the types.');
process.exit(ok ? 0 : 1);
