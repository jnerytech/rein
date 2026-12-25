import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectKey } from '../../src/context.js';
import { prepare } from '../../src/launch.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { openProject, pendingSetup, runContext } from '../../src/context-command.js';
import { claimNewRun } from '../../src/team/run-factory.js';
import { leadArgs, memberArgs } from '../../src/team/session-args.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { write } from '../fakes/repo.js';
import { systemPrompt } from '../fakes/prompt.js';
import { absoluteRulePath } from '../../src/team/lead-settings.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const personas = new Set(catalog.keys());

/** A repository with its own config home, and the system prompts of a team opened in it. */
function sandbox(name = 'shop') {
  const base = realpathSync(tmpDir('rein-setup-'));
  const root = join(base, name);
  mkdirSync(root);
  execFileSync('git', ['-C', root, 'init', '--quiet']);
  const env = { XDG_CONFIG_HOME: join(base, 'config'), HOME: base };
  const config = join(env.XDG_CONFIG_HOME, 'rein');
  const project = join(config, 'projects', projectKey(root));
  const dirs = { global: join(config, 'personas', 'en'), project: join(project, 'personas', 'en'), repo: join(root, '.rein', 'personas', 'en') };
  const ports = fakePorts(new Date('2026-12-11T12:00:00Z'), env);
  const run = (lang = 'en') => claimNewRun({ ...teamFromPersonas(['developer']), lang }, 'team', root, {}, ports);
  const promptOf = (args: string[]) => systemPrompt(args)!;
  return {
    base,
    root,
    env,
    dirs,
    lead: (lang?: string) => promptOf(leadArgs(run(lang), catalog, undefined, undefined, ports)),
    leadArgv: () => leadArgs(run(), catalog, undefined, undefined, ports),
    member: () => {
      const started = run();
      return promptOf(memberArgs(started, started.members[0]!, catalog, undefined, undefined, ports));
    },
  };
}

describe("the lead's settings hold the persona folders (ADR 0017, section 5)", () => {
  it("deny a redirection into the user's, the project's and every project's persona folders", () => {
    const { env, leadArgv, root } = sandbox();
    const args = leadArgv();
    const settings = JSON.parse(args[args.indexOf('--settings') + 1]!) as { permissions: { deny: string[] } };
    const config = absoluteRulePath(join(env.XDG_CONFIG_HOME, 'rein'));
    const key = projectKey(root);
    for (const rule of [`personas/**`, `projects/*/personas/**`, `projects/${key}/personas/**`, `context/**`, `projects/${key}/context/**`]) {
      expect(settings.permissions.deny).toContain(`Edit(${config}/${rule})`);
    }
  });
});

describe('what the lead is told about the context of the project (ADR 0015, section 1)', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  const NONE = 'No project context.';
  const HAS = 'Project context.';

  it('is one notice while the project has no context: say that `rein context new all` sets it up, and write nothing', () => {
    const { lead } = sandbox();
    const prompt = lead();
    expect(prompt).toContain(NONE);
    expect(prompt).toContain('`rein context new all`');
    expect(prompt).toContain('Never write context files yourself');
    // It comes with the team description, in its place in the persona.
    expect(prompt.indexOf('Message a member with SendMessage')).toBeLessThan(prompt.indexOf(NONE));
    expect(prompt.indexOf(NONE)).toBeLessThan(prompt.indexOf('## Focus'));
    // Nothing of the old setup: the interview, the folder to write in, the save step, the git question.
    for (const old of ['Project setup.', 'After you write an approved file', 'run `rein context decline`', 'Where rein keeps the files', 'There is also no global context']) {
      expect(prompt, old).not.toContain(old);
    }
    expect(prompt).not.toContain('{{');
  });

  it("is in English whatever the team's language is (ADR 0016)", () => {
    const { lead } = sandbox();
    expect(lead('pt-BR')).toContain(NONE);
    expect(lead('pt-BR')).not.toContain('Preparação do projeto');
  });

  it.each([
    ['project', 'all.md'],
    ['project', 'developer.md'],
    ['repo', 'all.md'],
    ['repo', 'reviewer.md'],
  ] as const)('gives way, once the %s layer has %s, to the notice that names the commands and says never to write', (layer, file) => {
    const { lead, member, dirs } = sandbox();
    expect(lead()).not.toContain(HAS);
    write(join(dirs[layer], file), 'A rule.');
    const prompt = lead();
    expect(prompt).not.toContain(NONE);
    expect(prompt).toContain('you never write them');
    expect(prompt).toContain('`rein context new <persona>`');
    expect(prompt).toContain('choose to update the context when you resume the team');
    expect(prompt).toContain('refresh the affected members once they are idle, with `rein team refresh <member>...`');
    expect(prompt).toContain('send it the change by message as a stopgap');
    // No writing: no folder, no save step, no approval to write.
    for (const old of ['propose one new line', 'write it only after the user approves', 'After you write an approved file']) {
      expect(prompt, old).not.toContain(old);
    }
    expect(prompt.indexOf('Message a member with SendMessage')).toBeLessThan(prompt.indexOf(HAS));
    expect(prompt.indexOf(HAS)).toBeLessThan(prompt.indexOf('## Focus'));
    expect(prompt).not.toContain('{{');
    expect(member()).not.toContain('rein team refresh <member>...');
  });

  it('stays the notice of no context over empty files, files no persona reads and the global context', () => {
    const { lead, dirs } = sandbox();
    write(join(dirs.project, 'all.md'), ' \n');
    write(join(dirs.repo, 'notes.md'), 'not a persona');
    write(join(dirs.global, 'all.md'), 'A preference.');
    expect(lead()).toContain(NONE);
  });

  it('counts a file that is there but cannot be loaded as context', () => {
    const { lead, dirs } = sandbox();
    write(join(dirs.repo, 'all.md'), 'x'.repeat(64 * 1024 + 1));
    expect(lead()).not.toContain(NONE);
  });

  it('is not said again after `rein context decline`, which opening the project keeps, until it is undone', async () => {
    const { lead, root, env } = sandbox();
    runContext(['decline'], personas, root, env, () => {}, true);
    await openProject(root, { personas, env, warn: () => {} });
    expect(lead()).not.toContain(NONE);
    runContext(['decline', '--undo'], personas, root, env, () => {}, true);
    expect(lead()).toContain(NONE);
  });

  it('waits while the project seems to have moved: its context may be under the old key', async () => {
    const { base, root, env } = sandbox();
    execFileSync('git', ['-C', root, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git']);
    await openProject(root, { personas, env, warn: () => {} });
    const moved = join(base, 'moved');
    renameSync(root, moved);
    expect(pendingSetup(moved, personas, env)).toBeUndefined();
  });

  it('is only for the lead of a team', () => {
    const { member, root, env } = sandbox();
    expect(member()).not.toContain(NONE);
    const solo = prepare(catalog, { persona: 'lead', lang: 'en', permission: 'default', session: 'new', passthrough: [] }, { cwd: root, env });
    expect(solo.join(' ')).not.toContain(NONE);
  });
});
