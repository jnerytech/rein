/**
 * Plays the scene of the screenshots inside the sandbox that `scripts/docs-images.mjs` builds, and keeps each screen
 * as text with its colors (`/out/<name>.ansi`). The "user's terminal" is a pane of a tmux server of this script's own;
 * rein starts its sessions in another one, both inside the sandbox.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { SCENE, startModel } from './model.mjs';

const [lang] = process.argv.slice(2);
const words = SCENE[lang];
const flag = lang === 'en' ? '' : ' --pt';
const SOCKET = join(mkdtempSync(join(tmpdir(), 'rein-docs-')), 'terminal.sock');
const PROJECT = '/home/ana/code/acme-shop';
const GATE = '/out/go';
// Claude Code asks for 110 columns to show its diff panel.
const SIZE = { columns: 112, rows: 38 };

const run = (command, args, options = {}) => execFileSync(command, args, { encoding: 'utf8', ...options });
const tmux = (...args) => run('tmux', ['-S', SOCKET, '-f', '/dev/null', ...args]);
const screen = () => tmux('capture-pane', '-e', '-p', '-t', 'user');
const plain = () => tmux('capture-pane', '-p', '-t', 'user');

/** Waits until the screen matches, then lets it settle. */
async function seen(pattern, { timeout = 90_000, settle = 1500 } = {}) {
  for (const end = Date.now() + timeout; !pattern.test(plain()); await sleep(250)) {
    if (Date.now() > end) throw new Error(`the screen never showed ${pattern}:\n${plain()}`);
  }
  await sleep(settle);
}

/** The server rein runs the team in: the default one of the sandbox, named so that no command goes to `$TMUX`. */
const teamTmux = (...args) => run('tmux', ['-L', 'default', ...args], { env: { ...process.env, TMUX: '' } });

function keep(name) {
  if (plain().includes('focus-events')) throw new Error(`${name}: Claude Code's warning about tmux is on screen`);
  writeFileSync(`/out/${name}.ansi`, screen());
}
const press = (...keys) => tmux('send-keys', '-t', 'user', ...keys);

/** Types a text and then presses Enter alone: an Enter sent with a long text becomes a line break in Claude Code. */
async function type(text, { enter = true } = {}) {
  tmux('send-keys', '-t', 'user', '-l', text);
  await sleep(700);
  if (enter) press('Enter');
}

function makeProject() {
  const cart = 'export function total(items) {\n  return items.reduce((sum, i) => sum + i.price * i.quantity, 0);\n}\n';
  const test = "import { test } from 'node:test';\nimport assert from 'node:assert';\nimport { total } from '../src/cart.js';\n\ntest('adds up the cart', () => {\n  assert.equal(total([{ price: 5, quantity: 2 }]), 10);\n});\n";
  mkdirSync(`${PROJECT}/src`, { recursive: true });
  mkdirSync(`${PROJECT}/tests`);
  writeFileSync(`${PROJECT}/README.md`, '# acme-shop\n\nA small shop: a cart and its checkout.\n');
  writeFileSync(`${PROJECT}/package.json`, '{ "name": "acme-shop", "type": "module", "scripts": { "test": "node --test" } }\n');
  writeFileSync(`${PROJECT}/src/cart.js`, cart);
  writeFileSync(`${PROJECT}/tests/cart.test.js`, test);
  for (const args of [['init', '-q'], ['add', '-A'], ['commit', '-qm', 'Start the shop']]) run('git', args, { cwd: PROJECT });
}

/** The first start of a project installs rein's memory files and asks about its context: neither is the team's scene. */
function settleProject() {
  run('rein', ['memory', 'install'], { cwd: PROJECT });
  run('script', ['-qec', 'rein context decline', '/dev/null'], { cwd: PROJECT, input: 'y\n' });
}

