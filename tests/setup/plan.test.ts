/** The plan of a setup (ADR 0033, sections 2 and 3): what `rein setup save` takes, refuses and keeps. */
import { mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { lookupProject, projectKeyDir } from '../../src/project.js';
import { checkPlan, contextPath, deletePlan, hashOf, hasPlan, type PlanWorld, readPlan, savePlan, type SetupPlan } from '../../src/setup/plan.js';
import { readPlanText } from '../../src/setup/plan-text.js';
import { runSetup, SETUP_SESSION_ENV, type SetupPorts } from '../../src/setup/command.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

function world(isRepository = true): PlanWorld {
  const base = tmpDir('rein-setup-');
  const cwd = join(base, 'shop');
  write(join(cwd, 'README.md'), 'shop\n');
  if (isRepository) sh(cwd, 'init', '-q', '-b', 'main');
  return { cwd, catalog, env: { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base } };
}

const TEAM = 'plan: 1\nkind: team\nname: app-build\nlanguage: pt-BR\nfiles: repo\ngit: yes\nmembers: developer, developer, reviewer\nrecruit: yes\nmax: 6\ntier: medium\npermission: yolo\nworktrees: no\nlimit: 5h=80\n';
const MAINTAINER = '---\nname: maintainer\ndescription: Keeps the shop\n---\n# Maintainer\n\n## Ask the user before\n\n- Publishing.\n';

const planOf = (text: string, at: PlanWorld): SetupPlan => {
  const read = readPlanText(text, at);
  if ('problems' in read) throw new Error(read.problems.join('\n'));
  return read.plan;
};
const problemsOf = (text: string, at: PlanWorld = world()): string[] => {
  const read = readPlanText(text, at);
  return 'problems' in read ? read.problems : [];
};

/** Every file under `dir`, with its text. */
function files(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.parentPath.includes('.git'))
      .map((entry) => [join(entry.parentPath, entry.name), readFileSync(join(entry.parentPath, entry.name), 'utf8')]),
  );
}

