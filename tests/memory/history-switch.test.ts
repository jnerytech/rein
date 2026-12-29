/** Who turns the reading of conversations on and off, and what goes with it (ADR 0026, note of 2026-12-28, section 4). */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chooseMemory, consent, memoryChoice, setAutoReview } from '../../src/memory/auto.js';
import { runMemory, runMemoryCurate, type CuratePorts } from '../../src/memory/command.js';
import { historyState, recordSession, recordsFile } from '../../src/memory/history-record.js';
import { heardOf, keepHeard } from '../../src/memory/history-run.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { transcriptFolder } from '../../src/claude-store.js';
import { factHash } from '../../src/memory/accepted.js';
import { lookupProject } from '../../src/project.js';
import { memoryProject, wordsOf } from '../fakes/memory.js';
import { write } from '../fakes/repo.js';

const NOW = new Date('2026-12-29T12:00:00Z');
const ID = '11111111-2222-4333-8444-555555555555';
const READS = 'It also reads what you type in the sessions rein starts here.';
const FORGOT = 'What it kept of your conversations is deleted.';
const LINE = MENU_TEXTS.en.memory.readsToo().title!;

function world() {
  const p = memoryProject();
  const env: NodeJS.ProcessEnv = { ...p.env, ANTHROPIC_AUTH_TOKEN: undefined, CLAUDE_CONFIG_DIR: join(p.base, 'claude') };
  write(join(p.base, 'claude', '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'ana@shop.dev', accountUuid: 'a-1', organizationUuid: 'org-1' } }));
  const transcript = join(transcriptFolder(join(p.base, 'claude'), p.root), `${ID}.jsonl`);
  const record = (): void => recordSession(p.key, { hook_event_name: 'SessionStart', session_id: ID, transcript_path: transcript }, { ...env, CLAUDE_PROJECT_DIR: p.root }, NOW.getTime());
  const said = (): void => keepHeard(p.key, env, factHash('made-up'), 'made-up words', NOW);
  const kept = () => [existsSync(recordsFile(p.key, env)), heardOf(p.key, env)[factHash('made-up')]?.words];
  const ports: CuratePorts = { lock: () => () => {}, reviewer: () => Promise.reject(new Error('no run here')), terminal: true };
  const curate = async (flags: string[], more: Partial<CuratePorts> = {}, from: NodeJS.ProcessEnv = env, texts = MENU_TEXTS.en) => wordsOf(await runMemoryCurate(flags, { ...ports, ...more }, p.root, from, NOW, texts));
  const status = () => wordsOf(...runMemory(['status'], p.root, env, NOW));
  return { ...p, env, record, said, kept, curate, status };
}

describe('the line about the conversations', () => {
  it('is what tells them, once, and nothing is recorded before it', () => {
    const w = world();
    expect(w.status()).toContain('No conversation is read yet');
    w.record();
    expect(existsSync(recordsFile(w.key, w.env))).toBe(false);
    expect([consent(w.root, w.env, NOW), consent(w.root, w.env, NOW)]).toEqual([true, false]);
    expect(historyState(w.key, w.env)).toEqual({ told: NOW.getTime() });
    w.record();
    expect(existsSync(recordsFile(w.key, w.env))).toBe(true);
    expect(w.status()).toContain('The curator reads what you type');
  });

  it('is not shown where the curator is off', () => {
    const w = world();
    setAutoReview(false, w.root, w.env);
    expect(consent(w.root, w.env, NOW)).toBe(false);
    expect(historyState(w.key, w.env)).toEqual({});
  });
});

describe('--on and --off', () => {
  it('says the line in full at a first --on that is read, and tells nobody without a terminal', async () => {
    const w = world();
    expect(await w.curate(['--on'], { terminal: false })).not.toContain('reads what you type');
    expect(historyState(w.key, w.env).told).toBeUndefined();
    expect(await w.curate(['--on'])).toContain(LINE);
    expect(historyState(w.key, w.env).told).toBe(NOW.getTime());
    const again = await w.curate(['--on']);
    expect(again).toContain(READS);
    expect(again).not.toContain(LINE);
  });

  it("deletes what was kept at the person's --off, not at a session's", async () => {
    const w = world();
    consent(w.root, w.env, NOW);
    w.record();
    w.said();
    expect(await w.curate(['--off'], {}, { ...w.env, CLAUDECODE: '1' })).not.toContain(FORGOT);
    expect(w.kept()).toEqual([true, 'made-up words']);
    expect(historyState(w.key, w.env).off).toBe(true);
    expect(await w.curate(['--off'])).toContain(FORGOT);
    expect(w.kept()).toEqual([false, undefined]);
    // The mark stays, so the fact is still known to be from their words.
    expect(heardOf(w.key, w.env)[factHash('made-up')]).toBeDefined();
  });

  it('starts the records anew at a --on after an --off', async () => {
    const w = world();
    consent(w.root, w.env, NOW);
    w.record();
    await w.curate(['--off'], {}, { ...w.env, CLAUDECODE: '1' });
    await w.curate(['--on']);
    expect(existsSync(recordsFile(w.key, w.env))).toBe(false);
    expect(historyState(w.key, w.env)).toEqual({ told: NOW.getTime() });
  });

  it('reaches every project with --all-projects', async () => {
    const w = world();
    const elsewhere = memoryProject();
    const other = lookupProject(elsewhere.root, w.env).key;
    consent(elsewhere.root, w.env, NOW);
    consent(w.root, w.env, NOW);
    await w.curate(['--off', '--all-projects']);
    expect([historyState(w.key, w.env).off, historyState(other, w.env).off]).toEqual([true, true]);
  });
});

describe.each([
  { lang: 'en', stays: 'It stays off: it is off in every project.', runs: 'rein looks after', notHere: 'It stays off in this project.', whereNotOff: 'in every project where you did not turn it off.', both: 'run both:', all: 'by itself in every project.' },
  { lang: 'pt-BR', stays: 'Continua desligado: está desligado em todos os projetos.', runs: 'O rein cuida', notHere: 'Neste projeto continua desligado.', whereNotOff: 'em todos os projetos em que você não desligou isso.', both: 'rode os dois:', all: 'da memória em todos os projetos.' },
] as const)('what --on and --off say runs, in $lang', (says) => {
  const texts = MENU_TEXTS[says.lang];
  const ON_ALL = 'rein memory curate --on --all-projects';

  it('does not say it runs here while every project is off, and does not turn that on', async () => {
    const w = world();
    const curate = (...flags: string[]) => w.curate(flags, {}, w.env, texts);
    await curate('--off', '--all-projects');
    const said = await curate('--on');
    expect(said).toContain(says.stays);
    expect(said).toContain(ON_ALL);
    expect(said).not.toContain(says.runs);
    // Nothing was read here either, so the line about that was not shown.
    expect(historyState(w.key, w.env)).toEqual({});
    expect(memoryChoice(w.root, w.env)).toBe('off');
    await curate('--on', '--all-projects');
    expect(memoryChoice(w.root, w.env)).toBe('on');
  });

  it('gives both commands after an --off here while every project is off', async () => {
    const w = world();
    const curate = (...flags: string[]) => w.curate(flags, {}, w.env, texts);
    await curate('--off', '--all-projects');
    const said = await curate('--off');
    expect(said).toContain(says.both);
    expect(said).toContain(ON_ALL);
  });

  it('does not say every project after --on --all-projects where one is off on its own', async () => {
    const w = world();
    const curate = (...flags: string[]) => w.curate(flags, {}, w.env, texts);
    expect(await curate('--on', '--all-projects')).toContain(says.all);
    await curate('--off');
    const here = await curate('--on', '--all-projects');
    expect(here).toContain(says.whereNotOff);
    expect(here).toContain(says.notHere);
    await curate('--on');
    const elsewhere = memoryProject();
    setAutoReview(false, elsewhere.root, w.env);
    const there = await curate('--on', '--all-projects');
    expect(there).toContain(says.whereNotOff);
    expect(there).not.toContain(says.notHere);
  });
});

describe('the choice in the menu', () => {
  it('keeps the curator without the conversations, and deletes what was kept', () => {
    const w = world();
    consent(w.root, w.env, NOW);
    w.record();
    w.said();
    expect(chooseMemory('without', w.root, w.env, NOW)).toBe(true);
    expect([memoryChoice(w.root, w.env), ...w.kept()]).toEqual(['without', false, undefined]);
    w.record();
    expect([existsSync(recordsFile(w.key, w.env)), consent(w.root, w.env, NOW)]).toEqual([false, false]);
    expect(w.status()).toContain('No conversation is read: you chose that');
    expect(chooseMemory('on', w.root, w.env, NOW)).toBe(false);
    expect(memoryChoice(w.root, w.env)).toBe('on');
  });

  it('counts "on" from there as their being told, and stays off where every project is', () => {
    const w = world();
    chooseMemory('on', w.root, w.env, NOW);
    expect(historyState(w.key, w.env)).toEqual({ told: NOW.getTime() });
    expect(chooseMemory('off', w.root, w.env, NOW)).toBe(true);
    setAutoReview(false, w.root, w.env, true);
    chooseMemory('on', w.root, w.env, NOW);
    expect([memoryChoice(w.root, w.env), historyState(w.key, w.env).off]).toEqual(['off', true]);
  });
});
