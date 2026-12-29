#!/usr/bin/env node
/**
 * Makes the images of the docs in docs/images/, again whenever the screens change:
 *
 *   npm run build && node scripts/docs-images.mjs [--keep]
 *
 * The screens are the real program's. For each language a team of rein runs with a real Claude Code, a real tmux and
 * a scripted model (docs-images/model.mjs), inside a bubblewrap sandbox with no network and none of your files: its
 * home is /home/ana, its project acme-shop. So nothing of the machine that runs this can reach an image. No account
 * is used. rein's logs are off there: Claude Code's line about its debug log would push the top of a screen away.
 * Linux only, with bwrap, tmux, git and `claude` on the PATH. --keep leaves the captured screens behind, and
 * DOCS_IMAGES_LANG=en makes one language only.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diagram, opencodeDiagram } from './docs-images/diagram.mjs';
import { animate, terminalSvg } from './docs-images/svg.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const OUT = join(ROOT, 'docs', 'images');
const LANGS = ['en', 'pt-BR'].filter((lang) => (process.env.DOCS_IMAGES_LANG ?? lang) === lang);

/** The titles and alt texts written inside the SVG files, per language. */
const TITLES = {
  en: {
    menu: 'The start menu of rein',
    started: 'The members start in the background, and the lead opens here',
    delegated: 'The lead delegated the task: one line above the prompt counts the members, the busy ones and the cost',
    working: 'The lead delegated the task: developer-01 is busy in the hub table',
    done: 'The lead reports the change that reviewer-01 verified',
    status: 'rein team status',
    worktrees: 'git worktree list shows the folder and branch of the developer',
    animation: 'From rein team to a verified change',
    command: 'Start a team from your terminal',
    request: 'Tell the lead what you want',
  },
  'pt-BR': {
    menu: 'O menu inicial do rein',
    started: 'Os membros iniciam em segundo plano, e a líder abre aqui',
    delegated: 'A líder delegou a tarefa: uma linha acima do prompt conta os membros, os ocupados e o custo',
    working: 'A líder delegou a tarefa: developer-01 aparece ocupado na tabela do hub',
    done: 'A líder relata a mudança que reviewer-01 verificou',
    status: 'rein team status',
    worktrees: 'git worktree list mostra a pasta e o branch do developer',
    animation: 'Do rein team à mudança verificada',
    command: 'Inicie uma equipe no seu terminal',
    request: 'Diga à líder o que você quer',
  },
};

function onPath(name) {
  const found = (process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, name)).find((file) => existsSync(file));
  if (!found) throw new Error(`docs-images: ${name} is not on the PATH`);
  return realpathSync(found);
}

