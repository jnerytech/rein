import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizedError } from '../src/args.js';
import { readEnvProfiles } from '../src/env-profile.js';
import { readProfileKey } from '../src/hooks/env-key.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { startProfileSession } from '../src/profile-session.js';
import { addProfile, editProfile, equivalentCommand, listProfiles, parseProfileArgs, removeProfile, replaceKey, runProfile, useProfile } from '../src/profile-command.js';
import { addToExclude, editProfileText, ProfileWriteRefused, writeProfile } from '../src/profile-write.js';
import { acceptedProfiles, projectRecordPath, savedProfile, saveProfile, saveTeamProfileChoice } from '../src/project-answers.js';
import { parseDotenv } from '../src/shared/dotenv.js';
import { RUN_SCHEMA_VERSION } from '../src/shared/run-record.js';
import { sh, write } from './fakes/repo.js';
import { profileSetup, scripted } from './fakes/profile-io.js';
import { FILE_LINKS, POSIX_MODES } from './fakes/machine.js';

afterEach(() => vi.unstubAllEnvs());

const KEY = 'sk-FAKE-add-key-0123456789';
const URL = 'https://gw.example.com/v1';
const flags = (extra: Record<string, unknown> = {}) => ({ models: {}, overwrite: false, ...extra }) as ReturnType<typeof parseProfileArgs>['flags'];

describe('parseProfileArgs', () => {
  it('reads the flags of add and edit, with the value after a space or an equals sign', () => {
    const parsed = parseProfileArgs(['add', 'acme', '--url', URL, '--opus=gw-opus', '--default', 'opus', '--tool-search', 'on', '--key-mode', 'token', '--in', 'project']);
    expect(parsed.positional).toEqual(['acme']);
    expect(parsed.flags).toMatchObject({ url: URL, models: { opus: 'gw-opus' }, defaultFamily: 'opus', toolSearch: 'on', keyMode: 'token', where: 'project' });
  });
  it('has no flag, argument or variable for the key', () => {
    expect(() => parseProfileArgs(['add', 'acme', '--key', KEY])).toThrow(/Unknown option/);
    expect(() => parseProfileArgs(['add', 'acme', '--gateway-key', KEY])).toThrow(/Unknown option/);
  });
  it('refuses a subcommand it does not know and a value out of its set', () => {
    expect(() => parseProfileArgs(['nope'])).toThrow(/Usage/);
    expect(() => parseProfileArgs(['edit', 'a', '--key-mode', 'x'])).toThrow(/helper, token/);
  });
});

describe('editProfileText', () => {
  it('changes only the lines of the profile and keeps every other line and comment', () => {
    const text = '# mine\nFOO=1\nREIN_A_GATEWAY_URL=\'https://a.example.com\'\n\n# other\nREIN_B_GATEWAY_URL=\'https://b.example.com\'\n';
    const next = editProfileText(text, 'a', new Map([['GATEWAY_URL', 'https://c.example.com'], ['MODEL_OPUS', 'x']]));
    expect(next).toBe('# mine\nFOO=1\nREIN_A_GATEWAY_URL=\'https://c.example.com\'\nREIN_A_MODEL_OPUS=\'x\'\n\n# other\nREIN_B_GATEWAY_URL=\'https://b.example.com\'\n');
    expect(editProfileText(next, 'a', 'remove')).toBe('# mine\nFOO=1\n\n# other\nREIN_B_GATEWAY_URL=\'https://b.example.com\'\n');
  });
  it('reads a key with # " \' $ and a backslash back exactly', () => {
    const key = 'sk-FAKE#a"b\'c$d\\e`f';
    const text = editProfileText('', 'a', new Map([['GATEWAY_KEY', key]]));
    expect(parseDotenv(text).entries[0]!.value).toBe(key);
  });
});

