import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { copyNewFile, openPlain, safeRead, writeFileAtomic, writeNewFile, type OpenMode, type OpenPorts } from '../src/fs-util.js';
import { tmpDir } from './fakes/tmp.js';

// rein opens no link (CWE-59). The Windows job of the checks is what proves it there, with that system's own links.

// As it is, except where a test says what one call to `fstatSync` gives.
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, fstatSync: vi.fn(fs.fstatSync) };
});

/** False where this user may not create a link to a file: Windows without Developer Mode. */
const fileLinks = ((): boolean => {
  try {
    const dir = tmpDir('rein-link-probe-');
    writeFileSync(join(dir, 'file'), '');
    symlinkSync(join(dir, 'file'), join(dir, 'link'));
    return true;
  } catch {
    return false;
  }
})();

// Native Windows has no O_NOFOLLOW: `platform: 'win32'` takes that path everywhere, with the links of this machine.
describe.each([...new Set<NodeJS.Platform>([process.platform, 'win32'])])('opening without following a link, as on %s', (platform) => {
  let dir: string;
  let outside: string;
  let file: string;
  let target: string;
  const ports = { platform };
  const codeOf = (run: () => unknown): string | undefined => {
    try {
      run();
      return undefined;
    } catch (err) {
      return (err as NodeJS.ErrnoException).code;
    }
  };
  const open = (path: string, mode: OpenMode, more: OpenPorts = ports): void => closeSync(openPlain(path, mode, 0o600, more));
  const append = (path: string, text: string, more: OpenPorts = ports): void => {
    const fd = openPlain(path, 'append', 0o600, more);
    try {
      writeSync(fd, text);
    } finally {
      closeSync(fd);
    }
  };

  beforeEach(() => {
    dir = tmpDir('rein-plain-');
    outside = tmpDir('rein-plain-outside-');
    file = join(dir, 'a.txt');
    target = join(outside, 'victim.txt');
    writeFileSync(target, 'untouched');
  });

  it('reads a file, and says when there is none', () => {
    writeFileSync(file, 'text');
    expect(safeRead(file, 100, ports)).toEqual({ text: 'text' });
    expect(safeRead(join(dir, 'none'), 100, ports)).toEqual({ unreadable: 'missing' });
    expect(safeRead(dir, 100, ports)).toEqual({ unreadable: 'not-a-file' });
  });

  it('appends to a file, and creates it when there is none', () => {
    append(file, 'one\n');
    append(file, 'two\n');
    expect(readFileSync(file, 'utf8')).toBe('one\ntwo\n');
  });

  it('writes and copies only where there is nothing', () => {
    writeNewFile(file, 'first', 0o600, ports);
    expect(codeOf(() => writeNewFile(file, 'second', 0o600, ports))).toBe('EEXIST');
    expect(readFileSync(file, 'utf8')).toBe('first');
    const copy = join(dir, 'copy');
    copyNewFile(file, copy, ports);
    expect(readFileSync(copy, 'utf8')).toBe('first');
    expect(codeOf(() => copyNewFile(target, copy, ports))).toBe('EEXIST');
    expect(readFileSync(copy, 'utf8')).toBe('first');
  });

  it('leaves no half of a copy that fails', () => {
    // A folder opens and cannot be read.
    mkdirSync(file);
    const copy = join(dir, 'copy');
    expect(() => copyNewFile(file, copy, ports)).toThrow();
    expect(existsSync(copy)).toBe(false);
  });

  it('takes a junction, which needs no privilege on Windows, for a link', () => {
    const junction = join(dir, 'junction');
    symlinkSync(outside, junction, 'junction');
    expect(codeOf(() => open(junction, 'append'))).toBeDefined();
    expect(codeOf(() => writeNewFile(junction, 'x', 0o600, ports))).toBe('EEXIST');
    const read = safeRead(junction, 100, ports);
    expect(read).toHaveProperty('unreadable');
    expect(readdirSync(outside)).toEqual(['victim.txt']);
  });

  describe.skipIf(!fileLinks)('with a link to a file', () => {
    it('neither reads nor writes through it', () => {
      symlinkSync(target, file);
      expect(safeRead(file, 100, ports)).toEqual({ unreadable: 'link' });
      expect(codeOf(() => append(file, 'more'))).toBe('ELOOP');
      expect(codeOf(() => writeNewFile(file, 'new', 0o600, ports))).toBe('EEXIST');
      expect(codeOf(() => copyNewFile(join(outside, 'victim.txt'), file, ports))).toBe('EEXIST');
      expect(readFileSync(target, 'utf8')).toBe('untouched');
    });

    it('creates nothing at the target of a link to nothing', () => {
      const nowhere = join(outside, 'nowhere');
      symlinkSync(nowhere, file);
      expect(codeOf(() => append(file, 'more'))).toBe('ELOOP');
      expect(codeOf(() => writeNewFile(file, 'new', 0o600, ports))).toBe('EEXIST');
      expect(codeOf(() => copyNewFile(target, file, ports))).toBe('EEXIST');
      expect(existsSync(nowhere)).toBe(false);
    });

    it('is replaced by an atomic write, which leaves its target alone', () => {
      symlinkSync(target, file);
      writeFileAtomic(file, 'new');
      expect(lstatSync(file).isFile()).toBe(true);
      expect(readFileSync(file, 'utf8')).toBe('new');
      expect(readFileSync(target, 'utf8')).toBe('untouched');
    });
  });
});

