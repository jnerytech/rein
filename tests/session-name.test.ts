import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  encodeProjectDir,
  isSessionAlive,
  latestOrNewSession,
  localDate,
  parseProcStart,
  procStartTime,
  nextSessionName,
  resumableSessions,
  sessionBase,
  suggestSessionName,
  timeAgo,
  resumedByClaude,
  lineage,
  resumeMode,
} from '../src/session-name.js';
import { fsClaudeStore, type SessionAlive } from '../src/claude-store.js';
import { tmpDir } from './fakes/tmp.js';

const ALIVE = new Set([100, 101]);
const alive = (pid: number) => ALIVE.has(pid);
const store = (claudeDir: string, isAlive?: SessionAlive) => fsClaudeStore(process.env, { claudeDir, alive: isAlive });

describe('nextSessionName', () => {
  it('numbers a persona whose name starts with a digit', () => {
    expect(nextSessionName(sessionBase('/w/app', '3d-artist'), ['app-3d-artist-01'])).toBe('app-3d-artist-02');
  });

  it('starts at 01 and goes one past the highest', () => {
    expect(nextSessionName('app-architect', [])).toBe('app-architect-01');
    expect(nextSessionName('app-architect', ['app-architect-01', 'app-architect-07', 'app-architect-03'])).toBe(
      'app-architect-08',
    );
    expect(nextSessionName('app-architect', ['app-architect-99'])).toBe('app-architect-100');
  });

  it('ignores other personas and look-alike names', () => {
    expect(nextSessionName('app-architect', ['app-reviewer-05', 'app-architect-x', 'my-app-architect-04'])).toBe(
      'app-architect-01',
    );
  });
});

describe('session dir helpers', () => {
  it('encodes the cwd like Claude Code does', () => {
    expect(encodeProjectDir('/home/dev/repos/web-store-plugin')).toBe('-home-dev-repos-web-store-plugin');
    expect(encodeProjectDir('/home/dev/my.app')).toBe('-home-dev-my-app');
  });

  it('uses the folder name as the base', () => {
    expect(sessionBase('/home/dev/repos/imgx', 'pm')).toBe('imgx-pm');
  });
});

describe('suggestSessionName', () => {
  it('reads running sessions and saved transcripts for the same cwd', () => {
    const claudeDir = tmpDir('rein-claude-');
    const cwd = '/home/dev/repos/imgx';
    const sessions = join(claudeDir, 'sessions');
    const project = join(claudeDir, 'projects', encodeProjectDir(cwd));
    mkdirSync(sessions, { recursive: true });
    mkdirSync(project, { recursive: true });

    writeFileSync(join(sessions, '100.json'), JSON.stringify({ pid: 100, cwd, name: 'imgx-architect-02' }));
    // Same name in another folder must not count.
    writeFileSync(join(sessions, '101.json'), JSON.stringify({ pid: 101, cwd: '/elsewhere/imgx', name: 'imgx-architect-09' }));
    // Left behind by a killed session: its process is gone.
    writeFileSync(join(sessions, '200.json'), JSON.stringify({ pid: 200, cwd, name: 'imgx-architect-07' }));
    writeFileSync(join(sessions, 'broken.json'), '{nope');
    writeFileSync(
      join(project, 'a.jsonl'),
      [
        JSON.stringify({ type: 'user', message: 'imgx-architect-50 mentioned in chat' }),
        JSON.stringify({ type: 'custom-title', customTitle: 'imgx-architect-04', sessionId: 'a' }),
        '{"type":"custom-title", partial',
      ].join('\n'),
    );

    expect(suggestSessionName(cwd, 'architect', claudeDir, alive)).toBe('imgx-architect-05');
    expect(suggestSessionName(cwd, 'reviewer', claudeDir, alive)).toBe('imgx-reviewer-01');
  });

  it('starts at 01 when nothing can be read', () => {
    expect(suggestSessionName('/x/app', 'pm', '/nonexistent')).toBe('app-pm-01');
  });
});

