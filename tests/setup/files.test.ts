/** Where the files of the project live, in a setup (ADR 0033, section 9): the choices, the screen, and what git never gets. */
import { existsSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { setProjectIsolated } from '../../src/isolation.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { type Part, type Question } from '../../src/question-screen.js';
import { setSpecsMode, setStorage } from '../../src/project-storage.js';
import { setupFacts } from '../../src/setup/facts.js';
import { contextPath, type PlanWorld, readPlan, savePlan, type SetupPlan } from '../../src/setup/plan.js';
import { readPlanText } from '../../src/setup/plan-text.js';
import { previewPlan } from '../../src/setup/apply.js';
import { reviewPlan, type ReviewPorts } from '../../src/setup/review.js';
import { writeReinIgnore } from '../../src/storage.js';
import { userTeamDir } from '../../src/team/definition.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const PASSWORD = 'made-up-password-9931';
const KEY = `ghp_${'b1'.repeat(12)}`;

function world(isRepository = true): PlanWorld {
  const base = tmpDir('rein-files-');
  const cwd = join(base, 'work', 'shop');
  write(join(cwd, 'README.md'), 'shop\n');
  if (isRepository) {
    sh(cwd, 'init', '-q', '-b', 'main');
    sh(cwd, 'add', 'README.md');
    sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'start');
  }
  return { cwd, catalog, env: { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), CLAUDE_CONFIG_DIR: join(base, 'claude'), HOME: base, PATH: process.env.PATH } };
}

const planOf = (text: string, at: PlanWorld): SetupPlan => {
  const read = readPlanText(text, at);
  if ('problems' in read) throw new Error(read.problems.join('\n'));
  return read.plan;
};
const problemsOf = (text: string, at: PlanWorld = world()): string[] => {
  const read = readPlanText(text, at);
  return 'problems' in read ? read.problems : [];
};
const factsOf = (at: PlanWorld): Record<string, never> & Record<string, unknown> => setupFacts(at, { version: '1.0.0', lang: 'en', runningTeams: () => [], hasTmux: () => true }) as never;

const flat = (lines: readonly string[]): string => lines.join(' ').replaceAll(/\s+/g, ' ');
const linesOf = (parts: readonly Part[]): string[] => parts.flatMap((part) => (typeof part === 'string' ? [part] : part.lines));

/** Shows the draft `text` to a person who gives `answers` in turn: every screen as one line, and what was said after. */
async function review(at: PlanWorld, text: string, answers: string[] = ['later'], more: Partial<ReviewPorts> = {}) {
  savePlan(planOf(text, at), at);
  const screens: string[] = [];
  const said: string[] = [];
  const ports: ReviewPorts = {
    texts: MENU_TEXTS.en,
    starts: true,
    keepTexts: true,
    activeRuns: () => [],
    ask: <T extends string>({ parts }: Question<T>) => {
      // With `/` wherever it runs: the screen writes a path as the system does.
      screens.push(flat(linesOf(parts)).replaceAll('\\', '/'));
      return Promise.resolve((answers.shift() ?? 'later') as T);
    },
    show: (message) => void said.push(JSON.stringify(message)),
    ...more,
  };
  return { got: await reviewPlan(at, ports), screens, said, all: [...screens, ...said].join('\n') };
}