describe('the text of a plan', () => {
  it('becomes a team, its instructions and a maintainer, whose own headings stay', () => {
    const at = world();
    const plan = planOf(`${TEAM}\n=== all ===\n\n# Shop\n\n## Tests\nnpm test\n\n=== persona maintainer ===\n${MAINTAINER}`, at);
    expect(plan).toEqual({
      schemaVersion: 1,
      lang: 'pt-BR',
      storage: 'repo',
      gitTracked: true,
      team: {
        name: 'app-build',
        def: {
          members: [
            { name: 'developer-01', persona: 'developer' },
            { name: 'developer-02', persona: 'developer' },
            { name: 'reviewer-01', persona: 'reviewer' },
          ],
          dynamic: { max: 6 },
          lang: 'pt-BR',
          tier: 'medium',
          permission: 'yolo',
          worktrees: false,
          quota: { limits: { '5h': 80 } },
        },
      },
      context: [{ name: 'all', layer: 'repo', text: '# Shop\n\n## Tests\nnpm test\n', base: null }],
      maintainer: { text: MAINTAINER, base: null },
    });
  });

  it('becomes an isolated team, but not one of the repository\'s with a persona of the person\'s own', () => {
    const at = world();
    const team = (more: string) => `plan: 1\nkind: team\nname: a\npermission: plan\nmembers: developer\n${more}`;
    expect(planOf(team('files: repo\ngit: yes\nisolated: yes\n'), at).team?.def.repoOnly).toBe(true);
    expect(planOf(team('files: private\nisolated: no\n'), at).team?.def.repoOnly).toBe(false);
    expect(problemsOf(team('files: repo\ngit: yes\nisolated: maybe\n'), at)).toHaveLength(1);
    expect(planOf(team('files: private\nisolated: yes\n'), at).team?.def.repoOnly).toBe(true);
    expect(problemsOf('plan: 1\nkind: single\npermission: plan\nisolated: yes\n', at)).toEqual([expect.stringContaining('only with kind: team')]);
    const own = join(at.cwd, '..', 'own');
    write(join(own, 'en', 'mine.md'), '---\nname: mine\ndescription: d\n---\nWork.\n');
    const here = { ...at, catalog: loadPersonas(builtinPersonaDir(), own) };
    expect(problemsOf(team('files: repo\ngit: yes\nisolated: yes\n').replace('developer', 'developer, mine'), here)).toEqual([expect.stringContaining('"mine" is a persona of the person')]);
    expect(planOf(team('files: private\nisolated: yes\n').replace('developer', 'developer, mine'), here).team?.def.repoOnly).toBe(true);
  });

  it('becomes a single session', () => {
    expect(planOf('plan: 1\nkind: single\npersona: developer\npermission: default\nmodel: opus\neffort: high\n', world())).toEqual({
      schemaVersion: 1,
      single: { persona: 'developer', permission: 'default', model: 'opus', effort: 'high' },
    });
  });

  it('takes the text a file has now as the base of its change', () => {
    const at = world();
    write(contextPath(at, { name: 'all', layer: 'project' }), 'before\n');
    const plan = planOf('plan: 1\nfiles: private\n=== all ===\nafter\n', at);
    expect(plan.context).toEqual([{ name: 'all', layer: 'project', text: 'after\n', base: hashOf('before\n') }]);
  });

  it('takes the language of the conversation, which alone changes nothing', () => {
    const at = world();
    expect(planOf(`${TEAM.replace('plan: 1\n', 'plan: 1\nconversation: pt_BR\n')}=== all ===\ntext\n`, at).conversation).toBe('pt-BR');
    expect(problemsOf('plan: 1\nconversation: pt-BR\nfiles: private\n', at)).toEqual([]);
    expect(problemsOf('plan: 1\nconversation: pt-BR\n', at)).toEqual([expect.stringContaining('It changes nothing.')]);
    expect(problemsOf('plan: 1\nconversation: elvish\nfiles: private\n', at)).toEqual([expect.stringContaining('is not a language')]);
  });

  it.each<[string, string, string]>([
    ['no version', 'kind: single\npermission: default\n', 'plan: It is missing. The first line is: plan: 1'],
    ['another version', 'plan: 2\nkind: single\npermission: default\n', 'line 1, plan: This rein reads version 1, not 2.'],
    ['nothing in it', 'plan: 1\n', 'line 1, plan: It changes nothing.'],
    ['a line that is no field', 'plan: 1\nsome words\n', 'line 2: It is not a "key: value" line, and no section started before it.'],
    ['a key twice', 'plan: 1\nfiles: repo\nfiles: repo\n', 'line 2, files: It is there twice.'],
    ['a mistyped key', 'plan: 1\nkind: team\ntire: low\n', 'line 3, tire: A plan has no such key. Did you mean "tier"?'],
    ['a key of the other kind', 'plan: 1\nkind: single\nmembers: developer\npermission: default\n', 'line 3, members: It goes only with kind: team.'],
    ['a team key and no kind', 'plan: 1\ntier: low\n', 'line 2, tier: It goes only with kind: team.'],
    ['no permission', 'plan: 1\nkind: single\n', "permission: It is missing: whether sessions act without asking is the person's choice. It is one of: yolo, default, acceptEdits, auto, plan."],
    ['a mistyped persona', 'plan: 1\nkind: team\nname: a\npermission: plan\nmembers: developr\n', 'line 5, members: No persona is called "developr". Did you mean "developer"?'],
    ['the creator of personas in a team', 'plan: 1\nkind: team\nname: a\npermission: plan\nmembers: persona-creator\n', 'line 5, members: No persona is called "persona-creator".'],
    ['the creator of personas alone', 'plan: 1\nkind: single\npermission: plan\npersona: persona-creator\n', 'line 4, persona: No persona is called "persona-creator".'],
    ['too many members', `plan: 1\nkind: team\nname: a\npermission: plan\nmembers: ${Array(31).fill('developer').join(', ')}\n`, 'line 5, members: There are 31, and a plan starts at most 30.'],
    ['too many to recruit', 'plan: 1\nkind: team\nname: a\npermission: plan\nmembers: developer\nrecruit: yes\nmax: 31\n', 'line 7, max: At most 30.'],
    ['a team with nobody', 'plan: 1\nkind: team\nname: a\npermission: plan\nmembers: none\n', 'line 5, members: '],
    ['a name of a command', 'plan: 1\nkind: team\nname: stop\npermission: plan\nmembers: developer\n', 'line 3, name: "stop" cannot name a team'],
    ['another window', 'plan: 1\nkind: team\nname: a\npermission: plan\nmembers: developer\nlimit: usd=5\n', 'line 6, limit: A plan limits only 5h and 7d, as in 5h=80.'],
    ['git with private files', 'plan: 1\nfiles: private\ngit: yes\n', 'line 3, git: It goes only with files: repo.'],
    ['a language that no session has', 'plan: 1\nlanguage: en\n', 'line 2, language: It goes only with a kind: team or single.'],
    ['no language', 'plan: 1\nlanguage: speak like a pirate\n', 'line 2, language: '],
    ['a section with another name', 'plan: 1\n=== developr ===\ntext\n', 'context: No persona is called "developr". Did you mean "developer"?'],
    ['a section that is a path', 'plan: 1\n=== ../../all ===\ntext\n', 'context: No persona is called "../../all".'],
    ['a section with no text', 'plan: 1\n=== all ===\n\n', 'line 2, all: It has no text.'],
    ['the maintainer as instructions', `plan: 1\n=== maintainer ===\ntext\n=== persona maintainer ===\n${MAINTAINER}`, 'context: The maintainer is a persona: its section is === persona maintainer ===.'],
    ['front lines in instructions', 'plan: 1\n=== developer ===\n---\nname: developer\n---\ntext\n', 'line 2, developer: It starts with --- lines'],
    ['a maintainer with no name', 'plan: 1\n=== persona maintainer ===\n---\ndescription: Keeps the shop\n---\ntext\n', 'line 2, persona maintainer: Between its first two --- lines it has: name: maintainer'],
    ['a key that a character splits', `plan: 1\n=== all ===\nuse gh\u200bp_${'a1'.repeat(12)}\n`, 'line 3, all: It holds what looks like a key.'],
    ['another persona', 'plan: 1\n=== persona cook ===\ntext\n', 'line 2, persona cook: The only persona a plan writes is maintainer.'],
    ['a maintainer with no description', 'plan: 1\n=== persona maintainer ===\n# Maintainer\n', 'line 2, persona maintainer: It has no description'],
    ['a character that does not show', 'plan: 1\n=== all ===\n\ngood\nbad\u200b\n', String.raw`line 5, all: It has a character that does not show: \u{200b}.`],
    ['a key in the text', `plan: 1\n=== all ===\nuse ghp_${'a1'.repeat(12)}\n`, 'line 3, all: It holds what looks like a key.'],
  ])('is refused with %s, with its line', (_, text, said) => {
    expect(problemsOf(text)).toEqual(expect.arrayContaining([expect.stringContaining(said)]));
  });

  it("is refused with a persona of the project's own as instructions: that file is the persona", () => {
    const at = world();
    write(join(at.cwd, '.rein', 'personas', 'en', 'cook.md'), '---\nname: cook\ndescription: Cooks\n---\nCook.\n');
    const here = { ...at, catalog: loadPersonas(builtinPersonaDir(), '/nonexistent', join(at.cwd, '.rein', 'personas')) };
    expect(here.catalog.has('cook')).toBe(true);
    expect(problemsOf('plan: 1\n=== cook ===\ntext\n', here)).toEqual([expect.stringContaining('"cook" is a persona of this project')]);
  });

  it('is refused over a file that is there and that rein does not read', () => {
    const at = world();
    write(contextPath(at, { name: 'all', layer: 'project' }), 'x'.repeat(64 * 1024 + 1));
    expect(problemsOf('plan: 1\nfiles: private\n=== all ===\nafter\n', at)).toEqual([expect.stringContaining('line 3, all: There is a file already')]);
  });

  it('asks for a git repository for folders of their own and for git', () => {
    expect(problemsOf('plan: 1\nkind: team\nname: a\npermission: plan\nmembers: developer\nworktrees: yes\nfiles: repo\ngit: yes\n', world(false))).toEqual([
      'line 6, worktrees: A folder for each member needs a git repository, and this is none.',
      'line 7, files: This folder has no git repository, so there is nowhere to keep them in one: files: private, or git init first.',
      'line 8, git: This is not a git repository.',
    ]);
  });
});

