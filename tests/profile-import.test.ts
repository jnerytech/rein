import { chmodSync, existsSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizedError } from '../src/args.js';
import { readEnvProfiles } from '../src/env-profile.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { importProfiles, type ProfileFlags } from '../src/profile-command.js';
import { cleanSource, readSource } from '../src/profile-import.js';
import { sh } from './fakes/repo.js';
import { profileSetup, scripted } from './fakes/profile-io.js';
import { FILE_LINKS, POSIX_MODES } from './fakes/machine.js';

afterEach(() => vi.unstubAllEnvs());

const KEY = 'sk-FAKE-import-key-0123456789';
const URL_A = 'https://a.example.com/v1';
const URL_B = 'https://b.example.org';
const flags = (extra: Partial<ProfileFlags> = {}): ProfileFlags => ({ models: {}, overwrite: false, ...extra });
const t = MENU_TEXTS.en.profileCmd;
const profileLines = `REIN_ACME_GATEWAY_URL='${URL_A}'\nREIN_ACME_GATEWAY_KEY='${KEY}'\nREIN_ACME_MODEL_OPUS='gw-opus'\n`;

const message = async (promise: Promise<unknown>): Promise<string> => {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(LocalizedError);
  return (err as LocalizedError).localized(MENU_TEXTS.en);
};

