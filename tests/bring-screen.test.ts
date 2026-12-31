/** The first-start screen of an isolated project (ADR 0036, section 5): when it shows, what it says, and what each answer keeps. */
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bringDir, readBringList } from '../src/bring.js';
import { isProjectIsolated } from '../src/isolation.js';
import { draftFor } from '../src/bring-copy.js';
import { foundFor } from '../src/bring-found.js';
import { firstStart, type FirstStart } from '../src/bring-screen.js';
import { contextFolder } from '../src/context.js';
import { MenuCancelled } from '../src/errors.js';
import { reinConfigDir } from '../src/locations.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { terminal } from './fakes/terminal.js';
import { tmpDir } from './fakes/tmp.js';

const KEY = 'sk-fake-user-key-1234';
const DOWN = '\u001b[B';
const ENTER = '\r';
const ESC = '\u001b';
const GUARD = 'hook PreToolUse (Bash): ~/bin/no-force-push.sh';

interface Has {
  hook?: boolean;
  variables?: boolean;
  server?: boolean;
  skill?: boolean;
  instructions?: boolean;
  connectors?: boolean;
  /** A plugin of theirs, `scanner`, with a hook at the start of a session. */
  plugin?: boolean;
  /** The hook's program is not there. */
  missing?: boolean;
  /** What the project's CLAUDE.md says. */
  project?: string;
}

/** The fake terminal says no height, and clack then takes another one than rein does. */
const ROWS = Object.getOwnPropertyDescriptor(process.stderr, 'rows');
const tall = (rows: number): void => void Object.defineProperty(process.stderr, 'rows', { value: rows, configurable: true });
const COLUMNS = Object.getOwnPropertyDescriptor(process.stderr, 'columns');

/** A repository, and a person with what `has` names. */
function world(has: Has = { hook: true, server: true, skill: true, instructions: true, project: 'Reads the postgres server.' }) {
  tall(40);
  const above = tmpDir('rein-bring-screen-');
  const home = join(above, 'home');
  const repo = join(above, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q');
  sh(repo, 'commit', '-q', '--allow-empty', '-m', 'one');
  const put = (path: string, value: string | object) => write(join(home, path), typeof value === 'string' ? value : JSON.stringify(value));
  put('.claude/settings.json', {
    ...(has.variables ? { env: { SHOP_REGION: 'north-made-up' } } : {}),
    ...(has.hook ? { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `~/bin/no-force-push.sh --token=${KEY}` }] }] } } : {}),
  });
  put('.claude.json', {
    ...(has.server ? { mcpServers: { postgres: { command: 'node', args: [`--password=${KEY}`] } } } : {}),
    ...(has.connectors ? { claudeAiMcpEverConnected: ['claude.ai One'] } : {}),
  });
  if (has.hook && !has.missing) put('bin/no-force-push.sh', 'exit 0\n');
  if (has.plugin) {
    put('.claude/skills/scanner/.claude-plugin/plugin.json', { name: 'scanner' });
    put('.claude/skills/scanner/hooks/hooks.json', { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'exit 0' }] }] } });
  }
  if (has.skill) put('.claude/skills/notes/SKILL.md', '---\nname: notes\ndescription: Writes the notes\n---\nDo it.\n');
  stubHome(home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  vi.stubEnv('CLAUDECODE', undefined);
  vi.stubEnv('REIN_TEAM_RUN', undefined);
  vi.stubEnv('REIN_TEAM_MEMBER', undefined);
  vi.stubEnv('REIN_CLAUDE_BIN', process.execPath);
  const env = process.env;
  if (has.instructions) write(join(contextFolder(reinConfigDir(env)), 'all.md'), 'Be brief.\n');
  if (has.project) write(join(repo, 'CLAUDE.md'), `${has.project}\n`);
  const printed: string[] = [];
  const keep = (line: unknown) => void printed.push(String(line));
  vi.spyOn(console, 'log').mockImplementation(keep);
  vi.spyOn(console, 'error').mockImplementation(keep);
  const list = () => readBringList(repo, env);
  const names = () => list().items.map((item) => `${item.kind} ${item.name}`);
  const start = (more: Partial<FirstStart> = {}) => firstStart({ cwd: repo, env, texts: MENU_TEXTS.en, tty: true, ...more });
  /** Starts, types `keys` once the screen is up, and gives what the start got and what was drawn. */
  const answer = async (keys: string[], more: Partial<FirstStart> = {}) => {
    const screen = terminal();
    const asked = start(more);
    await screen.type(...keys);
    return { got: await asked, screen: screen.screen() };
  };
  return { repo, env, list, names, start, answer, printed: () => stripVTControlCharacters(printed.join('\n')) };
}