/** Every file git would take with `git add -A`, as `git status` names it. */
const gitSees = (at: PlanWorld): string[] =>
  sh(at.cwd, 'status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3))
    // The person's own, not rein's to hide.
    .filter((path) => path !== '.env');

const MAINTAINER = (front = ''): string => `---\nname: maintainer\ndescription: Keeps the shop\n${front}---\n# Maintainer\n\n## Ask the user before\n\n- Publishing.\n`;
const GIT = 'plan: 1\nfiles: repo\ngit: yes\nspecs: yes\n';

describe('what facts says of where the files live', () => {
  it('gives the three outcomes with the lines of each, and each passes save', () => {
    const at = world();
    const { choices } = factsOf(at) as unknown as { choices: { files: { name: string; plan: string[]; means: string }[] } };
    expect(choices.files.map(({ name }) => name)).toEqual(['In the repository, in git', "In the project's folder, hidden from git", 'Outside the project']);
    for (const { plan } of choices.files) expect(problemsOf(`plan: 1\n${plan.join('\n')}\n`, at)).toEqual([]);
  });

  it('gives only the last outside a git repository', () => {
    const { choices } = factsOf(world(false)) as unknown as { choices: { files: { plan: string[] }[] } };
    expect(choices.files.map(({ plan }) => plan)).toEqual([['files: private']]);
  });

  it('names the texts above an isolated project, never what they say', () => {
    const at = world();
    write(join(dirname(at.cwd), 'CLAUDE.md'), 'The client is called Northwind.\n');
    setProjectIsolated(at.cwd, at.env, false);
    expect(factsOf(at).isolation).toEqual({ isolated: false, above: [] });
    setProjectIsolated(at.cwd, at.env, true);
    const facts = factsOf(at);
    expect((facts.isolation as unknown as { above: string[] }).above).toEqual([expect.stringContaining('CLAUDE.md')]);
    expect(JSON.stringify(facts)).not.toContain('Northwind');
  });

  it('gives the lines that draft a saved team again, which pass save and make the same team', () => {
    const at = world();
    const def = { members: [{ name: 'developer-01', persona: 'developer' }, { name: 'reviewer-01', persona: 'reviewer' }], dynamic: { max: 6 }, lang: 'pt-BR', tier: 'high', permission: 'auto', worktrees: true, quota: { limits: { '5h': 80, '7d': 60 } } };
    write(join(userTeamDir(at.env), 'app-build.json'), JSON.stringify(def));
    write(join(userTeamDir(at.env), 'tuned.json'), JSON.stringify({ members: [{ name: 'developer-01', persona: 'developer', model: 'opus' }] }));
    const { teams } = factsOf(at) as unknown as { teams: { name: string; in: string; plan?: string[]; cannot?: string }[] };
    const [built, tuned] = teams;
    expect(built).toMatchObject({ name: 'app-build', in: "the person's own folder" });
    expect(planOf(`plan: 1\nfiles: repo\ngit: yes\n${built!.plan!.join('\n')}\n`, at).team).toEqual({ name: 'app-build', def });
    // A member's own model is nothing a plan can say: no lines that would drop it.
    expect(tuned).toMatchObject({ name: 'tuned', cannot: expect.any(String) });
    expect(tuned!.plan).toBeUndefined();
  });
});

describe('a plan that says where the files live', () => {
  it('says whether git sees them, and specs only where it does', () => {
    expect(problemsOf('plan: 1\nfiles: repo\n')).toEqual(['git: With files: repo, say whether git sees them: git: yes or git: no.']);
    expect(problemsOf('plan: 1\nfiles: repo\ngit: no\nspecs: yes\n')).toEqual(['line 4, specs: It goes only with git: yes.']);
    expect(problemsOf('plan: 1\nfiles: repo\ngit: yes\nspecs: maybe\n')).toEqual([expect.stringContaining('specs:')]);
  });
});

describe('the screen of where the files live', () => {
  it.each([
    ['plan: 1\nfiles: repo\ngit: yes\n', 'In the repository, in git', 'No repositório, no git'],
    ['plan: 1\nfiles: repo\ngit: no\n', "In the project's folder, hidden from git", 'Na pasta do projeto, escondido do git'],
    ['plan: 1\nfiles: private\n', 'Outside the project', 'Fora do projeto'],
    // Nothing there changes: the line is on the screen all the same.
    ['plan: 1\nkind: single\npermission: plan\n', "In the project's folder, hidden from git", 'Na pasta do projeto, escondido do git'],
  ])('has the outcome and the path, in both languages', async (plan, en, pt) => {
    const at = world();
    expect((await review(at, plan)).all).toContain(`Files ${en}: `);
    expect((await review(at, plan, ['later'], { texts: MENU_TEXTS['pt-BR'] })).all).toContain(`Arquivos ${pt}: `);
  });

  /** A project with something of every kind in `.rein/`, hidden from git, and one text kept outside. */
  function filled(mode: 'private' | 'hidden'): PlanWorld {
    const at = world();
    const rein = join(at.cwd, '.rein');
    if (mode === 'private') write(contextPath(at, { name: 'all', layer: 'project' }), 'Tests run with npm test.\n');
    else write(join(rein, 'personas', 'en', 'all.md'), 'Tests run with npm test.\n');
    // As rein leaves it wherever it writes here, until the person has git see it.
    writeReinIgnore(at.cwd);
    write(join(rein, 'specs', 'one.md'), 'spec\n');
    write(join(rein, 'memory', 'facts', 'build.md'), 'npm run build\n');
    write(join(rein, 'memory', 'note-developer.md'), 'mine\n');
    write(join(rein, 'research', 'report.md'), 'report\n');
    write(join(rein, 'board', 'board.md'), 'board\n');
    return at;
  }

  it.each(['private', 'hidden'] as const)('names every file git then sees, from %s files to git', async (mode) => {
    const at = filled(mode);
    const run = await review(at, `${GIT}=== developer ===\nYou write the shop.\n`, ['apply', 'yes']);
    expect(run.got.kind).toBe('applied');
    const seen = gitSees(at);
    expect(seen).toContain('.rein/specs/one.md');
    // Private text that moves has its own question, which names it.
    for (const path of seen) expect(run.screens.join(' '), `${path} was not named`).toContain(path);
    expect(seen.filter((path) => /note-developer|research|board\//.test(path))).toEqual([]);
  });

  it('asks again about private files left outside a project already in git, and leaves them on a "no"', async () => {
    const at = world();
    await review(at, GIT, ['apply']);
    const kept = contextPath(at, { name: 'all', layer: 'project' });
    write(kept, 'mine\n');
    const run = await review(at, GIT, ['apply', 'no']);
    expect(run.screens).toHaveLength(2);
    expect(run.screens[1]).toContain('all.md');
    expect(existsSync(kept)).toBe(true);
    expect(gitSees(at).join()).not.toContain('all.md');
  });

  it('does not stop for a running team where nothing there changes', () => {
    const at = world();
    const ports = { activeRuns: () => ['shop-build-01'], texts: MENU_TEXTS.en };
    const blocked = previewPlan(planOf(GIT, at), at, ports);
    expect(blocked).toHaveProperty('reason');
    previewPlan(planOf(GIT, at), at, { ...ports, activeRuns: () => [] });
    return review(at, GIT, ['apply']).then(() => expect(previewPlan(planOf(GIT, at), at, ports)).not.toHaveProperty('reason'));
  });
});

describe('a key or a value of .env', () => {
  const env = (at: PlanWorld): void => write(join(at.cwd, '.env'), `DB_PASSWORD=${PASSWORD}\n`);
  const never = (run: { all: string }, at: PlanWorld): void => {
    for (const value of [PASSWORD, KEY]) expect(run.all).not.toContain(value);
    // Nothing git would take holds either of them.
    for (const path of gitSees(at)) expect(readFileSync(join(at.cwd, path), 'utf8')).not.toMatch(new RegExp(`${PASSWORD}|${KEY}`));
  };

  it('in a planned text that git would see: the file and line are named, and nothing is written', async () => {
    const at = world();
    env(at);
    const run = await review(at, `${GIT}=== all ===\nTests: npm test\nThe database password is ${PASSWORD}.\n`, ['later']);
    expect(run.screens[0]).toContain('cannot apply it now');
    expect(run.screens[0]).toContain('.rein/personas/en/all.md:2');
    expect(existsSync(join(at.cwd, '.rein'))).toBe(false);
    never(run, at);
  });

  it('in a private text: it stays outside, and is named', async () => {
    const at = world();
    env(at);
    const kept = contextPath(at, { name: 'all', layer: 'project' });
    write(kept, `the password is ${PASSWORD}\n`);
    const run = await review(at, GIT, ['apply']);
    expect(run.got.kind).toBe('applied');
    // A long path is broken where the width ends.
    expect(run.screens[0]!.replaceAll(' ', '')).toContain('en/all.md:1');
    expect(existsSync(kept)).toBe(true);
    expect(gitSees(at).join()).not.toContain('all.md');
    never(run, at);
  });

  it.each([
    ['a hidden file of .rein/', join('.rein', 'personas', 'en', 'all.md'), KEY],
    ['a spec', join('.rein', 'specs', 'one.md'), PASSWORD],
    ['a fact', join('.rein', 'memory', 'facts', 'db.md'), PASSWORD],
  ])('in %s: the change stops, and git sees none of it', async (_, file, value) => {
    const at = world();
    env(at);
    writeReinIgnore(at.cwd);
    write(join(at.cwd, file), `it is ${value}\n`);
    const run = await review(at, GIT, ['later']);
    expect(run.screens[0]!.replaceAll(' ', '')).toContain(`${relative('.', file)}:1`);
    expect(gitSees(at)).toEqual([]);
    never(run, at);
  });

  it('is not looked for by save, which a session runs', () => {
    const at = world();
    env(at);
    expect(problemsOf(`${GIT}=== all ===\nThe password is ${PASSWORD}.\n`, at)).toEqual([]);
  });
});

describe('something personal', () => {
  it('is said with the file and the line, also of a private text before the question about it', async () => {
    const at = world();
    write(contextPath(at, { name: 'all', layer: 'project' }), 'ask someone@example.org first\n');
    const run = await review(at, `${GIT}=== developer ===\nTests: npm test\nAsk other@example.org.\n`);
    expect(run.screens[0]).toContain('developer.md, line 2: it has an e-mail address.');
    expect(run.screens[0]).toContain('all.md, line 1: it has an e-mail address.');
    expect(run.screens[0]).not.toContain('example.org first');
  });
});

describe('what came from outside the project', () => {
  const RULE = 'Every change to the billing service needs a second reviewer.';

  it('names the lines that are in a text above, without their marks and capitals', async () => {
    const at = world();
    write(join(dirname(at.cwd), 'CLAUDE.md'), `# Work\n\n- ${RULE.toUpperCase()}\n`);
    const run = await review(at, `${GIT}=== all ===\nTests: npm test\n\n1.  ${RULE}\n`);
    expect(run.screens[0]).toContain('all.md, line 3: the same as in');
    expect(run.screens[0]).toContain('Claude may also have put it in other words');
  });

  it('says that it may be in other words also with no line equal, and names a file it does not read', async () => {
    const at = world();
    write(join(at.env.CLAUDE_CONFIG_DIR!, 'rules', 'mine.md'), 'Short answers.\n');
    symlinkSync(join(at.cwd, 'README.md'), join(dirname(at.cwd), 'AGENTS.md'));
    const run = await review(at, `${GIT}=== all ===\nSomething else entirely, of this project.\n`);
    expect(run.screens[0]).not.toContain('the same as in');
    expect(run.screens[0]).toContain('other words');
    expect(run.screens[0]).toContain('rein could not read');
    expect(run.screens[0]).toContain('AGENTS.md');
  });

  it('says nothing with no such text', async () => {
    expect((await review(world(), `${GIT}=== all ===\nSomething of this project alone.\n`)).all).not.toContain('other words');
  });
});

describe('the maintainer on the screen', () => {
  const screenOf = async (text: string, texts = MENU_TEXTS.en): Promise<string> => (await review(world(), `plan: 1\n=== persona maintainer ===\n${text}`, ['later'], { texts })).screens[0]!;

  it.each([
    ['model: opus\neffort: medium\nworkspace: main\n', 'In a team, it works in your folder. Alone, always in your folder. Model opus, effort medium.'],
    ['workspace: worktree\n', 'In a team, it works in a folder of its own (git worktree). Alone, always in your folder. Model the default, effort the default.'],
    ['', 'In a team, it works in a folder of its own (git worktree), the default.'],
    ['tier-high: opus max\n', 'At the high cost level: model opus, effort max.'],
  ])('says %j in plain words', async (front, said) => {
    const screen = await screenOf(MAINTAINER(front));
    expect(screen).toContain(said);
    expect(screen.replace(/>.*?- Publishing\./, '')).not.toContain('rein reads this persona as');
    expect(screen).toContain('This persona asks you before:');
  });

  it('warns of a file with no list of what it asks first, in both languages', async () => {
    const bare = '---\nname: maintainer\ndescription: Keeps the shop\n---\nDoes it.\n';
    expect(await screenOf(bare)).toContain('Warning: this file has no "## Ask the user before" list');
    expect(await screenOf(bare, MENU_TEXTS['pt-BR'])).toContain('Aviso: este arquivo não tem a lista');
    expect(await screenOf(MAINTAINER('workspace: main\n'), MENU_TEXTS['pt-BR'])).toContain('Numa equipe, ela trabalha na sua pasta.');
  });

  it('says that the person\'s own team of the name stays where it is', async () => {
    const at = world();
    write(join(userTeamDir(at.env), 'app-build.json'), JSON.stringify({ members: [{ name: 'developer-01', persona: 'developer' }], permission: 'auto' }));
    const run = await review(at, 'plan: 1\nkind: team\nname: app-build\nfiles: repo\ngit: yes\nmembers: developer\npermission: auto\n');
    expect(run.screens[0]).toContain('Your saved team');
    rmSync(join(userTeamDir(at.env), 'app-build.json'));
  });
});

describe('what the screen says git will see is what it sees', () => {
  const none = { activeRuns: () => [] };
  const named = (screens: readonly string[]): string => screens.join(' ').replaceAll(' ', '');

  it('names the specs of a choice from before, though the plan says nothing of them', async () => {
    const at = world();
    write(join(at.cwd, '.rein', 'specs', 'one.md'), 'spec\n');
    setStorage(at.cwd, 'repo', { ...none, env: at.env, gitignore: false });
    setSpecsMode(at.cwd, 'tracked', { ...none, env: at.env });
    setStorage(at.cwd, 'external', { ...none, env: at.env, gitignore: true });
    const { screens } = await review(at, 'plan: 1\nfiles: repo\ngit: yes\n', ['apply', 'yes']);
    const seen = gitSees(at);
    expect(seen).toContain('.rein/specs/one.md');
    expect(seen.filter((path) => !named(screens).includes(path))).toEqual([]);
  });

  it('neither names nor refuses for what a folder of .rein/ keeps out with its own file', async () => {
    const at = world();
    writeReinIgnore(at.cwd);
    write(join(at.cwd, '.rein', 'logs', '.gitignore'), '*\n');
    write(join(at.cwd, '.rein', 'logs', 'day', 'rein.jsonl'), `{"a":"${KEY}"}\n`);
    const { got, screens } = await review(at, `${GIT}=== all ===\nTests: npm test\n`, ['apply', 'yes']);
    expect(screens[0]).not.toContain('.rein/logs');
    expect(got.kind).toBe('applied');
    expect(gitSees(at).filter((path) => path.startsWith('.rein/logs'))).toEqual([]);
  });

  it('stops at a rule of the person that keeps .rein/ out, before anything is written', async () => {
    const at = world();
    write(join(at.cwd, '.gitignore'), '.rein/\n');
    const { screens } = await review(at, `${GIT}=== all ===\nTests: npm test\n`, ['later']);
    expect(screens[0]).toContain('.gitignore:1 keeps .rein/ out of git');
    expect(screens[0]).not.toContain('Whoever can read the repository');
    expect(existsSync(join(at.cwd, '.rein'))).toBe(false);
    const files = (factsOf(at).choices as unknown as { files: { means: string }[] }).files;
    expect(files[0]!.means).toContain('.gitignore:1 keeps .rein/ out of git');
  });

  it('stops at a rule that keeps only the specs out', async () => {
    const at = world();
    write(join(at.cwd, '.git', 'info', 'exclude'), '.rein/specs/\n');
    const { screens } = await review(at, GIT, ['later']);
    expect(screens[0]).toContain('keeps .rein/specs/ out of git');
  });

  it('says hidden, and not in git, where the plan says nothing of git and a rule of the person hides .rein/', async () => {
    const at = world();
    write(join(at.cwd, '.gitignore'), '.rein/\n');
    const { screens } = await review(at, 'plan: 1\nfiles: repo\ngit: no\n=== all ===\nTests: npm test\n', ['later']);
    expect(screens[0]).toContain("In the project's folder, hidden from git");
  });

  it('keeps a draft it can show again when the specs step fails', async () => {
    const at = world();
    // A team starts between the two writes: the files are moved, and the specs are not.
    const activeRuns = () => (existsSync(join(at.cwd, '.rein', 'config.json')) ? ['late'] : []);
    const { got } = await review(at, `${GIT}=== all ===\nTests: npm test\n`, ['apply'], { activeRuns });
    expect(got.kind).toBe('stopped');
    const kept = readPlan(at);
    expect(kept).toHaveProperty('plan.specs', true);
    expect(kept).toHaveProperty('plan.context');
  });
});
