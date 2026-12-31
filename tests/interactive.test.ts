import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { isProjectIsolated } from '../src/isolation.js';
import { keptScreens } from '../src/menu-language.js';
import { execFileSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeProjectDir } from '../src/shared/claude-paths.js';
import { sh } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';
import { FILE_LINKS, WINDOWS } from './fakes/machine.js';
import { fakeProgram } from './fakes/program.js';

/** As rein's messages write it: with the system's separator. */
const IGNORE = join('.rein', '.gitignore');

interface Asked {
  message: string;
  options?: { value: unknown; label?: string }[];
  initialValue?: unknown;
  /** The key hints a list would show under it. */
  hints?: string[];
}

const asked: Asked[] = [];
const headers: string[] = [];
const notes: string[] = [];
/** A note as one line: long sentences are folded to its width. */
const unfold = (text?: string) => text!.replace(/\n/g, ' ');
const outros: string[] = [];
let answers: unknown[] = [];
/** Ctrl+C on a prompt. */
const CANCEL = Symbol('cancel');
/** Esc on a prompt: clack answers the same cancel, after the key arrives on stdin. */
const ESC = Symbol('esc');
const pressEsc = () =>
  new Promise((resolve) =>
    setImmediate(() => {
      process.stdin.emit('keypress', '\u001b', { name: 'escape' });
      resolve(CANCEL);
    }),
  );

vi.mock('@clack/prompts', () => {
  const SELECT_INSTRUCTIONS: string[] = [];
  const answer = (prompt: Asked) => {
    asked.push({ ...prompt, hints: [...SELECT_INSTRUCTIONS] });
    const next = answers.shift();
    return next === ESC ? pressEsc() : Promise.resolve(next);
  };
  return {
    SELECT_INSTRUCTIONS,
    MULTISELECT_INSTRUCTIONS: [],
    intro: (title: string) => headers.push(title),
    outro: (text: string) => outros.push(text),
    note: (text: string) => notes.push(text),
    isCancel: (value: unknown) => value === CANCEL,
    select: answer,
    multiselect: answer,
    text: answer,
    confirm: answer,
    S_BAR: '│',
    S_STEP_CANCEL: '■',
    S_STEP_SUBMIT: '◇',
    unicodeOr: (unicode: string) => unicode,
  };
});

const { contextTarget, declineSetup } = await import('../src/context-command.js');
const { lookupProject, projectKeyDir } = await import('../src/project.js');
const { lastChoicesPath, runInteractive } = await import('../src/interactive.js');
const { menuLanguage } = await import('../src/menu-language.js');
const { NONE } = await import('../src/options.js');
const { MenuCancelled } = await import('../src/prompts.js');
const { runTeamMenu } = await import('../src/team/menu.js');
const { NO_PROFILE } = await import('../src/profile-menu.js');
const { builtinPersonaDir, loadPersonas } = await import('../src/personas.js');
const { home } = await import('../src/locations.js');
const { runFolderName } = await import('../src/place-rules.js');

// The built-in personas are English only (ADR 0016): the persona language is asked only for a persona that
// has another. A user's file named like a built-in is a complement (ADR 0017), so the test's built-in folder
// is a copy of rein's with a pt-BR `architect`.
const testBuiltin = tmpDir('rein-personas-');
cpSync(builtinPersonaDir(), testBuiltin, { recursive: true });
mkdirSync(join(testBuiltin, 'pt-BR'), { recursive: true });
writeFileSync(join(testBuiltin, 'pt-BR', 'architect.md'), '---\nname: architect\ndescription: Arquiteto - desenha antes de codar\n---\nVocê é o arquiteto.\n');
const catalog = loadPersonas(testBuiltin, '/nonexistent');
let cwd: string;
const savedEnv = { ...process.env };

/** Where the worktrees of the project in `cwd` go without a choice (ADR 0005, section 9.1). */
const defaultWorktrees = (): string => join(home(), 'rein', runFolderName(cwd), 'worktrees');

beforeEach(() => {
  delete process.env.REIN_LANG;
  asked.length = 0;
  headers.length = 0;
  notes.length = 0;
  outros.length = 0;
  cwd = tmpDir('rein-cwd-');
  process.env.XDG_CONFIG_HOME = tmpDir('rein-config-');
  process.env.CLAUDE_CONFIG_DIR = tmpDir('rein-claude-');
  process.env.XDG_STATE_HOME = tmpDir('rein-state-');
});

afterEach(() => {
  process.env = { ...savedEnv };
});

describe('runInteractive persona list', () => {
  const personaList = async () => {
    asked.length = 0;
    answers = ['persona', CANCEL];
    await expect(runInteractive(catalog, 'claude', cwd)).rejects.toThrow(MenuCancelled);
    return asked[1]!;
  };

  it('is alphabetical and starts on the architect, or on the saved choice', async () => {
    const list = await personaList();
    expect(list.options!.slice(0, 2).map((o) => o.value)).toEqual(['3d-artist', 'architect']);
    expect(list.initialValue).toBe('architect');

    mkdirSync(dirname(lastChoicesPath()), { recursive: true });
    writeFileSync(lastChoicesPath(), JSON.stringify({ persona: '3d-artist' }));
    expect((await personaList()).initialValue).toBe('3d-artist');
  });
});

describe('runInteractive start step', () => {
  it('asks Persona or Team first', async () => {
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[0]!.message).toBe('Start');
    expect(asked[0]!.options!.map((o) => o.label)).toEqual(['Persona', 'Project instructions', 'New persona', 'Team', 'Set up this project with Claude']);
    expect(asked[0]!.initialValue).toBe('persona');
  });

  it('Team hands over to the team menu without asking anything else', async () => {
    answers = ['team'];
    const result = await runInteractive(catalog, 'claude', cwd);
    expect(result.startTeam).toBe(true);
    expect(result.confirmed).toBe(false);
    expect(asked).toHaveLength(1);
  });

  it('remembers Team as the next default', async () => {
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(JSON.parse(readFileSync(lastChoicesPath(), 'utf8')).start).toBe('team');

    asked.length = 0;
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[0]!.initialValue).toBe('team');
  });

  it.each([
    ['an array', '["team"]'],
    ['a number', '7'],
    ['null', 'null'],
    ['a text', '"team"'],
    ['broken JSON', '{ nope'],
  ])('ignores a last.json that is %s, as if it were not there', async (_name, text) => {
    mkdirSync(dirname(lastChoicesPath()), { recursive: true });
    writeFileSync(lastChoicesPath(), text);
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[0]!.initialValue).toBe('persona');
    expect(JSON.parse(readFileSync(lastChoicesPath(), 'utf8')).start).toBe('team');
  });

  it.skipIf(!FILE_LINKS)('neither writes through nor replaces a last.json that is a link, and says so', async () => {
    const kept = join(cwd, 'dotfiles.json');
    writeFileSync(kept, '{"start":"team"}');
    mkdirSync(dirname(lastChoicesPath()), { recursive: true });
    rmSync(lastChoicesPath(), { force: true });
    symlinkSync(kept, lastChoicesPath());
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    // Read through the link, as before.
    expect(asked[0]!.initialValue).toBe('team');
    expect(notes).toContain(`${lastChoicesPath()} is a symbolic link, and rein does not write through one, so these choices were not saved.`);
    expect(lstatSync(lastChoicesPath()).isSymbolicLink()).toBe(true);
    expect(readFileSync(kept, 'utf8')).toBe('{"start":"team"}');
    rmSync(lastChoicesPath());
  });

  it('words the menu in English whatever last.json holds: a language is not remembered', () => {
    mkdirSync(dirname(lastChoicesPath()), { recursive: true });
    for (const text of ['["pt-BR"]', '"pt-BR"', '{ "lang": 5 }', '{ nope', '{ "lang": "pt-BR" }']) {
      writeFileSync(lastChoicesPath(), text);
      expect(menuLanguage().lang).toBe('en');
    }
  });

  it('keeps the remembered values that are text, and drops the others', async () => {
    mkdirSync(dirname(lastChoicesPath()), { recursive: true });
    writeFileSync(lastChoicesPath(), JSON.stringify({ start: 'team', persona: 5, lang: ['en'], model: null }));
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[0]!.initialValue).toBe('team');
  });

  it('Persona lists the personas and None, with no team option', async () => {
    // Start, Persona, Permissions, Model, Effort, Session, Launch?
    answers = ['persona', NONE, '', 'yolo', NONE, NONE, 'new', 'cancel'];
    const result = await runInteractive(catalog, 'claude', cwd);
    expect(result.startTeam).toBeUndefined();
    const personaStep = asked.find((a) => a.message === 'Persona')!;
    const values = personaStep.options!.map((o) => o.value);
    expect(values).toEqual([...catalog.keys(), NONE]);
    expect(personaStep.options!.some((o) => /team/i.test(o.label ?? ''))).toBe(false);
  });
});

