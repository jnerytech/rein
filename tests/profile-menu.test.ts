import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACK } from '../src/prompts.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { addProfile, type ProfileFlags } from '../src/profile-command.js';
import {
  askNewMemberProfile,
  envFilesWithKeys,
  NO_PROFILE,
  profilesMenu,
  runFlow,
  teamEquivalent,
  teamPickChoice,
  teamPickFlags,
  teamProfileSteps,
  type MenuIo,
  type Screen,
  type TeamPick,
} from '../src/profile-menu.js';
import { walk } from '../src/prompts.js';
import { savedProfile, saveProfile, saveTeamProfileChoice, teamProfileChoice } from '../src/project-answers.js';
import { profileSetup, scripted } from './fakes/profile-io.js';
import { sh } from './fakes/repo.js';

afterEach(() => vi.unstubAllEnvs());

const KEY = 'sk-FAKE-menu-key-0123456789';
const URL = 'https://gw.example.com/v1';
const t = MENU_TEXTS.en;
const noFlags = (extra: Partial<ProfileFlags> = {}): ProfileFlags => ({ models: {}, overwrite: false, ...extra });

type Answer = string | boolean | string[] | typeof BACK;

/** A screen that answers from a list and keeps what it was asked, with the value each question started on. */
function fakeScreen(answers: Answer[], onAsk: (message: string) => void = () => {}): Screen & { asked: string[]; starts: Array<unknown>; said: string[]; left: () => number } {
  const asked: string[] = [];
  const starts: unknown[] = [];
  const said: string[] = [];
  const next = (message: string, start?: unknown): never => {
    onAsk(message);
    asked.push(message);
    starts.push(start);
    if (!answers.length) throw new Error(`no answer left for: ${message}`);
    return answers.shift() as never;
  };
  return {
    asked,
    starts,
    said,
    left: () => answers.length,
    select: async (message, _options, initial) => next(message, initial),
    text: async (message, options) => {
      const answer = next(message, options?.initial);
      const problem = typeof answer === 'string' && answer !== BACK ? options?.validate?.(answer) : undefined;
      if (problem) throw new Error(`refused: ${problem}`);
      return answer;
    },
    confirm: async (message, initial) => next(message, initial),
    password: async (message, options) => {
      const answer = next(message);
      const problem = typeof answer === 'string' && answer !== BACK ? options?.validate?.(answer) : undefined;
      if (problem) throw new Error(`the key was refused: ${problem}`);
      return answer;
    },
    multiselect: async (message, _options, initial) => next(message, initial),
    say: (line) => said.push(line),
  };
}

const menuOf = (w: ReturnType<typeof profileSetup>, screen: Screen): MenuIo => ({ cwd: w.root, env: w.env, texts: t, screen });

describe('runFlow', () => {
  it('goes back to the screen that opened it on Esc at the first question, and writes nothing', async () => {
    const wrote = vi.fn();
    const screen = fakeScreen([BACK]);
    const result = await runFlow(screen, async (p) => {
      await p.text('first');
      wrote();
    });
    expect(result).toBe('back');
    expect(wrote).not.toHaveBeenCalled();
  });

  it('asks the question before again on Esc, starting on what was answered, and keeps the earlier answers', async () => {
    const screen = fakeScreen(['one', BACK, 'uno', 'two']);
    const got: string[] = [];
    await runFlow(screen, async (p) => {
      got.length = 0;
      got.push(await p.text('first'), await p.text('second'));
    });
    expect(got).toEqual(['uno', 'two']);
    expect(screen.asked).toEqual(['first', 'second', 'first', 'second']);
    expect(screen.starts[2]).toBe('one');
  });

  it('answers no to a question asked after the write when escape is no', async () => {
    const screen = fakeScreen(['one', BACK]);
    const got: Array<string | boolean> = [];
    await runFlow(
      screen,
      async (p) => {
        got.push(await p.text('first'), await p.confirm('after', true));
      },
      'no',
    );
    expect(got).toEqual(['one', false]);
  });
});

