/** Which `XDG_CONFIG_HOME` and `XDG_STATE_HOME` rein's folders follow. */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { home, ignoredFolderVariables, reinConfigDir, reinStateDir } from '../src/locations.js';
import { xdgFolder } from '../src/shared/xdg-folder.js';
import { tmpDir } from './fakes/tmp.js';

describe("rein's folders and the XDG variables", () => {
  const full = resolve('somewhere');

  it('follow a full path', () => {
    const env = { XDG_CONFIG_HOME: full, XDG_STATE_HOME: full };
    expect([reinConfigDir(env), reinStateDir(env), ignoredFolderVariables(env)]).toEqual([join(full, 'rein'), join(full, 'rein'), []]);
  });

  it.each(['config', './config', '../config', '.'])('use the default folder for the relative %s, and name the variable', (value) => {
    const env = { XDG_CONFIG_HOME: value, XDG_STATE_HOME: value };
    expect(reinConfigDir(env)).toBe(join(home(), '.config', 'rein'));
    expect(reinStateDir(env)).toBe(join(home(), '.local', 'state', 'rein'));
    expect(ignoredFolderVariables(env)).toEqual(['XDG_CONFIG_HOME', 'XDG_STATE_HOME']);
  });

  it('say nothing of a variable that is empty or not set', () => {
    expect(ignoredFolderVariables({ XDG_CONFIG_HOME: '' })).toEqual([]);
  });

  it('take a drive or a backslash as a full path on Windows alone', () => {
    for (const value of [String.raw`C:\Users\me`, 'C:/Users/me', String.raw`\\server\share`]) {
      expect([xdgFolder(value, true), xdgFolder(value, false)]).toEqual([value, undefined]);
    }
    expect(xdgFolder('C:config', true)).toBeUndefined();
  });
});

// The built rein. Skipped until `npm run build` has made dist/.
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

describe.skipIf(!existsSync(cli))('rein with a relative XDG variable', () => {
  it.each([
    ['en', 'rein: not using XDG_STATE_HOME: a relative path. The default folder is used.'],
    ['pt-BR', 'rein: sem usar XDG_STATE_HOME: é um caminho relativo. Vale a pasta padrão.'],
  ])('warns once, in %s, by name and not by value', (lang, said) => {
    const base = tmpDir('rein-xdg-');
    const env = { PATH: process.env.PATH, HOME: base, XDG_STATE_HOME: 'relative-state', REIN_LANG: lang };
    const run = spawnSync(process.execPath, [cli, '--version'], { cwd: base, env, encoding: 'utf8' });
    expect([run.status, run.stderr.trim()]).toEqual([0, said]);
    expect(existsSync(join(base, 'relative-state'))).toBe(false);
  });
});
