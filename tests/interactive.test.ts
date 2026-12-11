import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const { BACK, lastChoicesPath, MenuCancelled, menuLanguage, NONE, runInteractive } = await import('../src/interactive.js');
const { runTeamMenu } = await import('../src/team/menu.js');
const { loadPersonas } = await import('../src/personas.js');

const catalog = loadPersonas(undefined, mkdtempSync(join(tmpdir(), 'rein-personas-')));
let cwd: string;
const savedEnv = { ...process.env };

beforeEach(() => {
  delete process.env.REIN_LANG;
  asked.length = 0;
  headers.length = 0;
  notes.length = 0;
  outros.length = 0;
  cwd = mkdtempSync(join(tmpdir(), 'rein-cwd-'));
  process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), 'rein-config-'));
  process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), 'rein-claude-'));
  process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), 'rein-state-'));
});

afterEach(() => {
  process.env = { ...savedEnv };
});

describe('runInteractive start step', () => {
  it('asks Persona or Team first', async () => {
    answers = ['team'];
    await runInteractive(catalog, 'claude', cwd);
    expect(asked[0]!.message).toBe('Start');
    expect(asked[0]!.options!.map((o) => o.label)).toEqual(['Persona', 'Team']);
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

  it('Persona lists the personas and None, with no team option', async () => {
    // Start, Persona, Permissions, Model, Effort, Session, Launch?
    answers = ['persona', NONE, 'yolo', NONE, NONE, 'new', false];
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

  it('"← Back" on the team menu returns to Start, under the same header', async () => {
    answers = ['team', BACK, 'team'];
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

describe('resuming from the menu', () => {
  it.each(['continue', 'resume'])('"%s" asks for this launch\'s system prompt, and shows it in the command', async (session) => {
    const claude = join(cwd, 'claude');
    writeFileSync(claude, "#!/bin/sh\necho '  --system-prompt-snapshot <on|off>'\n");
    chmodSync(claude, 0o755);
    // Start, Persona, Language, Permissions, Model, Effort, Session, Launch?
    answers = ['persona', 'architect', 'en', 'yolo', NONE, NONE, session, false];
    const { options } = await runInteractive(catalog, claude, cwd);
    expect(options.refreshPrompt).toBe(true);
    expect(notes.at(-1)).toContain('--system-prompt-snapshot off');
  });
});

describe('persona model and effort in the menus', () => {
  const labels = (message: string) => asked.find((a) => a.message === message)!.options!.map((o) => o.label);

  it('names the persona default and shows it in the command; a choice replaces it', async () => {
    // Start, Persona, Language, Permissions, Model, Effort, Session, Session name, Launch?
    answers = ['persona', 'architect', 'en', 'yolo', NONE, NONE, 'new', '', false];
    let result = await runInteractive(catalog, 'claude', cwd);
    expect(labels('Model')[0]).toBe('default (persona: opus)');
    expect(labels('Effort')[0]).toBe('default (persona: medium)');
    expect(result.options.model).toBeUndefined();
    expect(notes.at(-1)).toContain('--model opus --effort medium');

    asked.length = 0;
    answers = ['persona', 'architect', 'en', 'yolo', 'haiku', NONE, 'new', '', false];
    result = await runInteractive(catalog, 'claude', cwd);
    expect(result.options.model).toBe('haiku');
    expect(notes.at(-1)).toContain('--model haiku --effort medium');
    expect(notes.at(-1)).not.toContain('opus');
  });

  it('offers plain "default" without a persona', async () => {
    answers = ['persona', NONE, 'yolo', NONE, NONE, 'new', false];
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
    expect(unfold(notes.at(-1))).toContain("Recruits: any persona (persona's model in the tier · persona's effort in the tier · compaction: 256k).");
  });

  it('shows the persona defaults in the team summary, under the team values', async () => {
    const teams = join(process.env.XDG_CONFIG_HOME!, 'rein', 'teams');
    mkdirSync(teams, { recursive: true });
    const team = { members: [{ name: 'developer', persona: 'developer' }], model: 'haiku' };
    writeFileSync(join(teams, 'mine.json'), JSON.stringify(team));
    answers = ['saved', 'mine', 'cancel'];
    await runTeamMenu(catalog, cwd);
    expect(notes.at(-1)).toMatch(/^lead +lead +haiku·medium\* +256k$/m);
    expect(notes.at(-1)).toMatch(/^developer-01 +developer +haiku·high\* +256k$/m);
    expect(notes.at(-1)).toContain("* the persona's value in this tier");
  });
});

describe('the persona menu in pt-BR', () => {
  const pt = () => menuLanguage('pt-BR');
  const messages = () => asked.map((a) => a.message);
  const step = (message: string) => asked.find((a) => a.message === message)!;

  it('speaks pt-BR, keeps technical values, and does not ask the language it was given', async () => {
    // Começar, Persona, Permissões, Modelo, Effort, Sessão, Nome da sessão, Iniciar?
    answers = ['persona', 'architect', 'yolo', NONE, NONE, 'new', '', 'cancel'];
    const { options, confirmed } = await runInteractive(catalog, 'claude', cwd, { language: pt() });
    expect(messages()).toEqual(['Começar', 'Persona', 'Permissões', 'Modelo', 'Effort', 'Sessão', 'Nome da sessão', 'Iniciar?']);
    expect(step('Começar').options!.map((o) => o.label)).toEqual(['Persona', 'Equipe']);
    expect(step('Persona').options!.at(-1)!.label).toBe('Nenhuma');
    expect(step('Permissões').options!.map((o) => o.label)).toEqual(['yolo', 'default', 'acceptEdits', 'plan']);
    expect(step('Modelo').options!.map((o) => o.label)).toEqual(['padrão (persona: opus)', 'opus', 'sonnet', 'haiku']);
    expect(step('Sessão').options![0]!.label).toBe('Sessão nova');
    expect(step('Iniciar?').options!.map((o) => o.label)).toEqual(['Iniciar', 'Mudar o idioma', 'Cancelar']);
    expect(options.lang).toBe('pt-BR');
    expect(confirmed).toBe(false);
    expect(notes.at(-1)).toContain('<persona architect, pt-BR>');
  });

  it('still lets the language change at the last step, and remembers it', async () => {
    answers = ['persona', 'architect', 'yolo', NONE, NONE, 'new', '', 'language', 'en', 'launch'];
    const { options, confirmed } = await runInteractive(catalog, 'claude', cwd, { language: pt() });
    expect(messages().slice(-3)).toEqual(['Iniciar?', 'Idioma', 'Iniciar?']);
    expect(confirmed).toBe(true);
    expect(options.lang).toBe('en');
    expect(notes.at(-1)).toContain('<persona architect, en>');
    expect(JSON.parse(readFileSync(lastChoicesPath(), 'utf8')).lang).toBe('en');
  });

  it('opens in the last language chosen, asking the persona language with it preselected', async () => {
    answers = ['persona', 'architect', 'yolo', NONE, NONE, 'new', '', 'launch'];
    await runInteractive(catalog, 'claude', cwd, { language: pt() });
    asked.length = 0;
    answers = ['persona', 'architect', 'pt-BR', 'yolo', NONE, NONE, 'new', '', false];
    await runInteractive(catalog, 'claude', cwd);
    expect(messages().slice(0, 3)).toEqual(['Começar', 'Persona', 'Idioma']);
    expect(step('Idioma').initialValue).toBe('pt-BR');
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
    ['Language', 'en'],
    ['Permissions', 'plan'],
    ['Model', 'sonnet'],
    ['Effort', 'high'],
    ['Session', 'new'],
    ['Session name', 'mine'],
    ['Launch?', false],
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
    // No persona: no language and no session name.
    answers = ['persona', NONE, ESC, NONE, 'yolo', NONE, NONE, 'new', ESC, CANCEL];
    await expect(runInteractive(catalog, 'claude', cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages().slice(2, 4)).toEqual(['Permissions', 'Persona']);
    expect(messages().slice(-2)).toEqual(['Launch?', 'Session']);
  });

  it('goes back to Start and on again, keeping the answers', async () => {
    answers = [...upTo(2), ESC, ESC, 'persona', 'architect', 'en', 'plan', 'sonnet', 'high', 'new', 'mine', true];
    const { options, confirmed } = await runInteractive(catalog, 'claude', cwd);
    expect(messages().slice(2, 6)).toEqual(['Language', 'Persona', 'Start', 'Persona']);
    expect(asked[5]!.initialValue).toBe('architect');
    expect(confirmed).toBe(true);
    expect(options).toMatchObject({ persona: 'architect', lang: 'en', permission: 'plan', name: 'mine' });
  });

  it('Esc on the language asked at the last step returns to it, language unchanged', async () => {
    answers = ['persona', 'architect', 'yolo', NONE, NONE, 'new', '', 'language', ESC, 'launch'];
    const { options, confirmed } = await runInteractive(catalog, 'claude', cwd, { language: menuLanguage('pt-BR') });
    expect(messages().slice(-3)).toEqual(['Iniciar?', 'Idioma', 'Iniciar?']);
    expect(confirmed).toBe(true);
    expect(options.lang).toBe('pt-BR');
  });

  it('shows "Esc: back" only where Esc goes back', async () => {
    answers = ['persona', NONE, ESC, ESC, CANCEL];
    await expect(runInteractive(catalog, 'claude', cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(messages()).toEqual(['Start', 'Persona', 'Permissions', 'Persona', 'Start']);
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
