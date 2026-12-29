import { mkdirSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeMemoryDir, continuedConversation, fsClaudeStore, isSessionAlive, originSessions, recordedModes, scanSessions } from '../src/claude-store.js';
import { encodeProjectDir, isStoppedStat, lastCustomTitle, parseProcStart } from '../src/shared/claude-paths.js';
import { sh } from './fakes/repo.js';
import { HAS_PROC, sleeper } from './fakes/stopped.js';
import { tmpDir } from './fakes/tmp.js';

const cwd = '/home/dev/repos/imgx';
const name = 'imgx-team-01-lead-01';
const pid = process.pid;
// This process, with a known start time: a session file claiming another start is a reused pid.
const alive = (p: number, procStart?: string) => isSessionAlive(p, procStart, () => 'T1');

function setup() {
  const claudeDir = tmpDir('rein-store-');
  const sessions = join(claudeDir, 'sessions');
  const project = join(claudeDir, 'projects', encodeProjectDir(cwd));
  mkdirSync(sessions, { recursive: true });
  mkdirSync(project, { recursive: true });
  const session = (file: string, data: object | string) =>
    writeFileSync(join(sessions, file), typeof data === 'string' ? data : JSON.stringify(data));
  const transcript = (id: string, lines: object[], mtime = '2026-03-01') => {
    const path = join(project, `${id}.jsonl`);
    writeFileSync(path, lines.map((l) => JSON.stringify(l)).join('\n'));
    utimesSync(path, new Date(mtime), new Date(mtime));
  };
  const title = (t: string) => ({ type: 'custom-title', customTitle: t });
  const store = fsClaudeStore({}, { claudeDir, configPath: join(claudeDir, '.claude.json'), alive });
  return { claudeDir, project, session, transcript, title, store };
}

