import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { editorCommand } from '../src/editor-command.js';
import { tmpDir } from './fakes/tmp.js';

const FILE = 'C:\\repo\\.rein\\personas\\en\\all.md';
const ENV = { SystemRoot: 'C:\\Windows', Path: '.;tools;;C:\\bin;"C:\\Program Files\\VS Code\\bin"' };

/** `editorCommand` on Windows, on a disk that holds `files` and no other. */
const windows = (env: NodeJS.ProcessEnv, ...files: string[]) => editorCommand(FILE, { ...ENV, ...env }, 'win32', (path) => files.includes(path));

describe('the editor on Linux and macOS', () => {
  it.each(['linux', 'darwin'] as const)('runs through /bin/sh, VISUAL before EDITOR, else vi (%s)', (platform) => {
    expect(editorCommand('/a b.md', { VISUAL: 'code --wait', EDITOR: 'nano' }, platform)).toMatchObject({ command: '/bin/sh', args: ['-c', 'code --wait "$@"', 'code --wait', '/a b.md'] });
    expect(editorCommand('/a.md', { EDITOR: 'nano' }, platform).name).toBe('nano');
    expect(editorCommand('/a.md', {}, platform).args).toEqual(['-c', 'vi "$@"', 'vi', '/a.md']);
  });
});

describe('the editor on Windows', () => {
  it('is Notepad when neither variable names one', () => {
    for (const env of [{}, { VISUAL: '', EDITOR: '  ' }]) {
      expect(windows(env)).toMatchObject({ name: 'notepad', command: 'C:\\Windows\\System32\\notepad.exe', args: [FILE] });
    }
  });

  it('is looked up in the full-path folders of PATH, VISUAL before EDITOR, and gets the file as one argument', () => {
    expect(windows({ VISUAL: 'vim -n', EDITOR: 'nano' }, 'C:\\bin\\vim.exe', 'C:\\bin\\nano.exe')).toMatchObject({ command: 'C:\\bin\\vim.exe', args: ['-n', FILE] });
    expect(windows({ EDITOR: 'nano.EXE' }, 'C:\\bin\\nano.EXE').command).toBe('C:\\bin\\nano.EXE');
  });

  it('may be a full path in double quotes, with arguments', () => {
    const program = 'C:\\Program Files\\Notepad++\\notepad++.exe';
    const run = windows({ EDITOR: `"${program}" -multiInst "-n 1"` }, program);
    expect(run).toMatchObject({ command: program, args: ['-multiInst', '-n 1', FILE] });
    expect(run.windowsVerbatimArguments).toBeUndefined();
  });

  it('is never a program of the current folder', () => {
    // The disk answers yes to every relative name: none may be asked for.
    const relative = (path: string): boolean => !/^[A-Za-z]:\\/.test(path);
    for (const editor of ['vim', 'vim.exe', '.\\vim.exe', 'tools\\vim', 'C:vim.exe', '\\tools\\vim.exe', '/usr/bin/vim']) {
      expect(() => editorCommand(FILE, { ...ENV, EDITOR: editor }, 'win32', relative), editor).toThrow('was not found');
    }
  });

  it('skips the folders of PATH that are not full paths', () => {
    const asked: string[] = [];
    const env = { ...ENV, Path: '.;bin;C:bin;\\bin;;"C:\\a b"', EDITOR: 'vim' };
    expect(() => editorCommand(FILE, env, 'win32', (path) => (asked.push(path), false))).toThrow('was not found');
    expect(asked).toEqual(['.com', '.exe', '.bat', '.cmd'].map((extension) => `C:\\a b\\vim${extension}`));
  });

  it('takes a full path with spaces and no quotes, when the whole value is a program', () => {
    const program = 'C:\\Program Files\\Notepad++\\notepad++.exe';
    expect(windows({ EDITOR: program }, program)).toMatchObject({ command: program, args: [FILE] });
  });

  it('runs a batch file through cmd.exe, with the two paths in variables and never in its line', () => {
    const program = 'C:\\Program Files\\VS Code\\bin\\code.cmd';
    const file = 'C:\\a b & c ^ (d) !e\\all.md';
    const run = editorCommand(file, { ...ENV, VISUAL: 'code --wait "--x=a b" "C:\\d e\\"', rein_edit_file: 'inherited' }, 'win32', (path) => path === program);
    expect(run.command).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(run.args).toEqual(['/d', '/v:off', '/s', '/c', '""%REIN_EDIT_PROGRAM%" --wait "--x=a b" "C:\\d e\\\\" "%REIN_EDIT_FILE%""']);
    expect(run.env).toMatchObject({ REIN_EDIT_PROGRAM: program, REIN_EDIT_FILE: file, NoDefaultCurrentDirectoryInExePath: '1' });
    expect(run.env).not.toHaveProperty('rein_edit_file');
    expect(run.windowsVerbatimArguments).toBe(true);
  });

  it('refuses a % in the path for a batch file only', () => {
    const file = 'C:\\%PATH%\\all.md';
    const run = (program: string) => editorCommand(file, { ...ENV, EDITOR: 'ed' }, 'win32', (path) => path === program);
    expect(() => run('C:\\bin\\ed.cmd')).toThrow('could read the %');
    expect(() => run('C:\\bin\\ed.bat')).toThrow('could read the %');
    expect(run('C:\\bin\\ed.exe').args).toEqual([file]);
  });

  it('refuses a control character in the editor or in the path, and shows it escaped', () => {
    expect(() => windows({ EDITOR: 'vim\ncalc' }, 'C:\\bin\\vim.exe')).toThrow('"vim\\x0acalc" has a control character');
    expect(() => editorCommand('C:\\a\r\\all.md', ENV, 'win32', () => true)).toThrow('C:\\a\\x0d\\all.md');
  });

  it('finds cmd.exe and Notepad under SystemRoot only', () => {
    for (const SystemRoot of [undefined, 'Windows']) {
      expect(() => editorCommand(FILE, { SystemRoot }, 'win32')).toThrow('SystemRoot');
      expect(() => editorCommand(FILE, { ...ENV, SystemRoot, EDITOR: 'ed' }, 'win32', (path) => path.endsWith('ed.cmd'))).toThrow('SystemRoot');
    }
  });

  it('refuses an editor that is not there, and a quote that is not closed', () => {
    expect(() => windows({ EDITOR: 'vim' })).toThrow('the editor "vim" was not found');
    expect(() => windows({ EDITOR: '"C:\\bin\\vim.exe' }, 'C:\\bin\\vim.exe')).toThrow('quote that is not closed');
  });
});