/** A new terminal in the project, with a short prompt and nothing on screen. */
async function terminal() {
  tmux('new-session', '-d', '-s', 'user', '-x', String(SIZE.columns), '-y', String(SIZE.rows), '-c', PROJECT, 'env -u TMUX -u TMUX_PANE bash --norc --noprofile');
  tmux('set-option', '-g', 'status', 'off');
  await sleep(500);
  await type(String.raw`PS1='\[\e[1;32m\]ana@demo\[\e[0m\]:\[\e[1;34m\]\w\[\e[0m\]$ '; clear`);
  await seen(/ana@demo.*\$/, { settle: 500 });
}

const end = () => tmux('kill-session', '-t', 'user');

/** Empties the screen, so a picture starts at its command. */
async function clear() {
  await type('clear');
  await seen(/^ana@demo[^\n]*\$\s*$/, { settle: 500 });
}

makeProject();
const model = await startModel({ lang, gate: GATE, log: (line) => appendFileSync('/out/model.log', `${line}\n`) });

// The start menu, as a project nobody has used rein in sees it: the row that sets it up comes first.
await terminal();
await type(`rein${flag}`);
await seen(/◆/);
keep('menu');
press('C-c');
await sleep(500);
end();
settleProject();

// Claude Code now and then warns under its prompt when focus events are off in its tmux server, and a picture keeps
// the warning. A session of this script keeps the server up: a configuration file would take rein's status bar away.
teamTmux('new-session', '-d', '-s', 'focus', 'sleep infinity', ';', 'set-option', '-g', 'focus-events', 'on');

// A team, from the command to the verified change.
await terminal();
await type(`rein team --members developer,reviewer${flag}`, { enter: false });
keep('team-1-command');
press('Enter');
await seen(/bypass permissions on/);
await seen(lang === 'pt-BR' ? /reviewer-01\s+ocioso/ : /reviewer-01\s+idle/, { settle: 6000 });
await type(words.request, { enter: false });
keep('team-3-request');
const header = screen().split('\n').find((line) => line.includes('Claude Code'));
if (!header) throw new Error('docs-images: Claude Code\'s first line is not on the screen before the request');
press('Enter');
await seen(lang === 'pt-BR' ? /developer-01\s+ocupado/ : /developer-01\s+busy/, { settle: 9000 });
keep('team-4-working');
// The README's first picture: in a shorter terminal the hub starts on its one line, under 30 rows.
tmux('resize-window', '-t', 'user', '-y', '30');
await seen(/│ \/team/);
// Claude Code's first line may have just scrolled away: put back the one of the same session.
const shorter = screen();
writeFileSync('/out/team-4-line.ansi', shorter.includes('Claude Code') ? shorter : `${header}\n${shorter}`);
tmux('resize-window', '-t', 'user', '-y', String(SIZE.rows));
await seen(lang === 'pt-BR' ? /developer-01\s+ocupado/ : /developer-01\s+busy/);
writeFileSync(GATE, '');
await seen(lang === 'en' ? /Should I add a devops/ : /membro devops/, { timeout: 120_000, settle: 8000 });
keep('team-5-done');

// Leave the lead running, and look at the team from the terminal.
press('C-b', 'd');
await seen(/ana@demo[^\n]*\$\s*$/m);
keep('start-output');
// Lists with full paths and session names: wider, so no line wraps.
tmux('resize-window', '-t', 'user', '-x', '128');
await clear();
await type('rein team status');
await seen(/reviewer-01.*\n[\s\S]*\$\s*$/);
keep('status');
await clear();
await type('git worktree list');
await seen(/locked[\s\S]*ana@demo/);
keep('worktrees');
tmux('resize-window', '-t', 'user', '-x', String(SIZE.columns));
run('rein', ['team', 'stop'], { cwd: PROJECT, env: { ...process.env, TMUX: '' } });
teamTmux('kill-session', '-t', 'focus');
// The last session of this server: ending it ends the server.
end();
model.close();
process.exit(0);