describe('rein profile import of a .env', () => {
  it('copies a named profile into the user file, then takes only its lines out of the source when the answer is yes', async () => {
    const w = profileSetup();
    const source = join(w.base, 'elsewhere', 'app.env');
    w.put(source, `# app\nDB_PASSWORD=hunter2\n${profileLines}REIN_PROFILE=acme\nREIN_ACME_CONFIG_DIR=/tmp/x\n`, 0o640);
    const prompter = scripted([true, true]);
    await importProfiles(w.io({ terminal: true, prompter }), source, flags());
    expect(prompter.asked).toEqual([t.qImport(['https://a.example.com:443']), t.qDeleteSource(source, ['DB_PASSWORD', 'REIN_PROFILE'], [])]);
    const copied = readFileSync(w.userFile, 'utf8');
    expect(copied).toContain(`REIN_ACME_GATEWAY_KEY='${KEY}'`);
    expect(copied).not.toContain('REIN_PROFILE');
    expect(copied).not.toContain('CONFIG_DIR');
    if (POSIX_MODES) expect(statSync(w.userFile).mode & 0o777).toBe(0o600);
    const left = readFileSync(source, 'utf8');
    expect(left).toContain('DB_PASSWORD=hunter2');
    expect(left).not.toContain('REIN_ACME_');
    if (POSIX_MODES) expect(statSync(source).mode & 0o777).toBe(0o640);
    expect(w.lines.join('\n')).not.toContain(KEY);
    expect(w.lines.join('\n')).toContain(t.outsideRepository);
  });

  const two = `${profileLines}REIN_HOME_GATEWAY_URL='${URL_B}'\nREIN_HOME_GATEWAY_KEY='sk-FAKE-home'\n`;

  it.each([
    ['--name picks another', two, { name: 'acme' }, [true, true]],
    ['its address is not accepted', two.replace(URL_B, 'ftp://b.example.org'), {}, [true, true]],
    ['the answer to replacing it is no', two, {}, [true, false, true]],
  ])('keeps a profile that was not copied in the source, and says so in the question: %s', async (_, text, extra, answers) => {
    const w = profileSetup();
    w.put(w.userFile, `REIN_HOME_GATEWAY_URL='https://old.example.org'\nREIN_HOME_GATEWAY_KEY='sk-FAKE-old'\n`);
    const source = join(w.base, 'keys.env');
    w.put(source, text);
    const prompter = scripted(answers);
    await importProfiles(w.io({ terminal: true, prompter }), source, flags(extra));
    expect(prompter.asked.at(-1)).toContain('REIN_HOME_GATEWAY_URL, REIN_HOME_GATEWAY_KEY');
    expect(readFileSync(source, 'utf8')).toContain('sk-FAKE-home');
    expect(readFileSync(source, 'utf8')).not.toContain('REIN_ACME_');
  });

  it('keeps a line it could not read, and deletes a file whose every line was copied', async () => {
    const w = profileSetup();
    const source = join(w.base, 'keys.env');
    w.put(source, `${profileLines}REIN_HOME_GATEWAY_KEY="sk-FAKE-home\n`);
    const prompter = scripted([true, true]);
    await importProfiles(w.io({ terminal: true, prompter }), source, flags());
    expect(prompter.asked.at(-1)).toMatch(/stay: line 4\.$/);
    expect(readFileSync(source, 'utf8')).toContain('sk-FAKE-home');
    w.put(source, two);
    await importProfiles(w.io({ terminal: true, prompter: scripted([true, true, true, true]) }), source, flags());
    expect(existsSync(source)).toBe(false);
  });

  it('copies nothing when the answer is no, and writes nothing without a terminal', async () => {
    const w = profileSetup();
    const source = join(w.base, 'app.env');
    w.put(source, profileLines);
    await importProfiles(w.io({ terminal: true, prompter: scripted([false]) }), source, flags());
    expect(existsSync(w.userFile)).toBe(false);
    expect(await message(importProfiles(w.io(), source, flags()))).toContain('Nothing was copied');
    expect(existsSync(w.userFile)).toBe(false);
  });

  it('refuses unnamed keys without --as, and env as the new name', async () => {
    const w = profileSetup();
    const source = join(w.base, 'plain.env');
    w.put(source, `REIN_GATEWAY_URL='${URL_A}'\nREIN_GATEWAY_KEY='${KEY}'\n`);
    const io = w.io({ terminal: true, prompter: scripted([]) });
    expect(await message(importProfiles(io, source, flags()))).toContain('--as');
    expect(await message(importProfiles(io, source, flags({ as: 'env' })))).toContain('--as');
    expect(existsSync(w.userFile)).toBe(false);
    await importProfiles(w.io({ terminal: true, prompter: scripted([true, false]) }), source, flags({ as: 'corp' }));
    expect(readEnvProfiles({ root: w.root, userFile: w.userFile }).profiles.map((p) => p.name)).toEqual(['corp']);
  });

  it('refuses a broken profile naming the key, never the value, and goes on with the others', async () => {
    const w = profileSetup();
    const source = join(w.base, 'two.env');
    w.put(source, `${profileLines}REIN_BAD_GATEWAY_URL='http://insecure.example.com'\nREIN_BAD_GATEWAY_KEY='sk-FAKE-bad'\n`);
    await importProfiles(w.io({ terminal: true, prompter: scripted([true, false]) }), source, flags());
    const out = w.lines.join('\n');
    expect(out).toContain('REIN_BAD_GATEWAY_URL');
    expect(out).not.toContain('insecure.example.com');
    expect(out).not.toContain('sk-FAKE-bad');
    expect(readEnvProfiles({ root: w.root, userFile: w.userFile }).profiles.map((p) => p.name)).toEqual(['acme']);
  });

  it('refuses a file that git tracks', async () => {
    const w = profileSetup();
    const source = join(w.root, '.env');
    w.put(source, profileLines);
    sh(w.root, 'add', '-f', '.env');
    expect(await message(importProfiles(w.io({ terminal: true, prompter: scripted([]) }), source, flags()))).toContain('is in git');
    expect(existsSync(w.userFile)).toBe(false);
  });

  it('asks git about a file typed through a link to its folder: refused when tracked, taken when not', async () => {
    const w = profileSetup();
    const linked = join(w.base, 'linked');
    symlinkSync(w.root, linked, 'junction');
    w.put(join(w.root, '.env'), profileLines);
    const source = join(linked, '.env');
    await importProfiles(w.io({ terminal: true, prompter: scripted([true, false]) }), source, flags());
    expect(readFileSync(w.userFile, 'utf8')).toContain('REIN_ACME_GATEWAY_URL');
    sh(w.root, 'add', '-f', '.env');
    expect(await message(importProfiles(w.io({ terminal: true, prompter: scripted([]) }), source, flags()))).toContain('is in git');
  });

  it.skipIf(!FILE_LINKS)('refuses a link and a file other users can write', async () => {
    const w = profileSetup();
    const real = join(w.base, 'real.env');
    w.put(real, profileLines);
    symlinkSync(real, join(w.base, 'link.env'));
    expect(await message(importProfiles(w.io({ terminal: true, prompter: scripted([]) }), join(w.base, 'link.env'), flags()))).toContain('symbolic link');
    if (!POSIX_MODES) return;
    chmodSync(real, 0o666);
    expect(await message(importProfiles(w.io({ terminal: true, prompter: scripted([]) }), real, flags()))).toContain('can write');
  });
});

