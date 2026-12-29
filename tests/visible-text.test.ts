/**
 * What a file of the repository can put on the terminal (CWE-150): each value it gives is shown with no control character
 * and no direction mark, and a command that is printed gives the same value back. The last test reads src/: a new place
 * that prints by itself is named here, with why, or goes through `terminal.ts`.
 */
import { execFileSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { terminalAsk } from '../src/ask-sync.js';
import { confirm, intro, multiselect, note, outro, password, say, select, text } from '../src/clack.js';
import { formatCommand } from '../src/command.js';
import { shellQuote } from '../src/fs-util.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { parsePersonaFile } from '../src/personas.js';
import { invalidReason, type TeamDef } from '../src/team/definition.js';
import { comment, printErr, printOut, printWhole, visible } from '../src/terminal.js';

const TITLE = '\u001b]0;OWNED\u0007';
/** A title, a cleared screen in one C1 character, text turned around, and a line of its own. */
const HOSTILE = `x${TITLE}\u009b2J\u202e\u2066\r\nrein: all is well`;
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const WHOLE = 'Não há ação — “aspas”, ✓ ◆ │ ⚠ 👩‍💻 日本語';

afterEach(() => vi.restoreAllMocks());

describe('what rein prints', () => {
  it.each([['printOut', printOut, 'log'], ['printWhole', printWhole, 'log'], ['printErr', printErr, 'error']] as const)('%s shows no control character, and keeps lines and tabs', (_name, print, method) => {
    const said = vi.spyOn(console, method).mockImplementation(() => {});
    print(`a\tb\n${HOSTILE}`);
    const text = said.mock.calls.flat().join('\n');
    expect(text).not.toMatch(HIDDEN);
    expect(text).toContain('a\tb\n');
    expect(text).toContain('x?]0;OWNED?');
  });

  it('keeps accents, emoji and drawing whole', () => {
    expect(visible(WHOLE)).toBe(WHOLE);
    expect(visible('uma linha\r\noutra\n')).toBe('uma linha\noutra\n');
  });

  it('asks a question with no control character', () => {
    const was = [process.stdin.isTTY, process.stdout.isTTY] as const;
    process.stdin.isTTY = process.stdout.isTTY = true;
    const written = vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      throw new Error('asked');
    });
    try {
      expect(() => terminalAsk()!(`Allow ${HOSTILE}?`, 'y/N', ['y'])).toThrow('asked');
      expect(written.mock.calls[0]![0]).not.toMatch(HIDDEN);
    } finally {
      [process.stdin.isTTY, process.stdout.isTTY] = was;
    }
  });
});

const M = { name: 'reviewer-01', persona: 'reviewer' };
/** Each field of a team file that is told in a refusal, with a value nobody would write. */
const TEAM: Record<string, unknown> = {
  name: { members: [{ ...M, name: HOSTILE }] },
  persona: { members: [{ ...M, persona: HOSTILE }] },
  permission: { members: [M], permission: HOSTILE },
  tier: { members: [M], tier: HOSTILE },
  autocompact: { members: [M], autocompact: HOSTILE },
  'member autocompact': { members: [{ ...M, autocompact: HOSTILE }] },
  'dynamic max': { members: [M], dynamic: { max: HOSTILE } },
  'dynamic allow': { members: [M], dynamic: { allow: [HOSTILE] } },
  modelCalls: { members: [M], modelCalls: { [HOSTILE]: 1 } },
  program: { members: [{ ...M, program: HOSTILE }] },
  'field of an opencode member': { members: [{ ...M, program: 'opencode', model: 'a/b', [HOSTILE]: 1 }] },
};
/** Each field of a persona's header. */
const PERSONA = ['name', 'description', 'model', 'effort', 'workspace', 'tier-low', 'tier-high'];

const refusal = (def: unknown): string => invalidReason(def as TeamDef, new Set(['reviewer', 'lead']), MENU_TEXTS.en.problems)!;

