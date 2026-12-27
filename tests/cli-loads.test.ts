import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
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
    expect(run.files.length).toBeLessThanOrEqual(177);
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

  it('rein note loads what writes a note, and no menu, command line or other command', () => {
    const run = loaded(['note'], { REIN_SOLO_PERSONA: 'developer' }, '');
    // The files it needs today; a new one is a reason to look, and then to raise this.
    expect(run.files.length).toBeLessThanOrEqual(171);
    for (const not of ['dist/cli-commands.js', 'dist/interactive.js', 'dist/team/commands.js', 'dist/team/menu.js', 'dist/team/index.js', 'dist/profile-command.js', 'dist/team/start.js', 'dist/team/resume.js']) {
      expect(run.files).not.toContain(not);
    }
  });
});
