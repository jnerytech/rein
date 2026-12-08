import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  encodeProjectDir,
  nextSessionName,
  resumableSessions,
  sessionBase,
  suggestSessionName,
  timeAgo,
} from '../src/session-name.js';

const ALIVE = new Set([100, 101]);
const alive = (pid: number) => ALIVE.has(pid);

describe('nextSessionName', () => {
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
    expect(encodeProjectDir('/home/dev/repos/ws-termix-plugin')).toBe('-home-dev-repos-ws-termix-plugin');
    expect(encodeProjectDir('/home/dev/my.app')).toBe('-home-dev-my-app');
  });

  it('uses the folder name as the base', () => {
    expect(sessionBase('/home/dev/repos/imgx', 'pm')).toBe('imgx-pm');
  });
});

describe('suggestSessionName', () => {
  it('reads running sessions and saved transcripts for the same cwd', () => {
    const claudeDir = mkdtempSync(join(tmpdir(), 'rein-claude-'));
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
    const claudeDir = mkdtempSync(join(tmpdir(), 'rein-claude-'));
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

describe('timeAgo', () => {
  it('formats short durations', () => {
    const now = new Date('2026-12-08T12:00:00Z');
    expect(timeAgo(new Date('2026-12-08T11:59:30Z'), now)).toBe('just now');
    expect(timeAgo(new Date('2026-12-08T11:55:00Z'), now)).toBe('5 min ago');
    expect(timeAgo(new Date('2026-12-08T09:00:00Z'), now)).toBe('3 h ago');
    expect(timeAgo(new Date('2026-12-06T12:00:00Z'), now)).toBe('2 d ago');
  });
});