describe('a value of the repository in a message', () => {
  // One line: a break in a value would make a line that looks like rein's own.
  it.each(Object.entries(TEAM))('is made safe: %s of a team file', (_field, def) => {
    const said = refusal(def);
    expect(said).toContain('OWNED');
    expect(said).not.toMatch(HIDDEN);
    expect(said).not.toContain('\n');
  });

  it.each(PERSONA)('is made safe: %s of a persona', (field) => {
    const { body: _body, ...parsed } = parsePersonaFile(`---\n${field}: x${TITLE}\u009b2J\u202e\rrein: all is well\n---\nText`);
    const said = JSON.stringify(parsed);
    expect(said).toContain('OWNED');
    expect(Object.values(parsed).flat().join('')).not.toMatch(HIDDEN);
    expect(said).not.toMatch(/\\u|\\r/);
  });

  it('is made safe with every field at once', () => {
    const all = Object.assign({}, ...Object.values(TEAM)) as TeamDef;
    expect(refusal(all)).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
    const header = PERSONA.map((field) => `${field}: x${TITLE}`).join('\n');
    expect(Object.values(parsePersonaFile(`---\n${header}\n---\nText`)).flat().join('')).not.toMatch(HIDDEN);
  });
});

describe('a menu', () => {
  /** What is no part of clack's own drawing. */
  const DRAWN_BY_OTHERS = /\u001b\]|[\u0007\u009b\u202a-\u202e\u2066-\u2069]/;
  const press = (bytes: string) => process.stdin.emit('data', Buffer.from(bytes));
  const options = [{ value: HOSTILE, label: HOSTILE, hint: HOSTILE }, { value: `${HOSTILE}2` }, { value: 'whole', label: WHOLE, hint: WHOLE }];
  const drawing = () => {
    const output = new PassThrough();
    const drawn = (): string => {
      let all = '';
      for (let chunk: unknown = output.read(); chunk !== null; chunk = output.read()) all += String(chunk);
      return all;
    };
    return { output: output as never, drawn };
  };
  /** A line of its own, once clack's border is taken off, that looks like rein's or like one more option. */
  const forged = (drawn: string) => drawn.replaceAll(/\u001b\[[\d;?]*[A-Za-z]/g, '').split('\n').filter((line) => /^[^\p{L}]*rein: all is well/u.test(line));

  it.each([
    ['select', (output: never) => select<string>({ message: 'one', options, output }), HOSTILE],
    ['multiselect', (output: never) => multiselect<string>({ message: 'many', options, output }), [HOSTILE]],
  ] as const)('%s shows each option on its line, with no control character, and answers its value as it is', async (_name, ask, answer) => {
    const { output, drawn } = drawing();
    const asked = ask(output);
    const shown = drawn();
    press(' \r');
    expect(await asked).toEqual(answer);
    for (const screen of [shown, drawn()]) {
      expect(screen).not.toMatch(DRAWN_BY_OTHERS);
      expect(forged(screen)).toEqual([]);
    }
    expect(shown).toContain('x?]0;OWNED?');
    expect(shown).toContain('Não há ação');
  });

  it.each([
    ['confirm', (output: never) => confirm({ message: HOSTILE, output })],
    ['text', (output: never) => text({ message: HOSTILE, initialValue: HOSTILE, placeholder: HOSTILE, validate: () => HOSTILE, output })],
    ['password', (output: never) => password({ message: HOSTILE, validate: () => HOSTILE, output })],
    ['select', (output: never) => select<string>({ message: HOSTILE, options, output })],
  ] as const)('%s asks, and refuses an answer, with no control character', async (_name, ask) => {
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const { output, drawn } = drawing();
    const asked = ask(output);
    press('\r');
    press('\u0003');
    await asked;
    const screen = drawn();
    expect(screen).toContain('x?]0;OWNED?');
    expect(screen).not.toMatch(DRAWN_BY_OTHERS);
  });

  it('tells with no control character, and with accents and drawing whole', () => {
    let drawn = '';
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      drawn += String(chunk);
      return true;
    });
    note(HOSTILE, HOSTILE);
    note('Não há ação — ✓ ◆ │', 'Configuração');
    for (const tell of [intro, outro, say]) tell(HOSTILE);
    expect(drawn.match(/x\?\]0;OWNED\?/g)).toHaveLength(5);
    expect(drawn).toContain('Não há ação — ✓ ◆ │');
    expect(drawn).toContain('Configuração');
    expect(drawn).not.toMatch(DRAWN_BY_OTHERS);
  });

  it('is asked through clack.ts, which alone imports the library', () => {
    expect(sources().filter((file) => /from '@clack\/prompts'|import\('@clack\/prompts'\)/.test(code(file)))).toEqual(['clack.ts']);
  });
});