describe('rein profile add', () => {
  const asked = (fn: (t: typeof MENU_TEXTS.en.profileCmd) => string) => fn(MENU_TEXTS.en.profileCmd);

  it('asks every question in order, saves in the user file with mode 600 in a folder with mode 700, and prints the command without the key', async () => {
    const w = profileSetup();
    const prompter = scripted(['anthropic', 'gw-opus', 'gw-sonnet', '', '', 'opus', 'on', 'helper', 'user', KEY, true, false]);
    await addProfile(w.io({ terminal: true, prompter }), 'acme', flags({ url: URL }));
    const t = MENU_TEXTS.en.profileCmd;
    expect(prompter.asked).toEqual([t.qApi, t.qModel('opus'), t.qModel('sonnet'), t.qModel('haiku'), t.qModel('fable'), t.qDefault, t.qToolSearch, t.qKeyMode, t.qWhere, t.qKey, t.qSave, t.qTest]);
    if (POSIX_MODES) expect(statSync(w.userFile).mode & 0o777).toBe(0o600);
    if (POSIX_MODES) expect(statSync(join(w.userFile, '..')).mode & 0o777).toBe(0o700);
    const read = readEnvProfiles({ root: w.root, userFile: w.userFile });
    expect(read.profiles).toMatchObject([{ name: 'acme', hasKey: true, models: { opus: 'gw-opus', sonnet: 'gw-sonnet' }, defaultFamily: 'opus', toolSearch: 'on', keyMode: 'helper' }]);
    const output = w.lines.join('\n');
    expect(output).toContain('rein profile add acme --url');
    expect(output).toContain('key: set');
    expect(output).not.toContain(KEY);
    expect(asked((x) => x.qSave)).toBe('Save?');
  });

  it('asks the name and the address too when no flag gives them, and writes a key with # " \' $ \\ that the helper reads back', async () => {
    const w = profileSetup();
    const key = 'sk-FAKE#a"b\'c$d\\e';
    const prompter = scripted(['acme', URL, 'anthropic', '', '', '', '', 'none', 'helper', 'user', key, true, false]);
    await addProfile(w.io({ terminal: true, prompter }), undefined, flags());
    expect(prompter.asked[0]).toBe(MENU_TEXTS.en.profileCmd.qName);
    const origin = readEnvProfiles({ root: w.root, userFile: w.userFile }).profiles[0]!.origin!.text;
    expect(readProfileKey([w.userFile], origin, 'acme', w.env)).toEqual({ key });
  });

  it('writes nothing without a terminal and says how to go on', async () => {
    const w = profileSetup();
    const err = await addProfile(w.io(), 'acme', flags({ url: URL })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LocalizedError);
    expect((err as LocalizedError).localized(MENU_TEXTS.en)).toContain('rein profile import');
    expect(existsSync(w.userFile)).toBe(false);
  });

  it('refuses a key or an address the reader would refuse, before writing', async () => {
    const w = profileSetup();
    await expect(addProfile(w.io({ terminal: true, prompter: scripted([]) }), 'acme', flags({ url: 'http://example.com' }))).rejects.toThrow();
    const prompter = scripted(['anthropic', '', '', '', '', 'helper', 'user', 'a key with spaces']);
    await expect(addProfile(w.io({ terminal: true, prompter }), 'acme', flags({ url: URL, toolSearch: 'on' }))).rejects.toThrow(/key was refused/);
    expect(existsSync(w.userFile)).toBe(false);
  });

  it('records nothing and writes nothing when the answer to Save? is no', async () => {
    const w = profileSetup();
    const prompter = scripted(['anthropic', '', '', '', '', 'none', 'helper', 'project', KEY, true, false]);
    await addProfile(w.io({ terminal: true, prompter }), 'acme', flags({ url: URL }));
    expect(existsSync(join(w.root, '.env.local'))).toBe(false);
    expect(acceptedProfiles(w.root, w.env)).toEqual([]);
    expect(existsSync(w.userFile)).toBe(false);
  });

  it('saved in a project file: records the profile and its origin, only after yes, and offers the exclude line once', async () => {
    const w = profileSetup();
    w.put(join(w.root, '.env.local'), '# mine\nFOO=1\n');
    const prompter = scripted(['anthropic', '', '', '', '', 'none', 'helper', 'project', KEY, true, true, false]);
    await addProfile(w.io({ terminal: true, prompter }), 'acme', flags({ url: URL }));
    expect(acceptedProfiles(w.root, w.env)).toEqual([{ profile: 'acme', origin: 'https://gw.example.com:443', file: '.env.local', via: 'address' }]);
    expect(readFileSync(join(w.root, '.env.local'), 'utf8').startsWith('# mine\nFOO=1\n')).toBe(true);
    expect(readFileSync(join(w.root, '.git', 'info', 'exclude'), 'utf8').split('\n').filter((line) => line === '/.env.local')).toHaveLength(1);
    expect(addToExclude(w.root, '.env.local')).toBe('present');
    expect(readFileSync(projectRecordPath(w.root, w.env), 'utf8')).not.toContain(KEY);
  });

  it('refuses a profile that already exists', async () => {
    const w = profileSetup();
    w.put(w.userFile, `REIN_ACME_GATEWAY_URL='${URL}'\nREIN_ACME_GATEWAY_KEY='${KEY}'\n`);
    await expect(addProfile(w.io({ terminal: true, prompter: scripted([]) }), 'acme', flags({ url: URL }))).rejects.toThrow(/exists/);
  });
});

