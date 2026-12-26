/**
 * One project, one key on Windows: `c:\…` and `C:\…`, or other capitals, are one folder. The platform and the disk's
 * names are stood in, so the run that measures coverage passes through the Windows rules; the last block runs on a
 * real Windows disk.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { projectKey } from '../src/context.js';
import { goneProjectKey, linkProject, lookupProject } from '../src/project.js';
import { IGNORES_CAPITALS } from './fakes/machine.js';
import { tmpDir } from './fakes/tmp.js';

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  return { ...actual, realpathSync: Object.assign(vi.fn(actual.realpathSync), { native: vi.fn(actual.realpathSync.native) }) };
});

const real = process.platform;
const onPlatform = (platform: NodeJS.Platform): void => void Object.defineProperty(process, 'platform', { value: platform, configurable: true });
const onDisk = vi.mocked(realpathSync.native) as unknown as ReturnType<typeof vi.fn>;
afterEach(() => {
  onPlatform(real);
  vi.clearAllMocks();
});

/** A config folder of the user's, and ways to write and read what a key holds. */
function config(base: string) {
  const env = { XDG_CONFIG_HOME: join(base, 'config') };
  const projects = join(env.XDG_CONFIG_HOME, 'rein', 'projects');
  const file = (key: string) => join(projects, key, 'project.json');
  const save = (key: string, record: object | undefined, when = new Date('2026-01-01')) => {
    mkdirSync(join(projects, key, 'context'), { recursive: true });
    writeFileSync(join(projects, key, 'context', 'all.md'), key);
    if (!record) return;
    writeFileSync(file(key), JSON.stringify(record));
    utimesSync(file(key), when, when);
  };
  const record = (key: string) => JSON.parse(readFileSync(file(key), 'utf8')) as { path?: string };
  return { env, projects, save, record };
}

/** A project typed as `SHOP` that the disk, stood in, calls `shop`. */
function world() {
  const base = realpathSync(tmpDir('rein-key-'));
  const [typed, disk] = [join(base, 'SHOP'), join(base, 'shop')];
  mkdirSync(typed);
  onPlatform('win32');
  onDisk.mockImplementation((path: string) => path.replace(/\/shop$/i, '/shop'));
  return { base, typed, disk, ...config(base) };
}

