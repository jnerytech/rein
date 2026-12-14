import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectKey } from '../../src/context.js';
import { prepare } from '../../src/launch.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { openProject, pendingSetup, runContext } from '../../src/project.js';
import { claimNewRun } from '../../src/team/run-factory.js';
import { leadWritableDir } from '../../src/team/lead-settings.js';
import { leadArgs, memberArgs } from '../../src/team/session-args.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { write } from '../fakes/repo.js';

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
  const dirs = { global: join(config, 'context'), project: join(project, 'context'), repo: join(root, '.rein', 'context') };
  const ports = fakePorts(new Date('2026-12-11T12:00:00Z'), env);
  const run = (lang = 'en') => claimNewRun({ ...teamFromPersonas(['developer']), lang }, 'team', root, {}, ports);
  const promptOf = (args: string[]) => args[args.indexOf('--append-system-prompt') + 1]!;
  return {
    base,
    root,
    env,
    dirs,
    lead: (lang?: string) => promptOf(leadArgs(run(lang), catalog, undefined, undefined, ports)),
    member: () => {
      const started = run();
      return promptOf(memberArgs(started, started.members[0]!, catalog, undefined, undefined, ports));
    },
  };
}

describe('the project setup of a team lead', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('is in its prompt while the project has no context, with the folder to write in and the command that declines it', () => {
    const { lead, dirs, root, env } = sandbox();
    const prompt = lead();
    // First of all, so that a lead whose conversation was compacted does not interview again.
    expect(prompt).toContain(`Project setup. If ${dirs.project}/ already has files, the setup is done: skip to step 5.`);
    expect(prompt).toContain(`in ${dirs.project}/ (never in the repository)`);
    expect(prompt).toContain('If the user declines the setup, run `rein context decline`');
    // The folder it is told to write in is inside the one its guard allows.
    expect(`${dirs.project}/`.startsWith(`${leadWritableDir(root, env)}/`)).toBe(true);
    // It comes with the team description, in its place in the persona.
    expect(prompt.indexOf('Message a member with SendMessage')).toBeLessThan(prompt.indexOf('Project setup.'));
    expect(prompt.indexOf('Project setup.')).toBeLessThan(prompt.indexOf('## Focus'));
    expect(prompt).not.toContain('{{');
  });

  it("is in the team's language", () => {
    const { lead, dirs } = sandbox();
    const prompt = lead('pt-BR');
    expect(prompt).toContain(`Preparação do projeto. Se ${dirs.project}/ já tem arquivos, a preparação está feita: pule para o passo 5.`);
    expect(prompt).toContain('rode `rein context decline`');
    expect(prompt).toContain(`em ${dirs.project}/ (nunca no repositório)`);
    expect(prompt).toContain('Também ainda não há contexto global');
  });

  it('suggests the global context only while its folder does not exist', () => {
    const { lead, dirs } = sandbox();
    expect(lead()).toContain(`There is also no global context (${dirs.global}/) yet.`);
    expect(lead()).toContain('suggest that the user run `rein context edit all --global`');
    mkdirSync(dirs.global, { recursive: true });
    expect(lead()).toContain('Project setup.');
    expect(lead()).not.toContain('rein context edit all --global');
  });

  it.each([
    ['project', 'all.md'],
    ['project', 'developer.md'],
    ['repo', 'all.md'],
    ['repo', 'reviewer.md'],
  ] as const)('is gone once the %s layer has %s', (layer, file) => {
    const { lead, dirs } = sandbox();
    write(join(dirs[layer], file), 'A rule.');
    expect(lead()).not.toContain('Project setup.');
  });

  it('stays over empty files, files no persona reads and the global context', () => {
    const { lead, dirs } = sandbox();
    write(join(dirs.project, 'all.md'), ' \n');
    write(join(dirs.repo, 'notes.md'), 'not a persona');
    write(join(dirs.global, 'all.md'), 'A preference.');
    expect(lead()).toContain('Project setup.');
  });

  it.each(['en', 'pt-BR'])('says how to get a changed context to the running members (%s)', (lang) => {
    const { lead } = sandbox();
    expect(lead(lang)).toContain('`rein team refresh <');
  });

  it.each([
    ['project', 'all.md'],
    ['repo', 'developer.md'],
  ] as const)('gives way, once the %s layer has %s, to what the lead does when the context changes', (layer, file) => {
    const { lead, member, dirs } = sandbox();
    expect(lead()).not.toContain('Project context.');
    write(join(dirs[layer], file), 'A rule.');
    const prompt = lead();
    // The folder to write in is the private one, whichever layer already has files.
    expect(prompt).toContain(`propose one new line for ${dirs.project}/`);
    expect(prompt).toContain('write it only after the user approves');
    expect(prompt).toContain('refresh the affected members once they are idle, with `rein team refresh <member>...`');
    expect(prompt).toContain('a change to `all.md` affects everyone');
    expect(prompt).toContain('send it the change by message as a stopgap');
    expect(prompt).not.toContain('Project setup.');
    expect(prompt.indexOf('Message a member with SendMessage')).toBeLessThan(prompt.indexOf('Project context.'));
    expect(prompt.indexOf('Project context.')).toBeLessThan(prompt.indexOf('## Focus'));
    expect(prompt).not.toContain('{{');
    expect(lead('pt-BR')).toContain(`propor uma linha nova para ${dirs.project}/`);
    expect(member()).not.toContain('rein team refresh <member>...');
  });

  it('counts a file that is there but cannot be loaded as context', () => {
    const { lead, dirs } = sandbox();
    write(join(dirs.repo, 'all.md'), 'x'.repeat(64 * 1024 + 1));
    expect(lead()).not.toContain('Project setup.');
  });

  it('is not offered again after `rein context decline`, which opening the project keeps, until it is undone', async () => {
    const { lead, root, env } = sandbox();
    runContext(['decline'], personas, root, env, () => {});
    await openProject(root, { personas, env, warn: () => {} });
    expect(lead()).not.toContain('Project setup.');
    runContext(['decline', '--undo'], personas, root, env, () => {});
    expect(lead()).toContain('Project setup.');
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
    expect(member()).not.toContain('Project setup.');
    const solo = prepare(catalog, { persona: 'lead', lang: 'en', permission: 'default', session: 'new', passthrough: [] }, { cwd: root, env });
    expect(solo.join(' ')).not.toContain('Project setup.');
  });
});