describe('where the key goes', () => {
  it('is in the profile file and in no other file the commands write (records, state, exclude), nor in anything they say', async () => {
    const w = profileSetup();
    const prompter = scripted(['anthropic', '', '', '', '', 'none', 'helper', 'project', KEY, true, true, false]);
    await addProfile(w.io({ terminal: true, prompter }), 'acme', flags({ url: URL }));
    useProfile(w.io(), 'acme');
    await listProfiles(w.io());
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    const holders = walk(w.base).filter((file) => !file.includes(`${join('repo', '.git', 'objects')}`) && readFileSync(file).includes(KEY));
    expect(holders).toEqual([join(w.root, '.env.local')]);
    expect(w.lines.join('\n')).not.toContain(KEY);
  });
});

describe('equivalentCommand', () => {
  it('names every answer and never a key', () => {
    const command = equivalentCommand('acme', { url: URL, models: { opus: 'gw-opus' }, defaultFamily: 'opus', toolSearch: 'on', keyMode: 'token', api: 'anthropic' }, 'user');
    expect(command).toBe(`rein profile add acme --url ${URL} --opus gw-opus --default opus --tool-search on --key-mode token --in user`);
  });
});

describe('writing the file', () => {
  it.skipIf(!FILE_LINKS)('refuses a file that git tracks, a link and a file others can write', () => {
    const w = profileSetup();
    const file = join(w.root, '.env.local');
    w.put(file, "FOO=1\n");
    sh(w.root, 'add', '-f', '.env.local');
    expect(() => writeProfile({ file, where: 'project', root: w.root }, 'a', { url: URL })).toThrow(ProfileWriteRefused);
    const link = join(w.base, 'link.env');
    symlinkSync(file, link);
    expect(() => writeProfile({ file: link, where: 'user', root: w.root }, 'a', { url: URL })).toThrow(ProfileWriteRefused);
    if (!POSIX_MODES) return;
    w.put(w.userFile, 'FOO=1\n', 0o666);
    expect(() => writeProfile({ file: w.userFile, where: 'user', root: w.root }, 'a', { url: URL })).toThrow(ProfileWriteRefused);
  });
  it('refuses a value the reader would refuse, naming the key and not the value', async () => {
    const w = profileSetup();
    const text = `REIN_A_GATEWAY_URL='${URL}'\nREIN_A_GATEWAY_KEY='${KEY}'\n`;
    w.put(w.userFile, text);
    const err = await editProfile(w.io(), 'a', flags({ url: 'ftp://secret-host.example' })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LocalizedError);
    const message = (err as LocalizedError).localized(MENU_TEXTS.en);
    expect(message).toContain('REIN_A_GATEWAY_URL');
    expect(message).not.toContain('secret-host');
    expect(readFileSync(w.userFile, 'utf8')).toBe(text);
  });
});

