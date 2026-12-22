import { chmodSync, mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join, win32 } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiKeyCommand, envKeyCommand, shownSettings } from '../src/connection.js';
import { readDotenvFile } from '../src/dotenv-file.js';
import { readEnvProfiles } from '../src/env-profile.js';
import { insideHome, isUnder } from '../src/file-place.js';
import { readProfileKey } from '../src/hooks/env-key.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { addProfile } from '../src/profile-command.js';
import { startProfileSession } from '../src/profile-session.js';
import { readSource } from '../src/profile-import.js';
import { ProfileWriteRefused, writeProfile } from '../src/profile-write.js';
import { absoluteRulePath } from '../src/team/lead-settings.js';
import { profileSetup, scripted } from './fakes/profile-io.js';
import { GIT_ENV, sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// What rein does on native Windows with the files that hold a key (ADR 0018, section 3), run with the platform and the
// home folder stubbed. Every key is a fake one.

const user = vi.hoisted(() => ({ home: '' }));
vi.mock('node:os', async (original) => {
  const os = await original<typeof import('node:os')>();
  return { ...os, userInfo: () => ({ ...os.userInfo(), homedir: user.home }) };
});

const KEY = 'sk-FAKE-key-0123456789';
const URL_A = 'https://gateway.example.com/v1';
const ORIGIN_A = 'https://gateway.example.com:443';
const PROFILE = `REIN_GATEWAY_URL=${URL_A}\nREIN_GATEWAY_KEY=${KEY}\n`;

const host = process.platform;
const onPlatform = (platform: NodeJS.Platform): void => void Object.defineProperty(process, 'platform', { value: platform, configurable: true });

let base: string;
beforeEach(() => {
  base = tmpDir('rein-windows-');
  user.home = join(base, 'home');
  mkdirSync(user.home);
});
afterEach(() => onPlatform(host));

/** A repository under `parent` (of the home folder, or outside it) and the user's file under the home folder. */
function world(parent: 'home' | 'outside' = 'home') {
  const root = join(base, parent, 'repo');
  mkdirSync(root, { recursive: true });
  sh(root, 'init', '-q');
  const userFile = join(user.home, '.config', 'rein', 'profiles.env');
  const put = (file: string, text = PROFILE, mode = 0o600): string => {
    write(file, text);
    chmodSync(file, mode);
    return file;
  };
  const read = (file = userFile) => readEnvProfiles({ root, userFile: file, env: GIT_ENV });
  return { root, userFile, local: join(root, '.env.local'), put, read };
}

const codes = (notes: ReadonlyArray<{ code: string }>): string[] => notes.map((note) => note.code);

function writeRefusal(run: () => unknown): string {
  try {
    run();
  } catch (err) {
    if (err instanceof ProfileWriteRefused) return err.refusal.why;
    throw err;
  }
  return 'written';
}

describe('the mode of a file on Windows', () => {
  it('is not looked at by the reader, the writer, the import or the helper', () => {
    const w = world();
    w.put(w.userFile, PROFILE, 0o666);
    onPlatform('win32');
    const read = w.read();
    expect(codes([...read.refused, ...read.warnings])).toEqual([]);
    expect(read.profiles.map((profile) => profile.name)).toEqual(['env']);
    expect(readProfileKey([w.userFile], ORIGIN_A, 'env', GIT_ENV)).toEqual({ key: KEY });
    expect(readSource(w.userFile, GIT_ENV)).toMatchObject({ kind: 'env', warnings: [] });
    expect(writeRefusal(() => writeProfile({ file: w.userFile, where: 'user', root: w.root }, 'a', { url: URL_A, key: KEY }, GIT_ENV))).toBe('written');
  });

  it('is still refused on Linux', () => {
    const w = world();
    w.put(w.userFile, PROFILE, 0o666);
    onPlatform('linux');
    expect(codes(w.read().refused)).toEqual(['others-write']);
    expect(readProfileKey([w.userFile], ORIGIN_A, 'env', GIT_ENV)).toMatchObject({ refused: expect.stringContaining('written by other users') });
    expect(readSource(w.userFile, GIT_ENV)).toEqual({ refused: 'others-write' });
    expect(writeRefusal(() => writeProfile({ file: w.userFile, where: 'user', root: w.root }, 'a', { url: URL_A, key: KEY }, GIT_ENV))).toBe('others-write');
  });
});

describe('a link on Windows, which has no O_NOFOLLOW', () => {
  it('is refused by the reader and the helper', () => {
    const w = world();
    const real = w.put(join(user.home, 'real.env'));
    const link = join(user.home, 'link.env');
    // 'junction': a link that Windows makes without privilege; elsewhere the type is ignored.
    symlinkSync(real, link, 'junction');
    onPlatform('win32');
    expect(readDotenvFile(link)).toEqual({ unreadable: 'link' });
    expect(readProfileKey([link], ORIGIN_A, 'env', GIT_ENV)).toMatchObject({ refused: expect.stringContaining('symbolic link') });
    expect(readDotenvFile(real)).toMatchObject({ text: PROFILE });
    expect(readDotenvFile(join(user.home, 'none.env'))).toEqual({ unreadable: 'missing' });
  });
});

describe('where a file is on Windows', () => {
  it("refuses the user's file outside the home folder, to read and to write", () => {
    const w = world();
    const outside = w.put(join(base, 'outside', 'rein', 'profiles.env'));
    onPlatform('win32');
    const read = w.read(outside);
    expect(codes(read.refused)).toEqual(['user-outside-home']);
    expect(read.profiles).toEqual([]);
    expect(writeRefusal(() => writeProfile({ file: outside, where: 'user', root: w.root }, 'a', { url: URL_A, key: KEY }, GIT_ENV))).toBe('outside-home');
    const fresh = join(base, 'outside', 'new', 'profiles.env');
    expect(writeRefusal(() => writeProfile({ file: fresh, where: 'user', root: w.root }, 'a', { url: URL_A, key: KEY }, GIT_ENV))).toBe('outside-home');
    expect(readDotenvFile(fresh)).toEqual({ unreadable: 'missing' });
  });

  it("warns about a project's file outside the home folder and still asks the first-use question", () => {
    const w = world('outside');
    w.put(w.local);
    onPlatform('win32');
    const read = w.read();
    expect(codes(read.warnings)).toContain('outside-home');
    expect(read.profiles.map((profile) => profile.name)).toEqual(['env']);
    expect(read.acceptances).toMatchObject([{ profile: 'env', via: 'address' }]);
  });

  it('says nothing of the place on Linux', () => {
    const w = world('outside');
    w.put(w.local);
    onPlatform('linux');
    expect(codes(w.read().warnings)).not.toContain('outside-home');
  });

  it('warns when the file to import is outside the home folder', () => {
    const w = world();
    const file = w.put(join(base, 'outside', 'filled.env'));
    onPlatform('win32');
    expect(readSource(file, GIT_ENV)).toMatchObject({ warnings: [{ code: 'outside-home', file }] });
  });

  it('follows links of folders, and takes a path it cannot resolve as outside', () => {
    mkdirSync(join(base, 'outside'));
    symlinkSync(join(base, 'outside'), join(user.home, 'away'), 'junction');
    symlinkSync(join(base, 'gone'), join(user.home, 'dangling'), 'junction');
    expect(insideHome(join(user.home, 'new', 'profiles.env'))).toBe(true);
    expect(insideHome(join(user.home, 'away', 'profiles.env'))).toBe(false);
    expect(insideHome(join(user.home, 'dangling', 'profiles.env'))).toBe(false);
    expect(insideHome(join(user.home, 'x'), join(base, 'no-such-home'))).toBe(false);
  });

  it('compares Windows paths as Windows does', () => {
    const under = (path: string): boolean => isUnder('C:\\Users\\ana', path, win32);
    expect(under('C:\\Users\\ana\\.config\\rein')).toBe(true);
    expect(under('c:\\users\\ANA\\x')).toBe(true);
    expect(under('C:\\Users\\ana')).toBe(true);
    expect(under('C:\\Users\\ana2\\x')).toBe(false);
    expect(under('C:\\Users')).toBe(false);
    expect(under('D:\\Users\\ana\\x')).toBe(false);
  });

  it('writes a deny rule for a Windows path as Claude Code matches it', () => {
    expect(absoluteRulePath('C:\\Users\\a\\.env')).toBe('//c/Users/a/.env');
    expect(absoluteRulePath('D:/work/repo/')).toBe('//d/work/repo');
    expect(absoluteRulePath('/home/a/.env')).toBe('//home/a/.env');
    expect(absoluteRulePath('/home/a/back\\slash')).toBe('//home/a/back\\slash');
  });

  it('writes a network path and the long forms in the same way', () => {
    expect(absoluteRulePath('\\\\server\\share\\repo\\.env.local')).toBe('//server/share/repo/.env.local');
    expect(absoluteRulePath('//server/share/repo/.env.local')).toBe('//server/share/repo/.env.local');
    expect(absoluteRulePath('\\\\wsl.localhost\\Ubuntu\\home\\a\\')).toBe('//wsl.localhost/Ubuntu/home/a');
    expect(absoluteRulePath('\\\\?\\C:\\Users\\a\\.env')).toBe('//c/Users/a/.env');
    expect(absoluteRulePath('\\\\?\\UNC\\server\\share\\a\\.env')).toBe('//server/share/a/.env');
  });
});

describe('adding and starting a profile on Windows', () => {
  it('says that a project is outside the user folder before the key is asked', async () => {
    onPlatform('win32');
    const w = profileSetup();
    const prompter = scripted(['anthropic', '', '', '', '', 'none', 'helper', KEY, false, false]);
    const ask = prompter.password;
    let before = '';
    prompter.password = (message, options) => {
      before = w.lines.join('\n');
      return ask(message, options);
    };
    await addProfile(w.io({ terminal: true, prompter }), 'acme', { models: {}, overwrite: false, url: URL_A, where: 'project' });
    expect(before).toContain('it is outside your user folder');
  });

  it('builds no key helper for a profile that has none, so its path stops nothing', () => {
    onPlatform('win32');
    const w = world();
    const config = join(user.home, '100%');
    const env = { ...GIT_ENV, HOME: user.home, XDG_CONFIG_HOME: config, XDG_STATE_HOME: join(base, 'state'), CLAUDE_CONFIG_DIR: join(base, 'claude') };
    const start = () => startProfileSession({ cwd: w.root, env, flags: { name: 'env' }, passthrough: [], texts: MENU_TEXTS.en, say: () => {} });
    w.put(join(config, 'rein', 'profiles.env'), `${PROFILE}REIN_KEY_MODE=token\n`);
    expect(start()?.mode).toBe('token');
    w.put(join(config, 'rein', 'profiles.env'), PROFILE);
    expect(start).toThrow(/cannot run the key helper/);
  });
});

describe('the command of the key helper for cmd.exe', () => {
  const NODE = 'C:\\Program Files (x86)\\nodejs\\node.exe';
  const SCRIPT = "C:\\Users\\Zé d'Ávila\\rein\\hooks\\env-key.js";
  const FILE = 'C:\\Users\\a\\.config\\rein\\profiles.env';
  const BAD = ['"', '%', '!', '&', '|', '<', '>', '^', '\n', '\r', '\u0007', '\u0085'];

  /** What the refusal says, in `lang`. */
  function refusal(run: () => unknown, lang: 'en' | 'pt-BR' = 'en'): string {
    try {
      run();
    } catch (err) {
      return (err as { localized: (texts: unknown) => string }).localized(MENU_TEXTS[lang]);
    }
    throw new Error('not refused');
  }

  it('puts every word in double quotes, spaces, parentheses, apostrophes and accents included', () => {
    expect(envKeyCommand([FILE], ORIGIN_A, 'env', NODE, SCRIPT, 'win32')).toBe(`"${NODE}" "${SCRIPT}" "${FILE}" "${ORIGIN_A}" "env"`);
    expect(apiKeyCommand(FILE, '', NODE, SCRIPT, 'win32')).toBe(`"${NODE}" "${SCRIPT}" "${FILE}" ""`);
  });

  it('refuses a path that double quotes do not keep, and names it', () => {
    for (const bad of BAD) {
      const path = `C:\\Users\\a${bad}b\\profiles.env`;
      // Named with its control characters written out, so that no terminal obeys them.
      const named = path.replace(/\p{Cc}/gu, (char) => `\\x${char.charCodeAt(0).toString(16).padStart(2, '0')}`);
      expect(refusal(() => envKeyCommand([path], ORIGIN_A, 'env', NODE, SCRIPT, 'win32'))).toContain(named);
      expect(refusal(() => apiKeyCommand(path, URL_A, NODE, SCRIPT, 'win32'))).toContain(named);
    }
    // A backslash at the end would escape the closing quote.
    expect(() => apiKeyCommand('C:\\Users\\a\\', URL_A, NODE, SCRIPT, 'win32')).toThrow();
    expect(() => envKeyCommand([FILE], ORIGIN_A, 'env', 'C:\\100%\\node.exe', SCRIPT, 'win32')).toThrow();
  });

  it('refuses such an address without printing it', () => {
    for (const bad of BAD) {
      const address = `https://secret${bad}token.example.com`;
      for (const lang of ['en', 'pt-BR'] as const) {
        const said = refusal(() => apiKeyCommand(FILE, address, NODE, SCRIPT, 'win32'), lang);
        expect(said).toContain('ANTHROPIC_BASE_URL');
        expect(said).toContain(FILE);
        expect(said).not.toContain('secret');
      }
      const said = refusal(() => envKeyCommand([FILE], address, 'acme', NODE, SCRIPT, 'win32'));
      expect(said).toContain('the address of profile acme');
      expect(said).not.toContain('secret');
    }
  });

  it('shows the helper of rein in a printed command, and hides any other', () => {
    const shown = (apiKeyHelper: string) => (JSON.parse(shownSettings(JSON.stringify({ apiKeyHelper }))) as { apiKeyHelper: string }).apiKeyHelper;
    const own = envKeyCommand(['C:\\Users\\ana\\profiles.env'], ORIGIN_A, 'env', 'C:\\Program Files\\nodejs\\node.exe', undefined, 'win32');
    expect(shown(own)).toBe(own);
    expect(shown(`"C:\\node.exe" "C:\\tools\\mine.js" "${KEY}"`)).toBe('<hidden>');
    // A script of the user's that is only named as rein's is.
    expect(shown(`"C:\\node.exe" "C:\\tools\\hooks\\env-key.js" "${KEY}"`)).toBe('<hidden>');
    expect(shown(`echo ${KEY}`)).toBe('<hidden>');
  });

  it('is the same command for sh as before', () => {
    expect(apiKeyCommand("/home/me/it's/settings.json", 'https://gw.example.com/?a=1&b=%20', '/usr/bin/node', '/opt/rein/api-key.js', 'linux')).toBe(`/usr/bin/node /opt/rein/api-key.js '/home/me/it'\\''s/settings.json' 'https://gw.example.com/?a=1&b=%20'`);
  });
});
