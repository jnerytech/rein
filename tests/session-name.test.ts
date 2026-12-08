import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodeProjectDir, nextSessionName, sessionBase, suggestSessionName } from '../src/session-name.js';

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

    writeFileSync(join(sessions, '1.json'), JSON.stringify({ cwd, name: 'imgx-architect-02' }));
    // Same name in another folder must not count.
    writeFileSync(join(sessions, '2.json'), JSON.stringify({ cwd: '/elsewhere/imgx', name: 'imgx-architect-09' }));
    writeFileSync(join(sessions, 'broken.json'), '{nope');
    writeFileSync(
      join(project, 'a.jsonl'),
      [
        JSON.stringify({ type: 'user', message: 'imgx-architect-50 mentioned in chat' }),
        JSON.stringify({ type: 'custom-title', customTitle: 'imgx-architect-04', sessionId: 'a' }),
        '{"type":"custom-title", partial',
      ].join('\n'),
    );

    expect(suggestSessionName(cwd, 'architect', claudeDir)).toBe('imgx-architect-05');
    expect(suggestSessionName(cwd, 'reviewer', claudeDir)).toBe('imgx-reviewer-01');
  });

  it('starts at 01 when nothing can be read', () => {
    expect(suggestSessionName('/x/app', 'pm', '/nonexistent')).toBe('app-pm-01');
  });
});