describe('the profile list', () => {
  it('lists a profile with its address and place, a new profile and the import, and Esc leaves', async () => {
    const w = profileSetup();
    w.put(w.userFile, `REIN_ACME_GATEWAY_URL='${URL}'\nREIN_ACME_GATEWAY_KEY='${KEY}'\n`);
    const options: unknown[] = [];
    const screen = fakeScreen([BACK]);
    const select = screen.select;
    screen.select = (async (message: string, o: unknown, initial: unknown) => {
      options.push(o);
      return select(message, o as never, initial as never);
    }) as Screen['select'];
    await profilesMenu(menuOf(w, screen));
    const labels = (options[0] as Array<{ label: string }>).map((o) => o.label);
    expect(labels[0]).toContain('acme');
    expect(labels[0]).toContain('gw.example.com');
    expect(labels.slice(1)).toEqual([t.profileMenu.newProfile, t.profileMenu.importFrom]);
    expect(screen.asked[0]).toBe(t.profileMenu.title);
  });

  it('says why a file gives no profile, with the file and the line and no value', async () => {
    const w = profileSetup();
    w.put(w.userFile, `REIN_ACME_GATEWAY_KEY="${KEY}\n`);
    const screen = fakeScreen([BACK]);
    await profilesMenu(menuOf(w, screen));
    expect(screen.said.join('\n')).toContain(`${w.userFile}, line 1`);
    expect(screen.said.join('\n')).not.toContain(KEY);
  });
});

describe('Use in this project', () => {
  it('offers to stop using a profile while one is saved, also one that is gone', async () => {
    const w = profileSetup();
    saveProfile(w.root, 'gone', w.env);
    const labels: string[][] = [];
    const screen = fakeScreen(['\u0000none', BACK]);
    const select = screen.select;
    screen.select = (async (message: string, o: Array<{ label: string }>, initial: unknown) => {
      labels.push(o.map((x) => x.label));
      return select(message, o as never, initial as never);
    }) as Screen['select'];
    await profilesMenu(menuOf(w, screen));
    expect(labels.map((list) => list.includes(t.profileMenu.useNone('gone')))).toEqual([true, false]);
    expect(savedProfile(w.root, w.env)).toBeUndefined();
    expect(screen.said).toContain(t.profileCmd.usingNone('claude.ai'));
  });

  it('saves the profile for this folder, says so, and goes back to the list with the profile marked', async () => {
    const w = profileSetup();
    w.put(w.userFile, `REIN_ACME_GATEWAY_URL='${URL}'\nREIN_ACME_GATEWAY_KEY='${KEY}'\n`);
    const labels: string[][] = [];
    const screen = fakeScreen(['acme', 'use', BACK]);
    const select = screen.select;
    screen.select = (async (message: string, o: Array<{ label: string }>, initial: unknown) => {
      if (message === t.profileMenu.title) labels.push(o.map((x) => x.label));
      return select(message, o as never, initial as never);
    }) as Screen['select'];
    await profilesMenu(menuOf(w, screen));
    expect(savedProfile(w.root, w.env)).toBe('acme');
    // The action menu is asked once; the next question is the list, where the profile says it is in use.
    expect(screen.asked).toEqual([t.profileMenu.title, t.profileMenu.what('acme'), t.profileMenu.title]);
    expect(screen.said.join('\n')).toContain(t.profileCmd.using('acme'));
    expect(labels[0]![0]).not.toContain(t.profileMenu.inUse);
    expect(labels[1]![0]).toContain(t.profileMenu.inUse);
  });
});