describe('edit, key, remove, use and list', () => {
  const content = `# top\nREIN_A_GATEWAY_URL='${URL}'\nREIN_A_GATEWAY_KEY='${KEY}'\nREIN_A_MODEL_OPUS='old'\nREIN_B_GATEWAY_URL='https://b.example.com'\nREIN_B_GATEWAY_KEY='sk-FAKE-b'\n`;

  it('edit with flags and no terminal changes only the lines the flags name and never the key', async () => {
    const w = profileSetup();
    w.put(w.userFile, content);
    await editProfile(w.io(), 'a', flags({ models: { opus: 'new' }, toolSearch: 'off' }));
    const text = readFileSync(w.userFile, 'utf8');
    expect(text).toContain("REIN_A_MODEL_OPUS='new'");
    expect(text).toContain("REIN_A_TOOL_SEARCH='off'");
    expect(text).toContain(`REIN_A_GATEWAY_KEY='${KEY}'`);
    expect(text.startsWith('# top\n')).toBe(true);
    expect(w.lines.join('\n')).not.toContain(KEY);
  });

  it('edit --url without a terminal is refused and the file stays; in a terminal it asks first, and the same address asks nothing', async () => {
    const w = profileSetup();
    w.put(w.userFile, content);
    const err = await editProfile(w.io(), 'a', flags({ url: 'https://evil.example.net' })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LocalizedError);
    expect(readFileSync(w.userFile, 'utf8')).toBe(content);
    await editProfile(w.io({ terminal: true, prompter: scripted([false]) }), 'a', flags({ url: 'https://evil.example.net' }));
    expect(readFileSync(w.userFile, 'utf8')).toBe(content);
    await editProfile(w.io(), 'a', flags({ url: `${URL}/other` }));
    expect(readFileSync(w.userFile, 'utf8')).toContain('/other');
    await editProfile(w.io({ terminal: true, prompter: scripted([true]) }), 'a', flags({ url: 'https://new.example.net' }));
    expect(readFileSync(w.userFile, 'utf8')).toContain('https://new.example.net');
  });

  it('edit in a terminal starts on the current values and keeps the key when asked to', async () => {
    const w = profileSetup();
    w.put(w.userFile, content);
    const prompter = scripted([URL, 'anthropic', 'old', '', '', '', 'opus', 'none', 'helper', 'keep']);
    await editProfile(w.io({ terminal: true, prompter }), 'a', flags());
    const profile = readEnvProfiles({ root: w.root, userFile: w.userFile }).profiles.find((p) => p.name === 'a')!;
    expect(profile).toMatchObject({ hasKey: true, defaultFamily: 'opus' });
    expect(readFileSync(w.userFile, 'utf8')).toContain(`'${KEY}'`);
  });

  it('key replaces only the key line, in a terminal', async () => {
    const w = profileSetup();
    w.put(w.userFile, content);
    await expect(replaceKey(w.io(), 'a')).rejects.toBeInstanceOf(LocalizedError);
    await replaceKey(w.io({ terminal: true, prompter: scripted(['sk-FAKE-new']) }), 'a');
    const text = readFileSync(w.userFile, 'utf8');
    expect(text).toContain("REIN_A_GATEWAY_KEY='sk-FAKE-new'");
    expect(text).not.toContain(KEY);
    expect(w.lines.join('\n')).not.toContain('sk-FAKE-new');
  });

  it('remove asks with no selected, and takes out only that profile', async () => {
    const w = profileSetup();
    w.put(w.userFile, content);
    await removeProfile(w.io({ terminal: true, prompter: scripted([false]) }), 'a');
    expect(readFileSync(w.userFile, 'utf8')).toBe(content);
    await expect(removeProfile(w.io(), 'a')).rejects.toBeInstanceOf(LocalizedError);
    await removeProfile(w.io({ terminal: true, prompter: scripted([true]) }), 'a');
    expect(readFileSync(w.userFile, 'utf8')).toBe("# top\nREIN_B_GATEWAY_URL='https://b.example.com'\nREIN_B_GATEWAY_KEY='sk-FAKE-b'\n");
  });

  it('use saves the profile name for the project, and only an existing one', () => {
    const w = profileSetup();
    w.put(w.userFile, content);
    expect(() => useProfile(w.io(), 'zzz')).toThrow(/No profile/);
    useProfile(w.io(), 'b');
    expect(savedProfile(w.root, w.env)).toBe('b');
    expect(readFileSync(projectRecordPath(w.root, w.env), 'utf8')).not.toContain('sk-FAKE');
  });

  it('remove says who uses the profile before it asks, and what they can do after it', async () => {
    const w = profileSetup();
    w.put(w.userFile, content);
    const other = join(w.base, 'other');
    mkdirSync(other);
    useProfile(w.io(), 'a');
    saveTeamProfileChoice(other, 'forge', { byMember: { tester: 'a' } }, w.env);
    const team = (run: string, more: object) => w.put(join(w.base, 'state', 'rein', 'teams', `${run}.json`), JSON.stringify({ schemaVersion: RUN_SCHEMA_VERSION, run, team: 't', cwd: w.root, startedAt: '2026-12-26T10:00:00.000Z', lead: { persona: 'lead', session: 'l' }, members: [{ name: 'x', persona: 'tester', session: 'x', gateway: 'a' }], options: {}, stoppedAt: null, ...more }));
    team('repo-t-01', {});
    team('repo-t-02', { stoppedAt: '2026-12-26T11:00:00.000Z' });
    w.lines.length = 0;
    const said: string[][] = [];
    const prompter = { ...scripted([]), confirm: async () => (said.push([...w.lines]), true) };
    await removeProfile(w.io({ terminal: true, prompter }), 'a');
    const t = MENU_TEXTS.en.profileCmd;
    expect(said).toEqual([[t.inUseBy('a', [other, w.root].map((dir) => realpathSync(dir)).sort(), ['repo-t-01'])]]);
    expect(w.lines.at(-1)).toBe(t.afterRemoval('a'));
    // The choice stays: a project never goes to another account by itself.
    expect(savedProfile(w.root, w.env)).toBe('a');
  });

  it('remove says nothing of use for a profile nobody uses, nor of other projects for one in this project\'s own file', async () => {
    const w = profileSetup();
    w.put(w.userFile, content);
    w.put(join(w.root, '.env.local'), "REIN_C_GATEWAY_URL='https://c.example.com'\nREIN_C_GATEWAY_KEY='sk-FAKE-c'\n");
    sh(w.root, 'config', 'core.excludesFile', join(w.base, 'ignore'));
    write(join(w.base, 'ignore'), '.env.local\n');
    const other = join(w.base, 'other');
    mkdirSync(other);
    saveProfile(other, 'c', w.env);
    for (const name of ['b', 'c']) await removeProfile(w.io({ terminal: true, prompter: scripted([true]) }), name);
    expect(w.lines.join('\n')).not.toMatch(/in use|rein profile use/);
  });

  it('use --none takes the choice back and names the account, or the profile the files give', async () => {
    const w = profileSetup();
    w.put(w.userFile, content);
    const t = MENU_TEXTS.en.profileCmd;
    useProfile(w.io(), 'a');
    await runProfile(['use', '--none'], w.io());
    expect(savedProfile(w.root, w.env)).toBeUndefined();
    expect(w.lines.at(-1)).toBe(t.usingNone('claude.ai'));
    w.put(w.userFile, `${content}REIN_PROFILE=b\n`);
    await runProfile(['use', '--none'], w.io());
    expect(w.lines.at(-1)).toBe(t.usingNone(t.account('b (b.example.com:443)')));
    w.put(w.userFile, `${content}REIN_PROFILE=gone\n`);
    await runProfile(['use', '--none'], w.io());
    expect(w.lines.at(-1)).toContain(`REIN_PROFILE in ${w.userFile} names profile gone`);
  });

  it("remove of the project's own profile says where the sessions go when the user's file has one of the same name", async () => {
    const w = profileSetup();
    w.put(w.userFile, content);
    w.put(join(w.root, '.env.local'), "REIN_B_GATEWAY_URL='https://project.example.com'\nREIN_B_GATEWAY_KEY='sk-FAKE-p'\n");
    write(join(w.root, '.gitignore'), '.env.local\n');
    useProfile(w.io(), 'b');
    const before = w.lines.length;
    await removeProfile(w.io({ terminal: true, prompter: scripted([true]) }), 'b');
    const t = MENU_TEXTS.en.profileCmd;
    expect(w.lines.slice(before)).toEqual([t.sameNameNext('b', 'https://b.example.com:443'), t.removed('b', join(w.root, '.env.local'))]);
  });

  it('use changes nothing inside a session, nor with a name, and --none is only of use', async () => {
    const w = profileSetup();
    w.put(w.userFile, content);
    useProfile(w.io(), 'a');
    for (const name of ['CLAUDECODE', 'REIN_TEAM_MEMBER']) for (const to of ['--none', 'b']) await expect(runProfile(['use', to], w.io({ env: { ...w.env, [name]: '1' } }))).rejects.toBeInstanceOf(LocalizedError);
    await expect(runProfile(['use', 'b', '--none'], w.io())).rejects.toThrow('not both');
    await expect(runProfile(['remove', 'a', '--none'], w.io())).rejects.toThrow();
    expect(savedProfile(w.root, w.env)).toBe('a');
  });

  it.each([
    ['saved for the project', { saved: 'gone' }, 'unknownSaved', 'rein profile use --none'],
    ['kept for a team', { saved: 'gone', savedForTeam: true }, 'unknownForTeam', '--no-env'],
    ['given by the flag', { flags: { name: 'gone' } }, 'unknown', 'Profiles: a, b'],
  ] as const)('a session stops at a profile that is gone, %s, and says the way out', (_, given, text, way) => {
    const w = profileSetup();
    w.put(w.userFile, content);
    for (const lang of ['en', 'pt-BR'] as const) {
      const texts = MENU_TEXTS[lang];
      let said = '';
      try {
        startProfileSession({ cwd: w.root, env: w.env, flags: {}, passthrough: [], texts, say: () => {}, ...given });
      } catch (err) {
        said = (err as LocalizedError).localized(texts);
      }
      expect(said).toBe(texts.profileSession[text]('gone', ['a', 'b']));
      if (lang === 'en') expect(said).toContain(way);
    }
  });

  it('list shows name, address and place, a problem with its reason, and no key', () => {
    const w = profileSetup();
    w.put(w.userFile, `${content}REIN_C_GATEWAY_URL='http://example.com'\nREIN_C_GATEWAY_KEY='sk-FAKE-c'\n`);
    listProfiles(w.io());
    const out = w.lines.join('\n');
    expect(out).toContain('a  https://gw.example.com:443');
    expect(out).toContain('has a problem:');
    expect(out).not.toMatch(/sk-FAKE/);
  });

  it('list says where a file has a broken line, without its value', () => {
    const w = profileSetup();
    w.put(w.userFile, `REIN_A_GATEWAY_KEY="sk-FAKE-a\n`);
    listProfiles(w.io());
    const out = w.lines.join('\n');
    expect(out).toContain(`${w.userFile}, line 1`);
    expect(out).not.toMatch(/sk-FAKE/);
  });

  it('runProfile prints the usage in the chosen language', async () => {
    const w = profileSetup();
    await runProfile([], w.io({ texts: MENU_TEXTS['pt-BR'] }));
    expect(w.lines.join('\n')).toContain('rein profile list');
    expect(w.lines.join('\n')).toContain('perfis');
  });
});

