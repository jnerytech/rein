import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fakeProgram } from './fakes/program.js';
import { tmpDir } from './fakes/tmp.js';

// Loading rein's files is most of what a command costs: what `rein --version` and `rein note` load is counted here, so it
// does not grow back unseen. It runs the built CLI (`npm run build`).

const dist = join(import.meta.dirname, '..', 'dist');
const cli = join(dist, 'cli.js');

/** The files of rein and of its dependencies that one run loads, as paths under `dist/` or `node_modules/`. */
function loaded(args: string[], env: NodeJS.ProcessEnv = {}, input = ''): { files: string[]; stdout: string; stderr: string; status: number | null } {
  const base = tmpDir('rein-loads-');
  const list = join(base, 'loaded');
  const count = `data:text/javascript,${encodeURIComponent(
    `import{registerHooks}from'node:module';import{appendFileSync}from'node:fs';registerHooks({load(url,context,next){if(url.startsWith('file:'))appendFileSync(${JSON.stringify(list)},url+'\\n');return next(url,context)}})`,
  )}`;
  const run = spawnSync(process.execPath, ['--import', count, cli, ...args], {
    cwd: base,
    env: { PATH: process.env.PATH!, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: base, XDG_STATE_HOME: base, ...env },
    input,
    encoding: 'utf8',
    timeout: 60_000,
  });
  const root = pathToFileURL(join(dist, '..')).href;
  const files = readFileSync(list, 'utf8').trim().split('\n').map((url) => url.replace(`${root}/`, ''));
  return { files, stdout: run.stdout, stderr: run.stderr, status: run.status };
}

describe.skipIf(!existsSync(cli))('what a command loads', () => {
  const { version } = JSON.parse(readFileSync(join(dist, '..', 'package.json'), 'utf8')) as { version: string };

  it.each([['--version'], ['version']])('rein %s loads the entry and no command, text or dependency', (arg) => {
    const run = loaded([arg]);
    expect(run.stdout.trim()).toBe(version);
    expect(run.files.length).toBeLessThanOrEqual(10);
    expect(run.files.filter((file) => !file.startsWith('dist/') || /texts|team|menu/.test(file))).toEqual([]);
  });

  it('rein team status loads no menu, command line or other command', () => {
    const run = loaded(['team', 'status']);
    expect(run.stderr).toContain('rein: ');
    // The files it needs today, as for `note`.
    expect(run.files.length).toBeLessThanOrEqual(189);
    for (const not of ['dist/cli-commands.js', 'dist/interactive.js', 'dist/team/menu.js', 'dist/team/index.js', 'dist/profile-command.js', 'dist/team/start.js', 'dist/team/resume.js']) {
      expect(run.files).not.toContain(not);
    }
  });

  it('rein team status takes the language flags, and says what it has none to show in that language', () => {
    for (const flags of [['--pt'], ['--lang', 'pt-BR'], ['--lang=pt-BR']]) {
      const run = loaded(['team', 'status', ...flags]);
      const english = loaded(['team', 'status']);
      expect([run.status, run.files.includes('dist/cli-commands.js')]).toEqual([english.status, false]);
      expect(run.stderr).not.toBe(english.stderr);
      expect(run.stderr).toContain('Rode "rein help all"');
    }
  });

  it('a single session loads nothing of a team, a menu, a creator or another command', () => {
    const run = loaded(['--developer'], { REIN_CLAUDE_BIN: fakeProgram(join(tmpDir('rein-loads-claude-'), 'claude'), '#!/usr/bin/env node\n') });
    expect(run.status, run.stderr).toBe(0);
    // The files it needs today, as for `note`.
    expect(run.files.length).toBeLessThanOrEqual(122);
    // `team/hub.js` is where the hub's folder is.
    expect(run.files.filter((file) => /^dist\/(team|mcp)\/|^node_modules\//.test(file))).toEqual(['dist/team/hub.js']);
    for (const not of ['dist/interactive.js', 'dist/menu-command.js', 'dist/creator-command.js', 'dist/context-session.js', 'dist/profile-command.js', 'dist/prompts.js']) expect(run.files).not.toContain(not);
  });

  it('rein help loads no command', () => {
    const run = loaded(['help']);
    expect(run.status, run.stderr).toBe(0);
    for (const not of ['dist/solo-command.js', 'dist/interactive.js', 'dist/team/index.js']) expect(run.files).not.toContain(not);
  });

  // An update that was cut, for one: what cannot be loaded is said, and nothing was started or written before it.
  it.each([
    ['a session', ['--developer'], 'solo-command.js'],
    ['a team', ['team', '--members', 'developer'], 'team/index.js'],
    ['the menu of the project', ['project', 'store', 'external'], 'project-command.js'],
  ])('names a file of rein that is missing, before %s starts or writes anything', (_, args, file) => {
    const base = tmpDir('rein-loads-cut-');
    cpSync(dist, join(base, 'rein', 'dist'), { recursive: true });
    for (const name of ['package.json', 'personas', 'blocks']) cpSync(join(dist, '..', name), join(base, 'rein', name), { recursive: true });
    symlinkSync(join(dist, '..', 'node_modules'), join(base, 'rein', 'node_modules'), 'junction');
    rmSync(join(base, 'rein', 'dist', file));
    const claude = fakeProgram(join(base, 'claude'), `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(join(base, 'started'))}, '');\n`);
    const home = join(base, 'home');
    const run = spawnSync(process.execPath, [join(base, 'rein', 'dist', 'cli.js'), ...args], {
      cwd: base,
      // Without the log, which would be written in the home before anything is loaded (ADR 0035).
      env: { PATH: process.env.PATH!, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home, REIN_CLAUDE_BIN: claude, REIN_LOG: '0' },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/^rein: Cannot find module /);
    expect(run.stderr).toContain(file.split('/').at(-1));
    expect([existsSync(join(base, 'started')), existsSync(home)]).toEqual([false, false]);
  });

  it('rein note loads what writes a note, and no menu, command line or other command', () => {
    const run = loaded(['note'], { REIN_SOLO_PERSONA: 'developer' }, '');
    // The files it needs today; a new one is a reason to look, and then to raise this.
    expect(run.files.length).toBeLessThanOrEqual(183);
    for (const not of ['dist/cli-commands.js', 'dist/interactive.js', 'dist/team/commands.js', 'dist/team/menu.js', 'dist/team/index.js', 'dist/profile-command.js', 'dist/team/start.js', 'dist/team/resume.js']) {
      expect(run.files).not.toContain(not);
    }
  });
});