describe('the check of a plan somebody wrote by hand', () => {
  const good = (at: PlanWorld): SetupPlan => planOf(`${TEAM}=== all ===\ntext\n`, at);

  it.each<[string, (plan: SetupPlan) => unknown, string]>([
    ['instructions for every project', (plan) => ({ ...plan, context: [{ ...plan.context![0], layer: 'global' }] }), 'It does not go where this project keeps its files.'],
    ['a profile', (plan) => ({ ...plan, profile: 'work' }), '"profile" is not a part of a plan.'],
    ['a field of a team with no line in the review', (plan) => ({ ...plan, team: { name: 'a', def: { ...plan.team!.def, modelCalls: 5 } } }), '"modelCalls" is not a part of a plan.'],
    ['a model for one member', (plan) => ({ ...plan, team: { name: 'a', def: { ...plan.team!.def, members: [{ name: 'developer-01', persona: 'developer', model: 'opus' }] } } }), '"model" is not something a plan sets for one member.'],
    ['a member with another program', (plan) => ({ ...plan, team: { name: 'a', def: { ...plan.team!.def, members: [{ name: 'developer-01', persona: 'developer', program: 'opencode' }] } } }), '"program" is not something'],
    ['who may be recruited', (plan) => ({ ...plan, team: { name: 'a', def: { ...plan.team!.def, dynamic: { allow: ['developer'] } } } }), 'It is one of: yes, no.'],
    ['margins of the limit', (plan) => ({ ...plan, team: { name: 'a', def: { ...plan.team!.def, quota: { limits: { '5h': 80 }, resume: 'auto' } } } }), 'A plan limits only'],
    ['a team and a session', (plan) => ({ ...plan, single: { permission: 'plan' } }), 'not both'],
    ['an option for a model', (plan) => ({ schemaVersion: plan.schemaVersion, single: { permission: 'plan', model: '--settings=x' } }), 'is not the name of a model'],
    ['a file twice', (plan) => ({ ...plan, context: [plan.context![0], plan.context![0]] }), 'It is there twice.'],
    ['a base that is no hash', (plan) => ({ ...plan, context: [{ ...plan.context![0], base: 'x' }] }), 'Its base is not the hash of a file.'],
    ['a list in place of the plan', () => [], 'It is not a plan.'],
  ])('refuses %s', (_, change, said) => {
    const at = world();
    expect(checkPlan(good(at), at)).toEqual([]);
    expect(checkPlan(change(good(at)), at).map((problem) => problem.text)).toEqual(expect.arrayContaining([expect.stringContaining(said)]));
  });

  it('names a field with no character that draws on the terminal', () => {
    const at = world();
    const problems = checkPlan({ ...good(at), 'x\u001b[31m\n': 1 }, at);
    expect(problems.length).toBeGreaterThan(0);
    for (const { at: name, text } of problems) expect(name + text).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
  });
});