describe.skipIf(!fileLinks)('a file changed between the look and the open, which Windows cannot rule out', () => {
  let file: string;
  let target: string;
  beforeEach(() => {
    const dir = tmpDir('rein-swap-');
    file = join(dir, 'a.txt');
    target = join(tmpDir('rein-swap-outside-'), 'victim.txt');
    writeFileSync(target, 'untouched');
  });

  /** An open that runs `change` first, `times` times. */
  const after = (change: () => void, times = 1): OpenPorts => {
    let left = times;
    return {
      platform: 'win32',
      open: (...args: Parameters<typeof openSync>) => {
        if (left-- > 0) change();
        return openSync(...args);
      },
    };
  };
  const linkTo = (to: string) => () => {
    rmSync(file, { force: true });
    symlinkSync(to, file);
  };
  const replace = () => {
    writeFileSync(`${file}.new`, 'newer');
    renameSync(`${file}.new`, file);
  };

  it('is refused when a link took its place, and nothing is written to the target', () => {
    writeFileSync(file, 'mine');
    expect(safeRead(file, 100, after(linkTo(target)))).toEqual({ unreadable: 'link' });
    rmSync(file);
    writeFileSync(file, 'mine');
    expect(() => openPlain(file, 'append', 0o600, after(linkTo(target)))).toThrow(expect.objectContaining({ code: 'ELOOP' }));
    expect(readFileSync(target, 'utf8')).toBe('untouched');
  });

  it('gets no content through a link to nothing that appears before an exclusive creation', () => {
    const nowhere = `${target}.nowhere`;
    for (const mode of ['create', 'append'] as const) {
      expect(() => openPlain(file, mode, 0o600, after(linkTo(nowhere)))).toThrow();
      // Windows itself creates the target of such a link, empty; Linux creates nothing.
      expect(existsSync(nowhere)).toBe(process.platform === 'win32');
      expect(existsSync(nowhere) ? readFileSync(nowhere, 'utf8') : '').toBe('');
      rmSync(nowhere, { force: true });
      rmSync(file);
    }
  });

  it('is read again when another writer replaced it, and given up after a few times', () => {
    writeFileSync(file, 'mine');
    expect(safeRead(file, 100, after(replace))).toEqual({ text: 'newer' });
    expect(() => openPlain(file, 'read', undefined, after(replace, 100))).toThrow(expect.objectContaining({ code: 'ECHANGED' }));
  });
});

describe('when the look after the open fails, on Windows', () => {
  const ports = { platform: 'win32' } as const;
  const noNumber = { ino: 0n, isFile: () => true } as unknown as ReturnType<typeof fstatSync>;
  const failing = () => {
    throw Object.assign(new Error('EIO'), { code: 'EIO' });
  };

  it.each([
    ['the file system gives no file number', 'ENOFILEID', () => vi.mocked(fstatSync).mockReturnValueOnce(noNumber)],
    ['fstat fails', 'EIO', () => vi.mocked(fstatSync).mockImplementationOnce(failing)],
  ])('says so when %s, and removes only what it made', (_, code, arrange) => {
    const file = join(tmpDir('rein-nofile-'), 'a.lock');
    const thrown = expect.objectContaining({ code });
    arrange();
    expect(() => openPlain(file, 'create', 0o600, ports)).toThrow(thrown);
    expect(existsSync(file)).toBe(false);
    writeFileSync(file, 'mine');
    arrange();
    expect(() => openPlain(file, 'read', undefined, ports)).toThrow(thrown);
    expect(readFileSync(file, 'utf8')).toBe('mine');
  });
});