describe('main menu into the team menu', () => {
  it('shows a single header', async () => {
    // Start: Team, then cancel at the team menu's first step.
    answers = ['team', CANCEL];
    const result = await runInteractive(catalog, 'claude', cwd);
    expect(result.startTeam).toBe(true);
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(asked.map((a) => a.message)).toEqual(['Start', 'Team']);
    expect(headers).toEqual(['rein']);
  });

  it('Esc on the team menu returns to Start, under the same header', async () => {
    answers = ['team', ESC, 'team'];
    expect((await runInteractive(catalog, 'claude', cwd)).startTeam).toBe(true);
    expect(await runTeamMenu(catalog, cwd, { back: true })).toEqual({ kind: 'back' });
    // What cli.ts does on 'back': the Start step again, without a second header.
    const again = await runInteractive(catalog, 'claude', cwd, { header: false });
    expect(again.startTeam).toBe(true);
    expect(asked.map((a) => a.message)).toEqual(['Start', 'Team', 'Start']);
    expect(asked[2]!.initialValue).toBe('team');
    expect(headers).toEqual(['rein']);
  });
});

describe('the command the menu shows', () => {
  it('is written for the terminal: a PowerShell line on native Windows', async () => {
    // Start, Persona, Language, Permissions, Model, Effort, Session, Name, Launch?
    answers = ['persona', 'architect', 'en', 'yolo', NONE, NONE, 'new', '', 'command', 'cancel'];
    await runInteractive(catalog, 'claude', cwd);
    const powershell = process.platform === 'win32' && !process.env.MSYSTEM;
    expect(notes.at(-1)).toContain(powershell ? "'<rein settings>'" : ' <rein settings>');
  });
});