describe('resumableSessions', () => {
  it('lists saved sessions of the persona that are not open, newest first', () => {
    const claudeDir = tmpDir('rein-claude-');
    const cwd = '/home/dev/repos/imgx';
    const sessions = join(claudeDir, 'sessions');
    const project = join(claudeDir, 'projects', encodeProjectDir(cwd));
    mkdirSync(sessions, { recursive: true });
    mkdirSync(project, { recursive: true });

    const title = (name: string, id: string) => JSON.stringify({ type: 'custom-title', customTitle: name, sessionId: id });
    writeFileSync(join(project, 'old.jsonl'), title('imgx-architect-01', 'old'));
    writeFileSync(join(project, 'new.jsonl'), title('imgx-architect-02', 'new'));
    writeFileSync(join(project, 'open.jsonl'), title('imgx-architect-03', 'open'));
    writeFileSync(join(project, 'other.jsonl'), title('imgx-reviewer-01', 'other'));
    // Renamed later with /rename: the last title wins, so it is no longer an architect session.
    writeFileSync(join(project, 'renamed.jsonl'), [title('imgx-architect-04', 'renamed'), title('my-notes', 'renamed')].join('\n'));
    utimesSync(join(project, 'old.jsonl'), new Date('2026-01-01'), new Date('2026-01-01'));
    utimesSync(join(project, 'new.jsonl'), new Date('2026-02-01'), new Date('2026-02-01'));
    writeFileSync(join(sessions, '100.json'), JSON.stringify({ pid: 100, sessionId: 'open', cwd, name: 'imgx-architect-03' }));

    const result = resumableSessions(cwd, 'architect', claudeDir, alive);
    expect(result.map((s) => [s.id, s.name])).toEqual([
      ['new', 'imgx-architect-02'],
      ['old', 'imgx-architect-01'],
    ]);
    expect(suggestSessionName(cwd, 'architect', claudeDir, alive)).toBe('imgx-architect-05');
  });
});

describe('latestOrNewSession', () => {
  it('gives the newest saved session and the next name from one scan', () => {
    const claudeDir = tmpDir('rein-claude-');
    const cwd = '/home/dev/repos/imgx';
    const project = join(claudeDir, 'projects', encodeProjectDir(cwd));
    mkdirSync(project, { recursive: true });
    const title = (name: string) => JSON.stringify({ type: 'custom-title', customTitle: name });
    writeFileSync(join(project, 'a.jsonl'), title('imgx-architect-01'));
    writeFileSync(join(project, 'b.jsonl'), title('imgx-architect-02'));
    utimesSync(join(project, 'a.jsonl'), new Date('2026-01-01'), new Date('2026-01-01'));
    utimesSync(join(project, 'b.jsonl'), new Date('2026-02-01'), new Date('2026-02-01'));

    const found = latestOrNewSession(cwd, 'architect', claudeDir, alive);
    expect([found.latest?.id, found.nextName]).toEqual(['b', 'imgx-architect-03']);
    expect(latestOrNewSession(cwd, 'reviewer', claudeDir, alive)).toEqual({ latest: undefined, nextName: 'imgx-reviewer-01' });
  });
});

describe('the saved session of a name', () => {
  const cwd = '/home/dev/repos/imgx';
  const name = 'imgx-team-01-lead-01';

  function setup() {
    const claudeDir = tmpDir('rein-claude-');
    const sessions = join(claudeDir, 'sessions');
    const project = join(claudeDir, 'projects', encodeProjectDir(cwd));
    mkdirSync(sessions, { recursive: true });
    mkdirSync(project, { recursive: true });
    const write = (id: string, titles: string[], mtime: string) => {
      const path = join(project, `${id}.jsonl`);
      writeFileSync(path, titles.map((t) => JSON.stringify({ type: 'custom-title', customTitle: t, sessionId: id })).join('\n'));
      utimesSync(path, new Date(mtime), new Date(mtime));
    };
    return { claudeDir, sessions, write };
  }

  it('matches the exact name only, newest first', () => {
    const { claudeDir, write } = setup();
    write('older', [name], '2026-03-01');
    write('newer', [name], '2026-03-02');
    write('prefix', [`${name}0`], '2026-03-03');
    expect(store(claudeDir, alive).findSaved(cwd, name)?.id).toBe('newer');
  });

  it('ignores transcripts older than since (an older run with the same id)', () => {
    const { claudeDir, write } = setup();
    write('old-run', [name], '2026-01-01');
    expect(store(claudeDir, alive).findSaved(cwd, name, new Date('2026-02-01'))).toBeUndefined();
    expect(store(claudeDir, alive).findSaved(cwd, name, new Date('2025-12-01'))?.id).toBe('old-run');
  });

  it('skips a session that is open right now', () => {
    const { claudeDir, sessions, write } = setup();
    write('open', [name], '2026-03-01');
    writeFileSync(join(sessions, '100.json'), JSON.stringify({ pid: 100, sessionId: 'open', cwd, name }));
    expect(store(claudeDir, alive).findSaved(cwd, name)).toBeUndefined();
  });

  it('uses the last title of a transcript', () => {
    const { claudeDir, write } = setup();
    write('renamed', [name, 'my-notes'], '2026-03-01');
    write('back', ['my-notes', name], '2026-02-01');
    expect(store(claudeDir, alive).findSaved(cwd, name)?.id).toBe('back');
  });
});

