import { mkdtempSync, readFileSync } from 'node:fs';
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
    note: () => {},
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
});