describe('the summary before Launch?', () => {
  const rows = () => notes.at(-1)!.split('\n').map((line) => line.split(/ {2,}/));

  it('says who, the model, what it may do and where it works, and shows the command only when asked', async () => {
    answers = ['persona', 'architect', 'en', 'yolo', NONE, NONE, 'new', '', 'cancel'];
    await runInteractive(catalog, 'claude', cwd);
    expect(rows()).toEqual([
      ['Session', 'New session'],
      ['Persona', 'architect'],
      ['Answers in', 'English'],
      ['Model', 'opus, effort medium'],
      ['Permissions', 'yolo: skip all permission checks'],
      ['Works in', cwd],
    ]);
    expect(notes.join('\n')).not.toContain('--');

    const before = notes.length;
    asked.length = 0;
    answers = ['persona', NONE, '', 'plan', NONE, NONE, 'new', 'command', 'launch'];
    expect((await runInteractive(catalog, 'claude', cwd)).confirmed).toBe(true);
    // The summary once, then the command, and the same question again.
    expect(notes.slice(before)).toHaveLength(2);
    expect(notes.at(-2)).toMatch(/^Persona +plain Claude Code, no persona\nAnswers in +the language you write in\nModel +Claude Code's default$/m);
    expect(notes.at(-1)).toContain('--permission-mode plan');
    expect(asked.map((a) => a.message).slice(-2)).toEqual(['Launch?', 'Launch?']);
  });

  it('names the file a guided session writes', async () => {
    answers = ['newPersona', 'user', 'data-analyst', 'default', 'cancel'];
    await runInteractive(catalog, 'claude', cwd);
    expect(rows().at(-1)![0]).toBe('Writes');
    expect(rows().at(-1)![1]).toMatch(/personas.en.data-analyst\.md$/);
    answers = ['context', 'developer', 'default', 'cancel'];
    await runInteractive(catalog, 'claude', cwd);
    expect(rows().at(-1)![1]).toMatch(/developer\.md$/);
  });
});

describe('resuming from the menu', () => {
  it.each(['continue', 'resume'])('"%s" asks for this launch\'s system prompt, and shows it in the command', async (session) => {
    const claude = fakeProgram(join(cwd, 'claude'), `#!${process.execPath}\nconsole.log('  --system-prompt-snapshot <on|off>');\n`);
    // Start, Persona, Language, Permissions, Model, Effort, Session, Launch?
    answers = ['persona', 'architect', 'en', 'yolo', NONE, NONE, session, 'command', 'cancel'];
    const { options } = await runInteractive(catalog, claude, cwd);
    expect(options.refreshPrompt).toBe(true);
    expect(notes.at(-1)).toContain('--system-prompt-snapshot off');
  });
});

describe('persona model and effort in the menus', () => {
  const labels = (message: string) => asked.find((a) => a.message === message)!.options!.map((o) => o.label);

  it('names the persona default and shows it in the command; a choice replaces it', async () => {
    // Start, Persona, Language, Permissions, Model, Effort, Session, Session name, Launch?
    answers = ['persona', 'architect', 'en', 'yolo', NONE, NONE, 'new', '', 'command', 'cancel'];
    let result = await runInteractive(catalog, 'claude', cwd);
    expect(labels('Model')[0]).toBe('default (persona: opus)');
    expect(labels('Effort')[0]).toBe('default (persona: medium)');
    expect(result.options.model).toBeUndefined();
    expect(notes.at(-1)).toContain('--model opus --effort medium');

    asked.length = 0;
    answers = ['persona', 'architect', 'en', 'yolo', 'haiku', NONE, 'new', '', 'command', 'cancel'];
    result = await runInteractive(catalog, 'claude', cwd);
    expect(result.options.model).toBe('haiku');
    expect(notes.at(-1)).toContain('--model haiku --effort medium');
    expect(notes.at(-1)).not.toContain('opus');
  });

  it('offers plain "default" without a persona', async () => {
    answers = ['persona', NONE, '', 'yolo', NONE, NONE, 'new', 'command', 'cancel'];
    await runInteractive(catalog, 'claude', cwd);
    expect(labels('Model')[0]).toBe('default');
    expect(notes.at(-1)).not.toContain('--model');
  });

  it("names each session's persona default in the team menu", async () => {
    // Team, kind, starting members, max, recruits, Language, everyone, advanced options, then the lead and recruits.
    answers = ['build', 'dynamic', [], 4, 'all', 'en', 'medium', 'open', 'lead', NONE, NONE, NONE, 'recruits', CANCEL];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(labels('Model for the lead')[0]).toBe('default (persona: opus)');
    expect(labels('Effort for the lead')[0]).toBe('default (persona: medium)');
    expect(labels('Model for recruits')[0]).toBe("default (each persona's)");
    // Recruits with no team or recruit value: their persona's, else Claude Code's.
    answers = ['build', 'dynamic', [], 4, 'all', 'en', 'medium', 'skip', 'mine', 'none', 'cancel'];
    asked.length = 0;
    notes.length = 0;
    const result = await runTeamMenu(catalog, cwd);
    expect(result.kind).toBe('start');
    expect(unfold(notes.at(-1))).toContain("Recruits: any persona (persona's model in the tier · persona's effort in the tier · compaction: 400k).");
  });

  it('shows the persona defaults in the team summary, under the team values', async () => {
    const teams = join(process.env.XDG_CONFIG_HOME!, 'rein', 'teams');
    mkdirSync(teams, { recursive: true });
    const team = { members: [{ name: 'developer', persona: 'developer' }], model: 'haiku' };
    writeFileSync(join(teams, 'mine.json'), JSON.stringify(team));
    answers = ['saved', 'mine', 'cancel'];
    await runTeamMenu(catalog, cwd);
    expect(notes.at(-1)).toMatch(/^lead +lead +haiku·medium\* +400k$/m);
    expect(notes.at(-1)).toMatch(/^developer-01 +developer +haiku·high\* +400k$/m);
    expect(notes.at(-1)).toContain("* the persona's value in this tier");
  });
});

describe('the persona menu in pt-BR', () => {
  const pt = () => menuLanguage('pt-BR');
  const messages = () => asked.map((a) => a.message);
  const step = (message: string) => asked.find((a) => a.message === message)!;

  it('speaks pt-BR, keeps technical values, and starts the answers on the language given', async () => {
    // Começar, Persona, Idioma, Permissões, Modelo, Effort, Sessão, Nome da sessão, Iniciar?
    answers = ['persona', 'architect', 'pt-BR', 'yolo', NONE, NONE, 'new', '', 'command', 'cancel'];
    const { options, confirmed } = await runInteractive(catalog, 'claude', cwd, { language: pt() });
    expect(messages()).toEqual(['Começar', 'Persona', 'Em que idioma o Claude deve responder?', 'Permissões', 'Modelo', 'Effort', 'Sessão', 'Nome da sessão', 'Iniciar?', 'Iniciar?']);
    expect(step('Começar').options!.map((o) => o.label)).toEqual(['Persona', 'Instruções do projeto', 'Persona nova', 'Equipe', 'Configurar este projeto com o Claude']);
    expect(step('Persona').options!.at(-1)!.label).toBe('Nenhuma');
    expect(step('Permissões').options!.map((o) => o.label)).toEqual(['yolo', 'default', 'acceptEdits', 'auto', 'plan']);
    expect(step('Modelo').options!.map((o) => o.label)).toEqual(['padrão (persona: opus)', 'opus', 'sonnet', 'haiku']);
    expect(step('Sessão').options![0]!.label).toBe('Sessão nova');
    expect(step('Iniciar?').options!.map((o) => o.label)).toEqual(['Iniciar', 'Mudar o idioma das respostas do Claude', 'Mostrar o comando', 'Cancelar']);
    expect(options.lang).toBe('pt-BR');
    expect(confirmed).toBe(false);
    expect(notes.at(-1)).toContain('<persona architect, pt-BR>');
  });

  it('still lets the language change at the last step, for that run only', async () => {
    answers = ['persona', 'architect', 'pt-BR', 'yolo', NONE, NONE, 'new', '', 'language', 'en', 'launch'];
    const { options, confirmed } = await runInteractive(catalog, 'claude', cwd, { language: pt() });
    expect(messages().slice(-3)).toEqual(['Iniciar?', 'Em que idioma o Claude deve responder?', 'Iniciar?']);
    expect(confirmed).toBe(true);
    expect(options.lang).toBe('en');
    expect(notes.at(-1)).toMatch(/^Respostas em +English$/m);
    expect(options.langChosen).toBe(true);
    expect(JSON.parse(readFileSync(lastChoicesPath(), 'utf8'))).not.toHaveProperty('lang');
  });

  it('opens in English the next time: the language chosen in a menu is not kept', async () => {
    answers = ['persona', 'architect', 'pt-BR', 'yolo', NONE, NONE, 'new', '', 'launch'];
    await runInteractive(catalog, 'claude', cwd, { language: pt() });
    asked.length = 0;
    answers = ['persona', 'architect', '', 'yolo', NONE, NONE, 'new', '', 'cancel'];
    await runInteractive(catalog, 'claude', cwd);
    expect(messages().slice(0, 2)).toEqual(['Start', 'Persona']);
  });

  it('says it was cancelled in pt-BR', async () => {
    answers = [CANCEL];
    await expect(runInteractive(catalog, 'claude', cwd, { language: pt() })).rejects.toBeInstanceOf(MenuCancelled);
    expect(outros).toEqual(['Cancelado.']);
  });
});

describe('Esc and Ctrl+C in the persona menu', () => {
  const messages = () => asked.map((a) => a.message);
  const hasEscHint = (a: Asked) => a.hints!.some((h) => h.includes('Esc:'));

  /** A persona session through every step, each answer with the question it answers. */
  const walk: [string, unknown][] = [
    ['Start', 'persona'],
    ['Persona', 'architect'],
    ['What language should Claude answer in?', 'en'],
    ['Permissions', 'plan'],
    ['Model', 'sonnet'],
    ['Effort', 'high'],
    ['Session', 'new'],
    ['Session name', 'mine'],
    ['Launch?', 'cancel'],
  ];
  const upTo = (k: number) => walk.slice(0, k).map(([, answer]) => answer);

  it('Esc on each step asks the one before again, starting on its answer', async () => {
    for (let k = 1; k < walk.length; k++) {
      const [message] = walk[k]!;
      const [previous, answer] = walk[k - 1]!;
      asked.length = 0;
      answers = [...upTo(k), ESC, CANCEL];
      await expect(runInteractive(catalog, 'claude', cwd)).rejects.toBeInstanceOf(MenuCancelled);
      expect(messages().slice(k), message).toEqual([message, previous]);
      expect(asked.at(-1)!.initialValue, message).toBe(answer);
    }
  });

  it('Esc on the first screen leaves the menu', async () => {
    answers = [ESC];
    await expect(runInteractive(catalog, 'claude', cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages()).toEqual(['Start']);
    expect(outros).toEqual(['Cancelled.']);
  });

  it('Ctrl+C leaves the menu from any step', async () => {
    for (let k = 0; k < walk.length; k++) {
      asked.length = 0;
      answers = [...upTo(k), CANCEL];
      await expect(runInteractive(catalog, 'claude', cwd)).rejects.toBeInstanceOf(MenuCancelled);
      expect(asked, walk[k]![0]).toHaveLength(k + 1);
    }
  });

  it('Esc passes over the steps that were not asked', async () => {
    // No persona: no session name.
    answers = ['persona', NONE, ESC, NONE, '', 'yolo', NONE, NONE, 'new', ESC, CANCEL];
    await expect(runInteractive(catalog, 'claude', cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages().slice(2, 4)).toEqual(['What language should Claude answer in?', 'Persona']);
    expect(messages().slice(-2)).toEqual(['Launch?', 'Session']);
  });

  it('goes back to Start and on again, keeping the answers', async () => {
    answers = [...upTo(2), ESC, ESC, 'persona', 'architect', 'en', 'plan', 'sonnet', 'high', 'new', 'mine', 'launch'];
    const { options, confirmed } = await runInteractive(catalog, 'claude', cwd);
    expect(messages().slice(2, 6)).toEqual(['What language should Claude answer in?', 'Persona', 'Start', 'Persona']);
    expect(asked[5]!.initialValue).toBe('architect');
    expect(confirmed).toBe(true);
    expect(options).toMatchObject({ persona: 'architect', lang: 'en', permission: 'plan', name: 'mine' });
  });

  it('Esc on the language asked at the last step returns to it, language unchanged', async () => {
    answers = ['persona', 'architect', 'pt-BR', 'yolo', NONE, NONE, 'new', '', 'language', ESC, 'launch'];
    const { options, confirmed } = await runInteractive(catalog, 'claude', cwd, { language: menuLanguage('pt-BR') });
    expect(messages().slice(-3)).toEqual(['Iniciar?', 'Em que idioma o Claude deve responder?', 'Iniciar?']);
    expect(confirmed).toBe(true);
    expect(options.lang).toBe('pt-BR');
  });

  it('shows "Esc: back" only where Esc goes back', async () => {
    answers = ['persona', NONE, ESC, ESC, CANCEL];
    await expect(runInteractive(catalog, 'claude', cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages()).toEqual(['Start', 'Persona', 'What language should Claude answer in?', 'Persona', 'Start']);
    expect(asked.map(hasEscHint)).toEqual([false, true, true, true, false]);
  });

  it('words the hint in the menu language', async () => {
    answers = ['persona', CANCEL];
    await expect(runInteractive(catalog, 'claude', cwd, { language: menuLanguage('pt-BR') })).rejects.toBeInstanceOf(MenuCancelled);
    expect(asked.at(-1)!.hints!.at(-1)).toContain('voltar');
  });

  it('Esc on the team menu returns to Start when reached from it, and else leaves', async () => {
    answers = [ESC];
    expect(await runTeamMenu(catalog, cwd, { back: true })).toEqual({ kind: 'back' });
    expect(hasEscHint(asked.at(-1)!)).toBe(true);
    answers = [ESC];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(hasEscHint(asked.at(-1)!)).toBe(false);
    answers = [CANCEL];
    await expect(runTeamMenu(catalog, cwd, { back: true })).rejects.toBeInstanceOf(MenuCancelled);
  });

});

describe('Project settings (ADR 0007, step 3)', () => {
  const labels = () => asked[0]!.options!.map((o) => o.label);
  const hasEscHint = (a: Asked) => a.hints!.some((h) => h.includes('Esc:'));
  const config = () => JSON.parse(readFileSync(join(cwd, '.rein', 'config.json'), 'utf8')) as { storage?: string };
  /** Start's answers around the settings: in, then Esc back to Start, then Team to leave. */
  const around = (...inside: unknown[]) => ['settings', ...inside, ESC, 'team'];
  const project = () => mkdirSync(join(cwd, '.rein'));
  const worktreesItem = (screen: Asked) => screen.options!.find((o) => o.label!.startsWith('Worktrees:'))!.label!;

  it('is not offered outside a project', async () => {
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(labels()).toEqual(['Persona', 'Project instructions', 'New persona', 'Team', 'Set up this project with Claude']);
  });

  it('is offered inside one, with the state as its hint', async () => {
    project();
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(labels()).toEqual(['Set up this project with Claude', 'Persona', 'Project instructions', 'New persona', 'Team', 'Read the documents', 'Project settings']);
    expect(asked[0]!.options!.at(-1)).toMatchObject({
      hint: "where rein keeps this project's files: outside the repository, .rein/ tracked",
    });
  });

  it('begins on the setup with Claude in a new project, until the person chooses another row', async () => {
    project();
    const start = async (answer: string) => {
      asked.length = 0;
      answers = [answer];
      const result = await runInteractive(catalog, 'claude', cwd);
      return { result, screen: asked[0]! };
    };
    const first = await start('setup');
    expect([first.screen.initialValue, first.result]).toEqual(['setup', expect.objectContaining({ setup: true, confirmed: false })]);
    // Choosing it is not passing it by: with no draft kept, the menu begins there again.
    expect((await start('team')).screen.initialValue).toBe('setup');
    const later = await start('team');
    expect([later.screen.initialValue, later.screen.options![0]!.value]).toEqual(['team', 'setup']);
  });

  it('leaves the project where it was when the menu is opened in a worktree, also once that is gone', async () => {
    sh(cwd, 'init', '-q');
    sh(cwd, 'commit', '-q', '--allow-empty', '-m', 'one');
    // A project rein knows already, where nobody has seen the menu yet.
    for (const undo of [false, true]) declineSetup(cwd, undo, process.env, () => {});
    const { key } = lookupProject(cwd);
    const board = join(projectKeyDir(key), 'board.md');
    writeFileSync(board, 'private\n');
    const tree = join(tmpDir('rein-tree-'), 'feature');
    sh(cwd, 'worktree', 'add', '-q', tree);
    answers = ['team'];
    await runInteractive(catalog, 'claude', tree);
    rmSync(tree, { recursive: true });
    const after = lookupProject(cwd);
    expect([after.key, after.moved]).toEqual([key, undefined]);
    expect(existsSync(join(projectKeyDir(after.key), 'board.md'))).toBe(true);
  });

  it('puts the setup after the starts where the project has instructions', async () => {
    project();
    const file = contextTarget(cwd, 'all', 'project').path;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'Tests: npm test\n');
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[0]!.initialValue).toBe('persona');
    expect(labels()!.slice(0, 5)).toEqual(['Persona', 'Project instructions', 'New persona', 'Team', 'Set up this project with Claude']);
  });

  it('writes the documents page when asked, and starts nothing', async () => {
    project();
    answers = ['read'];
    expect(await runInteractive(catalog, 'claude', cwd)).toMatchObject({ read: true, confirmed: false });
    expect(asked.map((a) => a.message)).toEqual(['Start']);
    // Not the next default.
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[0]!.initialValue).not.toBe('read');
  });

  it('asks what the memory curator does, with what it reads said first', async () => {
    project();
    answers = around('memory', 'without');
    await runInteractive(catalog, 'claude', cwd);
    const question = asked.find((a) => a.message.startsWith('What should the memory curator'))!;
    expect(question.options!.map((o) => o.label)).toEqual(['Look after the memory, and read what you type here', 'Look after the memory, without your conversations', 'Nothing: it is off']);
    expect(asked.filter((a) => a.message === 'Project settings').at(-1)!.options!.map((o) => o.label)).toContain('Memory curator: on, without your conversations');
  });

  it('is not remembered as the next default, and Start comes back on it', async () => {
    project();
    answers = around();
    await runInteractive(catalog, 'claude', cwd);
    expect(asked.map((a) => a.message)).toEqual(['Start', 'Project settings', 'Start']);
    expect(asked[2]!.initialValue).toBe('settings');
    expect(JSON.parse(readFileSync(lastChoicesPath(), 'utf8')).start).toBe('team');
  });

  it('shows the files and the git state as sentences, with no Back item', async () => {
    project();
    answers = around();
    await runInteractive(catalog, 'claude', cwd);
    const screen = asked[1]!;
    expect(screen.options!.map((o) => o.label)).toEqual([
      'Files: outside the repository',
      'Git ignores .rein/: no',
      'Specs in git: no',
      'Board: one per team',
      ...(WINDOWS ? [] : [`Worktrees: ${defaultWorktrees()} (the default)`]),
      'Isolated from your own setup: yes',
      'What comes in from outside',
      'Memory curator: on',
      "Language of rein's screens: English",
      'Profiles',
    ]);
    expect(hasEscHint(screen)).toBe(true);
  });

  it('switches the isolation of the project, and from inside a session says that it is not kept', async () => {
    project();
    const label = () => asked.filter((a) => a.message === 'Project settings').map((a) => a.options!.find((o) => o.value === 'isolation')!.label);
    answers = around('isolation', 'isolation', 'isolation');
    await runInteractive(catalog, 'claude', cwd);
    expect(label().map((text) => text!.split(': ')[1])).toEqual(['yes', 'no', 'yes', 'no']);
    expect(isProjectIsolated(cwd, process.env)).toBe(false);
    asked.length = 0;
    vi.stubEnv('CLAUDECODE', '1');
    answers = around('isolation');
    await runInteractive(catalog, 'claude', cwd);
    vi.unstubAllEnvs();
    expect(label().map((text) => text!.split(': ')[1])).toEqual(['no', 'no']);
    expect(isProjectIsolated(cwd, process.env)).toBe(false);
  });

  it('has the translation of the documents where the menu is in Portuguese, and switches it', async () => {
    project();
    const label = () => asked.filter((a) => a.message === 'Configurações do projeto').map((a) => a.options!.find((o) => o.value === 'translation')?.label);
    answers = around('translation', 'translation');
    await runInteractive(catalog, 'claude', cwd, { language: menuLanguage('pt-BR') });
    expect(label()).toEqual(['Documentos traduzidos para você ler: sim', 'Documentos traduzidos para você ler: não', 'Documentos traduzidos para você ler: sim']);
    // A session may not turn on what sends the documents.
    asked.length = 0;
    vi.stubEnv('CLAUDECODE', '1');
    answers = around();
    await runInteractive(catalog, 'claude', cwd, { language: menuLanguage('pt-BR') });
    vi.unstubAllEnvs();
    expect(label()).toEqual([undefined]);
  });

  it('shows each log with its state and size, and switches the one chosen', async () => {
    // `REIN_LOG=0` in the environment of the tests would hide the two items (tests/setup-env.ts).
    const kept = process.env.REIN_LOG;
    delete process.env.REIN_LOG;
    try {
      project();
      answers = around('claudeLog', 'claudeLog');
      await runInteractive(catalog, 'claude', cwd);
      const items = asked.filter((a) => a.message === 'Project settings').map((a) => a.options!.map((o) => o.label!).filter((label) => / log: /.test(label)));
      expect(items[0]).toEqual([
        expect.stringMatching(/^rein's log: on for every project, \d+ KB in this one$/),
        expect.stringMatching(/^Claude Code's debug log: on for every project, \d+ KB in this one$/),
      ]);
      expect(items[1]![1]).toContain(': off ');
      expect(items[1]![0]).toContain(': on ');
      expect(items[2]![1]).toContain(': on ');
    } finally {
      process.env.REIN_LOG = kept;
    }
  });

  it.skipIf(WINDOWS)('Worktrees sets this project\'s folder, shows it with its source, and takes it back', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    const folder = realpathSync(tmpDir('rein-wt-'));
    answers = around('worktrees', 'folder', folder, 'worktrees', ESC, 'worktrees', 'default');
    await runInteractive(catalog, 'claude', cwd);
    const screens = asked.filter((a) => a.message === 'Project settings');
    const item = worktreesItem;
    expect(asked[2]).toMatchObject({ message: 'Where do the worktrees of new teams of this project go?', initialValue: 'default' });
    expect(item(screens[1]!)).toBe(`Worktrees: ${folder} (this project's choice)`);
    expect(screens[1]!.initialValue).toBe('worktrees');
    // Asked again, it starts on the choice there is, and Esc keeps it.
    expect(asked.filter((a) => a.message.startsWith('Where do'))[1]!.initialValue).toBe('folder');
    expect(item(screens[2]!)).toBe(item(screens[1]!));
    expect(item(screens[3]!)).toContain('(the default)');
    expect(notes.join('\n')).toContain('This counts from the next team');
  });

  it.skipIf(WINDOWS)('Worktrees shows that ignored files are copied, and confirming the same folder keeps that', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    const folder = realpathSync(tmpDir('rein-wt-'));
    const { setWorktrees } = await import('../src/project-worktrees.js');
    setWorktrees(cwd, { value: folder, copyIgnored: true });
    answers = around('worktrees', 'folder', folder);
    await runInteractive(catalog, 'claude', cwd);
    const items = asked.filter((a) => a.message === 'Project settings').map(worktreesItem);
    const shown = `Worktrees: ${folder} (this project's choice, ignored files copied there)`;
    expect(items.slice(0, 2)).toEqual([shown, shown]);
  });

  it.skipIf(WINDOWS)('Worktrees refuses a folder that will not do, and changes nothing', async () => {
    project();
    answers = around('worktrees', 'folder', 'relative/folder', 'worktrees', 'folder', 'default', 'worktrees', 'folder', ESC);
    await runInteractive(catalog, 'claude', cwd);
    expect(notes.join('\n')).toContain('"relative/folder" is not a full path');
    expect(notes.join('\n')).toContain('"default" is not a full path');
    expect(worktreesItem(asked.filter((a) => a.message === 'Project settings').at(-1)!)).toContain('(the default)');
  });

  it('Files asks to confirm the other mode, switches, and shows the new state', async () => {
    project();
    answers = around('files', true);
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[2]!.message).toBe("Keep this project's files in the repository (.rein/)?");
    expect(config().storage).toBe('repo');
    // The settings come back with the new state, on the item that was chosen.
    expect(asked[3]!.options![0]).toMatchObject({ label: 'Files: in the repository (.rein/)' });
    expect(asked[3]!.initialValue).toBe('files');
  });

  it('Files declined, or Esc on the confirmation, changes nothing and returns to the settings', async () => {
    project();
    answers = around('files', false);
    await runInteractive(catalog, 'claude', cwd);
    expect(existsSync(join(cwd, '.rein', 'config.json'))).toBe(false);

    asked.length = 0;
    answers = around('files', ESC);
    await runInteractive(catalog, 'claude', cwd);
    expect(asked.map((a) => a.message)).toEqual(['Start', 'Project settings', expect.stringContaining('Keep'), 'Project settings', 'Start']);
    expect(existsSync(join(cwd, '.rein', 'config.json'))).toBe(false);
  });

  it('Esc on the settings returns to Start, and Esc on Start still leaves', async () => {
    project();
    answers = ['settings', ESC, ESC];
    await expect(runInteractive(catalog, 'claude', cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(asked.map((a) => a.message)).toEqual(['Start', 'Project settings', 'Start']);
  });

  it('Ignore turns .rein/.gitignore on and off, and the hint follows', async () => {
    // A repository: outside git, nothing can ignore a folder.
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    const file = join(cwd, '.rein', '.gitignore');
    // Ignored until this machine chooses otherwise: the first toggle records that it tracks .rein/.
    answers = around('ignore');
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[1]!.options![0]).toMatchObject({ label: 'Files: in the repository (.rein/)' });
    expect(asked[1]!.options![1]).toMatchObject({ label: 'Git ignores .rein/: yes' });
    expect(asked[2]!.options![1]).toMatchObject({ label: 'Git ignores .rein/: no' });
    expect(existsSync(file)).toBe(false);

    asked.length = 0;
    answers = around('ignore');
    await runInteractive(catalog, 'claude', cwd);
    expect(readFileSync(file, 'utf8')).toMatch(/\*/);
    // Start, drawn again after the toggle.
    expect(asked.at(-1)!.options!.at(-1)).toMatchObject({ hint: expect.stringContaining('.rein/ ignored') });
  });

  it('Ignore never changes the mode the file asks for', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    const file = join(cwd, '.rein', 'config.json');
    writeFileSync(file, '{"storage":"external"}');
    answers = around('ignore', 'ignore');
    await runInteractive(catalog, 'claude', cwd);
    expect(readFileSync(file, 'utf8')).toBe('{"storage":"external"}');
    expect(existsSync(join(cwd, '.rein', '.gitignore'))).toBe(true);
  });

  it('a .rein/.gitignore the user edited is not touched: turning it off is refused, naming the file', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    const file = join(cwd, '.rein', '.gitignore');
    writeFileSync(file, 'mine\n');
    answers = around('ignore');
    await runInteractive(catalog, 'claude', cwd);
    // The label is what git does (this file ignores nothing); Enter still acts on the file, and says why it will not.
    expect(asked[1]!.options![1]).toMatchObject({ label: 'Git ignores .rein/: no' });
    expect(notes.join('\n')).toContain(`${IGNORE} is not the file rein wrote`);
    expect(readFileSync(file, 'utf8')).toBe('mine\n');
    expect(asked.map((a) => a.message)).toEqual(['Start', 'Project settings', 'Project settings', 'Start']);
  });

  it('when another rule ignores .rein/, the label says so and Enter explains without touching anything', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    writeFileSync(join(cwd, '.gitignore'), '.rein/\n');
    answers = around('ignore');
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[1]!.options![1]).toMatchObject({ label: 'Git ignores .rein/: yes (by another rule)' });
    expect(notes.join('\n')).toContain("git ignores .rein/ by a rule that is not rein's (.gitignore:1); rein does not edit it");
    expect(existsSync(join(cwd, '.rein', '.gitignore'))).toBe(false);

    notes.length = 0;
    asked.length = 0;
    answers = around('ignore');
    await runInteractive(catalog, 'claude', cwd, { language: menuLanguage('pt-BR') });
    expect(asked[1]!.options![1]).toMatchObject({ label: 'Git ignora .rein/: sim (por outra regra)' });
    expect(notes.join('\n')).toContain('O git ignora o .rein/ por uma regra que não é do rein (.gitignore:1)');
  });

  it('when only a rule on this machine ignores .rein/, the label says so and Enter offers rein\'s own file', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    writeFileSync(join(cwd, '.git', 'info', 'exclude'), '.rein/\n');
    const file = join(cwd, '.rein', '.gitignore');

    // Declined: nothing is written.
    answers = around('ignore', false);
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[1]!.options![1]).toMatchObject({ label: 'Git ignores .rein/: yes (only on this machine)' });
    expect(notes.join('\n')).toContain('rein: git ignores .rein/ by a rule that is only on this machine (.git/info/exclude:1)');
    expect(asked[2]).toMatchObject({ message: 'Write .rein/.gitignore, so git ignores .rein/ in every clone?', initialValue: true });
    expect(existsSync(file)).toBe(false);

    // Accepted: rein's file is written, and the label no longer names a rule that is not rein's.
    asked.length = 0;
    answers = around('ignore', true);
    await runInteractive(catalog, 'claude', cwd);
    expect(readFileSync(file, 'utf8')).toMatch(/\*/);
    expect(asked[3]!.options![1]).toMatchObject({ label: 'Git ignores .rein/: yes' });
  });

  it('says the same in pt-BR', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    writeFileSync(join(cwd, '.git', 'info', 'exclude'), '.rein/\n');
    answers = around('ignore', false);
    await runInteractive(catalog, 'claude', cwd, { language: menuLanguage('pt-BR') });
    expect(asked[1]!.options![1]).toMatchObject({ label: 'Git ignora .rein/: sim (só nesta máquina)' });
    expect(notes.join('\n')).toContain('o git ignora o .rein/ por uma regra que existe só nesta máquina (.git/info/exclude:1)');
    expect(asked[2]!.message).toBe('Escrever o .rein/.gitignore, para o git ignorar o .rein/ em todo clone?');
  });

  it("with rein's file and another rule both there, turning it off says git still ignores .rein/", async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    writeFileSync(join(cwd, '.gitignore'), '.rein/\n');
    answers = around();
    await runInteractive(catalog, 'claude', cwd);
    writeFileSync(join(cwd, '.rein', '.gitignore'), '# Written by rein\n*\n');
    asked.length = 0;
    answers = around('ignore');
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[1]!.options![1]).toMatchObject({ label: 'Git ignores .rein/: yes' });
    expect(notes.join('\n')).toContain(`rein deleted ${IGNORE}, but git still ignores .rein/ by another rule (.gitignore:1)`);
    expect(asked[2]!.options![1]).toMatchObject({ label: 'Git ignores .rein/: yes (by another rule)' });
  });

  it("sets the language of rein's screens as the person's own choice, and says it in that language", async () => {
    project();
    for (const name of ['CLAUDECODE', 'REIN_TEAM_MEMBER', 'REIN_TEAM_RUN']) vi.stubEnv(name, '');
    answers = around('screens', 'pt-BR');
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[1]!.options!.map((o) => o.label)).toContain("Language of rein's screens: English");
    expect(keptScreens(process.env)).toEqual({ lang: 'pt-BR', chosen: true });
    expect(notes.join('\n')).toContain('As telas do rein ficam em Português (Brasil)');
    vi.unstubAllEnvs();
  });

  it('switches the specs and the board, and shows the new state', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    answers = around('specs', 'board');
    await runInteractive(catalog, 'claude', cwd);
    const last = asked.at(-2)!;
    expect(last.options!.slice(2, 4).map((o) => o.label)).toEqual(['Specs in git: yes', 'Board: one per project']);
    expect(last.initialValue).toBe('board');
    expect(JSON.parse(readFileSync(join(cwd, '.rein', 'config.json'), 'utf8'))).toEqual({ specs: 'tracked', board: 'project' });

    asked.length = 0;
    answers = around('specs', 'board');
    await runInteractive(catalog, 'claude', cwd);
    expect(asked.at(-2)!.options!.slice(2, 4).map((o) => o.label)).toEqual(['Specs in git: no', 'Board: one per team']);
  });

  it('refuses tracked specs while the files are outside the repository', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    writeFileSync(join(cwd, '.rein', 'config.json'), '{"storage":"external"}');
    answers = around('specs');
    await runInteractive(catalog, 'claude', cwd);
    expect(notes.join('\n')).toContain('git can only track the specs');
    expect(JSON.parse(readFileSync(join(cwd, '.rein', 'config.json'), 'utf8'))).toEqual({ storage: 'external' });
  });

  it('Files moves private context into a .rein/ git sees only on a second yes', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    const { lookupProject, projectKeyDir } = await import('../src/project.js');
    const file = join('personas', 'en', 'developer.md');
    const mine = join(projectKeyDir(lookupProject(cwd).key), file);
    mkdirSync(dirname(mine), { recursive: true });
    writeFileSync(mine, 'Mine.\n');
    writeFileSync(join(cwd, '.rein', 'config.json'), '{"storage":"external"}');
    // This machine chose to have git track .rein/: rein writes no .gitignore there by itself.
    const { setGitignore } = await import('../src/project-storage.js');
    setGitignore(cwd, false);
    const second = 'git sees .rein/: move the private files named above too? A commit would publish them.';

    answers = around('files', true, false);
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[3]!.message).toBe(second);
    expect(notes.join('\n')).toContain(mine);
    expect([config().storage, existsSync(mine), existsSync(join(cwd, '.rein', file))]).toEqual(['repo', true, false]);

    // From inside a session nobody's yes is taken.
    writeFileSync(join(cwd, '.rein', 'config.json'), '{"storage":"external"}');
    process.env.CLAUDECODE = '1';
    asked.length = 0;
    answers = around('files', true);
    await runInteractive(catalog, 'claude', cwd);
    delete process.env.CLAUDECODE;
    expect([asked.map((a) => a.message).includes(second), existsSync(mine)]).toEqual([false, true]);

    // Back outside, and in again with both yeses.
    writeFileSync(join(cwd, '.rein', 'config.json'), '{"storage":"external"}');
    answers = around('files', true, true);
    await runInteractive(catalog, 'claude', cwd);
    expect([existsSync(mine), readFileSync(join(cwd, '.rein', file), 'utf8')]).toEqual([false, 'Mine.\n']);
  });

  it('says so when there is nothing to move', async () => {
    project();
    answers = around('files', false);
    await runInteractive(catalog, 'claude', cwd);
    expect(notes).toContain('No files to move.');
  });

  it.skipIf(!FILE_LINKS)('prints what the command prints, and a refusal changes nothing and returns to the settings', async () => {
    project();
    const target = join(cwd, 'elsewhere.json');
    writeFileSync(target, '{}');
    symlinkSync(target, join(cwd, '.rein', 'config.json'));
    answers = around('files', 'ignore');
    await runInteractive(catalog, 'claude', cwd);
    // No confirmation was asked for a switch that cannot run.
    expect(asked.map((a) => a.message)).toEqual(['Start', 'Project settings', 'Project settings', 'Project settings', 'Start']);
    expect(notes.join('\n')).toMatch(/link/i);
    expect(readFileSync(target, 'utf8')).toBe('{}');
  });

  it('speaks pt-BR', async () => {
    project();
    answers = around('files', true);
    await runInteractive(catalog, 'claude', cwd, { language: menuLanguage('pt-BR') });
    expect(asked[0]!.options!.at(-1)).toMatchObject({
      label: 'Configurações do projeto',
      hint: 'onde o rein guarda os arquivos deste projeto: fora do repositório, .rein/ rastreado',
    });
    expect(asked[2]!.message).toBe('Guardar os arquivos deste projeto no repositório (.rein/)?');
    expect(asked[1]!.options!.map((o) => o.label)).toEqual([
      'Arquivos: fora do repositório',
      'Git ignora .rein/: não',
      'Specs no git: não',
      'Board: um por equipe',
      ...(WINDOWS ? [] : [`Pasta das worktrees: ${defaultWorktrees()} (o padrão)`]),
      'Isolado da sua configuração pessoal: sim',
      'O que entra de fora',
      'Curador da memória: ligado',
      'Documentos traduzidos para você ler: sim',
      'Idioma das telas do rein: English',
      'Perfis',
    ]);
  });

  it.skipIf(!FILE_LINKS)('shows the results in pt-BR: the toggle, the switch and a refusal', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    project();
    writeFileSync(join(cwd, '.rein', 'config.json'), '{"storage":"external"}');
    answers = around('ignore', 'ignore', 'files', true);
    await runInteractive(catalog, 'claude', cwd, { language: menuLanguage('pt-BR') });
    const said = notes.join('\n');
    expect(said).toContain(`O git ignora o .rein/ agora: o rein escreveu ${join('.rein', '.gitignore')}.`);
    expect(said).toContain('O git vê o .rein/ nesta máquina agora.');
    expect(said).toContain('Os arquivos deste projeto agora ficam no repositório (.rein/); não havia o que mover.');
    expect(notes.join('\n')).not.toMatch(/\b(wrote|deleted|kept|Nothing)\b/);

    notes.length = 0;
    const target = join(cwd, 'elsewhere.json');
    writeFileSync(target, '{}');
    rmSync(join(cwd, '.rein', 'config.json'));
    symlinkSync(target, join(cwd, '.rein', 'config.json'));
    answers = around('files');
    await runInteractive(catalog, 'claude', cwd, { language: menuLanguage('pt-BR') });
    expect(notes.join('\n')).toContain('é um link simbólico, e o rein não escreve através de um. Nada mudou.');
  });
});

