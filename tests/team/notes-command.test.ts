/** `rein note` (ADR 0023, section 1a): what it reads, and thirty built commands writing at once. */
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runNote } from '../../src/team/note-command.js';
import { sh } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const root = resolve(import.meta.dirname, '..', '..');
const built = join(root, 'node_modules', '.cache', `rein-team-note-test-${process.pid}`);
const cli = join(built, 'dist', 'cli.js');
const RUN = 'shop-team-01';

beforeAll(() => {
  mkdirSync(built, { recursive: true });
  copyFileSync(join(root, 'package.json'), join(built, 'package.json'));
  execFileSync(process.execPath, [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(root, 'tsconfig.build.json'), '--outDir', join(built, 'dist')]);
}, 120_000);
afterAll(() => rmSync(built, { recursive: true, force: true }));

/** A team whose lead's session is this process. */
function world() {
  const base = realpathSync(tmpDir('rein-team-note-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  sh(cwd, 'init', '--quiet');
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: base,
    USERPROFILE: base,
    XDG_STATE_HOME: join(base, 'state'),
    XDG_CONFIG_HOME: join(base, 'config'),
    REIN_TEAM_RUN: RUN,
    CLAUDE_CODE_SESSION_ID: 'id-of-the-lead',
    REIN_LANG: 'en',
    // Ten candidates make a review due: its process of its own would start a claude, and stay in the folder after the test.
    CI: '1',
  };
  const teams = join(env.XDG_STATE_HOME!, 'rein', 'teams');
  mkdirSync(teams, { recursive: true });
  writeFileSync(
    join(teams, `${RUN}.json`),
    JSON.stringify({ schemaVersion: 7, run: RUN, team: 'team', cwd, startedAt: '2026-12-22T09:00:00.000Z', lead: { persona: 'lead', session: `${RUN}-lead-01` }, members: [], options: { lang: 'en' }, stoppedAt: null }),
  );
  const sessions = join(base, '.claude', 'sessions');
  mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'id-of-the-lead', name: `${RUN}-lead-01`, cwd }));
  return { base, env, folder: join(cwd, '.rein', 'memory') };
}

describe('rein note', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** Runs the command in this process with `input` piped to it, and gives what it printed. */
  async function note(w: ReturnType<typeof world>, input: string, ...args: string[]): Promise<string> {
    for (const [name, value] of Object.entries(w.env)) vi.stubEnv(name, value);
    const stdin = Object.getOwnPropertyDescriptor(process, 'stdin')!;
    Object.defineProperty(process, 'stdin', { configurable: true, get: () => Readable.from(input ? [input] : []) });
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line));
    try {
      await runNote(args);
    } finally {
      Object.defineProperty(process, 'stdin', stdin);
    }
    return lines.join('\n');
  }

  it('takes the first line as the description and the rest as the text, and deletes on an empty file', async () => {
    const w = world();
    expect(await note(w, 'how to build\r\nsource: the package file\r\n\r\nRun npm run build.\r\nThen test.\r\n', 'build')).toContain('Saved ');
    expect(readFileSync(join(w.folder, 'inbox', 'build.md'), 'utf8')).toMatch(/description: "how to build"[\s\S]*\nRun npm run build\.\nThen test\.\n$/);
    expect(await note(w, '  \n', 'build')).toBe('Took back the candidate build.');
  });

  it('takes where a subject note came from in the lines after the description, and leaves them in a session note', async () => {
    const w = world();
    const lines = 'source: the CI file\ntype: reference\npaths: src, package.json\ncheck_file: package.json\ncheck_text: "name": "shop"\n';
    expect(await note(w, `how to build\n${lines}\nsource: said again in the text.`, 'build')).toContain('It reads as to check already: ');
    expect(readFileSync(join(w.folder, 'inbox', 'build.md'), 'utf8')).toContain(
      '  type: reference\n  author: shop-team-01_lead-01\n  source: "the CI file"\n  paths: ["src","package.json"]\n  check_file: "package.json"\n  check_text: "\\"name\\": \\"shop\\""\n',
    );
    expect(readFileSync(join(w.folder, 'inbox', 'build.md'), 'utf8')).toMatch(/---\n\nsource: said again in the text\.\n$/);
    await note(w, 'where I stopped\nsource: a line of the text');
    expect(readFileSync(join(w.folder, 'shop-team-01_lead-01.md'), 'utf8')).toMatch(/---\n\nsource: a line of the text\n$/);
  });

  it('writes nothing from a first line alone, or from more than it reads', async () => {
    const w = world();
    await expect(note(w, 'only a description\n', 'build')).rejects.toThrow('no text after the first line');
    await expect(note(w, `d\n${'x'.repeat(30_000)}`, 'build')).rejects.toThrow('too long');
    expect(() => readdirSync(w.folder)).toThrow();
  });

  it('takes a subject alone as an argument', async () => {
    const w = world();
    for (const args of [['a', 'b'], ['--force']]) await expect(note(w, 'd\ntext', ...args)).rejects.toThrow('rein note [<subject>]');
  });

  it('says outside a team that it works only in one, before it reads anything', async () => {
    const w = world();
    w.env.REIN_TEAM_RUN = '';
    await expect(note(w, '', 'build')).rejects.toThrow('rein note works in a session of a team, or in one rein started with a persona.');
    expect(() => readdirSync(w.folder)).toThrow();
  });

  const run = (w: ReturnType<typeof world>, input: string, subject: string) =>
    new Promise<{ status: number | null; said: string }>((done, failed) => {
      const child = spawn(process.execPath, [cli, 'note', subject], { cwd: w.base, env: w.env });
      let said = '';
      child.stdout.on('data', (data) => (said += data));
      child.stderr.on('data', (data) => (said += data));
      child.on('error', failed);
      child.on('close', (status) => done({ status, said }));
      child.stdin.end(input);
    });

  it('keeps every candidate when thirty commands write at once', async () => {
    const w = world();
    const subjects = Array.from({ length: 30 }, (_, i) => `note-${i}`);
    const runs = await Promise.all(subjects.map((subject) => run(w, `about ${subject}\nsource: a test\ntext`, subject)));
    expect(runs.filter((r) => r.status !== 0).map((r) => r.said)).toEqual([]);
    // Each one saved in the project's folder: one that took another folder would be missing here.
    expect(runs.filter((r) => !r.said.includes(`Saved ${join(w.folder, 'inbox')}`)).map((r) => r.said)).toEqual([]);
    expect(readdirSync(join(w.folder, 'inbox')).sort()).toEqual(subjects.map((subject) => `${subject}.md`).sort());
  }, 180_000);

  it('refuses a key without showing it', async () => {
    const w = world();
    const key = `ghp_${'FAKE'.repeat(9)}`;
    const refused = await run(w, `d\nsome text\nthe token: ${key}`, 'keys');
    expect(refused.status).not.toBe(0);
    expect(refused.said).toContain('Line 2 ');
    expect(refused.said).not.toContain('FAKE');
    const files = readdirSync(w.base, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    expect(files.filter((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8').includes(key))).toEqual([]);
  });
});