describe('session liveness', () => {
  it('reads the start time after the last parenthesis of /proc/<pid>/stat', () => {
    const rest = Array.from({ length: 50 }, (_, i) => String(i + 3)).join(' ');
    expect(parseProcStart(`123 (claude) x) (y) ${rest}`)).toBe('22');
    expect(parseProcStart('garbage')).toBeUndefined();
  });

  it('rejects a reused pid whose start time differs from the session file', () => {
    const pid = process.pid;
    expect(isSessionAlive(pid, '555', () => '555')).toBe(true);
    expect(isSessionAlive(pid, '555', () => '999')).toBe(false);
    // Without /proc or without procStart, the pid alone decides.
    expect(isSessionAlive(pid, '555', () => undefined)).toBe(true);
    expect(isSessionAlive(pid, undefined, () => '999')).toBe(true);
    expect(isSessionAlive(2 ** 22 + 12345, undefined)).toBe(false);
  });

  it.skipIf(!existsSync(`/proc/${process.pid}/stat`))('ignores a stale session file whose pid now runs something else', () => {
    const claudeDir = tmpDir('rein-claude-');
    const cwd = '/home/dev/repos/imgx';
    const sessions = join(claudeDir, 'sessions');
    const project = join(claudeDir, 'projects', encodeProjectDir(cwd));
    mkdirSync(sessions, { recursive: true });
    mkdirSync(project, { recursive: true });
    const name = 'imgx-team-01-tester-01';
    const session = (procStart: string) =>
      writeFileSync(join(sessions, `${process.pid}.json`), JSON.stringify({ pid: process.pid, procStart, sessionId: 's1', cwd, name, status: 'idle' }));
    writeFileSync(join(project, 's1.jsonl'), JSON.stringify({ type: 'custom-title', customTitle: name, sessionId: 's1' }));

    session('1'); // Left by a crash; the pid was reused by this test process.
    expect(store(claudeDir).liveState(name)).toBeUndefined();
    expect(store(claudeDir).findSaved(cwd, name)?.id).toBe('s1');

    session(procStartTime(process.pid)!);
    expect(store(claudeDir).liveState(name)).toBe('idle');
    expect(store(claudeDir).findSaved(cwd, name)).toBeUndefined();
  });
});

describe('timeAgo', () => {
  it('formats short durations', () => {
    const now = new Date('2026-12-08T12:00:00Z');
    expect(timeAgo(new Date('2026-12-08T11:59:30Z'), now)).toBe('just now');
    expect(timeAgo(new Date('2026-12-08T11:55:00Z'), now)).toBe('5 min ago');
    expect(timeAgo(new Date('2026-12-08T09:00:00Z'), now)).toBe('3 h ago');
    expect(timeAgo(new Date('2026-12-06T12:00:00Z'), now)).toBe('2 d ago');
  });
});

describe('localDate', () => {
  it('takes a language written with an underscore', () => {
    expect(() => localDate('2026-12-26T23:08:22.287Z', 'es_MX')).not.toThrow();
    expect(localDate('2026-12-26T23:08:22.287Z', 'pt_BR')).toBe(localDate('2026-12-26T23:08:22.287Z', 'pt-BR'));
  });

  it('leaves what is no time as it is written', () => {
    expect(localDate('yesterday', 'en')).toBe('yesterday');
  });
});