describe('New profile', () => {
  const answers = ['acme', URL, 'anthropic', 'gw-opus', '', '', '', 'opus', 'on', 'helper', 'user', KEY, true, false];

  it('writes the same file as the command for the same answers, and shows the command without the key', async () => {
    const menu = profileSetup();
    const NEW = '\u0000new';
    const screen = fakeScreen([NEW, ...answers, BACK]);
    await profilesMenu(menuOf(menu, screen));
    const command = profileSetup();
    await addProfile(command.io({ terminal: true, prompter: scripted([...answers.slice(2)]) }), 'acme', noFlags({ url: URL }));
    expect(readFileSync(menu.userFile, 'utf8')).toBe(readFileSync(command.userFile, 'utf8'));
    const text = [...screen.said, ...menu.lines].join('\n');
    expect(text).toContain('rein profile add');
    expect(text).not.toContain(KEY);
  });

  it('goes back one question on Esc and writes only at the end', async () => {
    const w = profileSetup();
    const NEW = '\u0000new';
    const screen = fakeScreen([NEW, 'acme', BACK, 'acme2', URL, '', '', '', '', 'none', 'helper', 'user', KEY, false, BACK]);
    await profilesMenu(menuOf(w, screen));
    expect(existsSync(w.userFile)).toBe(false);
    expect(screen.asked.filter((m) => m === t.profileCmd.qName)).toHaveLength(2);
    expect(screen.starts[screen.asked.lastIndexOf(t.profileCmd.qName)]).toBe('acme');
  });

  it('refuses an address outside the machine without https, shows why and writes nothing', async () => {
    const w = profileSetup();
    const NEW = '\u0000new';
    const screen = fakeScreen([NEW, 'acme', 'http://example.com', BACK]);
    await expect(profilesMenu(menuOf(w, screen))).rejects.toThrow(/refused/);
    expect(existsSync(w.userFile)).toBe(false);
  });
});

describe('Import from a .env', () => {
  const IMPORT = '\u0000import';
  const source = `REIN_A_GATEWAY_URL='${URL}'\nREIN_A_GATEWAY_KEY='${KEY}'\n`;

  it('offers the repository files that have REIN_ keys', () => {
    const w = profileSetup();
    w.put(join(w.root, '.env'), source);
    w.put(join(w.root, '.env.example'), 'FOO=1\n');
    expect(envFilesWithKeys(w.root)).toEqual(['.env']);
  });

  it('copies the chosen profiles after the questions and shows the command without the key', async () => {
    const w = profileSetup();
    w.put(join(w.root, '.env'), source);
    const screen = fakeScreen([IMPORT, '.env', ['a'], true, false, BACK]);
    await profilesMenu(menuOf(w, screen));
    expect(readFileSync(w.userFile, 'utf8')).toContain(KEY);
    expect([...screen.said, ...w.lines].join('\n')).not.toContain(KEY);
    expect(screen.said.join('\n')).toContain('rein profile import');
  });

  it('asks once to clean the file, after the last profile was copied', async () => {
    const w = profileSetup();
    const file = join(w.root, '.env');
    w.put(file, `REIN_GATEWAY_URL='https://first.example.com'\nREIN_GATEWAY_KEY='sk-FAKE-first'\n${source}`);
    // Both profiles, the name of the unnamed one, a yes for each copy, and one yes for the file.
    const screen = fakeScreen([IMPORT, '.env', ['env', 'a'], 'first', true, true, true, BACK]);
    await profilesMenu(menuOf(w, screen));
    expect(screen.asked.filter((question) => question.includes(file))).toEqual([t.profileCmd.qDeleteSource(file, [], [])]);
    expect(readFileSync(w.userFile, 'utf8')).toContain('sk-FAKE-first');
    expect(readFileSync(w.userFile, 'utf8')).toContain(KEY);
    expect(existsSync(file)).toBe(false);
  });

  it('says why a file is refused (git tracks it) and copies nothing', async () => {
    const w = profileSetup();
    w.put(join(w.root, '.env'), source);
    sh(w.root, 'add', '-f', '.env');
    const screen = fakeScreen([IMPORT, '.env', BACK, BACK, BACK]);
    await profilesMenu(menuOf(w, screen));
    expect(existsSync(w.userFile)).toBe(false);
    expect(screen.said.join('\n')).toMatch(/git/);
    expect(screen.said.join('\n')).not.toMatch(/terminal/);
  });

  it('copies nothing when the first question is answered with Esc', async () => {
    const w = profileSetup();
    w.put(join(w.root, '.env'), source);
    const screen = fakeScreen([IMPORT, '.env', ['a'], BACK, BACK, BACK, BACK]);
    await profilesMenu(menuOf(w, screen));
    expect(existsSync(w.userFile)).toBe(false);
  });
});

