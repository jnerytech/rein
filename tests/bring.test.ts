/** What comes in from the person's own setup (ADR 0036, section 3): the project's list, whether it is believed, and what is found to bring. */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bringDir, readBringList, writeBringList } from '../src/bring.js';
import { foundFor, ownServers } from '../src/bring-found.js';
import { contextFolder } from '../src/context.js';
import { reinConfigDir } from '../src/locations.js';
import { POSIX_MODES, stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const KEY = 'sk-fake-user-key-1234';
const GUARD = { matcher: 'Bash', hooks: [{ type: 'command', command: '~/bin/no-force-push.sh --token=abc' }] };

/** A repository with one commit and the person's Claude Code folder with `files`, each path below it. */
function world(files: Record<string, string | object> = {}) {
  const above = tmpDir('rein-bring-');
  const home = join(above, 'home');
  const repo = join(above, 'repo');
  const claude = join(home, '.claude');
  const put = (path: string, value: string | object) => write(join(claude, path), typeof value === 'string' ? value : JSON.stringify(value));
  mkdirSync(repo);
  sh(repo, 'init', '-q');
  sh(repo, 'commit', '-q', '--allow-empty', '-m', 'one');
  mkdirSync(claude, { recursive: true });
  for (const [path, value] of Object.entries(files)) put(path, value);
  stubHome(home);
  // The tests share a config folder: what is written for every project would reach the others.
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  const env = process.env;
  const file = () => join(bringDir(repo, env), 'list.json');
  return { above, home, repo, claude, env, put, file, found: () => foundFor(repo, env), of: (name: string) => foundFor(repo, env).things.find((one) => one.name === name)! };
}

const skill = (description: string) => `---\nname: x\ndescription: ${description}\n---\nDo it.\n`;
const LIST = { answered: true, asked: 1, items: [], left: [] };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the project's list", () => {
  it('comes back as it was kept, in a private file', () => {
    const { repo, env, file } = world();
    expect(readBringList(repo, env)).toMatchObject({ answered: false, asked: 0 });
    expect(writeBringList(repo, env, LIST)).toBe(true);
    expect(readBringList(repo, env)).toEqual(LIST);
    expect(readFileSync(file(), 'utf8')).toContain('"first"');
  });

  it.each<[string, (w: ReturnType<typeof world>) => void]>([
    ['a link', ({ file, above }) => { renameSync(file(), join(above, 'list.json')); symlinkSync(join(above, 'list.json'), file()); }],
    ['one with an entry that is not of rein', ({ file }) => writeFileSync(file(), JSON.stringify({ ...JSON.parse(readFileSync(file(), 'utf8')), items: [{ kind: 'all', name: 'x', from: '', for: 'me', at: '', hash: '' }] }))],
    ['one that is not JSON', ({ file }) => writeFileSync(file(), '{')],
    ['one of another folder', ({ file }) => writeFileSync(file(), readFileSync(file(), 'utf8').replace(/"project": "[^"]*"/, '"project": "/other"'))],
    ['one of another repository in the same place', ({ repo }) => { rmSync(join(repo, '.git'), { recursive: true }); sh(repo, 'init', '-q'); sh(repo, 'commit', '-q', '--allow-empty', '-m', 'other'); }],
    ['one from before the project had a remote', ({ repo }) => sh(repo, 'remote', 'add', 'origin', 'https://example.com/a/b.git')],
  ])('counts as not answered: %s', (_name, spoil) => {
    const w = world();
    writeBringList(w.repo, w.env, LIST);
    spoil(w);
    expect(readBringList(w.repo, w.env).answered).toBe(false);
  });

  it.skipIf(!POSIX_MODES)('counts as not answered when others can read it or write beside it', () => {
    const { repo, env, file } = world();
    writeBringList(repo, env, LIST);
    chmodSync(file(), 0o644);
    expect(readBringList(repo, env).answered).toBe(false);
    chmodSync(file(), 0o600);
    chmodSync(bringDir(repo, env), 0o770);
    expect(readBringList(repo, env).answered).toBe(false);
  });

  it('is neither read nor kept inside the repository', () => {
    const { repo, env, file } = world();
    writeBringList(repo, env, LIST);
    const text = readFileSync(file(), 'utf8');
    vi.stubEnv('XDG_CONFIG_HOME', join(repo, 'config'));
    expect(writeBringList(repo, env, LIST)).toBe(false);
    write(file(), text);
    chmodSync(file(), 0o600);
    expect(readBringList(repo, env).answered).toBe(false);
  });

  it('goes on once the project has more commits, and asks again after the first one', () => {
    const { repo, env } = world();
    writeBringList(repo, env, LIST);
    sh(repo, 'commit', '-q', '--allow-empty', '-m', 'two');
    expect(readBringList(repo, env).answered).toBe(true);
    rmSync(join(repo, '.git'), { recursive: true });
    sh(repo, 'init', '-q');
    writeBringList(repo, env, LIST);
    expect(readBringList(repo, env).answered).toBe(true);
    sh(repo, 'commit', '-q', '--allow-empty', '-m', 'one');
    expect(readBringList(repo, env).answered).toBe(false);
  });
});

describe('what there is to bring', () => {
  it('is each thing by its kind and name, with what it says of itself', () => {
    const { found, env, put } = world({
      'settings.json': { hooks: { PreToolUse: [GUARD, GUARD], SessionStart: [GUARD] } },
      'skills/release/SKILL.md': skill('"Writes the notes"'),
      'skills/folded/SKILL.md': skill('>\n  Two\n  lines'),
      'skills/synced/acc/pdf/SKILL.md': skill('Reads PDF'),
      'agents/deep/tester.md': skill('Tests'),
      'commands/ship.md': 'Ship it',
      'CLAUDE.md': 'one\ntwo\n',
      'rules/ts.md': 'x',
    });
    put('../.claude.json', { mcpServers: { db: { command: 'psql', env: { PASSWORD: KEY } }, docs: { url: `https://x.example/?key=${KEY}` }, 'rein-team-1': { command: 'x' } }, claudeAiMcpEverConnected: ['a', 'b'] });
    write(join(contextFolder(reinConfigDir(env)), 'all.md'), 'Be brief\n');
    const { things } = found();
    expect(things.map(({ kind, name, about, isGuard, runs, count }) => [kind, name, about, isGuard, runs ?? count])).toEqual([
      ['hook', 'PreToolUse (Bash): ~/bin/no-force-push.sh', '', true, undefined],
      ['hook', 'PreToolUse (Bash): ~/bin/no-force-push.sh #2', '', true, undefined],
      ['hook', 'SessionStart (Bash): ~/bin/no-force-push.sh', '', false, undefined],
      ['server', 'db', '', false, 'program'],
      ['server', 'docs', '', false, 'address'],
      ['instructions', 'all.md', '', false, 1],
      ['skill', 'folded', 'Two lines', false, 7],
      ['skill', 'release', 'Writes the notes', false, 5],
      ['agent', 'deep/tester', 'Tests', false, 5],
      ['command', 'ship', '', false, 1],
      ['claude-md', 'CLAUDE.md', '', false, 2],
      ['claude-md', 'rules/ts.md', '', false, 1],
      ['account-skill', 'pdf', 'Reads PDF', false, 5],
      ['connectors', 'claude.ai', '', false, 2],
    ]);
    // Neither a value, nor a hash of what holds one.
    expect(JSON.stringify(things)).not.toMatch(/sk-fake|token|hash|[0-9a-f]{64}/);
  });

  it.each([
    ['API_KEY=abc check', 'command'],
    ['bash ~/bin/check.sh s3cret', '~/bin/check.sh'],
    ['bash -c "check s3cret"', 'bash'],
    ['"/opt/my tools/check" s3cret', '/opt/my tools/check'],
    [`${KEY.replace('fake-user-key-1234', 'ant-api03-abcdefghijklmnopqrstuvwxyz')} x`, 'command'],
  ])('names the hook "%s" by its program alone', (command, name) => {
    const { found } = world({ 'settings.json': { hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } } });
    expect(found().things[0]!.name).toBe(`Stop: ${name}`);
  });

  it('says of a guard whether the list has it, and takes a changed one for new', () => {
    const { found, of, put } = world({ 'settings.json': { hooks: { PreToolUse: [GUARD], Stop: [GUARD] } } });
    const [push, stop] = found().things.map(({ name }) => name) as [string, string];
    expect(of(push).decision).toBe('unanswered');
    expect(found().answer([{ kind: 'hook', name: push }])).toBe(true);
    expect([of(push).decision, of(stop).decision, found().answered]).toEqual(['in', 'out', true]);
    put('settings.json', { hooks: { PreToolUse: [GUARD], Stop: [{ ...GUARD, hooks: [{ type: 'command', command: '~/bin/no-force-push.sh --more' }] }], PostToolUse: [GUARD] } });
    expect([of(push).decision, of(stop).decision, of('PostToolUse (Bash): ~/bin/no-force-push.sh').decision]).toEqual(['in', 'new', 'new']);
    found().remove({ kind: 'hook', name: push });
    expect(of(push).decision).toBe('out');
  });

  it('says when the original of a copy changed, and when one is gone', () => {
    const { found, of, put, claude } = world({ 'skills/a/SKILL.md': skill('A'), 'skills/a/more.md': 'x' });
    expect(found().add({ kind: 'skill', name: 'a' }, 'everyone')).toBe(true);
    expect(of('a')).toMatchObject({ decision: 'in', for: 'everyone', changed: false, gone: false });
    put('skills/a/more.md', 'y');
    expect(of('a').changed).toBe(true);
    rmSync(join(claude, 'skills', 'a'), { recursive: true });
    expect(of('a')).toMatchObject({ decision: 'in', gone: true });
    expect(found().answered).toBe(false);
  });

  it('takes the program of a server as one path, with a space in it', () => {
    const { found, above, put } = world();
    const there = join(above, 'My App', 'srv');
    write(there, '');
    put('../.claude.json', { mcpServers: { a: { command: there }, b: { command: join(above, 'My App', 'gone') }, c: { command: 'npx' } } });
    expect(found().things.map(({ name, why }) => [name, why])).toEqual([['a', undefined], ['b', 'program'], ['c', undefined]]);
  });

  it.skipIf(process.platform === 'win32')('follows a link of the person, to a file and to a folder', () => {
    const { found, above, claude } = world({ 'agents/x.md': 'x' });
    write(join(above, 'dotfiles', 'a', 'SKILL.md'), skill('A'));
    mkdirSync(join(claude, 'skills'));
    symlinkSync(join(above, 'dotfiles', 'a'), join(claude, 'skills', 'a'));
    symlinkSync(join(above, 'dotfiles', 'a', 'SKILL.md'), join(claude, 'agents', 'b.md'));
    expect(found().things.map(({ kind, name, about }) => [kind, name, about])).toEqual([['skill', 'a', 'A'], ['agent', 'b', 'A'], ['agent', 'x', '']]);
  });

  it('counts the times the screen was left, and takes no text by name', () => {
    const { found } = world({ 'skills/a/SKILL.md': skill('A') });
    found().leave();
    found().leave();
    expect(found()).toMatchObject({ asked: 2, answered: false });
    expect(() => found().answer([{ kind: 'skill', name: 'a' }])).toThrow('by its copy');
    expect(() => found().add({ kind: 'skill', name: 'b' })).toThrow('there is no skill b');
  });

  it("takes the person's own server for this project over the one for all", () => {
    const { repo, env, put } = world();
    put('../.claude.json', { mcpServers: { db: { command: 'all' } }, projects: { [repo]: { mcpServers: { db: { command: '/no/such/db' } } } } });
    expect(ownServers(repo, env).get('db')).toEqual({ command: '/no/such/db' });
    expect(foundFor(repo, env).things).toMatchObject([{ kind: 'server', name: 'db', why: 'program' }]);
  });

  it('reads the names of 300 skills in well under a second', () => {
    const { found } = world(Object.fromEntries(Array.from({ length: 300 }, (_, at) => [`skills/s${at}/SKILL.md`, skill('A')])));
    const start = performance.now();
    expect(found().things).toHaveLength(300);
    const took = performance.now() - start;
    // The aim is 100 ms; a busy machine takes longer.
    expect(took, `${Math.round(took)} ms`).toBeLessThan(1000);
  });
});