describe('continuing a saved session from the menu', () => {
  const saveSessions = (persona: string, names: [string, string, string][]) => {
    const project = join(process.env.CLAUDE_CONFIG_DIR!, 'projects', encodeProjectDir(cwd));
    mkdirSync(project, { recursive: true });
    for (const [id, name, date] of names) {
      const file = join(project, `${id}.jsonl`);
      writeFileSync(file, JSON.stringify({ type: 'custom-title', customTitle: name, sessionId: id }));
      utimesSync(file, new Date(date), new Date(date));
    }
    return persona;
  };
  const base = () => `${basename(cwd)}-architect`;
  const twoSessions = () =>
    saveSessions('architect', [
      ['old', `${base()}-01`, '2026-01-01'],
      ['new', `${base()}-02`, '2026-02-01'],
    ]);
  const messages = () => asked.map((a) => a.message);

  it('asks right after the persona, the latest first and selected', async () => {
    twoSessions();
    answers = ['persona', 'architect', 'id:new', 'command', 'launch'];
    const { options, confirmed } = await runInteractive(catalog, 'claude', cwd);
    const step = asked[2]!;
    expect(messages()).toEqual(['Start', 'Persona', 'Saved sessions here', 'Launch?', 'Launch?']);
    expect(step.options!.map((o) => o.label)).toEqual([
      `Continue ${base()}-02`,
      `Resume ${base()}-01`,
      'New session',
      'More options...',
    ]);
    expect(step.initialValue).toBe('id:new');
    expect(confirmed).toBe(true);
    // Neither saved session records a mode, so the resumed one asks before acting, and says why.
    expect(options).toMatchObject({ persona: 'architect', session: 'resume', resumeId: 'new', permission: 'default' });
    expect(notes.map(unfold).join(' ')).toContain('does not know which mode');
    expect(options.model).toBeUndefined();
    expect(unfold(notes.at(-1))).toContain('--resume new');
  });

  it('resumes a saved session in the mode it was opened with, and leaves the mode remembered for new ones', async () => {
    saveSessions('architect', [['old', `${base()}-01`, '2026-01-01']]);
    const file = join(process.env.CLAUDE_CONFIG_DIR!, 'projects', encodeProjectDir(cwd), 'old.jsonl');
    appendFileSync(file, `\n${JSON.stringify({ type: 'permission-mode', permissionMode: 'default' })}\n`);
    mkdirSync(dirname(lastChoicesPath()), { recursive: true });
    writeFileSync(lastChoicesPath(), JSON.stringify({ persona: 'architect', permission: 'yolo' }));
    answers = ['persona', 'architect', 'id:old', 'command', 'launch'];
    const { options } = await runInteractive(catalog, 'claude', cwd);
    expect(options.permission).toBe('default');
    expect(unfold(notes.at(-1))).toContain('--permission-mode default');
    expect(JSON.parse(readFileSync(lastChoicesPath(), 'utf8'))).toMatchObject({ permission: 'yolo' });
  });

  it('sums up which session opens, with the model it was saved with unless one is set', async () => {
    twoSessions();
    const summaryOf = async (...steps: unknown[]) => {
      answers = [...steps, 'cancel'];
      await runInteractive(catalog, 'claude', cwd);
      return Object.fromEntries(notes.at(-1)!.split('\n').map((line) => line.split(/ {2,}/)));
    };
    // The persona sets a model, and rein passes it to a resumed session too.
    expect(await summaryOf('persona', 'architect', 'id:old')).toMatchObject({ Session: `Resume ${base()}-01`, Model: 'opus, effort medium' });
    expect(await summaryOf('persona', NONE, '', 'yolo', NONE, NONE, 'continue')).toMatchObject({
      Session: 'Continue the latest session here (--continue)',
      Model: 'the one it was saved with',
    });
    expect(await summaryOf('persona', NONE, '', 'yolo', NONE, 'low', 'resume')).toMatchObject({ Model: 'the one it was saved with, effort low' });
    expect(await summaryOf('persona', NONE, '', 'yolo', 'haiku', NONE, 'continue')).toMatchObject({ Model: 'haiku' });
    expect(await summaryOf('persona', NONE, '', 'yolo', NONE, NONE, 'new')).toMatchObject({ Session: 'New session', Model: "Claude Code's default" });
    expect(await summaryOf('persona', 'architect', 'new', 'en', 'yolo', NONE, NONE, 'mine')).toMatchObject({ Session: 'New session: mine' });
  });

  it('takes neither the permissions of last time nor a language (a stale one in last.json is ignored)', async () => {
    twoSessions();
    mkdirSync(dirname(lastChoicesPath()), { recursive: true });
    writeFileSync(lastChoicesPath(), JSON.stringify({ permission: 'plan', lang: 'pt-BR', model: 'haiku' }));
    answers = ['persona', 'architect', 'id:old', 'launch'];
    const { options } = await runInteractive(catalog, 'claude', cwd);
    expect(options).toMatchObject({ session: 'resume', resumeId: 'old', permission: 'default', lang: 'en' });
    expect(options.model).toBeUndefined();
  });

  it('New session goes on through the steps and names the session', async () => {
    twoSessions();
    answers = ['persona', 'architect', 'new', 'en', 'yolo', NONE, NONE, '', 'cancel'];
    const { options } = await runInteractive(catalog, 'claude', cwd);
    expect(messages()).toEqual(['Start', 'Persona', 'Saved sessions here', 'What language should Claude answer in?', 'Permissions', 'Model', 'Effort', 'Session name', 'Launch?']);
    expect(options.session).toBe('new');
  });

  it('Esc from New session\'s steps goes back to the question; More options... then asks Session', async () => {
    twoSessions();
    answers = ['persona', 'architect', 'new', ESC, 'more', 'en', 'yolo', NONE, NONE, 'continue', 'cancel'];
    const { options } = await runInteractive(catalog, 'claude', cwd);
    expect(messages()).toEqual([
      'Start', 'Persona', 'Saved sessions here', 'What language should Claude answer in?', 'Saved sessions here',
      'What language should Claude answer in?', 'Permissions', 'Model', 'Effort', 'Session', 'Launch?',
    ]);
    expect(options.session).toBe('continue');
  });

  it('More options... runs today\'s steps, Session included', async () => {
    twoSessions();
    answers = ['persona', 'architect', 'more', 'en', 'yolo', NONE, NONE, 'id:old', 'cancel'];
    const { options } = await runInteractive(catalog, 'claude', cwd);
    expect(messages()).toEqual(['Start', 'Persona', 'Saved sessions here', 'What language should Claude answer in?', 'Permissions', 'Model', 'Effort', 'Session', 'Launch?']);
    expect(options).toMatchObject({ session: 'resume', resumeId: 'old' });
  });

  it('Esc on Launch? goes back to the question, and Esc there to the persona', async () => {
    twoSessions();
    answers = ['persona', 'architect', 'id:new', ESC, ESC, 'architect', 'id:old', 'cancel'];
    const { options } = await runInteractive(catalog, 'claude', cwd);
    expect(messages()).toEqual(['Start', 'Persona', 'Saved sessions here', 'Launch?', 'Saved sessions here', 'Persona', 'Saved sessions here', 'Launch?']);
    expect(options.resumeId).toBe('old');
  });

  it('changes nothing when the persona has no saved session', async () => {
    saveSessions('architect', [['x', `${basename(cwd)}-reviewer-01`, '2026-01-01']]);
    answers = ['persona', 'architect', 'en', 'yolo', NONE, NONE, 'new', '', 'cancel'];
    await runInteractive(catalog, 'claude', cwd);
    expect(messages()).not.toContain('Saved sessions here');
    expect(messages()).toContain('Permissions');
  });

  it('is not asked without a persona', async () => {
    answers = ['persona', NONE, '', 'yolo', NONE, NONE, 'new', 'cancel'];
    await runInteractive(catalog, 'claude', cwd);
    expect(messages()).not.toContain('Saved sessions here');
  });

  it('works for a persona with a hyphen in its name', async () => {
    const hyphen = 'persona-creator';
    saveSessions(hyphen, [['h', `${basename(cwd)}-${hyphen}-01`, '2026-01-01']]);
    answers = ['persona', hyphen, 'id:h', 'cancel'];
    const { options } = await runInteractive(catalog, 'claude', cwd);
    expect(options).toMatchObject({ persona: hyphen, session: 'resume', resumeId: 'h' });
  });
});