describe('the profile steps of a team', () => {
  const setup = () => {
    const w = profileSetup();
    w.put(w.userFile, `REIN_A_GATEWAY_URL='${URL}'\nREIN_A_GATEWAY_KEY='${KEY}'\nREIN_B_GATEWAY_URL='https://other.example.com'\nREIN_B_GATEWAY_KEY='${KEY}'\n`);
    return w;
  };
  const members = [{ name: 'lead', persona: 'lead' }, { name: 'dev-01', persona: 'dev' }];

  it('asks the team profile, then one line for each member starting on the same as the team, and keeps names only', async () => {
    const w = setup();
    const pick: TeamPick = { byMember: {} };
    const SAME = '\u0000same';
    const screen = fakeScreen(['a', SAME, 'b']);
    const result = await walk(teamProfileSteps(menuOf(w, screen), pick, () => members, () => 'crew'));
    expect(result).toBe('done');
    expect(pick).toEqual({ team: 'a', byMember: { 'dev-01': 'b' } });
    expect(teamPickFlags(pick)).toEqual({ name: 'a', members: { 'dev-01': 'b' } });
    expect(teamEquivalent(pick, 'crew')).toBe('rein team start crew --profile a --profiles dev-01=b');
    expect(screen.starts.slice(1)).toEqual([SAME, SAME]);
    expect(screen.said.join('\n')).not.toContain(KEY);
  });

  it('keeps no profile when asked for none, and goes back on Esc', async () => {
    const w = setup();
    const pick: TeamPick = { byMember: {} };
    expect(await walk(teamProfileSteps(menuOf(w, fakeScreen([NO_PROFILE])), pick, () => members, () => 'crew'))).toBe('done');
    expect(teamPickFlags(pick)).toEqual({ noEnv: true });
    expect(teamPickChoice(pick)).toEqual({ byMember: {} });
    const again: TeamPick = { byMember: {} };
    expect(await walk(teamProfileSteps(menuOf(w, fakeScreen([BACK])), again, () => members, () => 'crew'))).toBe('back');
    expect(again).toEqual({ byMember: {} });
  });

  it('skips both steps when there is no profile', async () => {
    const w = profileSetup();
    const screen = fakeScreen([]);
    expect(await walk(teamProfileSteps(menuOf(w, screen), { byMember: {} }, () => members, () => 'crew'))).toBe('done');
    expect(screen.asked).toEqual([]);
  });

  it('saves the choice in the private project record only, and reads it back', () => {
    const w = setup();
    saveTeamProfileChoice(w.root, 'crew', { default: 'a', byMember: { 'dev-01': 'b' } }, w.env);
    expect(teamProfileChoice(w.root, 'crew', w.env)).toEqual({ default: 'a', byMember: { 'dev-01': 'b' } });
    saveTeamProfileChoice(w.root, 'crew', { byMember: {} }, w.env);
    expect(teamProfileChoice(w.root, 'crew', w.env)).toEqual({ byMember: {} });
  });

  it('asks the profile of a new member starting on the team, and nothing with a single profile', async () => {
    const w = setup();
    const screen = fakeScreen(['b']);
    expect(await askNewMemberProfile(menuOf(w, screen), 'a', 'dev')).toBe('b');
    expect(screen.starts[0]).toBe('a');
    expect(screen.said.join('\n')).toContain('rein team add dev --profile');
    expect(await askNewMemberProfile(menuOf(w, fakeScreen(['a'])), 'a', 'dev')).toBeUndefined();
    expect(await askNewMemberProfile(menuOf(w, fakeScreen([BACK])), 'a', 'dev')).toBe(BACK);
    const one = profileSetup();
    one.put(one.userFile, `REIN_A_GATEWAY_URL='${URL}'\n`);
    expect(await askNewMemberProfile(menuOf(one, fakeScreen([])), 'a', 'dev')).toBeUndefined();
  });
});

describe('texts', () => {
  it('has the same words in both languages', () => {
    expect(Object.keys(MENU_TEXTS['pt-BR'].profileMenu)).toEqual(Object.keys(t.profileMenu));
  });
});

