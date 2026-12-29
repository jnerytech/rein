/** How many times the built rein starts git: each start is felt on Windows. */
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { forgetGitPlaces, keepGitPlaces } from '../src/locations.js';
import { inWorkTree } from '../src/storage.js';
import { sh } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const root = resolve(import.meta.dirname, '..');
const built = join(root, 'node_modules', '.cache', `rein-git-count-test-${process.pid}`);
const cli = join(built, 'dist', 'cli.js');
const counter = join(built, 'count.cjs');
const RUN = 'shop-team-01';

/** Loaded before rein: writes down the arguments of each git it starts, without the options rein gives every one. */
const COUNTER = `const cp = require('node:child_process');
const { appendFileSync } = require('node:fs');
const real = cp.spawnSync;
cp.spawnSync = (file, args, options) => {
  if (/git(\\.exe)?$/i.test(file)) appendFileSync(process.env.GIT_LOG, args.slice(args.indexOf('-C') + 2).join(' ') + '\\n');
  return real(file, args, options);
};
require('node:module').syncBuiltinESMExports();
`;

beforeAll(() => {
  mkdirSync(built, { recursive: true });
  copyFileSync(join(root, 'package.json'), join(built, 'package.json'));
  // What a session with a persona reads beside `dist`.
  for (const folder of ['personas', 'blocks', 'mods']) cpSync(join(root, folder), join(built, folder), { recursive: true });
  execFileSync(process.execPath, [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(root, 'tsconfig.build.json'), '--outDir', join(built, 'dist')]);
  writeFileSync(counter, COUNTER);
}, 120_000);
afterAll(() => rmSync(built, { recursive: true, force: true }));

/** An empty repository, and the environment of a rein that knows nothing of it yet. */
function world() {
  const base = realpathSync(tmpDir('rein-git-count-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  sh(cwd, 'init', '--quiet');
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: base,
    USERPROFILE: base,
    XDG_STATE_HOME: join(base, 'state'),
    XDG_CONFIG_HOME: join(base, 'config'),
    REIN_LANG: 'en',
    CI: '1',
    GIT_LOG: join(base, 'git.log'),
  };
  /** What git was asked by `rein <args>`. */
  const asked = (args: string[], input = '', extra: Record<string, string> = {}): string[] => {
    const run = spawnSync(process.execPath, ['--require', counter, cli, ...args], { cwd, env: { ...env, ...extra }, input, encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    return readFileSync(env.GIT_LOG!, 'utf8').trim().split('\n');
  };
  return { base, cwd, env, asked };
}

/** The questions about which repository this is: each is asked once. */
const places = (asked: string[]): string[] => asked.filter((line) => /^(rev-parse|remote) /.test(line));

describe('the git processes of a command', () => {
  it('are at most 12 to show the command of a session, and ask where the repository is once', () => {
    const asked = world().asked(['developer', '--print-cmd']);
    expect(asked.length).toBeLessThanOrEqual(12);
    expect(places(asked)).toEqual([...new Set(places(asked))]);
  });

  // The stand-in for claude is a shell script.
  // One of them is the log's: whether git tracks `.rein/logs` (ADR 0035). Six ask whether the repository may have written
  // `settings.local.json`, which decides what an isolated session takes from it (ADR 0028, section 3).
  // One asks for the links that git tracks among what a session loads (ADR 0036, section 2).
  it.skipIf(process.platform === 'win32')('are at most 21 to open a session where rein already installed its memory and there is no note', () => {
    const w = world();
    const claude = join(w.base, 'claude');
    writeFileSync(claude, '#!/bin/sh\n[ "$1" = --version ] && echo "2.1.358 (Claude Code)"\nexit 0\n');
    chmodSync(claude, 0o755);
    // Not CI: there a start installs nothing and asks for no review.
    const start = (): string[] => w.asked(['--developer', '--safe'], '', { REIN_CLAUDE_BIN: claude, CI: '' });
    start();
    const projects = join(w.env.XDG_CONFIG_HOME!, 'rein', 'projects');
    expect(readdirSync(projects).map((key) => existsSync(join(projects, key, 'memory-install.json')))).toEqual([true]);
    rmSync(w.env.GIT_LOG!);
    const asked = start();
    expect(asked.length).toBeLessThanOrEqual(21);
    expect(places(asked)).toEqual([...new Set(places(asked))]);

    // Notes of sessions and the two indexes are no fact, so they ask git nothing more.
    const memory = join(projects, readdirSync(projects)[0]!, 'memory');
    mkdirSync(join(memory, 'facts'), { recursive: true });
    for (const file of ['solo_developer.md', 'MEMORY.md', join('facts', 'INDEX.md')]) writeFileSync(join(memory, file), 'one\n');
    rmSync(w.env.GIT_LOG!);
    expect(start()).toHaveLength(asked.length);
  });

  it('are at most 12 to write a note, and ask where the repository is once', () => {
    const w = world();
    const teams = join(w.env.XDG_STATE_HOME!, 'rein', 'teams');
    mkdirSync(teams, { recursive: true });
    writeFileSync(
      join(teams, `${RUN}.json`),
      JSON.stringify({ schemaVersion: 7, run: RUN, team: 'team', cwd: w.cwd, startedAt: '2026-12-22T09:00:00.000Z', lead: { persona: 'lead', session: `${RUN}-lead-01` }, members: [], options: { lang: 'en' }, stoppedAt: null }),
    );
    const sessions = join(w.base, '.claude', 'sessions');
    mkdirSync(sessions, { recursive: true });
    writeFileSync(join(sessions, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'id-of-the-lead', name: `${RUN}-lead-01`, cwd: w.cwd }));
    const asked = w.asked(['note', 'build'], 'd\nsource: a test\ntext', { REIN_TEAM_RUN: RUN, CLAUDE_CODE_SESSION_ID: 'id-of-the-lead' });
    expect(asked.length).toBeLessThanOrEqual(12);
    expect(places(asked)).toEqual([...new Set(places(asked))]);
  });

  it('keep an answer only until it is forgotten, as before claude starts', () => {
    const folder = realpathSync(tmpDir('rein-git-count-'));
    keepGitPlaces();
    try {
      expect(inWorkTree(folder)).toBe(false);
      sh(folder, 'init', '--quiet');
      expect(inWorkTree(folder)).toBe(false);
    } finally {
      forgetGitPlaces();
    }
    expect(inWorkTree(folder)).toBe(true);
  });
});
