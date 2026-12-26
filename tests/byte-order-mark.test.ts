/** JSON a person writes may start with a byte order mark (Windows PowerShell 5.1 with `-Encoding utf8`): rein reads it as Claude Code does. */
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { broadAllow, hooksBlock } from '../src/claude-settings.js';
import { userStatusLine } from '../src/hooks/quota-meter.js';
import { readSource } from '../src/profile-import.js';
import { readStorage, storageFile } from '../src/storage.js';
import { findTeam } from '../src/team/definition.js';
import { parseJsonc } from '../src/team/opencode/settings.js';
import { projectHasStatusLine } from '../src/team/quota.js';
import { allProjectsChoice, userConfigFile } from '../src/worktrees-choice.js';
import { tmpDir } from './fakes/tmp.js';

const marked = (file: string, json: object): string => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `\uFEFF${JSON.stringify(json)}`);
  chmodSync(file, 0o600);
  return file;
};

describe('a byte order mark at the start of a JSON file', () => {
  it('hides neither hooks turned off nor a broad allow rule', () => {
    const claude = tmpDir('rein-bom-');
    const file = marked(join(claude, 'settings.json'), { disableAllHooks: true, permissions: { allow: ['Bash(*)'] } });
    expect(hooksBlock(claude, undefined, undefined)).toEqual({ kind: 'disableAllHooks', file });
    expect(broadAllow(claude)).toEqual({ file, rules: ['Bash(*)'] });
  });

  it('hides no status line of the user or of the project', () => {
    const dir = tmpDir('rein-bom-');
    const line = { statusLine: { type: 'command', command: 'echo mine' } };
    marked(join(dir, 'settings.json'), line);
    marked(join(dir, '.claude', 'settings.json'), line);
    expect(userStatusLine(dir)).toBe('echo mine');
    expect(projectHasStatusLine(dir)).toBe(true);
  });

  it('leaves a team, the project’s choice, a profile to import and opencode’s settings readable', () => {
    const dir = tmpDir('rein-bom-');
    marked(join(dir, 'teams', 'mine.json'), { members: [{ persona: 'developer' }] });
    expect(findTeam('mine', dir, join(dir, 'teams'))?.def.members).toHaveLength(1);
    marked(storageFile(dir), { storage: 'repo' });
    expect(readStorage(dir)).toEqual({ mode: 'repo' });
    const source = marked(join(dir, 'source.json'), { env: { ANTHROPIC_BASE_URL: 'https://gateway.example.com' } });
    expect(readSource(source)).toMatchObject({ kind: 'json' });
    expect(parseJsonc('\uFEFF{ "a": 1, // one\n }')).toEqual({ a: 1 });
    const env = { XDG_CONFIG_HOME: dir };
    const worktrees = { dir: join(dir, 'worktrees'), mount: dir };
    marked(userConfigFile(env), { worktrees });
    expect(allProjectsChoice(env)).toEqual(worktrees);
  });
});
