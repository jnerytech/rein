/** The installation a start makes by itself (ADR 0026, section 4), as a session with a persona opens from a terminal. */
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openSessionProject } from '../../src/session-project.js';
import { SCRIPT_PATH, SKILL_FILES } from '../../src/memory/install.js';
import { installAtStart, type MemoryIo, startMemory } from '../../src/memory/start.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { noteText } from '../../src/notes.js';
import { POSIX_MODES } from '../fakes/machine.js';
import { loseObject, partialBy, sh, signHead, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const TEXTS = MENU_TEXTS.en.memory;
const LOCAL = '.claude/settings.local.json';
const SKILL = SKILL_FILES[0]![0];

/** A repository with one commit and rein's folders outside it; no terminal answers. `shown`: git sees `.rein/`. */
function sandbox({ shown = false } = {}) {
  const base = realpathSync(tmpDir('rein-at-start-'));
  const root = join(base, 'shop');
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), CLAUDE_CONFIG_DIR: join(base, 'claude') };
  write(join(root, 'README.md'), 'shop\n');
  sh(root, 'init', '-q', '-b', 'main');
  if (shown) write(join(root, '.rein', '.gitignore'), '# mine\n');
  sh(root, 'add', '.');
  sh(root, 'commit', '-q', '-m', 'start');
  const said: string[] = [];
  return {
    base,
    root,
    env,
    said,
    start: (passthrough: string[] = [], more: NodeJS.ProcessEnv = {}) => installAtStart(root, { ...env, ...more }, TEXTS, passthrough, (line) => said.push(line)),
    has: (path: string) => existsSync(join(root, path)),
  };
}

afterEach(() => vi.restoreAllMocks());

describe('a start', () => {
  it('installs once, with no question, and says how to undo it', () => {
    const t = sandbox();
    t.start();
    expect(t.said).toEqual([`rein: ${TEXTS.install.done(true)}`]);
    expect(t.said[0]).toContain('`rein memory uninstall`');
    expect(t.has(LOCAL)).toBe(true);
    expect(t.has(SKILL)).toBe(true);
    expect(sh(t.root, 'status', '--porcelain')).toBe('');
  });

  it('changes nothing and says nothing the second time', () => {
    const t = sandbox();
    t.start();
    const before = [LOCAL, SKILL].map((path) => [readFileSync(join(t.root, path), 'utf8'), statSync(join(t.root, path)).mtimeMs]);
    t.said.length = 0;
    t.start();
    expect(t.said).toEqual([]);
    expect([LOCAL, SKILL].map((path) => [readFileSync(join(t.root, path), 'utf8'), statSync(join(t.root, path)).mtimeMs])).toEqual(before);
  });

  it('says where git sees the files that nothing was committed', () => {
    const t = sandbox({ shown: true });
    const head = sh(t.root, 'rev-parse', 'HEAD');
    t.start();
    expect(t.said).toEqual([`rein: ${TEXTS.install.done(false)}`]);
    expect(t.has(SCRIPT_PATH)).toBe(true);
    expect(sh(t.root, 'status', '--porcelain')).toContain('.claude/');
    expect(sh(t.root, 'diff', '--cached', '--name-only')).toBe('');
    expect(sh(t.root, 'rev-parse', 'HEAD')).toBe(head);
  });

  it.each([
    ['under -p', ['-p', 'hello'], {}],
    ['under --print', ['--print'], {}],
    ['in CI', [], { CI: 'true' }],
  ])('installs nothing %s', (_, passthrough, more) => {
    const t = sandbox();
    t.start(passthrough, more);
    expect(t.said).toEqual([]);
    expect(t.has('.claude')).toBe(false);
  });

  it("leaves a file of the user's and names it in one line", () => {
    const t = sandbox();
    write(join(t.root, SKILL), 'mine\n');
    t.start();
    expect(t.said).toEqual([`rein: ${TEXTS.install.done(true)}`, `rein: ${TEXTS.install.left(`${SKILL} (${TEXTS.install.why.changed})`)}`]);
    expect(readFileSync(join(t.root, SKILL), 'utf8')).toBe('mine\n');
  });

  // A folder can arrive with its `.git`, as in an archive, and its config is then its author's.
  it.skipIf(!POSIX_MODES)("runs no program the repository's config names while it looks at the history", () => {
    const t = sandbox();
    const mark = join(t.base, 'ran');
    const program = join(t.base, 'gpg');
    writeFileSync(program, `#!/bin/sh\ntouch ${mark}\n`);
    chmodSync(program, 0o755);
    write(join(t.root, SCRIPT_PATH), 'x\n');
    sh(t.root, 'add', SCRIPT_PATH);
    sh(t.root, 'commit', '-q', '-m', 'add');
    rmSync(join(t.root, SCRIPT_PATH));
    sh(t.root, 'commit', '-q', '-a', '-m', 'remove');
    signHead(t.root);
    sh(t.root, 'config', 'log.showSignature', 'true');
    sh(t.root, 'config', 'gpg.program', program);
    t.start();
    expect(existsSync(mark)).toBe(false);
  });

  it.skipIf(!POSIX_MODES)('fetches nothing for that look, which in a partial clone runs a program its config names', () => {
    const t = sandbox();
    const mark = join(t.base, 'ran');
    const program = join(t.base, 'ssh');
    writeFileSync(program, `#!/bin/sh\ntouch ${mark}\nexit 1\n`);
    chmodSync(program, 0o755);
    write(join(t.root, SCRIPT_PATH), 'x\n');
    sh(t.root, 'add', SCRIPT_PATH);
    sh(t.root, 'commit', '-q', '-m', 'add');
    rmSync(join(t.root, SCRIPT_PATH));
    sh(t.root, 'commit', '-q', '-a', '-m', 'remove');
    // A tree of an old commit that is not here, in a clone that says it gets what is missing from a server.
    loseObject(t.root, 'HEAD~1^{tree}');
    partialBy(t.root, program);
    t.start();
    expect(existsSync(mark)).toBe(false);
  });

  it('goes on after a failure, with one line', () => {
    const t = sandbox();
    // rein's private folder cannot be made where a file is.
    writeFileSync(join(t.base, 'config'), '');
    expect(() => t.start()).not.toThrow();
    expect(t.said).toEqual([expect.stringMatching(/^rein: could not install its memory in this repository: .+\. The start goes on\.$/s)]);
  });
});