describe('the editor that starts on this machine', () => {
  const onWindows = process.platform === 'win32';
  // A batch file is refused a `%`; `mkdir planted` would run if a name were read as a command.
  const folders = {
    program: ["a & b (c) %PATH% ^! 'd' é", 'x & mkdir planted'],
    'batch file': ["a & b ^ (c) !d 'e' é", 'x & mkdir planted'],
  };

  it.each((onWindows ? (['program', 'batch file'] as const) : (['program'] as const)).flatMap((kind) => folders[kind].map((folder) => [kind, folder] as const)))(
    'gets the file as one argument, whatever its name holds (%s, %s)',
    (kind, name) => {
      const dir = tmpDir('rein-editor-');
      mkdirSync(join(dir, name));
      const file = join(dir, name, 'all.md');
      const got = join(dir, 'got.json');
      const script = join(dir, 'got.mjs');
      writeFileSync(script, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(got)}, JSON.stringify(process.argv.slice(2)));\n`);
      let editor = `"${process.execPath}" "${script}" --wait`;
      if (kind === 'batch file') {
        writeFileSync(join(dir, name, 'ed.cmd'), `@"${process.execPath}" "${script}" %*\r\n`);
        editor = `"${join(dir, name, 'ed.cmd')}" --wait`;
      }
      const run = editorCommand(file, { ...process.env, VISUAL: editor });
      expect(spawnSync(run.command, run.args, { cwd: dir, env: run.env, windowsVerbatimArguments: run.windowsVerbatimArguments, stdio: 'ignore' }).status).toBe(0);
      expect(JSON.parse(readFileSync(got, 'utf8'))).toEqual(['--wait', file]);
      expect(existsSync(join(dir, 'planted'))).toBe(false);
    },
  );
});