describe('project instructions from the menu', () => {
  const messages = () => asked.map((a) => a.message);

  it('asks whose, then the command, and leaves the creator session with the file chosen', async () => {
    answers = ['context', 'developer', 'default', 'launch'];
    const { options, confirmed, contextNew } = await runInteractive(catalog, 'claude', cwd);
    expect(messages()).toEqual(['Start', 'Whose project instructions?', 'Permissions', 'Launch?']);
    // The safe mode is where the choice starts, so Enter keeps it.
    expect((asked[2] as unknown as { initialValue: string }).initialValue).toBe('default');
    expect(asked[1]!.options!.map((o) => o.value)).toEqual(['all', ...catalog.keys()]);
    expect(confirmed).toBe(true);
    expect(options.persona).toBe('persona-creator');
    expect(options.permission).toBe('default');
    expect(options.passthrough.slice(0, 4)).toEqual(['--permission-mode', 'default', '--setting-sources', 'user']);
    expect(options.passthrough[4]).toContain('the developer persona');
    expect(options.passthrough[4]).toContain(`- ${contextNew![0]!.path} (the developer persona;`);
    expect(contextNew).toHaveLength(1);
    expect(contextNew![0]!.layer).toBe('project');
  });

  it('offers the reading copy in a session that is not in English, as rein context new does', async () => {
    answers = ['context', 'developer', 'default', 'launch'];
    const { options, contextCopies } = await runInteractive(catalog, 'claude', cwd, { language: menuLanguage('pt-BR') });
    expect(contextCopies).toEqual([expect.stringMatching(/[\\/]copies[\\/]pt-BR[\\/]context[\\/]developer\.md$/)]);
    expect(options.passthrough[4]).toContain('Save a copy in Brazilian Portuguese to read?');
    expect(options.passthrough[4]).toContain(`- ${contextCopies![0]} (the copy of `);
  });

  it('offers no reading copy in an English session', async () => {
    answers = ['context', 'developer', 'default', 'launch'];
    const { options, contextCopies } = await runInteractive(catalog, 'claude', cwd);
    expect(contextCopies).toBeUndefined();
    expect(options.passthrough[4]).not.toContain('Save a copy');
  });

  it('runs the guided session in the mode chosen, auto included, and not in the one last chosen for common sessions', async () => {
    answers = ['context', 'developer', 'auto', 'launch'];
    const { options } = await runInteractive(catalog, 'claude', cwd);
    expect(options.permission).toBe('auto');
    expect(options.passthrough.slice(0, 2)).toEqual(['--permission-mode', 'auto']);
    const saved = JSON.parse(readFileSync(lastChoicesPath(), 'utf8'));
    expect(saved.permission).not.toBe('auto');
  });

  it('offers the maintainer only in the default mode, where the guard lists its file', async () => {
    execFileSync('git', ['init', '-q'], { cwd });
    answers = ['context', 'developer', 'default', 'launch'];
    const { options: safe } = await runInteractive(catalog, 'claude', cwd);
    answers = ['context', 'developer', 'auto', 'launch'];
    const { options: auto } = await runInteractive(catalog, 'claude', cwd);
    expect(safe.passthrough.at(-1)).toContain('Maintainer suggestion');
    expect(auto.passthrough.at(-1)).not.toContain('Maintainer suggestion');
  });

  it('starts the mode at default again when the persona is chosen again', async () => {
    answers = ['context', 'developer', 'auto', ESC, ESC, 'reviewer', 'default', 'launch'];
    await runInteractive(catalog, 'claude', cwd);
    const modes = asked.filter((a) => a.message === 'Permissions') as unknown as { initialValue: string }[];
    expect(modes.map((m) => m.initialValue)).toEqual(['default', 'auto', 'default']);
  });

  it('does not make the creator the persona remembered for the next menu', async () => {
    answers = ['persona', 'architect', 'en', 'yolo', NONE, NONE, 'new', '', 'launch'];
    await runInteractive(catalog, 'claude', cwd);
    answers = ['context', 'all', 'default', 'launch'];
    await runInteractive(catalog, 'claude', cwd);
    const saved = JSON.parse(readFileSync(lastChoicesPath(), 'utf8'));
    expect(saved).toMatchObject({ start: 'context', persona: 'architect' });
  });

  it('Esc on the persona list goes back to Start, and on Launch? back to the mode', async () => {
    answers = ['context', ESC, 'context', 'reviewer', 'default', ESC, 'default', 'cancel'];
    const { confirmed, contextNew } = await runInteractive(catalog, 'claude', cwd);
    expect(messages()).toEqual(['Start', 'Whose project instructions?', 'Start', 'Whose project instructions?', 'Permissions', 'Launch?', 'Permissions', 'Launch?']);
    expect(confirmed).toBe(false);
    expect(contextNew![0]!.path.endsWith('reviewer.md')).toBe(true);
  });

  it("offers rein's personas and all, not one of the user's own, which reads no such file", async () => {
    const withOwn = new Map([...catalog, ['chef', catalog.get('developer')!]]);
    answers = ['context', ESC, 'persona', 'developer', 'en', 'yolo', NONE, NONE, 'new', '', 'cancel'];
    await runInteractive(withOwn, 'claude', cwd);
    const names = (message: string) => asked.find((a) => a.message === message)!.options!.map((o) => o.value);
    expect(names('Whose project instructions?')).toEqual(expect.arrayContaining(['all', 'developer']));
    expect(names('Whose project instructions?')).not.toContain('chef');
    expect(names('Persona')).toContain('chef');
  });

  it('marks the personas that have instructions, in the persona list and in this one', async () => {
    const { prepareContextFile: prepare } = await import('../src/context-command.js');
    const { contextTarget } = await import('../src/context-command.js');
    mkdirSync(join(cwd, '.rein'), { recursive: true });
    const target = contextTarget(cwd, 'developer', 'project');
    prepare(cwd, target);
    writeFileSync(target.path, 'Run npm test.\nUse kebab-case.\n');
    answers = ['context', ESC, 'persona', 'developer', 'en', 'yolo', NONE, NONE, 'new', '', 'cancel'];
    await runInteractive(catalog, 'claude', cwd);
    const own = asked.find((a) => a.message === 'Whose project instructions?')!;
    expect(own.options!.find((o) => o.value === 'developer')).toMatchObject({ hint: 'has 2 lines of project instructions' });
    const persona = asked.find((a) => a.message === 'Persona')!;
    expect(persona.options!.find((o) => o.value === 'developer')!.label).toBe('developer (+ complement, 2 lines)');
  });
});