describe.skipIf(real === 'win32')('the key of a project on Windows', () => {
  it('is the same however the folder is typed, and what another spelling saved is found', () => {
    const { typed, disk, env, save } = world();
    expect(lookupProject(typed, env)).toMatchObject({ root: disk, key: projectKey(disk), recorded: false, warnings: [] });
    save('shop-old', { path: join(typed, '..', 'Shop') });
    expect(lookupProject(typed, env)).toMatchObject({ key: 'shop-old', recorded: true, warnings: [] });
    onPlatform('linux');
    expect(lookupProject(typed, env)).toMatchObject({ recorded: false, warnings: [] });
  });

  it('says so when two were saved, takes the one of this spelling, and merges nothing', () => {
    const { typed, disk, env, save, record, projects } = world();
    save('shop-new', { path: typed.replace('SHOP', 'Shop') }, new Date('2026-06-01'));
    save('shop-exact', { path: disk });
    const found = lookupProject(typed, env);
    expect(found.key).toBe('shop-exact');
    expect(found.warnings).toEqual([expect.stringContaining('shop-exact, shop-new')]);
    expect(found.warnings[0]).toContain('rein context link <key>');

    linkProject(typed, 'shop-new', env);
    expect(lookupProject(typed, env)).toMatchObject({ key: 'shop-new', warnings: [] });
    expect(record('shop-new').path).toBe(disk);
    expect(record('shop-exact').path).toBeUndefined();
    expect(readFileSync(join(projects, 'shop-exact', 'context', 'all.md'), 'utf8')).toBe('shop-exact');
  });

  it('takes the one written last when none has this spelling', () => {
    const { typed, env, save } = world();
    save('shop-a', { path: typed.replace('SHOP', 'Shop') });
    save('shop-b', { path: typed.replace('SHOP', 'sHop') }, new Date('2026-06-01'));
    expect(lookupProject(typed, env).key).toBe('shop-b');
  });

  it('links a key whose folder is this one under another spelling', () => {
    const { base, typed, disk, env, save, record } = world();
    mkdirSync(join(base, 'Shop'), { recursive: true });
    save('shop-other', { path: join(base, 'Shop') });
    linkProject(typed, 'shop-other', env);
    expect(record('shop-other').path).toBe(disk);
  });

  it('gives a folder that is gone its own key, recorded under any capitals, never that of a folder above', () => {
    const { base, env, save } = world();
    mkdirSync(join(base, 'parent', '.git'), { recursive: true });
    const child = join(base, 'parent', 'child');
    save('parent-key', { path: join(base, 'parent') });
    expect(goneProjectKey(child, env)).toBe(projectKey(child));
    save('child-key', { path: join(base, 'parent', 'Child') });
    expect(goneProjectKey(child, env)).toBe('child-key');
    onPlatform('linux');
    expect(goneProjectKey(child, env)).toBe(projectKey(child));
  });

  it('finds what was saved through a drive the disk names otherwise, as a subst or mapped one', () => {
    const { base, env, save, record } = world();
    const [through, held] = [join(base, 'R', 'shop'), join(base, 'C', 'shop')];
    mkdirSync(through, { recursive: true });
    mkdirSync(held, { recursive: true });
    onDisk.mockImplementation((path: string) => path.replace('/R/', '/C/'));
    save('shop-subst', { path: through });
    expect(lookupProject(through, env)).toMatchObject({ root: held, key: 'shop-subst', recorded: true, warnings: [] });
    // Linked through the same drive: the owner is this folder, and the record takes the disk's name.
    linkProject(through, 'shop-subst', env);
    expect(record('shop-subst').path).toBe(held);
    expect(lookupProject(through, env).key).toBe('shop-subst');
  });

  it('asks the disk about no record the text rules out, so one on a share that is gone costs nothing', () => {
    const { typed, env, save } = world();
    const share = '\\\\server\\share\\proj';
    save('proj-share', { path: share });
    save('other-short', { path: 'D:/code/LONGNA~1' });
    save('mine', {});
    lookupProject(typed, env);
    linkProject(typed, 'mine', env);
    const asked = onDisk.mock.calls.map(([path]) => path);
    expect(asked).not.toContain(share);
    expect(asked).not.toContain('D:/code/LONGNA~1');
  });

  it('finds a record with a short name on the drive of the folder', () => {
    const { typed, env, save } = world();
    onDisk.mockImplementation((path: string) => path.replace(/\/SHOP$/, '').replace(/^.*(LONGNA~1|SHOP)?$/, 'C:/code/LongName'));
    save('long-short', { path: 'c:/code/LONGNA~1' });
    expect(lookupProject(typed, env)).toMatchObject({ root: 'C:/code/LongName', key: 'long-short', recorded: true });
  });

  it.skipIf(IGNORES_CAPITALS)('keeps apart two folders that differ in capitals alone, where the disk tells them apart', () => {
    const { base, env, save, record } = world();
    onDisk.mockImplementation((path: string) => path);
    mkdirSync(join(base, 'App'));
    mkdirSync(join(base, 'app'));
    save('app-upper', { path: join(base, 'App') });
    expect(lookupProject(join(base, 'app'), env)).toMatchObject({ recorded: false, warnings: [] });
    expect(() => linkProject(join(base, 'app'), 'app-upper', env)).toThrow(/belongs to/);
    expect(record('app-upper').path).toBe(join(base, 'App'));
  });

  it('links although a record under another spelling cannot be read, and leaves that one', () => {
    const { typed, env, save, projects } = world();
    save(projectKey(typed), undefined);
    writeFileSync(join(projects, projectKey(typed), 'project.json'), 'not json');
    save('mine', {});
    linkProject(typed, 'mine', env);
    expect(lookupProject(typed, env).key).toBe('mine');
    expect(readFileSync(join(projects, projectKey(typed), 'project.json'), 'utf8')).toBe('not json');
  });

  it('finds a folder without a record under the key of another spelling, and says so when there are two', () => {
    const { typed, disk, env, save, projects } = world();
    const [loose, own] = [projectKey(typed), projectKey(disk)];
    save(loose, undefined);
    expect(lookupProject(typed, env)).toMatchObject({ key: loose, recorded: false, warnings: [] });
    save(own, { path: disk });
    expect(lookupProject(typed, env).warnings).toEqual([expect.stringContaining(`${own}, ${loose}`)]);
    // An empty folder holds nothing to tell of.
    mkdirSync(join(projects, 'empty'), { recursive: true });
    linkProject(typed, own, env);
    expect(lookupProject(typed, env)).toMatchObject({ key: own, warnings: [] });
    expect(existsSync(join(projects, loose, 'context', 'all.md'))).toBe(true);
  });
});

describe.skipIf(real !== 'win32')('the key of a project on a Windows disk', () => {
  it('is one for c:\\ and C:\\ and other capitals, and finds what was saved under either', () => {
    const base = realpathSync.native(tmpDir('rein-key-'));
    const repo = join(base, 'shop');
    mkdirSync(join(repo, '.rein'), { recursive: true });
    const lower = repo[0]!.toLowerCase() + repo.slice(1);
    const { env, save } = config(base);
    const key = lookupProject(repo, env).key;
    for (const typed of [lower, repo.toUpperCase()]) expect(lookupProject(typed, env).key).toBe(key);
    // As an earlier rein saved it, from a terminal at c:\.
    save('shop-old', { path: lower });
    for (const typed of [repo, lower]) expect(lookupProject(typed, env)).toMatchObject({ key: 'shop-old', recorded: true });
  });
});
