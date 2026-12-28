import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messageLines, type Message } from '../src/message.js';
import { MENU_TEXTS, type MenuTexts } from '../src/menu-texts.js';
import { tmpDir } from './fakes/tmp.js';

/*
 * Each converted screen in both languages (ADR 0032): at most 80 columns but for its commands, and the same parts with
 * the same number of rows and commands. A step adds its screens here.
 */
const SCREENS: [string, (texts: MenuTexts) => Message][] = [
  ['a team of an older rein that 0.56.0 resumes', (t) => t.teamErrors.olderRunShown('shop-old-01', 5)],
  ['a team of an older rein that no recent rein resumes', (t) => t.teamErrors.olderRunShown('shop-old-01', 1)],
];

const shape = ({ mark, rows, text, next }: Message) => ({ mark, rows: rows?.length ?? 0, text: text?.length ?? 0, next: next?.map((one) => one.commands.length) ?? [] });

describe.each(SCREENS)('the screen of %s', (_, screen) => {
  it('has the same shape in English and in Portuguese', () => {
    expect(shape(screen(MENU_TEXTS['pt-BR']))).toEqual(shape(screen(MENU_TEXTS.en)));
  });

  it.each(['en', 'pt-BR'] as const)('fits 80 and 50 columns in %s, but for the commands', (lang) => {
    const message = screen(MENU_TEXTS[lang]);
    const commands = message.next?.flatMap((one) => one.commands) ?? [];
    for (const width of [80, 50]) {
      const lines = messageLines(message, { width, colour: false, unicode: true });
      expect(lines.filter((line) => [...line].length > width && !commands.includes(line.trim()))).toEqual([]);
      // Each command is alone on its line, whole.
      for (const command of commands) expect(lines.map((line) => line.trim())).toContain(command);
    }
  });
});

const cli = join(import.meta.dirname, '..', 'dist', 'cli.js');

/** The built CLI on a record of an older rein, through a pipe. */
function refused(args: string[], version: number) {
  const base = tmpDir('rein-screen-');
  const teams = join(base, 'rein', 'teams');
  mkdirSync(teams, { recursive: true });
  writeFileSync(join(teams, 'shop-old-01.json'), JSON.stringify({ run: 'shop-old-01', schemaVersion: version, cwd: base, startedAt: '2026-12-01T10:00:00.000Z' }));
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: base,
    env: { PATH: process.env.PATH!, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: base, XDG_STATE_HOME: base },
    encoding: 'utf8',
    timeout: 60_000,
  });
}

describe.skipIf(!existsSync(cli))('the refusal of a team of an older rein, from the command line', () => {
  const screen = [
    'rein: This rein cannot open team shop-old-01: an older version made it.',
    '',
    '  Nothing is lost. (Record version 5.)',
    '',
    '  To keep working with it, go back to the older version:',
    '    npm install -g @jnerytech/rein@0.56.0',
    '    rein team resume shop-old-01',
    '',
    '  Or, to move it to this version, follow this guide:',
    '    https://github.com/jnerytech/rein/blob/main/docs/en/migrate-team.md',
    '',
    '  Only if you no longer need it: close any tmux session it left (tmux ls lists them), then delete its record for good:',
    '    rein team prune shop-old-01',
  ].join('\n');

  it('is shown in its parts on stderr, with the exit code of a refusal and no line about the help', () => {
    const run = refused(['team', 'resume', 'shop-old-01'], 5);
    expect([run.status, run.stdout, run.stderr]).toEqual([2, '', `${screen}\n`]);
  });

  it('is what status says, on stdout', () => {
    const run = refused(['team', 'status', 'shop-old-01'], 5);
    expect([run.status, run.stdout, run.stderr]).toEqual([0, `${screen.replace('rein: ', '')}\n`, '']);
  });
});