/** What the lead of a team is told about where the project's rein files live (ADR 0007, section 6c and 5). */
describe('the lead and where rein keeps the project files', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  const ASK = "Where rein keeps the files. This machine has not chosen whether git tracks this project's `.rein/`.";
  const SAVE = 'rein context promote <all|persona> --replace';
  const config = (root: string, storage: string) => write(join(root, '.rein', 'config.json'), JSON.stringify({ storage }));
  /** What `rein project store --no-gitignore` records on this machine. */
  const track = (base: string, root: string) =>
    write(join(base, 'config', 'rein', 'projects', projectKey(root), 'project.json'), JSON.stringify({ path: root, tracking: { rein: true } }));

  it('asks once in a project with no context, in both languages, whether git tracks .rein/', () => {
    const { lead } = sandbox();
    const prompt = lead();
    expect(prompt).toContain(ASK);
    expect(prompt).toContain('once the user approves the files and before you write them');
    expect(prompt).toContain('should git track `.rein/`, so the team shares the context and ADRs?');
    expect(prompt).toContain('the default is no');
    expect(prompt).toContain('`rein project store --no-gitignore`');
    expect(prompt).toContain(SAVE);
    // In the setup, before the global suggestion.
    expect(prompt.indexOf(ASK)).toBeGreaterThan(prompt.indexOf('Project setup.'));
    expect(prompt.indexOf(ASK)).toBeLessThan(prompt.indexOf('There is also no global context'));
    expect(prompt).not.toContain('{{');
    const pt = lead('pt-BR');
    expect(pt).toContain('Onde o rein guarda os arquivos. Esta máquina ainda não escolheu');
    expect(pt).toContain('o git deve versionar o `.rein/`, para a equipe compartilhar o contexto e os ADRs?');
    expect(pt).toContain('`rein project store --no-gitignore`');
  });

  it('does not ask in external mode, nor once this machine tracks .rein/, and keeps the lead out of .rein/ when external', () => {
    const { lead, root, base } = sandbox();
    config(root, 'external');
    const prompt = lead();
    expect(prompt).toContain('Project setup.');
    expect(prompt).not.toContain(ASK);
    expect(prompt).not.toContain(SAVE);
    expect(prompt).not.toContain('This project keeps its context in the repository');
    config(root, 'repo');
    expect(lead()).toContain(ASK);
    track(base, root);
    expect(lead()).not.toContain(ASK);
    expect(lead()).toContain(SAVE);
  });

  it('asks, with no save step, in a repository that tracks .rein/ and this machine did not choose it', () => {
    const { lead, root } = sandbox();
    config(root, 'repo');
    execFileSync('git', ['-C', root, 'add', '.rein/config.json']);
    const prompt = lead();
    expect(prompt).toContain(ASK);
    expect(prompt).not.toContain('This project keeps its context in the repository');
  });

  it('does not ask when the setup was declined, and has no setup to ask in', async () => {
    const { lead, root, env } = sandbox();
    runContext(['decline'], personas, root, env, () => {});
    await openProject(root, { personas, env, warn: () => {} });
    expect(lead()).not.toContain(ASK);
  });

  it.each([
    ['en', 'This project keeps its context in the repository, in `.rein/context/`.', 'only for text the user approved'],
    ['pt-BR', 'Este projeto guarda o contexto no repositório, em `.rein/context/`.', 'só para texto que o usuário aprovou'],
  ])('puts the save step in the setup by default in git (%s)', (lang, step, approved) => {
    const { lead, dirs } = sandbox();
    const prompt = lead(lang);
    expect(prompt).toContain(step);
    expect(prompt).toContain(approved);
    expect(prompt).toContain(SAVE);
    // The lead still writes only in the private folder; rein moves the file.
    expect(prompt).toContain(`${dirs.project}/`);
    expect(prompt).not.toContain('{{');
  });

  it('puts the save step in the context text of a project that has context, when it goes to .rein/', () => {
    const { lead, root, dirs } = sandbox();
    write(join(dirs.repo, 'all.md'), 'A rule.');
    const prompt = lead();
    expect(prompt).toContain('Project context.');
    expect(prompt).toContain(`After you write an approved file in ${dirs.project}/, move it with \`${SAVE}\``);
    expect(prompt).not.toContain(ASK);
    config(root, 'external');
    const external = lead();
    expect(external).toContain('Project context.');
    expect(external).not.toContain(SAVE);
  });
});