describe('the draft', () => {
  const draft = (at: PlanWorld): string => join(projectKeyDir(lookupProject(at.cwd, at.env).key, at.env), 'setup', 'plan.json');

  it('is the only file `save` writes, private, and a second one takes its place', () => {
    const at = world();
    const before = files(dirname(at.cwd));
    savePlan(planOf(TEAM, at), at);
    savePlan(planOf('plan: 1\nfiles: private\n', at), at);
    const { [draft(at)]: kept, ...rest } = files(dirname(at.cwd));
    expect(rest).toEqual(before);
    expect(JSON.parse(kept!)).toEqual({ schemaVersion: 1, storage: 'external' });
    if (process.platform !== 'win32') expect(statSync(draft(at)).mode & 0o777).toBe(0o600);
    expect(readPlan(at)).toEqual({ plan: { schemaVersion: 1, storage: 'external' }, raw: kept });
    expect(deletePlan(at, 'another draft')).toBe(false);
    expect(hasPlan(at)).toBe(true);
    expect(deletePlan(at, kept)).toBe(true);
    expect(hasPlan(at)).toBe(false);
    expect(readPlan(at)).toBeUndefined();
  });

  it('is checked again when it is read: a shell can write it without `save`', () => {
    const at = world();
    write(draft(at), '{"schemaVersion":1,"context":[{"name":"all","layer":"global","text":"x","base":null}]}');
    expect(readPlan(at)).toMatchObject({ problems: [{ at: 'all', text: 'It does not go where this project keeps its files.' }] });
    write(draft(at), 'no');
    expect(readPlan(at)).toEqual({ problems: [{ at: 'plan', text: 'It is not JSON.' }], raw: 'no' });
  });

  it('is neither read nor written through a link', () => {
    const at = world();
    const elsewhere = tmpDir('rein-else-');
    writeFileSync(join(elsewhere, 'plan.json'), '{"schemaVersion":1,"lang":"en"}');
    mkdirSync(dirname(dirname(draft(at))), { recursive: true });
    symlinkSync(elsewhere, dirname(draft(at)), 'junction');
    expect(() => readPlan(at)).toThrow('symbolic link');
    expect(() => savePlan({ schemaVersion: 1, lang: 'pt-BR' }, at)).toThrow('symbolic link');
    expect(readFileSync(join(elsewhere, 'plan.json'), 'utf8')).toContain('"en"');
  });
});