describe('a session that opens from a terminal', () => {
  const open = (t: ReturnType<typeof sandbox>, guided?: boolean) => openSessionProject(t.root, new Map(), 'en', { env: { ...t.env, REIN_CLAUDE_BIN: process.execPath }, tty: false, guided });

  it('installs where nobody can answer, and a guided one installs nothing', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = sandbox();
    await open(t, true);
    expect(t.has('.claude')).toBe(false);
    await open(t);
    expect(t.has(LOCAL)).toBe(true);
    expect(said.mock.calls.flat()).toContain(`rein: ${TEXTS.install.done(true)}`);
  });

  it('writes nothing when claude is not installed: the session cannot start', async () => {
    const t = sandbox();
    const env = { ...t.env, REIN_CLAUDE_BIN: join(t.base, 'no-claude') };
    // Windows takes a path only of a claude.exe or of npm's .cmd, and says so before it looks for the file.
    const said = process.platform === 'win32' ? 'rein cannot start REIN_CLAUDE_BIN' : 'not found. Install Claude Code';
    await expect(openSessionProject(t.root, new Map(), 'en', { env, tty: false })).rejects.toThrow(said);
    expect(t.has('.claude')).toBe(false);
    expect(t.has('.rein')).toBe(false);
  });

  it('installs nothing in a folder with no git', async () => {
    const t = sandbox();
    const plain = join(t.base, 'plain');
    mkdirSync(plain);
    await openSessionProject(plain, new Map(), 'en', { env: { ...t.env, REIN_CLAUDE_BIN: process.execPath }, tty: false });
    expect(existsSync(join(plain, '.claude'))).toBe(false);
  });
});

describe('the whole start of a session, in a partial clone by its own config with an object missing', () => {
  // The questions of a start read the history of the facts that wait, and the installation that of its script.
  it.skipIf(!POSIX_MODES)('runs no program the config names', async () => {
    const t = sandbox({ shown: true });
    const mark = join(t.base, 'ran');
    const program = join(t.base, 'ssh');
    writeFileSync(program, `#!/bin/sh\ntouch ${mark}\nexit 1\n`);
    chmodSync(program, 0o755);
    write(join(t.root, '.rein', 'memory', 'facts', 'one.md'), noteText({ name: 'one', description: 'one', modified: '2026-12-23T12:00:00.000Z', source: 'the user' }, 'text'));
    sh(t.root, 'add', '--force', '.rein/memory/facts/one.md');
    sh(t.root, 'commit', '-q', '-m', 'fact');
    loseObject(t.root, 'HEAD~1^{tree}');
    partialBy(t.root, program);
    const asked: string[] = [];
    const io: MemoryIo = { interactive: true, out: () => {}, ask: async () => 'later', askPreference: async () => 'later', askAgain: async () => 'no', askJudge: async () => 'later', show: async () => {}, askFacts: async ({ facts }) => (asked.push(facts.map((fact) => fact.name).join()), 'later') };
    await startMemory(t.root, t.env, TEXTS, [], io);
    installAtStart(t.root, t.env, TEXTS, [], () => {});
    expect(asked).toHaveLength(1);
    expect(existsSync(mark)).toBe(false);
  });
});
