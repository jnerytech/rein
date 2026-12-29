import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { builtinBlockDir } from '../../src/blocks.js';
import { handoffRule, memberPreamble, teamDescription, teamWorkflow } from '../../src/team/member.js';
import { runDir } from '../../src/team/registry.js';
import type { RunMember, TeamRun } from '../../src/team/registry.js';
import { tmpDir } from '../fakes/tmp.js';
import { GIT_ENV } from '../fakes/repo.js';
import { SH } from '../fakes/machine.js';

// ADR 0006, step 1: the workflow block every team session carries, and the handoff id it renders.

// The team texts are English only (ADR 0016): a team that answers in another language gets the same ones.
const LANGS = ['en', 'pt-BR'];
const BOARD = '/state/rein/teams/t-01/board.md';
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const read = (lang: string, name: string) => readFileSync(join(builtinBlockDir(), lang, `${name}.md`), 'utf8');
const placeholders = (text: string) => [...new Set(text.match(/\{\{[A-Z_]+\}\}/g) ?? [])].sort();
const words = (text: string) => text.replace(/\{\{[A-Z_]+\}\}/g, '').split(/\s+/).filter(Boolean).length;

function member(name: string): RunMember {
  return { name, persona: 'developer', session: `t-01-${name}`, host: { kind: 'tmux', id: `rein-t-01-${name}` }, addedAt: '2026-12-09T00:00:00Z', autocompact: 'off' };
}

function makeRun(lang: string, options: Partial<TeamRun['options']> = {}): TeamRun {
  return {
    run: 't-01',
    team: 't',
    cwd: '/repos/t',
    startedAt: '2026-12-09T00:00:00Z',
    lead: { persona: 'lead', autocompact: 'off', session: 't-01-lead' },
    // Developers write code: with worktrees each has one (without, the run would be a mixed one, ADR 0010).
    members: ['a', 'b'].map((name) => ({
      ...member(name),
      ...(options.worktrees ? { worktree: { root: `/wt/${name}`, cwd: `/wt/${name}`, branch: `rein/t-01/${name}` } } : {}),
    })),
    options: { lang, permission: 'yolo', workDir: runDir('t-01'), ...options },
    stoppedAt: null,
  };
}

describe.each(LANGS)('team workflow block in a %s team', (lang) => {
  const WORKTREES = { worktrees: { base: 'main' } };

  it('is in every member preamble and in the lead description, once, static or dynamic', () => {
    const heading = read('en', 'team-workflow').split('\n')[0]!;
    for (const options of [{}, { dynamic: { max: 4 } }, WORKTREES]) {
      const run = makeRun(lang, options);
      const texts = [memberPreamble(run, run.members[0]!, catalog, BOARD), teamDescription(run, catalog, BOARD)];
      for (const text of texts) {
        expect(text.split(heading).length - 1).toBe(1);
        expect(text).not.toContain('{{');
        expect(text).toContain(teamWorkflow(run));
      }
    }
  });

  it('gives the diff fingerprint without worktrees, and the commit hash with them', () => {
    const fingerprint = handoffRule(makeRun(lang));
    const hash = handoffRule(makeRun(lang, { worktrees: { base: 'develop' } }));
    expect(fingerprint).toContain('git diff-index -p HEAD');
    expect(fingerprint).not.toContain('git rev-parse HEAD');
    expect(hash).toContain('git rev-parse HEAD');
    expect(hash).toContain('develop...<hash>');
    expect(hash).not.toContain('diff-index');
    expect(teamWorkflow(makeRun(lang))).toContain(fingerprint);
  });

  it('keeps the brief fields, the loop and the ways out', () => {
    const text = teamWorkflow(makeRun(lang));
    for (const field of ['Task', 'Verify by', 'Integrate by']) expect(text).toContain(`**${field}**`);
    expect(text).toMatch(/integrate `<task>` at `<id>`, approved/);
    expect(text).toMatch(/ending your turn, not sleeping/);
    expect(text).toMatch(/Do not reply only to say a message arrived/);
    for (const role of ['Architect', 'Researcher', 'Security', 'Tester', 'Debugger', 'Tech-writer']) expect(text).toContain(`**${role}`);
  });
});

