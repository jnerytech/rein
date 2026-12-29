/** The private files of a background session: kept while a job of Claude Code names them (ADR 0036, section 2). */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backgroundFilesDir, backgroundSessions, removeGoneBackgroundFiles } from '../src/background-files.js';
import { SETTINGS_PRIVATE_PREFIX } from '../src/connection.js';
import { MCP_PRIVATE_PREFIX, NO_BACKGROUND_ENV } from '../src/command.js';
import { runSession, settingsFilesDir } from '../src/launch.js';
import { POSIX_MODES } from './fakes/machine.js';
import { fakeProgram } from './fakes/program.js';
import { write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

/** Above any pid a system gives, so its writer is gone. */
const GONE = '999999999-1.json';
const ID = '0b6a1f9e-1111-4222-8333-944455556666';

let base: string;
let claudeDir: string;
beforeEach(() => {
  base = tmpDir('rein-background-');
  claudeDir = join(base, 'claude');
  mkdirSync(claudeDir);
  vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const kept = (name: string, kind: 'settings' | 'mcp-files' = 'settings'): string => {
  const file = join(backgroundFilesDir(claudeDir, kind), name);
  write(file, '{}');
  return file;
};
/** The state of a job of Claude Code's that was started with `file`, as Claude Code 2.1.358 writes it. */
const job = (short: string, file: string, state: object = {}): void =>
  write(join(claudeDir, 'jobs', short, 'state.json'), JSON.stringify({ sessionId: ID, respawnFlags: ['--setting-sources', 'project', '--settings', file], ...state }));

describe('the files of a background session', () => {
  it('stay while a job names them, and go at a later start once none does', () => {
    const settings = kept(GONE);
    const servers = kept('999999999-2.json', 'mcp-files');
    job('aaaa1111', settings);
    removeGoneBackgroundFiles(claudeDir);
    expect([existsSync(settings), existsSync(servers)]).toEqual([true, false]);
    // `claude rm` takes the job's folder, and leaves `jobs` with what else is in it.
    write(join(claudeDir, 'jobs', 'pins.json'), '{}');
    write(join(claudeDir, 'jobs', 'aaaa1111', 'state.json'), '{}');
    removeGoneBackgroundFiles(claudeDir);
    expect(existsSync(settings)).toBe(false);
  });

  it('stay while the rein that wrote them runs, and where the jobs cannot be read', () => {
    const own = kept(`${process.pid}-1.json`);
    const left = kept(GONE);
    removeGoneBackgroundFiles(claudeDir); // No `jobs` folder: nothing is known.
    expect([existsSync(own), existsSync(left)]).toEqual([true, true]);
    mkdirSync(join(claudeDir, 'jobs', 'aaaa1111', 'state.json'), { recursive: true }); // A state that cannot be read.
    removeGoneBackgroundFiles(claudeDir);
    expect(existsSync(left)).toBe(true);
    rmSync(join(claudeDir, 'jobs', 'aaaa1111'), { recursive: true });
    write(join(claudeDir, 'jobs', 'aaaa1111', 'state.json'), '{"sessionId":'); // Half written.
    removeGoneBackgroundFiles(claudeDir);
    expect(existsSync(left)).toBe(true);
    // A job with no state yet names nothing.
    rmSync(join(claudeDir, 'jobs', 'aaaa1111', 'state.json'));
    removeGoneBackgroundFiles(claudeDir);
    expect([existsSync(own), existsSync(left)]).toEqual([true, false]);
  });

  it('name the conversations of the jobs that have them', () => {
    const file = kept(GONE);
    job('aaaa1111', file, { resumeSessionId: '7c0e7f51-1111-4222-8333-944455556666' });
    job('bbbb2222', join(base, 'other', 'settings.json'), { sessionId: '1d2e3f40-1111-4222-8333-944455556666' });
    expect(backgroundSessions(claudeDir, [file])).toEqual([ID, '7c0e7f51-1111-4222-8333-944455556666']);
    write(join(claudeDir, 'jobs', 'aaaa1111', 'state.json'), `not json, ${GONE}`);
    expect(backgroundSessions(claudeDir, [file])).toEqual([]);
  });
});

/** A claude that leaves a job of its arguments, as `--bg` does, and notes what it saw of the environment. */
const CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (process.env.FAKE_JOB === '1') {
  const folder = path.join(process.env.CLAUDE_CONFIG_DIR, 'jobs', 'aaaa1111');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'state.json'), JSON.stringify({ sessionId: '${ID}', respawnFlags: args }));
}
fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'seen.json'), JSON.stringify({ args, off: process.env.${NO_BACKGROUND_ENV} ?? null }));
process.exit(Number(process.env.FAKE_EXIT ?? 0));
`;

describe('a start that leaves claude in the background', () => {
  const settings = `${SETTINGS_PRIVATE_PREFIX}{"env":{"A":"made-up"}}`;
  const servers = `${MCP_PRIVATE_PREFIX}{"mcpServers":{}}`;

  const start = async (more: string[], env: Record<string, string> = {}) => {
    vi.stubEnv(NO_BACKGROUND_ENV, undefined);
    const onDetached = vi.fn();
    const claude = fakeProgram(join(base, 'fake-claude'), CLAUDE);
    const end = await runSession(claude, ['--settings', settings, '--mcp-config', servers, ...more], { env: { CLAUDE_CONFIG_DIR: claudeDir, ...env }, onDetached });
    const seen = JSON.parse(readFileSync(join(claudeDir, 'seen.json'), 'utf8')) as { args: string[]; off: string | null };
    return { end, onDetached, seen, files: [seen.args[1]!, seen.args[3]!] };
  };

  it.each(['--bg', '--background'])('keeps its files under %s, of mode 600, and names the conversation', async (flag) => {
    const { onDetached, seen, files } = await start([flag], { FAKE_JOB: '1' });
    expect(files).toEqual([expect.stringContaining(backgroundFilesDir(claudeDir, 'settings')), expect.stringContaining(backgroundFilesDir(claudeDir, 'mcp-files'))]);
    expect(files.map((file) => readFileSync(file, 'utf8'))).toEqual(['{"env":{"A":"made-up"}}', '{"mcpServers":{}}']);
    if (POSIX_MODES) expect(files.map((file) => statSync(file).mode & 0o777)).toEqual([0o600, 0o600]);
    expect(seen.off).toBeNull();
    expect(onDetached).toHaveBeenCalledExactlyOnceWith(claudeDir, [ID]);
  });

  it('says that no job has its files, and keeps them, where claude ended well all the same', async () => {
    const { onDetached, files } = await start(['--bg']);
    expect(files.map((file) => existsSync(file))).toEqual([true, true]);
    expect(onDetached).toHaveBeenCalledExactlyOnceWith(claudeDir, []);
  });

  it('deletes them where claude failed and no job took them, and keeps them where one did', async () => {
    const failed = await start(['--bg'], { FAKE_EXIT: '1' });
    expect([failed.end, failed.files.map((file) => existsSync(file))]).toEqual([{ code: 1 }, [false, false]]);
    expect(failed.onDetached).not.toHaveBeenCalled();
    const taken = await start(['--bg'], { FAKE_EXIT: '1', FAKE_JOB: '1' });
    expect(taken.files.map((file) => existsSync(file))).toEqual([true, true]);
  });

  it('deletes the files of any other start when claude ends, and keeps it out of the background', async () => {
    const { onDetached, seen, files } = await start([], { FAKE_JOB: '1' });
    expect(files[0]).toContain(settingsFilesDir());
    expect(files.map((file) => existsSync(file))).toEqual([false, false]);
    expect([seen.off, onDetached.mock.calls]).toEqual(['1', []]);
    expect(readdirSync(settingsFilesDir())).toEqual([]);
  });
});