/** Every file under `dir`, with its text. */
function filesUnder(dir: string): Array<[string, string]> {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry): Array<[string, string]> => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return statSync(path).isFile() ? [[path, readFileSync(path, 'utf8')]] : [];
  });
}

describe('Esc and the key, the writes and the test (ADR 0018, item 11)', () => {
  const NEW = '\u0000new';
  const KEY2 = 'sk-FAKE-second-key-9876543210';
  const upToKey = ['acme', URL, 'anthropic', '', '', '', '', 'none', 'helper', 'user'];

  it('forgets a key when Esc goes back before it, asks for it again, and leaves it nowhere but the user file', async () => {
    const w = profileSetup();
    // The key, then Esc at Save? (back to the key field), a second key, Save yes, no test.
    const screen = fakeScreen([NEW, ...upToKey, KEY, BACK, KEY2, true, false, BACK]);
    await profilesMenu(menuOf(w, screen));
    expect(screen.asked.filter((m) => m === t.profileCmd.qKey)).toHaveLength(2);
    // A password question never starts on an earlier answer.
    const keyAt = screen.asked.indexOf(t.profileCmd.qKey);
    expect(screen.starts[keyAt]).toBeUndefined();
    expect(screen.starts[screen.asked.lastIndexOf(t.profileCmd.qKey)]).toBeUndefined();
    const written = readFileSync(w.userFile, 'utf8');
    expect(written).toContain(KEY2);
    expect(written).not.toContain(KEY);
    // The key is in no other file of the setup (project record, state, exclude) and in nothing said.
    const others = filesUnder(w.base).filter(([path]) => path !== w.userFile);
    for (const [path, text] of others) expect(text, path).not.toContain(KEY2);
    for (const [path, text] of others) expect(text, path).not.toContain(KEY);
    expect([...screen.said, ...w.lines].join('\n')).not.toMatch(/sk-FAKE/);
  });

  it('writes nothing, in the profile file, the project record or the exclude file, until Save? is answered yes', async () => {
    const w = profileSetup();
    const seen: boolean[] = [];
    const nothing = (): boolean => !existsSync(w.userFile) && !existsSync(join(w.root, '.env.local')) && !(existsSync(join(w.root, '.git', 'info', 'exclude')) && readFileSync(join(w.root, '.git', 'info', 'exclude'), 'utf8').includes('.env.local')) && !filesUnder(join(w.base, 'state')).length;
    const screen = fakeScreen(
      [NEW, 'acme', BACK, 'acme', URL, '', '', '', '', 'none', 'helper', 'project', KEY, BACK, KEY, BACK, BACK, 'user', KEY, false, BACK],
      (message) => {
        if (message !== t.profileMenu.title) seen.push(nothing());
      },
    );
    // `state` may not exist yet: filesUnder would throw, so make it.
    mkdirSync(join(w.base, 'state'), { recursive: true });
    await profilesMenu(menuOf(w, screen));
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.every(Boolean)).toBe(true);
    expect(existsSync(w.userFile)).toBe(false);
    expect(existsSync(join(w.root, '.env.local'))).toBe(false);
  });

  it('answers no to "Test the models now?" on Esc, and writes and accepts nothing again', async () => {
    const w = profileSetup();
    const send = vi.fn();
    const screen = fakeScreen([NEW, ...upToKey, KEY, true, BACK, BACK]);
    await profilesMenu({ ...menuOf(w, screen), send: send as never });
    const bytes = readFileSync(w.userFile, 'utf8');
    expect(bytes).toContain(KEY);
    expect(send).not.toHaveBeenCalled();
    expect(screen.asked.filter((m) => m === t.profileCmd.qSave)).toHaveLength(1);
    expect(screen.asked.filter((m) => m === t.profileCmd.qKey)).toHaveLength(1);
    expect(screen.asked.at(-2)).toBe(t.profileCmd.qTest);
    // No error shown after a save that worked, and the profile is not asked to exist twice.
    expect(screen.said.join('\n')).not.toMatch(/exists/);
    expect(readFileSync(w.userFile, 'utf8')).toBe(bytes);
  });
});