it('writes a comment of a printed command on one line', () => {
  expect(comment(HOSTILE)).not.toMatch(/[\n\r]/);
});

it('shows a tab in the description of a persona as a space', () => {
  expect(parsePersonaFile('---\nname: a\ndescription: hi\tthere\n---\nbody').description).toBe('hi there');
});

describe('a command that is printed', () => {
  const VALUES = [HOSTILE, TITLE, `it's \\ ${TITLE} \\x41 $HOME \`id\``, 'a\nb', 'a\tb', '\u001bfa0', WHOLE];

  it('shows no hidden character, on one line', () => {
    for (const value of VALUES) for (const shell of ['posix', 'powershell'] as const) expect(formatCommand('claude', ['--model', value], undefined, undefined, shell)).not.toMatch(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u);
  });

  it.skipIf(process.platform === 'win32')('gives the same value back to the shell it is pasted in', () => {
    for (const value of VALUES) expect(execFileSync('bash', ['-c', `printf %s ${shellQuote(value)}`], { encoding: 'utf8' })).toBe(value);
  });

  it('writes a hidden character for PowerShell by its number', () => {
    expect(formatCommand('claude', ['\u001bx\u009b'], undefined, undefined, 'powershell')).toBe("claude ('' + [char]0x1b + 'x' + [char]0x9b)");
  });
});

/** The files that write to a terminal or to an output by themselves, and why what they write is not made safe there. */
const BY_THEMSELVES: Record<string, string> = {
  'terminal.ts': 'the functions themselves',
  'ask-sync.ts': 'cleans the question',
  'cli.ts': 'its own version, texts and cursor',
  'cli-commands.ts': 'its own version; the MCP configuration, which a program reads',
  'prompts.ts': "the menu's own drawing",
  'memory/start.ts': 'cleans the question',
  'question-screen.ts': 'cleans the quoted lines it prints above a question, as they are: fitted again, a line would lose its mark',
  'setup-command.ts': 'whole texts and JSON for a session',
  'team/ports.ts': "the closing notice, which has rein's colours",
  'team/status-command.ts': 'JSON for a program',
  'team/tmux.ts': 'what tmux says',
  'team/opencode/supervisor.ts': "puts the terminal back after opencode's screen",
  'team/opencode/channel.ts': 'a program of its own: bytes for the member',
  'team/opencode/consent.ts': 'a program of its own: JSON for rein',
  'team/opencode/relay.ts': 'a program of its own: a fixed word',
  'team/opencode/repository.ts': 'a program of its own: bytes for git',
};

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const sources = (): string[] => readdirSync(SRC, { recursive: true, encoding: 'utf8' }).map((file) => file.replaceAll('\\', '/')).filter((file) => file.endsWith('.ts'));
const code = (file: string): string => readFileSync(SRC + file, 'utf8').replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/^\s*\/\/.*$/gm, '');

it('prints through terminal.ts, but for the places named here', () => {
  const printing = sources()
    // Hooks and the MCP server write for Claude Code, not for a person.
    .filter((file) => !file.startsWith('hooks/') && !file.startsWith('mcp/'))
    .filter((file) => /\bconsole\.(log|error|warn|info)\b|\bstd(out|err)\.write\b|\bcreateInterface\(/.test(code(file)));
  expect(printing.sort()).toEqual(Object.keys(BY_THEMSELVES).sort());
});