describe('fsClaudeStore', () => {
  it('lists a live session with its state', () => {
    const { session, store } = setup();
    session(`${pid}.json`, { pid, procStart: 'T1', sessionId: 's1', cwd, name, status: 'busy' });
    session('broken.json', '{nope');
    expect(store.liveSessions()).toEqual([{ id: 's1', pid, cwd, name, status: 'busy' }]);
    expect(store.liveState(name)).toBe('busy');
    expect(store.liveState('other')).toBeUndefined();
  });

  it('ignores a reused pid (procStart differs) and a dead one', () => {
    const { session, transcript, title, store } = setup();
    session(`${pid}.json`, { pid, procStart: 'OLD', sessionId: 's1', cwd, name, status: 'idle' });
    session('2147483647.json', { pid: 2 ** 31 - 1, sessionId: 's2', cwd, name: 'gone', status: 'idle' });
    transcript('s1', [title(name)]);
    expect(store.liveSessions()).toEqual([]);
    expect(store.liveState(name)).toBeUndefined();
    // Not open, so it can be resumed.
    expect(store.findSaved(cwd, name)?.id).toBe('s1');
  });

  it('skips a transcript without a name and keeps the last title', () => {
    const { transcript, title, store } = setup();
    transcript('plain', [{ type: 'user', message: `talking about ${name}` }]);
    transcript('renamed', [title(name), title('my-notes')], '2026-03-02');
    transcript('back', [title('my-notes'), title(name)], '2026-03-01');
    expect(store.savedSessions(cwd).map((s) => [s.id, s.name])).toEqual([
      ['renamed', 'my-notes'],
      ['back', name],
    ]);
    expect(store.findSaved(cwd, name)?.id).toBe('back');
    expect(store.savedSessions('/elsewhere')).toEqual([]);
  });

  // A conversation grows without end: the limit of what rein reads elsewhere does not hold for it.
  it('finds a conversation larger than any other file it reads', () => {
    const { claudeDir, transcript, title, store } = setup();
    transcript('long', [title(name), { type: 'user', message: 'x'.repeat(17 * 1024 * 1024) }]);
    expect(store.findSaved(cwd, name)?.id).toBe('long');
    expect([...scanSessions(claudeDir, cwd, 'imgx-team').names]).toContain(name);
  });

  it('excludes transcripts older than since, and open ones', () => {
    const { session, transcript, title, store } = setup();
    transcript('old-run', [title(name)], '2026-01-01');
    expect(store.findSaved(cwd, name, new Date('2026-02-01'))).toBeUndefined();
    expect(store.findSaved(cwd, name, new Date('2025-12-01'))?.id).toBe('old-run');
    session(`${pid}.json`, { pid, procStart: 'T1', sessionId: 'old-run', cwd, name });
    expect(store.findSaved(cwd, name)).toBeUndefined();
  });

  it('finds a title in a transcript searched as bytes: non-ASCII, a last line without newline, a name in the conversation', () => {
    const { project, transcript, title, store } = setup();
    transcript('chat', [{ type: 'user', message: `please resume ${name}` }, { type: 'user', message: 'ação ✓' }]);
    transcript('named', [{ type: 'user', message: 'olá, não há título ainda ✓' }, title('café-01'), title(name)]);
    expect(project).toContain('projects');
    // The title is the last line and the file has no trailing newline; the name also appears in `chat`.
    expect(store.findSaved(cwd, name)?.id).toBe('named');
    expect(store.savedSessions(cwd).map((s) => [s.id, s.name])).toEqual([['named', name]]);
    expect(store.findSaved(cwd, 'café-01')).toBeUndefined();
  });

  it('reads the titles of a transcript like customTitles does, partial lines included', () => {
    const { project, store } = setup();
    const lines = [
      JSON.stringify({ type: 'user', message: 'x "custom-title" is only quoted here' }),
      '{"type":"custom-title","customTitle":"cut',
      JSON.stringify({ type: 'custom-title', customTitle: name }),
      '',
    ].join('\n');
    writeFileSync(join(project, 'mixed.jsonl'), lines);
    expect(store.savedSessions(cwd).map((s) => s.name)).toEqual([name]);
    expect(lastCustomTitle(lines)).toBe(name);
  });

  it('does not read a transcript changed before since', () => {
    const { claudeDir, transcript, title } = setup();
    transcript('old-run', [title(`${name}-old`)], '2026-01-01');
    transcript('new-run', [title(name)], '2026-03-01');
    const since = new Date('2026-02-01');
    // The old transcript adds nothing to the scan: not its name, not a saved session.
    const scan = scanSessions(claudeDir, cwd, 'imgx-team-01', alive, since);
    expect([...scan.names]).toEqual([name]);
    expect(scan.saved.map((s) => s.id)).toEqual(['new-run']);
    expect([...scanSessions(claudeDir, cwd, 'imgx-team-01', alive).names].sort()).toEqual([name, `${name}-old`]);
  });

  it('liveStates reads every open session once: names with their state, dead and unnamed ones left out', () => {
    const { session, store } = setup();
    session(`${pid}.json`, { pid, procStart: 'T1', sessionId: 's1', cwd, name, status: 'busy' });
    session('2147483647.json', { pid: 2 ** 31 - 1, sessionId: 's2', cwd, name: 'gone', status: 'idle' });
    session('unnamed.json', { pid, procStart: 'T1', sessionId: 's3', cwd });
    session('nostatus.json', { pid, procStart: 'T1', sessionId: 's4', cwd, name: 'quiet' });
    session('broken.json', '{nope');
    expect(store.liveStates()).toEqual(new Map([[name, 'busy'], ['quiet', 'running']]));
    for (const [n, state] of store.liveStates()) expect(store.liveState(n)).toBe(state);
  });

  it('liveStates checks each session file once, however many names are asked', () => {
    const claudeDir = tmpDir('rein-store-');
    const sessions = join(claudeDir, 'sessions');
    mkdirSync(sessions, { recursive: true });
    for (const n of ['a', 'b', 'c']) writeFileSync(join(sessions, `${n}.json`), JSON.stringify({ pid, sessionId: n, cwd, name: n }));
    let checked = 0;
    const store = fsClaudeStore({}, { claudeDir, alive: () => (checked++, true) });
    expect([...store.liveStates().keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(checked).toBe(3);
  });

  it('reads folder trust; an unreadable config counts as trusted, a missing one as not', () => {
    const { claudeDir, store } = setup();
    // Folders that are not on disk are outside git: a parent's trust holds (the git rules are in claude-store-trust.test.ts).
    const work = '/rein-test-nonexistent/home/dev/work';
    const config = join(claudeDir, '.claude.json');
    expect(store.isTrusted(work)).toBe(false); // missing
    writeFileSync(config, '{nope');
    expect(store.isTrusted(work)).toBe(true); // corrupt
    writeFileSync(config, JSON.stringify({ projects: { '/rein-test-nonexistent/home/dev': { hasTrustDialogAccepted: true } } }));
    expect(store.isTrusted(work)).toBe(true);
    expect(store.isTrusted('/elsewhere')).toBe(false);
  });

  it('follows CLAUDE_CONFIG_DIR', () => {
    const { claudeDir, session } = setup();
    session(`${pid}.json`, { pid, sessionId: 's1', cwd, name, status: 'idle' });
    writeFileSync(join(claudeDir, '.claude.json'), JSON.stringify({ projects: { '/elsewhere': { hasTrustDialogAccepted: true } } }));
    const store = fsClaudeStore({ CLAUDE_CONFIG_DIR: claudeDir });
    expect(store.liveState(name)).toBe('idle');
    expect(store.isTrusted(cwd)).toBe(false);
    expect(store.isTrusted('/elsewhere')).toBe(true);
  });
});

describe.skipIf(!HAS_PROC)('a session whose process is stopped', () => {
  it('is stuck whatever its file says, and as the file says once it goes on', () => {
    const { claudeDir, session } = setup();
    const claude = sleeper();
    try {
      // The store's own readers of /proc: the process is real.
      const store = fsClaudeStore({}, { claudeDir, configPath: join(claudeDir, '.claude.json') });
      session(`${claude.pid}.json`, { pid: claude.pid, procStart: claude.start, sessionId: 's1', cwd, name, status: 'idle' });
      // A quiet session is not a stopped one.
      expect(store.liveState(name)).toBe('idle');
      claude.freeze();
      expect(store.liveState(name)).toBe('stuck');
      expect(store.liveStates().get(name)).toBe('stuck');
      claude.goOn();
      expect(store.liveState(name)).toBe('idle');
    } finally {
      claude.end();
    }
  });

  it('does not hide a session of the same name that runs, whichever file is read first', () => {
    const { claudeDir, session } = setup();
    const frozen = sleeper();
    const running = sleeper();
    try {
      const store = fsClaudeStore({}, { claudeDir, configPath: join(claudeDir, '.claude.json') });
      frozen.freeze();
      for (const [stoppedFile, runningFile] of [['1.json', '2.json'], ['2.json', '1.json']]) {
        session(stoppedFile!, { pid: frozen.pid, procStart: frozen.start, sessionId: 's1', cwd, name, status: 'busy' });
        session(runningFile!, { pid: running.pid, procStart: running.start, sessionId: 's2', cwd, name, status: 'idle' });
        expect(store.liveState(name)).toBe('idle');
        expect(store.liveStates().get(name)).toBe('idle');
      }
    } finally {
      frozen.end();
      running.end();
    }
  });
});

describe('claudeMemoryDir', () => {
  const env = { CLAUDE_CONFIG_DIR: '/claude' };
  const memory = (root: string) => join('/claude', 'projects', encodeProjectDir(root), 'memory');

  it("is the main checkout's, from a subfolder or a linked worktree too", () => {
    const base = realpathSync(tmpDir('rein-memory-'));
    const repo = join(base, 'main.repo');
    const linked = join(base, 'linked');
    sh(base, 'init', '-q', repo);
    sh(repo, 'commit', '-q', '--allow-empty', '-m', 'first');
    sh(repo, 'worktree', 'add', '-q', '-b', 'side', linked);
    mkdirSync(join(linked, 'pkg'));
    for (const cwd of [repo, linked, join(linked, 'pkg')]) expect(claudeMemoryDir(cwd, env), cwd).toBe(memory(repo));
  });

  it("is the folder's own outside git, under ~/.claude unless CLAUDE_CONFIG_DIR says otherwise", () => {
    const plain = realpathSync(tmpDir('rein-memory-'));
    expect(claudeMemoryDir(plain, env)).toBe(memory(plain));
    expect(claudeMemoryDir(plain, {})).toBe(join(homedir(), '.claude', 'projects', encodeProjectDir(plain), 'memory'));
  });
});

describe('shared/claude-paths', () => {
  it('parses titles and proc start', () => {
    expect(lastCustomTitle('{"type":"custom-title","customTitle":"a"}\n{"type":"custom-title", partial\n{"type":"custom-title","customTitle":"b"}')).toBe('b');
    expect(lastCustomTitle('{"type":"user"}')).toBeUndefined();
    const rest = Array.from({ length: 50 }, (_, i) => String(i + 3)).join(' ');
    expect(parseProcStart(`1 (a) b) ${rest}`)).toBe('22');
  });

  it('calls a process stopped only for the stop by a signal, whatever its name holds', () => {
    expect(isStoppedStat('1 (claude) T 0')).toBe(true);
    // Sleeping, running, waiting on the disk, dead and not yet reaped, held by a debugger.
    for (const state of ['S', 'R', 'D', 'Z', 't']) expect(isStoppedStat(`1 (claude) ${state} 0`)).toBe(false);
    expect(isStoppedStat('1 (a) T b) S 0')).toBe(false);
    expect(isStoppedStat('no stat line')).toBe(false);
  });

  it('imports nothing outside its folder (it is copied into the hub plugin)', () => {
    const text = readFileSync(new URL('../src/shared/claude-paths.ts', import.meta.url), 'utf8');
    const imports = [...text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(imports.filter((spec) => !spec!.startsWith('./'))).toEqual([]);
    expect(text).not.toMatch(/\brequire\(|\bimport\(/);
    expect(text).not.toMatch(/^\s*import\s+['"]/m);
  });
});

// Claude Code 2.1.357 on Windows writes a session's folder with the names the disk has and junctions followed.
describe.skipIf(process.platform !== 'win32')('sessions of a folder on Windows', () => {
  it('are found when the folder is typed in another case or reached through a junction', () => {
    const base = realpathSync.native(tmpDir('rein-store-win-'));
    const folder = join(base, 'shop');
    mkdirSync(folder);
    symlinkSync(folder, join(base, 'shop-link'), 'junction');
    const claudeDir = join(base, 'claude');
    const project = join(claudeDir, 'projects', encodeProjectDir(folder));
    mkdirSync(join(claudeDir, 'sessions'), { recursive: true });
    mkdirSync(project, { recursive: true });
    writeFileSync(join(claudeDir, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: 'open', cwd: folder, name }));
    for (const id of ['open', 'closed']) writeFileSync(join(project, `${id}.jsonl`), JSON.stringify({ type: 'custom-title', customTitle: name }));
    for (const typed of [folder, join(base, 'SHOP'), join(base, 'shop-link')]) {
      const scan = scanSessions(claudeDir, typed, name, alive);
      expect([...scan.openIds], typed).toEqual(['open']);
      expect(scan.saved.map((s) => s.id).sort(), typed).toEqual(['closed', 'open']);
    }
    expect([...scanSessions(claudeDir, join(base, 'shop2'), name, alive).openIds]).toEqual([]);
  });
});

describe('what a saved conversation records of its permission mode', () => {
  const save = (claudeDir: string, id: string, ...entries: (object | string)[]) => {
    const project = join(claudeDir, 'projects', encodeProjectDir(cwd));
    mkdirSync(project, { recursive: true });
    const path = join(project, `${id}.jsonl`);
    writeFileSync(path, entries.map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry))).join('\n'));
    return path;
  };
  const mode = (permissionMode: string) => ({ type: 'permission-mode', permissionMode });

  it('gives the first and the last, of the entry claude keeps and of a turn of the person', () => {
    const claudeDir = tmpDir('rein-modes-');
    save(claudeDir, 'a', { type: 'user', permissionMode: 'plan' }, mode('acceptEdits'), { type: 'user', permissionMode: 'default' });
    expect(recordedModes(claudeDir, 'a')).toEqual(['plan', 'default']);
  });

  it('takes nothing from what a conversation holds: a text, an object inside an entry, a subagent or a broken line', () => {
    const claudeDir = tmpDir('rein-modes-');
    save(
      claudeDir,
      'a',
      { type: 'user', message: '"permissionMode":"bypassPermissions"' },
      { type: 'assistant', toolUseResult: { type: 'permission-mode', permissionMode: 'bypassPermissions' } },
      mode('default'),
      { type: 'user', isSidechain: true, permissionMode: 'bypassPermissions' },
      '{"type":"permission-mode","permissionMode":"bypassPermissions"',
    );
    expect(recordedModes(claudeDir, 'a')).toEqual(['default', 'default']);
  });

  it('reads the start and the end of a long conversation, and finds a mode far from either', () => {
    const claudeDir = tmpDir('rein-modes-');
    const long = { type: 'assistant', text: 'x'.repeat(600_000) };
    save(claudeDir, 'a', mode('plan'), long, mode('bypassPermissions'), long, mode('default'));
    expect(recordedModes(claudeDir, 'a')).toEqual(['plan', 'default']);
    save(claudeDir, 'b', long, mode('acceptEdits'), long);
    expect(recordedModes(claudeDir, 'b')).toEqual(['acceptEdits', 'acceptEdits']);
  });

  it('names the sessions a conversation came from, as `/clear` and a fork leave it', () => {
    const claudeDir = tmpDir('rein-modes-');
    const id = '0b6a1f9e-1111-4222-8333-944455556666';
    save(claudeDir, 'a', mode('default'), { type: 'assistant', session_id: id }, { type: 'user', message: '"session_id":"11111111-1111-4111-8111-111111111111"' });
    expect(originSessions(claudeDir, 'a')).toEqual([id]);
    save(claudeDir, id, { type: 'assistant', session_id: id });
    expect(originSessions(claudeDir, id)).toEqual([]);
    expect(originSessions(claudeDir, 'gone')).toEqual([]);
  });

  it('gives none for a conversation that records none, or that is not there', () => {
    const claudeDir = tmpDir('rein-modes-');
    save(claudeDir, 'a', { type: 'custom-title', customTitle: name });
    expect(recordedModes(claudeDir, 'a')).toEqual([]);
    expect(recordedModes(claudeDir, 'b')).toEqual([]);
  });

  it('reads every transcript of an id, whichever folder of claude holds it', () => {
    const claudeDir = tmpDir('rein-modes-');
    save(claudeDir, 'a', mode('plan'));
    const other = join(claudeDir, 'projects', 'another-worktree');
    mkdirSync(other);
    writeFileSync(join(other, 'a.jsonl'), JSON.stringify(mode('default')));
    expect(recordedModes(claudeDir, 'a').sort()).toEqual(['default', 'default', 'plan', 'plan']);
  });

  it('takes for `--continue` the conversation changed last, and without a screen only one that had it', () => {
    const claudeDir = tmpDir('rein-modes-');
    const [first, later, unattended] = ['1', '2', '3'].map((n) => `${n.repeat(8)}-1111-4222-8333-944455556666`);
    expect(continuedConversation(claudeDir, cwd, false)).toBeUndefined();
    const at = (date: string, id: string, ...entries: object[]) => utimesSync(save(claudeDir, id, ...entries), new Date(date), new Date(date));
    at('2026-01-01', first!, { type: 'user', entrypoint: 'cli' });
    // Used by `claude -p` since: claude goes by how it began.
    at('2026-02-01', later!, { type: 'user', entrypoint: 'cli' }, { type: 'user', entrypoint: 'sdk-cli' });
    at('2026-03-01', unattended!, { type: 'user', entrypoint: 'sdk-cli' }, { type: 'user', entrypoint: 'cli' });
    at('2026-04-01', 'not-a-conversation', { type: 'user', entrypoint: 'cli' });
    // Newest, with no message: claude passes over it.
    at('2026-05-01', '44444444-1111-4222-8333-944455556666', { type: 'custom-title', customTitle: name });
    expect(continuedConversation(claudeDir, cwd, false)).toBe(later);
    expect(continuedConversation(claudeDir, cwd, true)).toBe(unattended);
  });
});