describe('the mode of a conversation that came from another', () => {
  it('is not looser than the one the session it came from was opened in', () => {
    const claudeDir = tmpDir('rein-lineage-');
    const project = join(claudeDir, 'projects', encodeProjectDir('/home/dev/repos/imgx'));
    mkdirSync(project, { recursive: true });
    const [first, cleared, again] = ['1', '2', '3'].map((n) => `${n.repeat(8)}-1111-4222-8333-944455556666`);
    const save = (id: string, permissionMode: string, from?: string) =>
      writeFileSync(join(project, `${id}.jsonl`), [{ type: 'permission-mode', permissionMode }, ...(from ? [{ type: 'assistant', session_id: from }] : [])].map((entry) => JSON.stringify(entry)).join('\n'));
    save(first!, 'default');
    save(cleared!, 'bypassPermissions', first);
    save(again!, 'acceptEdits', cleared);
    expect(lineage('/home/dev/repos/imgx', again!, claudeDir)).toEqual([again, cleared, first]);
    expect(resumeMode('/home/dev/repos/imgx', again!, claudeDir)).toBe('default');
  });

  it('takes it by the name where `/clear` was followed by nothing, which leaves no other tie', () => {
    const claudeDir = tmpDir('rein-lineage-');
    const project = join(claudeDir, 'projects', encodeProjectDir('/home/dev/repos/imgx'));
    mkdirSync(project, { recursive: true });
    const [opened, cleared, other] = ['4', '5', '6'].map((n) => `${n.repeat(8)}-1111-4222-8333-944455556666`);
    const save = (id: string, name: string, ...entries: object[]) =>
      writeFileSync(join(project, `${id}.jsonl`), [{ type: 'custom-title', customTitle: name }, ...entries].map((entry) => JSON.stringify(entry)).join('\n'));
    save(opened!, 'imgx-developer-01', { type: 'permission-mode', permissionMode: 'plan' });
    save(cleared!, 'imgx-developer-01', { type: 'user', message: '/clear' });
    save(other!, 'imgx-developer-02', { type: 'permission-mode', permissionMode: 'bypassPermissions' });
    expect(lineage('/home/dev/repos/imgx', cleared!, claudeDir)).toEqual([cleared, opened]);
    expect(resumeMode('/home/dev/repos/imgx', cleared!, claudeDir)).toBe('plan');
    expect(lineage('/home/dev/repos/imgx', other!, claudeDir)).toEqual([other]);
  });
});

describe('what claude flags resume', () => {
  const id = '0b6a1f9e-1111-4222-8333-944455556666';
  const none = tmpDir('rein-no-claude-');

  it.each([
    [['--resume', id], { id }],
    [['-r', id], { id }],
    [[`--resume=${id}`], { id }],
    // Short flags as claude also takes them: joined, and with the value in the same word.
    [[`-r${id}`], { id }],
    [['-pr', id], { id }],
    [[`-pr${id}`], { id }],
    [['-hvr', id], { id }],
    [['--resume'], {}],
    [['--resume', 'login'], {}],
    [['--resume', '../../x'], {}],
    [['--from-pr', '12'], {}],
    // Which one claude opens is not known: nothing saved here, or two ways asked at once.
    [['--continue'], {}],
    [['-cp'], {}],
    [['-r', id, '-c'], {}],
    [['--resume', id, `-r${id}`], {}],
    [['fix', 'it'], undefined],
    [['--', '--resume', id], undefined],
    [['--model', 'opus'], undefined],
    // The value of another flag, and a flag that takes the rest of its word.
    [['--append-system-prompt', '-r'], undefined],
    [['-n', '-c'], undefined],
    [['-dr'], undefined],
  ])('%j', (args, resumed) => {
    expect(resumedByClaude(args, '/home/dev/repos/imgx', none)).toEqual(resumed);
  });

  it.each([
    [['--continue', 'fix it'], ['fix it'], false],
    [['-c', '--model', 'opus'], ['--model', 'opus'], false],
    [['-pc', 'fix it'], ['-p', 'fix it'], true],
    [['-cp'], ['-p'], true],
    [['-cnmine', '--', '-c'], ['-nmine', '--', '-c'], false],
  ])('gives claude the id in place of %j', (args, rest, print) => {
    const claudeDir = tmpDir('rein-continue-');
    const project = join(claudeDir, 'projects', encodeProjectDir('/home/dev/repos/imgx'));
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, `${id}.jsonl`), JSON.stringify({ type: 'user', entrypoint: print ? 'sdk-cli' : 'cli' }));
    expect(resumedByClaude(args, '/home/dev/repos/imgx', claudeDir)).toEqual({ id, rest });
  });
});
