/** A member in a worktree reads the project's context and personas from the project's folder, never its own copy (ADR 0007). */
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { runMemberSession } from '../../src/team/launch.js';
import { programMemberPrompt } from '../../src/team/member-prompt.js';
import { fakePorts } from '../fakes/ports.js';
import { claimNewRun } from '../fakes/claim-run.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const NOW = new Date('2026-12-29T12:00:00Z');
const scribe = (body: string): string => `---\nname: scribe\ndescription: Writes things down\n---\n${body}\n`;

afterEach(() => vi.unstubAllEnvs());

/** A project whose context and `scribe` persona say one thing in its folder and another in the member's worktree. */
function project() {
  const base = realpathSync(tmpDir('rein-member-files-'));
  const repo = join(base, 'repo');
  const tree = join(base, 'tree');
  const env = { REIN_LANG: 'en', XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), CLAUDE_CONFIG_DIR: join(base, 'claude'), PATH: process.env.PATH! };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  write(join(base, 'claude', 'settings.json'), '{}');
  write(join(repo, '.rein', 'personas', 'en', 'all.md'), 'OLD-CONTEXT');
  write(join(repo, '.rein', 'personas', 'en', 'scribe.md'), scribe('OLD-PERSONA'));
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, 'add', '-A');
  sh(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'one');
  sh(repo, 'worktree', 'add', '-q', '-b', 'member', tree);
  // The person's edit, not committed: the worktree keeps the old text.
  write(join(repo, '.rein', 'personas', 'en', 'all.md'), 'NEW-CONTEXT');
  write(join(repo, '.rein', 'personas', 'en', 'scribe.md'), scribe('NEW-PERSONA'));
  // What a member's process loads from the folder it is in.
  const fromTree = loadPersonas(builtinPersonaDir(), '/nonexistent', join(tree, '.rein', 'personas'));
  const ports = fakePorts(NOW, env);
  const run = claimNewRun(teamFromPersonas(['scribe']), 'team', repo, { now: NOW }, ports);
  ports.runs.update(run.run, (r) => {
    r.members[0]!.worktree = { root: tree, cwd: tree, branch: 'member' };
  });
  return { repo, ports, run: run.run, fromTree };
}

/** All a member's `claude` is started with: its prompt is among the arguments until `exec` writes it to a file. */
const told = (args: readonly string[]): string => args.join('\n');

describe("a member's project files", () => {
  it('are the project folder\'s at the first start and at every start after', () => {
    const t = project();
    runMemberSession(t.run, 'scribe-01', t.fromTree, undefined, t.ports);
    const first = told(t.ports.execs[0]!.args);
    expect(first).toContain('NEW-CONTEXT');
    expect(first).toContain('NEW-PERSONA');
    expect(first).not.toMatch(/OLD-(CONTEXT|PERSONA)/);

    write(join(t.repo, '.rein', 'personas', 'en', 'all.md'), 'NEWER-CONTEXT');
    runMemberSession(t.run, 'scribe-01', t.fromTree, undefined, t.ports);
    expect(told(t.ports.execs[1]!.args)).toContain('NEWER-CONTEXT');
  });

  it('are the same for a member on another program', () => {
    const t = project();
    const run = t.ports.runs.read(t.run);
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent', join(t.repo, '.rein', 'personas'));
    const { system } = programMemberPrompt(run, { ...run.members[0]!, program: { name: 'opencode', version: '1' } as never }, catalog, t.ports.env);
    expect(system).toContain('NEW-CONTEXT');
    expect(system).not.toContain('OLD-CONTEXT');
  });
});