afterEach(() => {
  if (ROWS) Object.defineProperty(process.stderr, 'rows', ROWS);
  else delete (process.stderr as { rows?: number }).rows;
  if (COLUMNS) Object.defineProperty(process.stderr, 'columns', COLUMNS);
  else delete (process.stderr as { columns?: number }).columns;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('the first start of an isolated project', () => {
  it('shows what comes in, what the project names and what stays out, with no key', async () => {
    const { answer } = world();
    const { screen } = await answer([ENTER]);
    for (const part of [
      "This session starts with the project's setup only.",
      'Comes in, since it protects you',
      'no-force-push.sh',
      'before each command',
      'The project names it, but it is out',
      'a program with your access',
      'Stays out',
      '1 skill, your instructions to rein',
      'What do you bring into this project? It is for you alone.',
      'Only my guard',
      'The guard and postgres',
      'Choose one by one',
      'Use all that is mine, not isolated',
      'To change it later: rein bring',
      'Esc: decide next time',
    ]) expect(screen, part).toContain(part);
    expect(screen).not.toContain(KEY);
    expect(screen).not.toContain('all.md');
  });

  it('brings the guards and nothing else on Enter alone, whatever the project names', async () => {
    const { answer, names, list, start } = world();
    expect((await answer([ENTER])).got).toBeUndefined();
    expect(names()).toEqual([GUARD]);
    expect(list().answered).toBe(true);
    // Answered: nothing is asked again.
    expect(await start()).toBeUndefined();
  });

  it('says that the variables pass where the answer that brings a plugin the project names would let them', async () => {
    const { answer } = world({ plugin: true, variables: true, project: 'Uses scanner.' });
    const { screen } = await answer([ENTER]);
    expect(screen).toContain('Bring scanner@skills-dir');
    expect(screen.replaceAll(/\n\S\s+/g, ' ')).toContain('With a plugin of yours, 1 variable of yours passes');
  });

  it('says that the variables pass with a hook that they had brought, which is no guard', async () => {
    const { answer, repo, env } = world({ plugin: true, variables: true });
    const found = foundFor(repo, env);
    expect(found.add(found.things.find((thing) => thing.kind === 'plugin')!)).toBe(true);
    const { screen } = await answer([ENTER]);
    expect(screen).toContain('Only what I brought');
    expect(screen.replaceAll(/\n\S\s+/g, ' ')).toContain('With it, 1 variable of yours passes');
  });

  it('brings what the project names too, when that is chosen', async () => {
    const { answer, names } = world();
    await answer([DOWN, ENTER]);
    expect(names().sort()).toEqual([GUARD, 'server postgres']);
  });

  /** Opens "Choose one by one" and, once the list is up, types `keys` into it. */
  async function oneByOne(start: (more?: Partial<FirstStart>) => Promise<unknown>, keys: string[], open = [DOWN, DOWN, ENTER]) {
    const screen = terminal();
    const asked = start();
    await screen.type(...open);
    await vi.waitFor(() => expect(screen.screen()).toContain('Mark what comes into this project.'));
    // What was typed before the list is up is thrown away.
    await new Promise((done) => setTimeout(done, 250));
    for (const key of keys) screen.input.write(key);
    return { screen, asked };
  }

  it('marks one by one, and says that an unmarked guard stops protecting', async () => {
    const { names, list, start, printed } = world({ hook: true, variables: true, server: true, instructions: true, project: 'Reads the postgres server.' });
    // The cursor is on the guard: unmark it.
    const { screen, asked } = await oneByOne(start, [' ', ENTER]);
    await asked;
    expect(screen.screen()).toContain('An unmarked guard stops protecting you in this project.');
    expect(screen.screen()).toContain('these variables of yours pass: SHOP_REGION.');
    expect(screen.screen()).toContain('your instructions to rein for every persona');
    expect(printed()).toContain('No longer protects you in this project: hook no-force-push.sh (before each command).');
    expect(names()).toEqual([]);
    expect(list()).toMatchObject({ answered: true });
    expect(list().left.map((one) => `${one.kind} ${one.name}`)).toEqual([GUARD]);
  });

  it('goes back to the screen on Esc in the list, with nothing kept', async () => {
    const { list, start } = world();
    const { screen, asked } = await oneByOne(start, [ESC]);
    await vi.waitFor(() => expect(screen.screen().split('What do you bring into this project?').length).toBeGreaterThan(2));
    await new Promise((done) => setTimeout(done, 250));
    screen.input.write(ENTER);
    await asked;
    expect(list()).toMatchObject({ answered: true, asked: 0 });
  });

  it('copies for the person alone a text that they mark in the list, with no other question', async () => {
    const { names, repo, env, list, start } = world({ skill: true });
    // With no guard and nothing named, the second answer opens the list.
    const { screen, asked } = await oneByOne(start, [' ', ENTER], [DOWN, ENTER]);
    await asked;
    expect(screen.screen()).toContain('skill  notes');
    expect(names()).toEqual(['skill notes']);
    expect(list()).toMatchObject({ answered: true, items: [{ for: 'me' }] });
    expect(existsSync(join(bringDir(repo, env), 'mine', 'skills', 'notes', 'SKILL.md'))).toBe(true);
  });

  it('says that sessions still get what is unmarked in the list and stays in the repository', async () => {
    const { names, repo, env, start, printed } = world({ skill: true });
    expect(draftFor(repo, env, { kind: 'skill', name: 'notes' }, 'everyone').write()).toBeUndefined();
    const { asked } = await oneByOne(start, [' ', ENTER], [DOWN, ENTER]);
    await asked;
    expect(printed()).toContain('sessions still get it from');
    expect(names()).toEqual([]);
    expect(existsSync(join(repo, '.claude', 'skills', 'notes', 'SKILL.md'))).toBe(true);
  });

  it('keeps a copy of theirs that they changed when it is unmarked, and says where', async () => {
    const { names, repo, env, start, printed } = world({ skill: true });
    draftFor(repo, env, { kind: 'skill', name: 'notes' }, 'me').write();
    write(join(bringDir(repo, env), 'mine', 'skills', 'notes', 'more.md'), 'Mine.\n');
    const { asked } = await oneByOne(start, [' ', ENTER], [DOWN, ENTER]);
    await asked;
    expect(printed().replaceAll(/\s+/g, ' ')).toContain('so it is not deleted');
    expect(names()).toEqual([]);
    expect(readdirSync(join(bringDir(repo, env), 'removed', 'skills'))).toHaveLength(1);
  });

  it('takes a copy away that is unmarked in the list', async () => {
    const { names, repo, env, start } = world({ skill: true });
    draftFor(repo, env, { kind: 'skill', name: 'notes' }, 'me').write();
    const { screen, asked } = await oneByOne(start, [' ', ENTER], [DOWN, ENTER]);
    await asked;
    expect(screen.screen()).toContain('Comes in, since you brought it');
    expect(names()).toEqual([]);
    expect(existsSync(join(bringDir(repo, env), 'mine', 'skills', 'notes'))).toBe(false);
  });

  it('keeps for the project that the person chose their whole setup, and answers nothing else', async () => {
    const { answer, list, repo, env, printed } = world();
    expect((await answer([DOWN, DOWN, DOWN, ENTER])).got).toBe('own');
    expect(printed().replaceAll(/\s+/g, ' ')).toContain('To turn it back: rein, Project settings.');
    // Kept for the project, so no start after this one is isolated, and none shows the screen.
    expect(isProjectIsolated(repo, env)).toBe(false);
    expect(list().answered).toBe(false);
  });

  it('does not offer that to a start that is resumed', async () => {
    const { answer } = world();
    expect((await answer([ENTER], { resume: true })).screen).not.toContain('not isolated');
  });

  it('keeps nothing on Esc, and after the third time does not ask again', async () => {
    const { answer, list, start, printed } = world();
    for (const time of [1, 2, 3]) {
      await answer([ESC]);
      expect(list()).toMatchObject({ asked: time, answered: false, items: [] });
    }
    expect(printed()).toContain('rein will not ask again here. To bring something in: rein bring');
    expect(await start()).toBeUndefined();
    expect(list().asked).toBe(3);
  });

  it('cancels the start on Ctrl+C', async () => {
    const { answer } = world();
    await expect(answer(['\u0003'])).rejects.toBeInstanceOf(MenuCancelled);
  });

  it('asks nobody with no terminal, with -p and inside a team', async () => {
    const { start, list } = world();
    await start({ tty: false });
    await start({ passthrough: ['-p', 'say hello'] });
    vi.stubEnv('REIN_TEAM_RUN', 'shop-team-01');
    await start();
    expect(list()).toMatchObject({ asked: 0, answered: false });
  });

  it('asks nothing of a person with nothing to bring, and says once that the connectors stay out', async () => {
    const none = world({});
    await none.start();
    expect(none.printed()).toBe('');
    const connected = world({ connectors: true });
    await connected.start();
    await connected.start();
    expect(connected.printed().split('Sessions here do not have the connectors')).toHaveLength(2);
  });

  it('says how many variables pass with a guard, before Enter takes them', async () => {
    const { answer } = world({ hook: true, variables: true });
    const { screen } = await answer([ENTER]);
    expect(screen).toContain('With it, 1 variable of yours passes; see which in "Choose one by one".');
    expect(screen).not.toContain('north-made-up');
  });

  it("offers only the project's setup where the person has no guard", async () => {
    const { answer, names, list } = world({ server: true, skill: true });
    const { screen } = await answer([ENTER]);
    expect(screen).toContain("Only the project's setup");
    expect(screen).not.toContain('protects you');
    expect(names()).toEqual([]);
    expect(list().answered).toBe(true);
  });

  it('puts a guard that does not work apart, with the reason, and Enter still keeps it', async () => {
    const { answer, names } = world({ hook: true, missing: true });
    const { screen } = await answer([ENTER]);
    expect(screen).toContain('Does not work here');
    // The path that is not there, which the row may break anywhere.
    expect(screen.replaceAll(/[\s│]/g, '')).toContain('thereisno');
    expect(screen.replaceAll(/[\s│]/g, '')).toContain('bin/no-force-push.sh');
    expect(screen).not.toContain('protects you');
    expect(names()).toEqual([GUARD]);
  });

  it('says of a guard whose server stays out, or can be marked, that the server is the reason', async () => {
    const { answer, env } = world({ hook: true });
    const settings = join(env.HOME!, '.claude', 'settings.json');
    write(settings, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'mcp_tool', server: 'policy-check', tool: 'check' }] }] } }));
    expect((await answer([ENTER])).screen).toContain('the server it uses does not start here');
  });

  it('says once that the servers inside a plugin stay out, to a person who has such a plugin', async () => {
    const { answer, env } = world({ hook: true });
    const plugin = join(env.HOME!, '.claude', 'skills', 'scanner');
    write(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'scanner' }));
    write(join(plugin, '.mcp.json'), JSON.stringify({ mcpServers: { scan: { command: 'node' } } }));
    const { screen } = await answer([ENTER]);
    // One line for all plugins, in the question as it was asked: clack draws it once more with the answer.
    expect(screen.slice(0, screen.indexOf('to navigate')).split('servers that come inside plugins')).toHaveLength(2);
  });

  // 80x24 is the most common terminal. clack shows `...` in place of answers when one row is missing.
  it.each(['en', 'pt-BR'] as const)('shows every answer at 80 columns and any height from 23 to 26, in %s', async (lang) => {
    const texts = MENU_TEXTS[lang];
    const has = { hook: true, variables: true, server: true, skill: true, instructions: true, connectors: true, plugin: true, project: 'Reads the postgres server.' };
    const words = texts.bring.screen;
    const answers = [words.onlyGuards(1, 0), words.withCited(1, ['postgres']), words.choose, words.own];
    for (const rows of [23, 24, 25, 26]) {
      const { answer } = world(has);
      tall(rows);
      Object.defineProperty(process.stderr, 'columns', { value: 80, configurable: true });
      const { screen } = await answer([ENTER], { texts });
      // What clack drew as the question: from its mark on.
      const drawn = screen.slice(screen.indexOf('◆'), screen.indexOf('Enter:'));
      for (const one of answers) expect(drawn, `${rows} rows: ${one}`).toContain(one);
      expect(drawn, `${rows} rows`).not.toContain('...');
      vi.restoreAllMocks();
    }
  });

  it('is in Portuguese too', async () => {
    const { answer } = world();
    const { screen } = await answer([ENTER], { texts: MENU_TEXTS['pt-BR'], opencode: () => true });
    for (const part of ['Esta sessão começa só com a configuração do projeto.', 'Entra, porque protege você', 'antes de cada comando', 'O projeto cita, mas está fora', 'servidor', 'Fica fora', 'opencode', 'Só a minha proteção', 'A proteção e o postgres', 'Escolher um por um', 'Para mudar depois: rein bring', 'Esc: decidir na próxima vez']) expect(screen, part).toContain(part);
  });
});