describe('rein profile import of a settings.json', () => {
  const settings = {
    env: { ANTHROPIC_BASE_URL: URL_A, ANTHROPIC_AUTH_TOKEN: KEY, ENABLE_TOOL_SEARCH: 'true', OTHER: 'x' },
    modelOverrides: { 'claude-opus-5-5': 'gw-opus', 'claude-unknown-9': 'gw-x' },
    apiKeyHelper: 'echo CANARY-HELPER-NEVER-RUN',
    hooks: { PreToolUse: [{ command: 'CANARY-HOOK' }] },
    permissions: { allow: ['Bash(CANARY-PERMISSION)'] },
    availableModels: ['gw-other'],
    model: 'gw-model',
  };

  it('takes only the address, the key, the model names and tool search, says what it ignored by name, and never offers to delete the file', async () => {
    const w = profileSetup();
    const source = join(w.base, 'settings.json');
    w.put(source, JSON.stringify(settings));
    const prompter = scripted([true]);
    await importProfiles(w.io({ terminal: true, prompter }), source, flags({ as: 'gateway-a' }));
    const copied = readFileSync(w.userFile, 'utf8');
    expect(copied).not.toContain('CANARY');
    expect(copied).not.toContain('gw-other');
    expect(copied).not.toContain('gw-model');
    expect(copied).toContain("REIN_GATEWAY_A_MODEL_OPUS='gw-opus'");
    expect(copied).toContain("REIN_GATEWAY_A_TOOL_SEARCH='on'");
    expect(w.lines.join('\n')).toContain('modelOverrides.claude-unknown-9');
    expect(w.lines.join('\n')).not.toContain(KEY);
    expect(prompter.asked).toHaveLength(1);
    expect(existsSync(source)).toBe(true);
    expect(readEnvProfiles({ root: w.root, userFile: w.userFile }).profiles[0]).toMatchObject({ name: 'gateway-a', hasKey: true, models: { opus: 'gw-opus' } });
  });

  it.each([
    ['the current ids', { 'claude-opus-5-6': 'gw-opus', 'claude-sonnet-5-6': 'gw-sonnet' }, {}, { opus: 'gw-opus', sonnet: 'gw-sonnet' }],
    ['the ids of the generation before', { 'claude-opus-5-5': 'gw-opus', 'claude-sonnet-5-5': 'gw-sonnet' }, {}, { opus: 'gw-opus', sonnet: 'gw-sonnet' }],
    ['both, the current one winning in either order', { 'claude-opus-5-5': 'old-opus', 'claude-opus-5-6': 'gw-opus', 'claude-sonnet-5-6': 'gw-sonnet', 'claude-sonnet-5-5': 'old-sonnet' }, {}, { opus: 'gw-opus', sonnet: 'gw-sonnet' }],
    ['an earlier id beside the alias variable, which wins', { 'claude-opus-5-5': 'old-opus' }, { ANTHROPIC_DEFAULT_OPUS_MODEL: 'gw-opus' }, { opus: 'gw-opus' }],
  ])('reads %s of modelOverrides', async (_name, modelOverrides, env, models) => {
    const w = profileSetup();
    const source = join(w.base, 'settings.json');
    w.put(source, JSON.stringify({ env: { ANTHROPIC_BASE_URL: URL_A, ANTHROPIC_AUTH_TOKEN: KEY, ...env }, modelOverrides }));
    await importProfiles(w.io({ terminal: true, prompter: scripted([true]) }), source, flags({ as: 'gateway-a' }));
    expect(readEnvProfiles({ root: w.root, userFile: w.userFile }).profiles[0]!.models).toEqual(models);
    // A name that lost to a newer one is said, by the id it was under.
    for (const [id, name] of Object.entries(modelOverrides)) if (name.startsWith('old-')) expect(w.lines.join('\n')).toContain(`modelOverrides.${id}`);
  });

  it('prints a name from the file without the characters that would drive the terminal', async () => {
    const w = profileSetup();
    const source = join(w.base, 'settings.json');
    const hostile = 'bad\u001b]0;title\u0007\r\nkey\u009b2J\u202eend\u200b\u2028x';
    w.put(source, JSON.stringify({ env: { ANTHROPIC_BASE_URL: URL_A, ANTHROPIC_AUTH_TOKEN: KEY }, modelOverrides: { [hostile]: 'gw-x', 'claude-opus-5-5': 'old\u001b[2J', 'claude-opus-5-6': 'gw-opus' } }));
    await importProfiles(w.io({ terminal: true, prompter: scripted([true]) }), source, flags({ as: 'gateway-a' }));
    const printed = w.lines.join('\n');
    expect(printed).toContain('modelOverrides.bad ]0;title   key 2J end  x');
    expect(printed).not.toMatch(/[\u001b\u0007\r\u009b\u202e\u200b\u2028]/);
  });

  it('needs --as, and refuses text that is not JSON', async () => {
    const w = profileSetup();
    const source = join(w.base, 'settings.json');
    w.put(source, JSON.stringify(settings));
    expect(await message(importProfiles(w.io({ terminal: true, prompter: scripted([]) }), source, flags()))).toContain('--as');
    w.put(source, '{ not json');
    expect(await message(importProfiles(w.io({ terminal: true, prompter: scripted([]) }), source, flags({ as: 'a' })))).toContain('not valid JSON');
  });
});