/** The folders one language's scene sees as /home/ana and /etc, with a Claude Code set up for the scripted model. */
function prepare(work) {
  for (const dir of ['etc', 'bin', 'out', 'home/.claude', 'home/code/acme-shop']) mkdirSync(join(work, dir), { recursive: true });
  const put = (file, text, mode) => writeFileSync(join(work, file), text, { mode });
  put('etc/passwd', `ana:x:${process.getuid()}:${process.getgid()}:Ana:/home/ana:/bin/bash\n`);
  put('etc/group', `ana:x:${process.getgid()}:\n`);
  put('etc/hosts', '127.0.0.1 localhost demo api.acme.test\n');
  put('bin/rein', '#!/bin/sh\nexec /opt/node/bin/node /opt/rein/dist/cli.js "$@"\n', 0o755);
  // rein asks once to add its plugin to Claude Code: the pictures show the menu of who has it.
  mkdirSync(join(work, 'home/.config/rein'), { recursive: true });
  put('home/.config/rein/config.json', JSON.stringify({ setupPlugin: 'installed' }));
  put('home/.gitconfig', '[user]\n\tname = Ana\n\temail = ana@example.com\n[init]\n\tdefaultBranch = main\n');
  const env = { ANTHROPIC_BASE_URL: 'http://api.acme.test:8080', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' };
  put('home/.claude/settings.json', JSON.stringify({ apiKeyHelper: 'echo demo-key', env, theme: 'dark', skipDangerousModePermissionPrompt: true }));
  put('home/.claude.json', JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', bypassPermissionsModeAccepted: true, projects: { '/home/ana/code/acme-shop': { hasTrustDialogAccepted: true } } }));
}

/** Runs the scene of one language in a sandbox where only these folders exist. */
function play(work, lang) {
  const node = dirname(dirname(realpathSync(process.execPath)));
  const bind = (from, to) => ['--ro-bind', from, to];
  const args = [
    '--unshare-all', '--die-with-parent', '--hostname', 'demo',
    ...bind('/usr', '/usr'), '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/sbin', '/sbin',
    ...bind('/etc/ld.so.cache', '/etc/ld.so.cache'), ...bind('/etc/alternatives', '/etc/alternatives'),
    ...['passwd', 'group', 'hosts'].flatMap((name) => bind(join(work, 'etc', name), `/etc/${name}`)),
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
    '--dir', '/home', '--bind', join(work, 'home'), '/home/ana',
    ...bind(node, '/opt/node'), ...bind(onPath('claude'), '/opt/bin/claude'), ...bind(join(work, 'bin'), '/opt/wrap'),
    ...bind(ROOT, '/opt/rein'), '--bind', join(work, 'out'), '/out',
    '--clearenv',
    ...Object.entries({ HOME: '/home/ana', USER: 'ana', SHELL: '/bin/bash', LANG: 'C.UTF-8', TERM: 'xterm-256color', COLORTERM: 'truecolor', REIN_UPDATE_NOTICE: 'off', REIN_LOG: '0', PATH: '/opt/wrap:/opt/bin:/opt/node/bin:/usr/bin' }).flatMap(([name, value]) => ['--setenv', name, value]),
    '--chdir', '/home/ana/code/acme-shop',
    '/opt/node/bin/node', '/opt/rein/scripts/docs-images/drive.mjs', lang,
  ];
  const scene = spawnSync(onPath('bwrap'), args, { stdio: 'inherit', timeout: 300_000 });
  if (scene.status !== 0) throw new Error(`docs-images: the ${lang} scene failed (${scene.status ?? scene.signal}); see ${work}/out`);
  // The scene takes about 26 answers. Many more mean a session went round in circles, and the pictures would show it.
  const answers = readFileSync(join(work, 'out', 'model.log'), 'utf8').trim().split('\n').length;
  if (answers > 40) throw new Error(`docs-images: the ${lang} scene took ${answers} model answers, not about 26; see ${work}/out/model.log`);
}

function render(work, lang) {
  const titles = TITLES[lang];
  const read = (name) => readFileSync(join(work, 'out', `${name}.ansi`), 'utf8');
  const write = (name, svg) => writeFileSync(join(OUT, `${name}.${lang}.svg`), svg);
  const shot = (name, file, title) => write(name, terminalSvg(read(file), title));
  // A long team name wraps a line, and the top of the README's first picture scrolls out.
  if (!read('team-4-line').includes('Claude Code')) throw new Error('docs-images: the team name drawn is too long for the first picture; run again');
  shot('menu', 'menu', titles.menu);
  shot('team-working', 'team-4-working', titles.working);
  shot('team-delegated', 'team-4-line', titles.delegated);
  shot('team-done', 'team-5-done', titles.done);
  shot('team-status', 'status', titles.status);
  shot('worktrees', 'worktrees', titles.worktrees);
  const frames = [
    [read('team-1-command'), titles.command, 2.5],
    // What the command printed before it opened the lead: the screen left behind, cut there.
    [read('start-output').split(/(?<=(?:Starting the lead|Iniciando a líder)[^\n]*\n)/)[0], titles.started, 3.5],
    [read('team-3-request'), titles.request, 2.5],
    [read('team-4-working'), titles.working, 4],
    [read('team-5-done'), titles.done, 6],
  ];
  write('team-session', animate(frames, titles.animation));
}

if (process.platform !== 'linux') throw new Error('docs-images: Linux only (bubblewrap)');
if (!existsSync(join(ROOT, 'dist', 'cli.js'))) throw new Error('docs-images: run npm run build first');
mkdirSync(OUT, { recursive: true });
for (const lang of LANGS) {
  const work = mkdtempSync(join(tmpdir(), 'rein-docs-images-'));
  prepare(work);
  play(work, lang);
  render(work, lang);
  if (process.argv.includes('--keep')) console.log(`docs-images: screens kept in ${work}/out`);
  else rmSync(work, { recursive: true, force: true });
  writeFileSync(join(OUT, `how-a-team-works.${lang}.svg`), diagram(lang));
  writeFileSync(join(OUT, `opencode-member.${lang}.svg`), opencodeDiagram(lang));
}
console.log(`docs-images: written to ${OUT}`);