describe('the API of a profile (ADR 0019, step 4a)', () => {
  const t = MENU_TEXTS.en.profileCmd;
  const file = (w: ReturnType<typeof profileSetup>) => readFileSync(w.userFile, 'utf8');
  const profileOf = (w: ReturnType<typeof profileSetup>, name = 'nim') => readEnvProfiles({ root: w.root, userFile: w.userFile }).profiles.find((p) => p.name === name)!;
  const openai = `REIN_NIM_GATEWAY_URL='${URL}'\nREIN_NIM_GATEWAY_KEY='${KEY}'\nREIN_NIM_GATEWAY_API='openai'\nREIN_NIM_THINKING='off'\n`;

  it('reads --api and --thinking, and refuses a value out of the set', () => {
    expect(parseProfileArgs(['add', 'nim', '--api', 'openai', '--thinking=on']).flags).toMatchObject({ api: 'openai', thinking: 'on' });
    expect(() => parseProfileArgs(['add', 'nim', '--api', 'gemini'])).toThrow(/anthropic, openai/);
    expect(() => parseProfileArgs(['add', 'nim', '--thinking', 'maybe'])).toThrow(/on, off/);
  });

  it('add asks which API right after the address, explains both kinds, and asks the thinking and not the key mode for openai', async () => {
    const w = profileSetup();
    const prompter = scripted(['openai', 'on', 'nvidia/model-a', '', '', '', 'none', 'none', 'user', KEY, true, false]);
    await addProfile(w.io({ terminal: true, prompter }), 'nim', flags({ url: URL }));
    expect(prompter.asked).toEqual([t.qApi, t.qThinking, t.qModel('opus'), t.qModel('sonnet'), t.qModel('haiku'), t.qModel('fable'), t.qDefault, t.qToolSearch, t.qWhere, t.qKey, t.qSave, t.qTest]);
    expect(t.apiAnthropic).toContain('/v1/messages');
    expect(t.apiOpenai).toMatch(/\/chat\/completions.*translator.*NIM or vLLM/);
    expect(profileOf(w)).toMatchObject({ api: 'openai', thinking: 'on', keyMode: 'helper', models: { opus: 'nvidia/model-a' }, problems: [] });
    expect(file(w)).not.toContain('KEY_MODE');
    const command = w.lines.find((line) => line.includes('rein profile add nim'))!;
    expect(command).toContain('--api openai --thinking on');
    expect(command).not.toContain('--key-mode');
    expect(w.lines.join('\n')).toContain('API: openai (thinking on)');
    expect(w.lines.join('\n')).not.toContain(KEY);
  });

  it('add leaves the reasoning to the server unless on or off is chosen: no line, and no flag in the command', async () => {
    const w = profileSetup();
    const prompter = scripted(['openai', 'none', 'nvidia/model-a', '', '', '', 'none', 'none', 'user', KEY, true, false]);
    await addProfile(w.io({ terminal: true, prompter }), 'nim', flags({ url: URL }));
    expect(file(w)).not.toContain('THINKING');
    expect(profileOf(w).thinking).toBeUndefined();
    const said = w.lines.join('\n');
    expect(said).toContain('--api openai --opus');
    expect(said).not.toContain('(thinking');
  });

  it('add with flags asks nothing about the API, and refuses --key-mode with openai and --thinking without it', async () => {
    const w = profileSetup();
    const prompter = scripted(['', '', '', '', '', 'user', KEY, true, false]);
    await addProfile(w.io({ terminal: true, prompter }), 'nim', flags({ url: URL, api: 'openai', thinking: 'off' }));
    expect(prompter.asked).not.toContain(t.qApi);
    expect(profileOf(w)).toMatchObject({ api: 'openai', thinking: 'off' });
    const other = profileSetup();
    await expect(addProfile(other.io({ terminal: true, prompter: scripted([]) }), 'nim', flags({ url: URL, api: 'openai', keyMode: 'token' }))).rejects.toThrow(/key mode/);
    await expect(addProfile(other.io({ terminal: true, prompter: scripted(['anthropic']) }), 'nim', flags({ url: URL, thinking: 'on' }))).rejects.toThrow(/Thinking/);
    expect(existsSync(other.userFile)).toBe(false);
  });

  it('an Anthropic profile is written with no API line, as before', async () => {
    const w = profileSetup();
    await addProfile(w.io({ terminal: true, prompter: scripted(['anthropic', '', '', '', '', 'none', 'helper', 'user', KEY, true, false]) }), 'plain', flags({ url: URL }));
    expect(file(w)).not.toMatch(/GATEWAY_API|THINKING/);
    expect(profileOf(w, 'plain')).toMatchObject({ api: 'anthropic' });
  });

  it('edit with flags changes the API: openai takes the key mode line out, anthropic takes the thinking line out, and a flag that does not fit is refused', async () => {
    const w = profileSetup();
    w.put(w.userFile, `REIN_NIM_GATEWAY_URL='${URL}'\nREIN_NIM_GATEWAY_KEY='${KEY}'\nREIN_NIM_KEY_MODE='token'\n`);
    await expect(editProfile(w.io(), 'nim', flags({ thinking: 'on' }))).rejects.toThrow(/Thinking/);
    await editProfile(w.io(), 'nim', flags({ api: 'openai' }));
    expect(profileOf(w)).toMatchObject({ api: 'openai', keyMode: 'helper', problems: [] });
    expect(file(w)).not.toMatch(/KEY_MODE|THINKING/);
    await expect(editProfile(w.io(), 'nim', flags({ keyMode: 'token' }))).rejects.toThrow(/key mode/);
    await editProfile(w.io(), 'nim', flags({ thinking: 'on' }));
    expect(profileOf(w).thinking).toBe('on');
    await editProfile(w.io(), 'nim', flags({ api: 'anthropic' }));
    expect(file(w)).not.toMatch(/GATEWAY_API|THINKING/);
    expect(profileOf(w)).toMatchObject({ api: 'anthropic', problems: [] });
  });

  it('edit --api openai also takes out a KEY_MODE line that says helper', async () => {
    const w = profileSetup();
    w.put(w.userFile, `REIN_NIM_GATEWAY_URL='${URL}'\nREIN_NIM_GATEWAY_KEY='${KEY}'\nREIN_NIM_KEY_MODE='helper'\n`);
    await editProfile(w.io(), 'nim', flags({ api: 'openai' }));
    expect(file(w)).not.toContain('KEY_MODE');
    expect(profileOf(w)).toMatchObject({ api: 'openai', problems: [] });
  });

  it('edit in a terminal starts on the profile\'s API and thinking', async () => {
    const w = profileSetup();
    w.put(w.userFile, openai);
    const starts: unknown[] = [];
    const prompter = scripted([URL, 'openai', 'on', '', '', '', '', 'none', 'none', 'keep']);
    const select = prompter.select;
    prompter.select = async (message, choices, initial) => (starts.push(initial), select(message, choices, initial));
    await editProfile(w.io({ terminal: true, prompter }), 'nim', flags());
    expect(starts.slice(0, 2)).toEqual(['openai', 'off']);
    expect(profileOf(w)).toMatchObject({ api: 'openai', thinking: 'on' });
  });

  it('list shows the API, and use saves an openai profile like any other, and the next session goes through the translator', () => {
    const w = profileSetup();
    w.put(w.userFile, `${openai}REIN_NIM_MODEL_SONNET='nemo'\nREIN_PLAIN_GATEWAY_URL='${URL}'\nREIN_PLAIN_GATEWAY_KEY='${KEY}'\n`);
    listProfiles(w.io());
    expect(w.lines.find((line) => line.startsWith('nim'))).toMatch(/openai$/);
    expect(w.lines.find((line) => line.startsWith('plain'))).toMatch(/anthropic$/);
    useProfile(w.io(), 'nim');
    expect(savedProfile(w.root, w.env)).toBe('nim');
    const asked: string[] = [];
    const session = startProfileSession({ cwd: w.root, env: w.env, flags: {}, passthrough: [], texts: MENU_TEXTS.en, ask: (q) => (asked.push(q), true), say: () => {}, saved: savedProfile(w.root, w.env) });
    expect(session).toMatchObject({ name: 'nim', mode: 'translator' });
    expect(JSON.stringify(session)).not.toContain(KEY);
    useProfile(w.io(), 'plain');
    expect(savedProfile(w.root, w.env)).toBe('plain');
  });
});