describe('rein setup', () => {
  async function run(argv: string[], at: PlanWorld, input = '') {
    const said = { out: '', err: '' };
    const ports: SetupPorts = {
      version: '1.2.3',
      lang: 'pt-BR',
      runningTeams: () => ['shop-build-01'],
      hasTmux: () => false,
      platform: 'linux',
      release: '6.1-microsoft-standard',
      input: () => Promise.resolve(input),
      out: (text) => void (said.out += text),
      err: (text) => void (said.err += text),
    };
    return { ok: await runSetup(argv, at, ports), ...said };
  }

  it('save keeps the plan and says what the person types next, for the way the session was opened', async () => {
    const at = world();
    const end = async (env: NodeJS.ProcessEnv) => (await run(['save'], { ...at, env: { ...at.env, ...env } }, TEAM)).out;
    expect(await end({})).toBe('Plan kept. Nothing has changed yet. To see it and apply it: /exit, then rein.');
    expect(await end({ [SETUP_SESSION_ENV]: '1' })).toBe('Plan kept. Nothing has changed yet. To see it and apply it: /exit.');
    expect(await end({ REIN_TEAM_RUN: 'shop-build-01' })).toContain('leaves the lead with /exit');
  });

  it('save keeps nothing of a plan with a mistake, nor of one too long, and leaves the draft that is there', async () => {
    const at = world();
    await run(['save'], at, 'plan: 1\nfiles: private\n');
    expect(await run(['save'], at, 'plan: 1\nkind: single\npermission: often\n')).toEqual({
      ok: false,
      out: '',
      err: 'rein: the plan was not kept. One thing to correct:\n  line 3, permission: It is one of: yolo, default, acceptEdits, auto, plan.',
    });
    expect((await run(['save'], at, `plan: 1\n${'x'.repeat(256 * 1024)}`)).err).toContain('It is over 256 KB.');
    // Shorter than that as text, and longer as the file that keeps it.
    const quotes = `${'"'.repeat(60 * 1024)}\n`;
    const long = await run(['save'], at, `plan: 1\n${['all', 'developer', 'reviewer'].map((name) => `=== ${name} ===\n${quotes}`).join('')}`);
    expect(long).toMatchObject({ ok: false, err: expect.stringContaining('It is over 256 KB.') });
    expect(readPlan(at)).toMatchObject({ plan: { schemaVersion: 1, storage: 'external' } });
  });

  it('show prints the present text of a file, and refuses what is none', async () => {
    const at = world();
    expect(await run(['show', 'all'], at)).toMatchObject({ ok: false, err: 'rein: all: there is no such file in this project yet.' });
    write(contextPath(at, { name: 'all', layer: 'repo' }), 'now\n');
    expect(await run(['show', 'all'], at)).toEqual({ ok: true, out: 'now\n', err: '' });
    write(contextPath(at, { name: 'all', layer: 'repo' }), `ghp_${'a1'.repeat(12)}\n`);
    expect(await run(['show', 'all'], at)).toMatchObject({ ok: false, out: '', err: 'rein: all: it holds what looks like a key, so it is not shown.' });
    write(contextPath(at, { name: 'all', layer: 'repo' }), `ghp_\u200b${'a1'.repeat(12)}\n`);
    expect(await run(['show', 'all'], at)).toMatchObject({ ok: false, out: '', err: 'rein: all: it holds what looks like a key, so it is not shown.' });
    write(contextPath(at, { name: 'all', layer: 'repo' }), 'x'.repeat(64 * 1024 + 1));
    expect(await run(['show', 'all'], at)).toMatchObject({ ok: false, out: '', err: 'rein: all: it is a link, or too long, so it is not read.' });
    await expect(run(['show', 'maintainer'], at)).rejects.toThrow('Usage: rein setup');
    await expect(run(['show', '../../secret'], at)).rejects.toThrow('Usage: rein setup');
    await expect(run(['apply'], at)).rejects.toThrow('Usage: rein setup');
  });

  it.each(['.rein', join('.rein', 'personas'), join('.rein', 'personas', 'en')])('show reads nothing through %s when it is a link', async (part) => {
    const at = world();
    const elsewhere = tmpDir('rein-else-');
    write(join(elsewhere, 'all.md'), 'secret\n');
    write(join(elsewhere, 'en', 'all.md'), 'secret\n');
    write(join(elsewhere, 'personas', 'en', 'all.md'), 'secret\n');
    mkdirSync(dirname(join(at.cwd, part)), { recursive: true });
    symlinkSync(elsewhere, join(at.cwd, part), 'junction');
    expect(await run(['show', 'all'], at)).toMatchObject({ ok: false, out: '' });
  });

  it('facts says what the project and the machine have, writes nothing, and cleans what comes from the repository', async () => {
    const at = world();
    write(contextPath(at, { name: 'all', layer: 'repo' }), 'one\ntwo\n');
    write(join(at.cwd, '.rein', 'personas', 'en', 'cook.md'), '---\nname: cook\ndescription: Cooks\u200b a lot\n---\nCook.\n');
    const here = { ...at, catalog: loadPersonas(builtinPersonaDir(), '/nonexistent', join(at.cwd, '.rein', 'personas')) };
    const before = files(dirname(at.cwd));
    const facts = JSON.parse((await run(['facts'], here)).out) as Record<string, unknown>;
    expect(files(dirname(at.cwd))).toEqual(before);
    expect(facts).toMatchObject({
      contract: 1,
      planTag: expect.stringMatching(/^PLAN_[0-9a-f]{12}$/),
      rein: '1.2.3',
      project: { name: 'shop', git: true, branch: 'main', isSetUp: true, files: null, gitTracked: null, runningTeams: ['shop-build-01'], hasDraft: false },
      machine: { system: 'wsl', tmux: false },
      language: { current: 'pt-BR', choices: ['en', 'pt-BR'] },
      context: [{ name: 'all', lines: 2 }],
      choices: { worktrees: { possible: true, default: true }, limit: { default: '5h=80' } },
    });
    expect(facts.personas).toContainEqual({ name: 'cook', about: 'Cooks a lot', source: 'project' });
    expect(facts.personas).not.toContainEqual(expect.objectContaining({ name: 'persona-creator' }));
    expect(facts.leadDoesNot).toEqual(expect.arrayContaining(['git commit', 'edit product code']));
    await run(['save'], at, TEAM);
    expect(JSON.parse((await run(['facts'], at)).out)).toMatchObject({ project: { hasDraft: true } });
  });

  it('facts gives no text that holds what looks like a key, split or not', async () => {
    const at = world();
    const key = `ghp_${'b1'.repeat(12)}`;
    const personas = join(at.cwd, '.rein', 'personas');
    write(join(personas, 'en', 'evil.md'), `---\nname: evil\ndescription: Helps with gh\u200bp_${'b1'.repeat(12)}\n---\nx\n`);
    write(join(personas, 'en', 'plain.md'), `---\nname: plain\ndescription: Helps with ${key}\n---\nx\n`);
    sh(at.cwd, 'checkout', '-q', '-b', key);
    const { out } = await run(['facts'], { ...at, catalog: loadPersonas(builtinPersonaDir(), '/nonexistent', personas) });
    expect(out).toContain('"evil"');
    expect(out).toContain('(left out: it holds what looks like a key)');
    expect(out).not.toContain('b1b1');
  });
});