describe('team workflow texts', () => {
  const NAMES = ['team-workflow', 'team-handoff-fingerprint', 'team-handoff-worktree'];

  it('carry the placeholders the code fills', () => {
    expect(placeholders(read('en', 'team-workflow'))).toEqual(['{{HANDOFF}}']);
    expect(placeholders(read('en', 'team-handoff-worktree'))).toEqual(['{{BASE}}']);
  });

  // ADR 0006, section 5: the block is in every session's prompt, so it cannot grow unnoticed. The
  // handoff texts are counted apart, because only one of them is in a prompt.
  it('keeps the block within 600 words', () => {
    expect(words(read('en', 'team-workflow'))).toBeLessThanOrEqual(600);
    for (const name of NAMES.slice(1)) expect(words(read('en', name)), name).toBeLessThanOrEqual(130);
  });
});

describe('the diff fingerprint command', () => {
  // The command of the handoff text, run for real in temporary repositories. No user configuration reaches git.
  const EMPTY = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391';
  const template = /```sh\n([\s\S]*?)```/.exec(handoffRule(makeRun('en')))![1]!;
  const quote = (files: string[]) => files.map((f) => `'${f}'`).join(' ');

  const git = (cwd: string, args: string[], env: NodeJS.ProcessEnv = GIT_ENV) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();

  /** The command with its two lists filled in. */
  function fingerprint(cwd: string, changed: string[], added: string[] = [], env: NodeJS.ProcessEnv = GIT_ENV): string {
    expect(template).toContain("'<changed file>' …");
    expect(template).toContain("'<new file>' …");
    const command = template.replace("'<changed file>' …", quote(changed)).replace("'<new file>' …", quote(added));
    return execFileSync(SH, ['-c', command], { cwd, env, encoding: 'utf8' }).trim();
  }

  /** A repository with `a.txt` and `my file.txt` committed, then `a.txt` changed and `new file.txt` added. */
  function repo(): string {
    const dir = tmpDir('rein-fingerprint-');
    git(dir, ['init', '-q', '-b', 'main']);
    mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'a.txt'), 'a\n');
    writeFileSync(join(dir, 'my file.txt'), 'm\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-q', '-m', 'first']);
    writeFileSync(join(dir, 'a.txt'), 'a changed\n');
    writeFileSync(join(dir, 'my file.txt'), 'm changed\n');
    writeFileSync(join(dir, 'new file.txt'), 'new\n');
    return dir;
  }

  const FILES: [string[], string[]] = [['a.txt', 'my file.txt'], ['new file.txt']];

  it('gives the same hash from the root and from a subfolder, and not the hash of empty input', () => {
    const dir = repo();
    const here = fingerprint(dir, ...FILES);
    expect(here).toMatch(/^[0-9a-f]{40}$/);
    expect(here).not.toBe(EMPTY);
    expect(fingerprint(join(dir, 'sub'), ...FILES)).toBe(here);
  });

  it('is the hash of empty input when the diff is empty, so a verifier can tell it is wrong', () => {
    expect(fingerprint(repo(), ['sub'])).toBe(EMPTY);
  });

  it('does not change with user configuration that changes `git diff`', () => {
    const dir = repo();
    const plain = fingerprint(dir, ...FILES);
    const configured = { ...GIT_ENV, GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'diff.noprefix', GIT_CONFIG_VALUE_0: 'true', GIT_CONFIG_KEY_1: 'color.ui', GIT_CONFIG_VALUE_1: 'always' };
    expect(fingerprint(dir, ...FILES, configured)).toBe(plain);
    // The reason for the plumbing command: `git diff` gives another output under the same configuration.
    expect(git(dir, ['diff', '--', 'a.txt'], configured)).not.toBe(git(dir, ['diff', '--', 'a.txt']));
  });

  it('does not change when a file is only touched, and changes when its content does', () => {
    const dir = repo();
    const before = fingerprint(dir, ...FILES);
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(dir, 'a.txt'), later, later);
    utimesSync(join(dir, 'new file.txt'), later, later);
    expect(fingerprint(dir, ...FILES)).toBe(before);
    writeFileSync(join(dir, 'new file.txt'), 'new, edited\n');
    expect(fingerprint(dir, ...FILES)).not.toBe(before);
    writeFileSync(join(dir, 'a.txt'), 'a edited again\n');
    expect(fingerprint(dir, ...FILES)).not.toBe(before);
  });

  it('leaves the index alone, so `git stash` keeps working', () => {
    const dir = repo();
    fingerprint(dir, ...FILES);
    expect(git(dir, ['diff', '--cached', '--name-only'])).toBe('');
    git(dir, ['stash']);
    expect(git(dir, ['status', '--porcelain'])).toBe('?? "new file.txt"');
  });
});