describe('a new persona from the menu', () => {
  const messages = () => asked.map((a) => a.message);

  it('asks where, then the name, and leaves the creator session with the folder chosen', async () => {
    answers = ['newPersona', 'user', 'data-analyst', 'default', 'launch'];
    const { options, confirmed, personaNew } = await runInteractive(catalog, 'claude', cwd);
    expect(messages()).toEqual(['Start', 'Where does the new persona live?', 'Name of the persona (empty: choose it with Claude)', 'Permissions', 'Launch?']);
    expect(confirmed).toBe(true);
    expect(options.persona).toBe('persona-creator');
    expect(options.permission).toBe('default');
    expect(personaNew!.place).toBe('user');
    expect(options.passthrough.slice(0, 4)).toEqual(['--permission-mode', 'default', '--setting-sources', 'user']);
    expect(options.passthrough[4]).toContain('Mode: new persona');
    expect(options.passthrough[4]).toContain('The name is data-analyst.');
    expect(options.passthrough[4]).toContain(`${personaNew!.dir}/en/<name>.md`);
  });

  it('checks the name as it is typed, and an empty one leaves the choice to Claude', async () => {
    answers = ['newPersona', 'project', '', 'default', 'launch'];
    const { options } = await runInteractive(catalog, 'claude', cwd);
    const name = asked.find((a) => a.message.startsWith('Name of the persona')) as unknown as { validate: (v: string) => string | undefined };
    expect(name.validate('Bad Name')).toContain('is not a persona name');
    expect(name.validate('model')).toContain('command-line flag');
    expect(name.validate('data-analyst')).toBeUndefined();
    expect(name.validate('')).toBeUndefined();
    expect(options.passthrough[4]).toContain('Choose the name with the user.');
  });
});