describe('a settings.json with only profile keys', () => {
  it('is never offered for deletion and stays as it was', async () => {
    const w = profileSetup();
    const source = join(w.base, 'settings.json');
    const text = JSON.stringify({ env: { ANTHROPIC_BASE_URL: URL_A, ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_DEFAULT_SONNET_MODEL: 'gw-sonnet' } });
    w.put(source, text);
    const prompter = scripted([true, true]);
    await importProfiles(w.io({ terminal: true, prompter }), source, flags({ as: 'co' }));
    expect(prompter.asked).toHaveLength(1);
    expect(readFileSync(source, 'utf8')).toBe(text);
    expect(w.lines.join('\n')).toContain('does not edit or delete');
  });
});

describe('an existing profile of the same name', () => {
  const old = `REIN_ACME_GATEWAY_URL='${URL_B}'\nREIN_ACME_GATEWAY_KEY='sk-FAKE-old'\nREIN_ACME_MODEL_FABLE='old-fable'\n# keep\n`;

  it('asks "Overwrite?" with the old and the new address whole, and keeps the old one on no', async () => {
    const w = profileSetup();
    w.put(w.userFile, old);
    const source = join(w.base, 'app.env');
    w.put(source, profileLines);
    const prompter = scripted([true, false]);
    await importProfiles(w.io({ terminal: true, prompter }), source, flags());
    expect(prompter.asked[1]).toBe(t.qOverwrite('acme', 'https://b.example.org:443', 'https://a.example.com:443', true));
    expect(prompter.asked[1]).toContain('The key and the code of all your projects go to the new address');
    expect(readFileSync(w.userFile, 'utf8')).toBe(old);
  });

  it('replaces the old lines of the profile whole in one write on yes, and keeps other lines', async () => {
    const w = profileSetup();
    w.put(w.userFile, old);
    const source = join(w.base, 'app.env');
    w.put(source, profileLines);
    await importProfiles(w.io({ terminal: true, prompter: scripted([true, true, false]) }), source, flags());
    const text = readFileSync(w.userFile, 'utf8');
    expect(text).toContain(`'${URL_A}'`);
    expect(text).not.toContain('old-fable');
    expect(text).not.toContain('sk-FAKE-old');
    expect(text).toContain('# keep');
  });

  it('with --overwrite and the same address asks no overwrite question; with no terminal and another address it is refused', async () => {
    const w = profileSetup();
    w.put(w.userFile, profileLines.replace('gw-opus', 'older'));
    const source = join(w.base, 'app.env');
    w.put(source, profileLines);
    const prompter = scripted([true, false]);
    await importProfiles(w.io({ terminal: true, prompter }), source, flags({ overwrite: true }));
    expect(prompter.asked.some((q) => q.startsWith('Overwrite'))).toBe(false);
    expect(readFileSync(w.userFile, 'utf8')).toContain('gw-opus');

    const w2 = profileSetup();
    w2.put(w2.userFile, old);
    const source2 = join(w2.base, 'app.env');
    w2.put(source2, profileLines);
    await message(importProfiles(w2.io(), source2, flags({ overwrite: true })));
    expect(readFileSync(w2.userFile, 'utf8')).toBe(old);
  });
});

