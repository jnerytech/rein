/** The printed commands, pasted in the PowerShell of native Windows: what the program receives is what rein meant. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatCommand, inFolder, withEnv } from '../src/command.js';
import { tmpDir } from './fakes/tmp.js';

const windows = process.platform === 'win32';
/** Windows PowerShell, which every Windows has, and PowerShell 7 where it is installed. */
const shells: [string, string][] = !windows
  ? []
  : [
      ['Windows PowerShell', join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')],
      ...(process.env.PATH ?? '')
        .split(delimiter)
        .map((folder): [string, string] => ['PowerShell 7', join(folder, 'pwsh.exe')])
        .filter(([, file]) => existsSync(file))
        .slice(0, 1),
    ];

const CASES = [
  'plain',
  '',
  'a b',
  "it's ’typographic’",
  'C:\\a b\\',
  '{"a":"b c"}',
  JSON.stringify({ hooks: [{ command: `"C:\\Program Files\\node.exe" 'x y' || exit 2` }], dir: 'C:\\' }),
  'say "hi there" now',
  'a,b',
  '@x',
  '$env:PATH',
  '-a.b',
  '--',
  'x;y & z | <w>',
  'ação',
  // Hidden characters, which are written by their numbers.
  '\u001b]0;title\u0007 a\nb "c"',
];

describe.runIf(windows)('a printed command in PowerShell', () => {
  it.each(shells)('%s hands the program each argument, the variables and the folder, and leaves the session as it was', (_name, shell) => {
    const dir = tmpDir();
    const program = join(dir, 'program.cjs');
    writeFileSync(program, "require('node:fs').writeFileSync(process.env.OUT, JSON.stringify([process.argv.slice(2), process.env.REIN_X, process.cwd()]));");
    const out = join(dir, 'out.json');
    const after = join(dir, 'after.txt');
    const line = formatCommand(process.execPath, [program, ...CASES], undefined, undefined, 'powershell');
    // One the session did not have, one it had, and an empty value.
    const set: [string, string][] = [['REIN_X', "x 'y' z"], ['REIN_KEPT', 'other'], ['REIN_EMPTY', '']];
    const script = [
      `$env:OUT = '${out}'`,
      "$env:REIN_KEPT = 'mine'",
      withEnv(set, inFolder(dir, line, 'powershell'), 'powershell'),
      // A folder that is gone fails the line: the variables still come back.
      `try { ${withEnv(set, inFolder(join(dir, 'gone'), line, 'powershell'), 'powershell')} } catch {}`,
      `Set-Content -LiteralPath '${after}' -Value "$env:REIN_X|$env:REIN_KEPT|$env:REIN_EMPTY|$((Get-Location).Path)|$PSNativeCommandArgumentPassing" -Encoding UTF8`,
    ];
    const file = join(dir, 'paste.ps1');
    // With the mark, Windows PowerShell reads the file as UTF-8.
    writeFileSync(file, `﻿${script.join('\r\n')}\r\n`);

    execFileSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { cwd: process.env.SystemRoot, stdio: 'pipe' });

    const [args, variable, cwd] = JSON.parse(readFileSync(out, 'utf8')) as [string[], string, string];
    expect(args).toEqual(CASES.map((arg) => (arg.startsWith('{') ? expect.any(String) : arg)));
    for (const [i, arg] of CASES.entries()) if (arg.startsWith('{')) expect(JSON.parse(args[i]!)).toEqual(JSON.parse(arg));
    expect(variable).toBe("x 'y' z");
    expect(cwd.toLowerCase()).toBe(dir.toLowerCase());
    const [left, kept, empty, at] = readFileSync(after, 'utf8').replace('﻿', '').split('|');
    expect([left, kept, empty]).toEqual(['', 'mine', '']);
    expect(at!.toLowerCase()).toBe(process.env.SystemRoot!.toLowerCase());
  }, 120_000);
});