describe('the guided sessions of the menu ask which profile they use', () => {
  const messages = () => asked.map((a) => a.message);
  const PROFILE_QUESTION = 'Which profile for this session?';
  /** A user file with one profile (false key), so the files give it as the session's first choice. */
  const withProfile = (): void => {
    const file = join(process.env.XDG_CONFIG_HOME!, 'rein', 'profiles.env');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'REIN_GATEWAY_URL=https://gw.example.com/v1\nREIN_GATEWAY_KEY=sk-FAKE-key-0123456789\n', { mode: 0o600 });
  };

  it('asks it in Project instructions before Launch, starting on the profile the files give', async () => {
    withProfile();
    answers = ['context', 'developer', 'default', 'env', 'launch'];
    const result = await runInteractive(catalog, 'claude', cwd);
    expect(messages()).toEqual(['Start', 'Whose project instructions?', 'Permissions', PROFILE_QUESTION, 'Launch?']);
    const question = asked[3]!;
    expect(question.options!.map((o) => o.value)).toEqual(['env', NO_PROFILE]);
    expect(question.initialValue).toBe('env');
    // The answer is the files' own: nothing to pass on.
    expect(result.profile).toBeUndefined();
  });

  it('asks it in New persona, and "No profile" runs the session on the own account', async () => {
    withProfile();
    answers = ['newPersona', 'project', 'my-agent', 'default', NO_PROFILE, 'launch'];
    const result = await runInteractive(catalog, 'claude', cwd);
    expect(messages()).toEqual(['Start', 'Where does the new persona live?', 'Name of the persona (empty: choose it with Claude)', 'Permissions', PROFILE_QUESTION, 'Launch?']);
    expect(result.confirmed).toBe(true);
    expect(result.profile).toEqual({ noEnv: true });
  });

  it('is not asked when there is no profile, or when --profile named one', async () => {
    answers = ['context', 'developer', 'default', 'launch'];
    await runInteractive(catalog, 'claude', cwd);
    expect(messages()).not.toContain(PROFILE_QUESTION);
    withProfile();
    asked.length = 0;
    answers = ['context', 'developer', 'default', 'launch'];
    await runInteractive(catalog, 'claude', cwd, { profile: { noEnv: true } });
    expect(messages()).not.toContain(PROFILE_QUESTION);
  });

  it('a profile that is not the files\' own goes to the session by its name', async () => {
    withProfile();
    appendFileSync(join(process.env.XDG_CONFIG_HOME!, 'rein', 'profiles.env'), 'REIN_ACME_GATEWAY_URL=https://acme.example.com/v1\nREIN_ACME_GATEWAY_KEY=sk-FAKE-acme-0123456789\n');
    answers = ['context', 'developer', 'default', 'acme', 'launch'];
    const result = await runInteractive(catalog, 'claude', cwd);
    expect(asked[3]!.options!.map((o) => o.value)).toContain('acme');
    expect(result.profile).toEqual({ name: 'acme' });
  });
});

