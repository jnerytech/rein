import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Asked {
  message: string;
  options?: { value: unknown; label?: string }[];
  initialValue?: unknown;
}

const asked: Asked[] = [];
const headers: string[] = [];
const notes: string[] = [];
let answers: unknown[] = [];
const CANCEL = Symbol('cancel');

vi.mock('@clack/prompts', () => {
  const answer = (prompt: Asked) => {
    asked.push(prompt);
    return Promise.resolve(answers.shift());
  };
  return {
    intro: (title: string) => headers.push(title),
    outro: () => {},
    note: (text: string) => notes.push(text),
    isCancel: (value: unknown) => value === CANCEL,
    select: answer,
    multiselect: answer,
    text: answer,
    confirm: answer,
    spinner: () => ({ start: () => {}, stop: () => {}, message: () => {} }),
  };
});

const { lastChoicesPath, MenuCancelled, NONE, runInteractive } = await import('../src/interactive.js');
const { runTeamMenu } = await import('../src/team/menu.js');
const { loadPersonas } = await import('../src/personas.js');

const catalog = loadPersonas(undefined, mkdtempSync(join(tmpdir(), 'rein-personas-')));
let cwd: string;
const savedEnv = { ...process.env };

beforeEach(() => {
  asked.length = 0;
  headers.length = 0;
  notes.length = 0;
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
    const { BACK } = await import('../src/team/menu.js');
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
    answers = ['build', 'dynamic', [], 4, 'all', 'en', NONE, NONE, 'open', 'lead', NONE, NONE, NONE, 'recruits', CANCEL];
    await expect(runTeamMenu(catalog, cwd)).rejects.toBeInstanceOf(MenuCancelled);
    expect(labels('Model for the lead')[0]).toBe('default (persona: opus)');
    expect(labels('Effort for the lead')[0]).toBe('default (persona: medium)');
    expect(labels('Model for recruits')[0]).toBe("default (each persona's)");
    // Recruits with no team or recruit value: their persona's, else Claude Code's.
    answers = ['build', 'dynamic', [], 4, 'all', 'en', NONE, NONE, 'skip', 'mine', 'none', 'cancel'];
    asked.length = 0;
    notes.length = 0;
    const result = await runTeamMenu(catalog, cwd);
    expect(result.kind).toBe('start');
    expect(notes.at(-1)).toContain("Recruits: any persona (persona's or Claude Code's default model · persona's or Claude Code's default effort · compaction: 256k).");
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
    expect(notes.at(-1)).toContain("* the persona's default");
  });
});