describe('taking the source away', () => {
  const read = (file: string) => {
    const source = readSource(file);
    if ('refused' in source) throw new Error(source.refused);
    return source;
  };

  it('deletes a file that was only the profile', () => {
    const w = profileSetup();
    const file = join(w.base, 'only.env');
    w.put(file, profileLines);
    expect(cleanSource(file, read(file), ['acme'])).toBe('deleted');
    expect(existsSync(file)).toBe(false);
  });

  it.skipIf(!FILE_LINKS)('leaves the file alone when its text changed since it was read, or another file or a link is at the path', () => {
    const w = profileSetup();
    const file = join(w.base, 'only.env');
    w.put(file, profileLines);
    const source = read(file);
    writeFileSync(file, `${profileLines}NEW=1\n`);
    expect(cleanSource(file, source, ['acme'])).toBe('changed');
    expect(existsSync(file)).toBe(true);
    const again = read(file);
    unlinkSync(file);
    const other = join(w.base, 'other.env');
    w.put(other, `${profileLines}NEW=1\n`);
    symlinkSync(other, file);
    expect(cleanSource(file, again, ['acme'])).toBe('changed');
    expect(existsSync(other)).toBe(true);
  });
});

describe('the API of an imported profile (ADR 0019, step 4a)', () => {
  const base = `REIN_NIM_GATEWAY_URL='${URL_A}'\nREIN_NIM_GATEWAY_KEY='${KEY}'\n`;

  it('copies REIN_GATEWAY_API and REIN_THINKING of a .env', async () => {
    const w = profileSetup();
    const source = join(w.base, 'nim.env');
    w.put(source, `${base}REIN_NIM_GATEWAY_API=openai\nREIN_NIM_THINKING=on\n`);
    await importProfiles(w.io({ terminal: true, prompter: scripted([true, false]) }), source, flags());
    expect(readEnvProfiles({ root: w.root, userFile: w.userFile }).profiles[0]).toMatchObject({ name: 'nim', api: 'openai', thinking: 'on', problems: [] });
  });

  it('does not copy a profile whose API or thinking value is not accepted, or whose lines do not go together, and names the key', async () => {
    const w = profileSetup();
    const source = join(w.base, 'bad.env');
    w.put(source, `${base}REIN_NIM_GATEWAY_API=gemini\nREIN_OTHER_GATEWAY_URL='${URL_B}'\nREIN_OTHER_GATEWAY_KEY='${KEY}'\nREIN_OTHER_THINKING=on\nREIN_ONE_GATEWAY_URL='${URL_B}'\nREIN_ONE_GATEWAY_KEY='${KEY}'\nREIN_ONE_GATEWAY_API=openai\nREIN_ONE_KEY_MODE=token\n`);
    await expect(importProfiles(w.io({ terminal: true, prompter: scripted([]) }), source, flags())).rejects.toThrow(LocalizedError);
    const said = w.lines.join('\n');
    expect(said).toContain('REIN_NIM_GATEWAY_API');
    expect(said).toContain('REIN_OTHER_THINKING');
    expect(said).toContain('REIN_ONE_KEY_MODE');
    expect(said).not.toContain('gemini');
  });

  it('never makes an openai profile from a settings.json', () => {
    const w = profileSetup();
    const source = join(w.base, 'settings.json');
    w.put(source, JSON.stringify({ env: { ANTHROPIC_BASE_URL: URL_A, ANTHROPIC_AUTH_TOKEN: KEY, REIN_GATEWAY_API: 'openai', REIN_THINKING: 'on' } }));
    const read = readSource(source);
    if ('refused' in read) throw new Error(`refused: ${read.refused}`);
    const [profile] = read.profiles;
    expect([...profile!.values.keys()].sort()).toEqual(['GATEWAY_KEY', 'GATEWAY_URL']);
  });
});