// ADR 0025, section 5: a user meets profiles once there is one.
describe('where "Profiles" is in the menu', () => {
  const labels = (at = 0) => asked[at]!.options!.map((o) => o.label);
  const addProfile = (file: string): void => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'REIN_GATEWAY_URL=https://gw.example.com/v1\nREIN_GATEWAY_KEY=sk-FAKE-key-0123456789\n', { mode: 0o600 });
  };
  const userFile = () => join(process.env.XDG_CONFIG_HOME!, 'rein', 'profiles.env');

  it('is on Start once the user has a profile, outside a project too', async () => {
    addProfile(userFile());
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(labels()).toContain('Profiles');
  });

  it.each([
    ['has only a broken line', (file: string) => writeFileSync(file, 'REIN_GATEWAY_URL="https://gw.example.com\n', { mode: 0o600 })],
    ['is empty', (file: string) => writeFileSync(file, '', { mode: 0o600 })],
    ['cannot be read, being a folder', (file: string) => mkdirSync(file)],
  ])('is on Start when the only profiles file %s', async (_what, make) => {
    mkdirSync(dirname(userFile()), { recursive: true });
    make(userFile());
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(labels()).toContain('Profiles');
  });

  it('is on Start when the project\'s `.env` only picks a profile', async () => {
    writeFileSync(join(cwd, '.env'), 'REIN_PROFILE=corp\n');
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(labels()).toContain('Profiles');
  });

  it.each([
    ['a `.env` with no line of rein\'s', () => writeFileSync(join(cwd, '.env'), 'DATABASE_URL=postgres://localhost/app\n')],
    ['a folder named `.env`', () => mkdirSync(join(cwd, '.env'))],
  ])('is not on Start with %s', async (_what, make) => {
    make();
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(labels()).not.toContain('Profiles');
  });

  it('is on Start once the project has one, and then not in Project settings', async () => {
    mkdirSync(join(cwd, '.rein'));
    addProfile(join(cwd, '.env'));
    answers = ['settings', ESC, 'team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(labels()).toContain('Profiles');
    expect(labels(1)).not.toContain('Profiles');
  });

  it('is the last item of Project settings while there is none, and opens the profiles from there', async () => {
    mkdirSync(join(cwd, '.rein'));
    answers = ['settings', 'profiles', ESC, ESC, 'team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(labels()).not.toContain('Profiles');
    expect(asked.map((a) => a.message)).toEqual(['Start', 'Project settings', 'Profiles', 'Project settings', 'Start']);
    expect(labels(1).at(-1)).toBe('Profiles');
    expect(asked[3]!.initialValue).toBe('profiles');
  });
});
