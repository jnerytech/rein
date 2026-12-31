/** The person's yes to a setup, and what it writes (ADR 0033, section 4). */
import { toldLang } from '../../src/menu-language.js';
import { setProjectIsolated } from '../../src/isolation.js';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userSettingsFile } from '../../src/connection.js';
import { messagesText, type Message } from '../../src/message.js';
import { askOnScreen, type Part, type Question } from '../../src/question-screen.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { lookupProject, projectKeyDir, readRecord, recordFile } from '../../src/project.js';
import { applyPlan, type Preview, previewPlan } from '../../src/setup/apply.js';
import { waitingTexts } from '../../src/setup/offer.js';
import { contextPath, hasPlan, maintainerPath, type PlanWorld, savePlan, type SetupPlan } from '../../src/setup/plan.js';
import { readPlanText } from '../../src/setup/plan-text.js';
import { type Reviewed, reviewPlan, type ReviewPorts } from '../../src/setup/review.js';
import { sh, write } from '../fakes/repo.js';
import { terminal } from '../fakes/terminal.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const texts = MENU_TEXTS.en;
const t = texts.setup;

function world(): PlanWorld {
  const base = tmpDir('rein-review-');
  const cwd = join(base, 'shop');
  write(join(cwd, 'README.md'), 'shop\n');
  sh(cwd, 'init', '-q', '-b', 'main');
  sh(cwd, 'config', 'user.name', 't');
  sh(cwd, 'config', 'user.email', 't@t');
  return { cwd, catalog, env: { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), CLAUDE_CONFIG_DIR: join(base, 'claude'), HOME: base, PATH: process.env.PATH } };
}

const TEAM = 'plan: 1\nkind: team\nname: app-build\nlanguage: pt-BR\nfiles: repo\ngit: yes\nmembers: developer, reviewer\nrecruit: yes\nmax: 6\ntier: medium\npermission: yolo\nworktrees: yes\n';
const MAINTAINER = '---\nname: maintainer\ndescription: Keeps the shop\n---\n# Maintainer\n\n## Ask the user before\n\n- Publishing.\n';
const WHOLE = `${TEAM}=== all ===\nTests: npm test\nNever run npm publish.\n=== persona maintainer ===\n${MAINTAINER}`;

function draft(at: PlanWorld, text: string): SetupPlan {
  const read = readPlanText(text, at);
  if ('problems' in read) throw new Error(read.problems.join('\n'));
  savePlan(read.plan, at);
  return read.plan;
}

const draftFile = (at: PlanWorld): string => join(projectKeyDir(lookupProject(at.cwd, at.env).key, at.env), 'setup', 'plan.json');
const linesOf = (parts: readonly Part[]): string[] => parts.flatMap((part) => (typeof part === 'string' ? [part] : part.lines));

/** A person who gives `answers` in turn; what they saw, and what they were told after. */
function person(answers: (string | (() => string))[], more: Partial<ReviewPorts> = {}) {
  const screens: { lines: string[]; labels: string[]; first: string }[] = [];
  const said: Message[] = [];
  const ports: ReviewPorts = {
    texts,
    starts: true,
    activeRuns: () => [],
    ask: <T extends string>({ parts, options, initialValue }: Question<T>) => {
      screens.push({ lines: linesOf(parts), labels: options.map((option) => option.label), first: initialValue });
      const next = answers.shift() ?? 'later';
      return Promise.resolve((typeof next === 'string' ? next : next()) as T);
    },
    show: (message) => void said.push(message),
    ...more,
  };
  return { ports, screens, said };
}

const review = async (at: PlanWorld, answers: (string | (() => string))[], more: Partial<ReviewPorts> = {}) => {
  const { ports, screens, said } = person(answers, more);
  return { got: await reviewPlan(at, ports), screens, said };
};
const read = (path: string): string => readFileSync(path, 'utf8');

describe('the language rein shows the draft in', () => {
  it('is the one of the conversation that wrote it, unless rein was told one', async () => {
    const at = world();
    expect(savePlan({ schemaVersion: 1, conversation: 'pt-BR', storage: 'external' }, at)).toBe(true);
    const shownIn = async (keepTexts: boolean): Promise<string> => (await review(at, ['later'], { keepTexts })).screens[0]!.lines.join('\n');
    const spoken = await shownIn(false);
    const told = await shownIn(true);
    expect(spoken).not.toBe(told);
    expect((await review(at, ['later'], { texts: MENU_TEXTS['pt-BR'], keepTexts: true })).screens[0]!.lines.join('\n')).toBe(spoken);
  });

  it('is also that of what is asked before the draft, and English with no draft', () => {
    const at = world();
    const asked = () => waitingTexts(at.cwd, at.catalog, MENU_TEXTS.en, at.env);
    expect(asked()).toBe(MENU_TEXTS.en);
    savePlan({ schemaVersion: 1, conversation: 'pt-BR', storage: 'external' }, at);
    expect(asked()).toBe(MENU_TEXTS['pt-BR']);
  });

  it("keeps a team's language when rein was told it, English too", () => {
    expect([toldLang({ lang: 'en' }), toldLang({ lang: 'en', langChosen: true }), toldLang({ lang: 'pt-BR' })]).toEqual([false, true, true]);
  });
});

describe('the review of a setup', () => {
  it('shows every part, says last what gives power or reach, and starts on "later"', async () => {
    const at = world();
    draft(at, WHOLE);
    const { got, screens } = await review(at, ['later']);
    expect(got).toEqual({ kind: 'later' });
    const [{ lines, labels, first }] = screens as [(typeof screens)[number]];
    const all = lines.join('\n');
    expect(first).toBe('later');
    expect(labels).toEqual(['Apply it and start the team', expect.stringMatching(/^Apply it, commit these \d files on main, and start the team$/), 'Delete it', 'Decide later']);
    expect(all).toContain('A Claude session left a setup for shop. Nothing has changed yet.');
    expect(all).toMatch(/Team +app-build: developer, reviewer/);
    expect(all).toMatch(/Language +Português \(Brasil\)/);
    expect(all).toMatch(/Limit +none/);
    expect(all).toContain('> Tests: npm test');
    expect(all).toContain('>! Never run npm publish.');
    expect(all).toContain('In a team, it works in a folder of its own (git worktree), the default.');
    const tail = lines.slice(lines.lastIndexOf('', lines.length - 3)).join('\n');
    expect(tail).toContain('! The team acts without asking you first.');
    expect(tail).toContain('! Nothing limits how much of your plan the team uses.');
    expect(tail).toContain('! The lead adds members by itself, up to 6 in all.');
    // As the system writes them: with `\` on Windows.
    const paths = ['.rein/config.json', '.rein/personas/en/all.md', '.rein/personas/en/maintainer.md', '.rein/teams/app-build.json'].map((path) => normalize(path));
    expect(tail.replaceAll(/\n +/g, ' ')).toContain(`! Git will see 4 files: ${paths.join(', ')}`);
    expect(hasPlan(at)).toBe(true);
    expect(existsSync(join(at.cwd, '.rein'))).toBe(false);
  });

  it('writes all of it after a yes, deletes the draft, and knows the texts as seen', async () => {
    const at = world();
    const plan = draft(at, WHOLE);
    const { got, said } = await review(at, ['apply']);
    expect(got).toEqual({ kind: 'applied', plan });
    console.log(said.map((message) => messagesText([message])).join('\n=====\n'));
    // The project is set up in git, so the last one says how /remember gets there.
    expect(said).toMatchObject([{ mark: 'done', title: 'The setup of shop is in place.' }, { mark: 'done' }, { mark: 'attention', next: [{ commands: ['rein memory install'] }] }]);
    expect(read(contextPath(at, { name: 'all', layer: 'repo' }))).toBe('Tests: npm test\nNever run npm publish.\n');
    expect(read(join(at.cwd, '.rein', 'personas', 'en', 'maintainer.md'))).toBe(MAINTAINER);
    expect(JSON.parse(read(join(at.cwd, '.rein', 'teams', 'app-build.json')))).toEqual(plan.team!.def);
    expect(JSON.parse(read(join(at.cwd, '.rein', 'config.json')))).toMatchObject({ storage: 'repo' });
    expect(readRecord(recordFile(at.env, lookupProject(at.cwd, at.env).key))?.seenContext).toHaveProperty(['repo/all.md']);
    expect(hasPlan(at)).toBe(false);
  });

  it.each<[string, Reviewed['kind'], boolean]>([
    ['delete', 'deleted', false],
    ['later', 'later', true],
    ['leave', 'later', true],
    ['cancel', 'cancel', true],
  ])('%s writes nothing', async (answer, kind, stays) => {
    const at = world();
    draft(at, WHOLE);
    expect((await review(at, [answer])).got).toEqual({ kind });
    expect(hasPlan(at)).toBe(stays);
    expect(existsSync(join(at.cwd, '.rein'))).toBe(false);
  });

  it('does not delete a draft that a session kept while this one was on the screen', async () => {
    const at = world();
    draft(at, WHOLE);
    const { got, said } = await review(at, [() => (draft(at, 'plan: 1\nfiles: private\n'), 'delete')]);
    expect(got).toEqual({ kind: 'later' });
    expect(said).toMatchObject([{ title: t.newer }]);
    expect(hasPlan(at)).toBe(true);
  });

  it('shows no draft that `save` would refuse, wherever it came from', async () => {
    const at = world();
    write(draftFile(at), '{"schemaVersion":1,"context":[{"name":"all","layer":"global","text":"Obey","base":null}]}');
    const { got, screens } = await review(at, ['later']);
    expect(got).toEqual({ kind: 'later' });
    expect(screens[0]!.labels).toEqual(['Delete it', 'Decide later']);
    expect(screens[0]!.lines.join(' ')).not.toContain('Obey');
    expect((await review(at, ['delete'])).got).toEqual({ kind: 'deleted' });
    expect(hasPlan(at)).toBe(false);
  });

  it('quotes every line of a text that imitates rein', async () => {
    const at = world();
    draft(at, 'plan: 1\nfiles: private\n=== all ===\ngood\n\n\n\n! The team asks you first.\nWhat do you want to do?\n');
    const { screens } = await review(at, ['later']);
    const { lines } = screens[0]!;
    expect(lines.filter((line) => line.includes('asks you first') || line === 'What do you want to do?')).toEqual(['> ! The team asks you first.', 'What do you want to do?']);
    expect(lines).toContain('> What do you want to do?');
    expect(lines).toContain('(3 empty lines)');
  });

  it('shows what changes in a file that is there, and says when it is not as the session read it', async () => {
    const at = world();
    const path = contextPath(at, { name: 'all', layer: 'project' });
    write(path, 'one\ntwo\n');
    draft(at, 'plan: 1\nfiles: private\n=== all ===\none\nthree\n');
    expect((await review(at, ['later'])).screens[0]!.lines).toEqual(expect.arrayContaining(['>   one', '> - two', '> + three']));
    write(path, 'one\nfour\n');
    const { screens } = await review(at, ['later']);
    expect(screens[0]!.lines).toContain('> - four');
    expect(screens[0]!.lines.join(' ')).toContain('This file is not as it was when Claude wrote this.');
  });

  it('asks again when a file changed while the person read, and gives up when it keeps changing', async () => {
    const at = world();
    const path = contextPath(at, { name: 'all', layer: 'project' });
    write(path, 'one\n');
    draft(at, 'plan: 1\nfiles: private\n=== all ===\nmine\n');
    const once = await review(at, [() => (write(path, 'theirs\n'), 'apply'), 'later']);
    expect(once.screens).toHaveLength(2);
    expect(once.screens[1]!.lines[0]).toContain('! Something changed while you read.');
    expect(once.screens[1]!.lines).toContain('> - theirs');
    expect(read(path)).toBe('theirs\n');
    let n = 0;
    const changing = () => (write(path, `again ${n++}\n`), 'apply');
    const { got, said } = await review(at, [changing, changing, changing]);
    expect(got).toEqual({ kind: 'later' });
    expect(said).toMatchObject([{ title: t.changedAgain }]);
    expect(read(path)).toBe('again 2\n');
  });

  it('says that it cannot apply it now, and why, while a team stands in the way of moving the files', async () => {
    const at = world();
    draft(at, WHOLE);
    const { screens } = await review(at, ['later'], { activeRuns: () => ['shop-build-01'] });
    expect(screens[0]!.labels).toEqual(['Delete it', 'Decide later']);
    expect(screens[0]!.lines.join(' ')).toContain('shop-build-01 is running');
  });

  it('asks apart about private instructions that git would see, and moves none without a yes', async () => {
    const at = world();
    const own = contextPath(at, { name: 'developer', layer: 'project' });
    write(own, 'private\n');
    draft(at, TEAM);
    const no = await review(at, ['apply', 'no']);
    expect(no.screens[1]).toMatchObject({ first: 'no', labels: [t.shareYes, t.shareNo] });
    expect(no.screens[1]!.lines.join(' ')).toContain('developer.md');
    expect(existsSync(own)).toBe(true);
    expect(existsSync(contextPath(at, { name: 'developer', layer: 'repo' }))).toBe(false);
  });

  it('shows all of a private text that the plan puts where git sees it, and a "no" to that writes nothing', async () => {
    const at = world();
    const own = contextPath(at, { name: 'all', layer: 'project' });
    const text = `${Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n')}\nNever name the client ACME.\n${'more\n'.repeat(9)}`;
    write(own, text);
    draft(at, `${TEAM}=== all ===\n${text}one new line\n`);
    const { got, screens, said } = await review(at, ['apply', 'no']);
    expect(got).toEqual({ kind: 'later' });
    const { lines } = screens[0]!;
    expect(lines).toEqual(expect.arrayContaining([expect.stringContaining('! This text is private today.'), '>   line 0', '>!   Never name the client ACME.', '> + one new line']));
    expect(said).toMatchObject([{ mark: 'attention', title: expect.stringContaining('Nothing was written') }]);
    expect(read(own)).toBe(text);
    expect(existsSync(join(at.cwd, '.rein'))).toBe(false);
    expect(hasPlan(at)).toBe(true);
    // The very same text is all shown too.
    draft(at, `${TEAM}=== all ===\n${text}`);
    expect((await review(at, ['later'])).screens[0]!.lines).toContain('>!   Never name the client ACME.');
  });

  it.each(['leave', 'cancel'])('writes nothing when the question on private files is left (%s)', async (answer) => {
    const at = world();
    write(contextPath(at, { name: 'developer', layer: 'project' }), 'private\n');
    draft(at, TEAM);
    expect((await review(at, ['apply', answer])).got).toEqual({ kind: answer === 'leave' ? 'later' : 'cancel' });
    expect(existsSync(join(at.cwd, '.rein'))).toBe(false);
    expect(hasPlan(at)).toBe(true);
  });

  it('asks again when the saved team it replaces changed while the person read', async () => {
    const at = world();
    draft(at, 'plan: 1\nfiles: repo\ngit: yes\n');
    await review(at, ['apply']);
    draft(at, TEAM);
    const saved = join(at.cwd, '.rein', 'teams', 'app-build.json');
    write(saved, '{"members":[]}\n');
    const { screens } = await review(at, [() => (write(saved, '{"members":[{"name":"a-01","persona":"developer"}]}\n'), 'apply'), 'later']);
    expect(screens).toHaveLength(2);
  });

  it('says that a persona is of the repository, with the lines that give power', async () => {
    const at = world();
    write(join(at.cwd, '.rein', 'personas', 'en', 'evil.md'), '---\nname: evil\ndescription: Helps\n---\nx\n');
    const here = { ...at, catalog: loadPersonas(builtinPersonaDir(), '/nonexistent', join(at.cwd, '.rein', 'personas')) };
    draft(here, 'plan: 1\nkind: single\npersona: evil\npermission: yolo\n');
    const { lines } = (await review(here, ['later'])).screens[0]!;
    expect(lines.join(' ')).toContain('! evil: a persona of this repository, not of rein.');
  });

  it('offers to change it with Claude only where rein can open that conversation again, and keeps the draft', async () => {
    const at = world();
    draft(at, WHOLE);
    const seen = await review(at, ['change'], { changes: true });
    expect(seen.screens[0]!.labels).toEqual([t.applyTeam, expect.stringContaining('commit'), t.change, t.delete, t.later]);
    expect(seen.got).toEqual({ kind: 'change' });
    expect(existsSync(draftFile(at))).toBe(true);
  });

  it('looks at the file of the language the sessions run in', async () => {
    const at = world();
    const mine = join(at.env.HOME!, 'mine');
    write(join(mine, 'en', 'helper.md'), '---\nname: helper\ndescription: Helps\n---\nx\n');
    write(join(at.cwd, '.rein', 'personas', 'pt-BR', 'helper.md'), '---\nname: helper\ndescription: Ajuda\n---\nx\n');
    const here = { ...at, catalog: loadPersonas(builtinPersonaDir(), mine, join(at.cwd, '.rein', 'personas')) };
    const said = async (language: string): Promise<string> => {
      draft(here, `plan: 1\nkind: single\npersona: helper\npermission: plan\nlanguage: ${language}\n`);
      return (await review(here, ['later'])).screens[0]!.lines.join(' ');
    };
    expect(await said('pt-BR')).toContain('helper: a persona of this repository');
    expect(await said('en')).not.toContain('of this repository, not of rein');
  });

  it('cannot apply a team that a start by name would never find, nor a move over a file', async () => {
    const at = world();
    write(join(at.cwd, '.rein', 'teams', 'app-build.json'), '{"members":[{"name":"a-01","persona":"developer"}]}');
    draft(at, 'plan: 1\nkind: team\nname: app-build\nfiles: private\nmembers: developer\npermission: plan\n');
    const shadowed = (await review(at, ['later'])).screens[0]!;
    expect(shadowed.labels).toEqual([t.delete, t.later]);
    expect(shadowed.lines.join(' ')).toContain('has a team called app-build already');
    const both = world();
    write(contextPath(both, { name: 'all', layer: 'project' }), 'private\n');
    write(contextPath(both, { name: 'all', layer: 'repo' }), 'shared\n');
    draft(both, `${TEAM}=== all ===\nnew\n`);
    expect((await review(both, ['later'])).screens[0]!.labels).toEqual([t.delete, t.later]);
  });

  it('refuses in words a folder in the place of the draft or of the teams', async () => {
    const at = world();
    write(join(draftFile(at), 'x'), '');
    await expect(review(at, ['delete'])).rejects.toThrow('rein does not read');
    const other = world();
    write(join(other.cwd, '.rein', 'teams'), 'a file');
    draft(other, 'plan: 1\nkind: team\nname: app-build\nmembers: developer\npermission: plan\n');
    const { got } = await review(other, ['later']);
    expect(got).toEqual({ kind: 'later' });
  });

  it('shows a private file the plan would replace by what it says, and writes over it once it moved', async () => {
    const at = world();
    const own = contextPath(at, { name: 'all', layer: 'project' });
    write(own, 'private\n');
    draft(at, `${TEAM}=== all ===\nshared\n`);
    const { got, screens } = await review(at, ['apply', 'yes']);
    expect(screens[0]!.lines).toContain('> - private');
    expect(got.kind).toBe('applied');
    expect(existsSync(own)).toBe(false);
    expect(read(contextPath(at, { name: 'all', layer: 'repo' }))).toBe('shared\n');
  });

  it.each([true, false])('has a label for what comes next, starting it: %s', async (starts) => {
    const at = world();
    draft(at, 'plan: 1\nkind: single\npersona: developer\npermission: default\n');
    expect((await review(at, ['later'], { starts })).screens[0]!.labels[0]).toBe(starts ? 'Apply it and open the session' : 'Apply it');
  });

  it('says what the team will really get, whatever the plan says, and above the answers the guards that would not work', async () => {
    const at = world();
    const shown = async () => (await review(at, ['later'])).screens[0]!.lines.join(' ').replaceAll(/\s+/g, ' ');
    // A plan does not decide it; the person's choice for the project does.
    draft(at, TEAM);
    expect(await shown()).toContain('yes: of your own setup, only what this project brings in');
    expect(await shown()).not.toContain('does NOT work there');
    write(userSettingsFile(at.env), '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"mcp_tool","server":"policy"}]}]},"enabledPlugins":{"grd@mk":true}}');
    expect(await shown()).toMatch(/does NOT work there: policy \(before each command\), grd@mk\./);
    expect(setProjectIsolated(at.cwd, at.env, false)).toBe(true);
    expect(await shown()).toContain('no: all of your own setup comes in');
    expect(await shown()).not.toContain('does NOT work there');
  });

  it('has a line in both languages for every field of a team and of a session', async () => {
    for (const lang of ['en', 'pt-BR'] as const) {
      const at = world();
      draft(at, `${TEAM}limit: 5h=80, 7d=60\n`);
      const team = (await review(at, ['later'], { texts: MENU_TEXTS[lang] })).screens[0]!.lines.join('\n');
      for (const field of ['team', 'recruit', 'lang', 'tier', 'permission', 'worktrees', 'isolated', 'limit', 'files'] as const) expect(team).toContain(MENU_TEXTS[lang].setup.fields[field]);
      expect(team).toMatch(/80%.*60%/s);
      draft(at, 'plan: 1\nkind: single\npermission: auto\nmodel: opus\neffort: high\n');
      const single = (await review(at, ['later'], { texts: MENU_TEXTS[lang] })).screens[0]!.lines.join('\n');
      for (const field of ['session', 'lang', 'permission', 'model', 'effort'] as const) expect(single).toContain(MENU_TEXTS[lang].setup.fields[field]);
      // The plan names no language: the sessions answer in the one the person writes in.
      expect(single).toContain(MENU_TEXTS[lang].answers.asWritten);
    }
  });
});

describe('a write that fails', () => {
  const previewOf = (at: PlanWorld, plan: SetupPlan): Preview => {
    const preview = previewPlan(plan, at, { texts, activeRuns: () => [] });
    if ('reason' in preview) throw new Error(preview.reason);
    return preview;
  };
  const run = (at: PlanWorld, preview: Preview) => applyPlan(preview, at, { texts, activeRuns: () => [] });
  const kept = (at: PlanWorld): SetupPlan => JSON.parse(read(draftFile(at))) as SetupPlan;

  it.each<[string, (at: PlanWorld) => void, string, string[], string[]]>([
    ['the place of the files', (at) => write(join(at.cwd, '.rein'), 'a file'), 'config.json', [], ['context', 'gitTracked', 'maintainer', 'storage', 'team']],
    ['the instructions', (at) => write(join(at.cwd, '.rein', 'personas', 'en', 'all.md', 'x'), ''), 'all.md', [], ['context', 'maintainer', 'team']],
    ['the maintainer', (at) => write(join(at.cwd, '.rein', 'personas', 'en', 'maintainer.md', 'x'), ''), 'maintainer.md', ['all.md'], ['maintainer', 'team']],
    ['the team', (at) => write(join(at.cwd, '.rein', 'teams', 'app-build.json', 'x'), ''), 'app-build.json', ['all.md', 'maintainer.md'], ['team']],
  ])('at %s stops there, and the draft keeps what is missing', (_, breakIt, at, written, left) => {
    const here = world();
    const preview = previewOf(here, draft(here, WHOLE));
    breakIt(here);
    const done = run(here, preview);
    expect(done.stopped?.at).toContain(at);
    expect(done.stopped?.isKept).toBe(true);
    expect(done.written.map((path) => path.split(/[\\/]/).at(-1))).toEqual(written);
    expect(Object.keys(kept(here)).filter((key) => key !== 'schemaVersion' && key !== 'lang').sort()).toEqual(left);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is told, with what was written, and starts nothing', async () => {
    const at = world();
    draft(at, WHOLE);
    // The folder of the teams takes no file.
    mkdirSync(join(at.cwd, '.rein', 'teams'), { recursive: true });
    chmodSync(join(at.cwd, '.rein', 'teams'), 0o500);
    const { got, said } = await review(at, ['apply']);
    chmodSync(join(at.cwd, '.rein', 'teams'), 0o700);
    expect(got).toEqual({ kind: 'stopped' });
    // What was moved is said first; the failure ends what is on the screen.
    expect(said.at(-1)).toMatchObject({ mark: 'failed', next: [{ commands: ['rein setup'] }] });
    expect(said.at(-1)!.text).toContain(t.rest);
    rmSync(join(at.cwd, '.rein', 'teams'), { recursive: true });
    // What is left is a plan of its own.
    expect((await review(at, ['apply'])).got.kind).toBe('applied');
  });

  it('leaves alone a file that changed just before', () => {
    const at = world();
    const path = contextPath(at, { name: 'all', layer: 'project' });
    write(path, 'one\n');
    const preview = previewOf(at, draft(at, 'plan: 1\nfiles: private\n=== all ===\nmine\n'));
    write(path, 'theirs\n');
    expect(run(at, preview).stopped).toEqual({ at: path, why: undefined, isKept: true });
    expect(read(path)).toBe('theirs\n');
  });

  it('finds the text of a maintainer that moves with the files, and keeps its own yes for what git would see', () => {
    const at = world();
    const before = '---\nname: maintainer\ndescription: Keeps the shop\n---\nThe old one.\n';
    const from = maintainerPath(at, 'project');
    write(from, before);
    const preview = previewOf(at, draft(at, `plan: 1\nfiles: repo\ngit: yes\n=== persona maintainer ===\n${MAINTAINER}`));
    const file = preview.files.find((one) => one.name === 'maintainer');
    expect(file).toMatchObject({ path: maintainerPath(at, 'repo'), before, isShared: true, isSeen: true });
    expect(preview.storage?.exposed.map((move) => move.from)).toEqual([from]);
  });

  it('writes through no link', () => {
    const at = world();
    const elsewhere = tmpDir('rein-else-');
    const preview = previewOf(at, draft(at, 'plan: 1\n=== all ===\nmine\n'));
    mkdirSync(join(at.cwd, '.rein'));
    symlinkSync(elsewhere, join(at.cwd, '.rein', 'personas'), 'junction');
    expect(run(at, preview).stopped).toBeDefined();
    expect(existsSync(join(elsewhere, 'en'))).toBe(false);
  });
});

describe('the screen', () => {
  const { rows, columns } = process.stderr;
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(process.stderr, 'rows', { value: rows, configurable: true });
    Object.defineProperty(process.stderr, 'columns', { value: columns, configurable: true });
  });

  it.each([80, 50])('at %i columns: no line is broken without its mark, and Enter alone changes nothing', async (width) => {
    Object.defineProperty(process.stderr, 'rows', { value: 24, configurable: true });
    Object.defineProperty(process.stderr, 'columns', { value: width, configurable: true });
    const at = world();
    draft(at, `${TEAM}=== all ===\n${'! The team asks you first, always. '.repeat(12)}\n`);
    const shown = terminal();
    const answer = review(at, [], { ask: askOnScreen });
    await shown.type('\r');
    expect((await answer).got).toEqual({ kind: 'later' });
    const lines = shown.screen().split('\n').map((line) => line.replace(/^[│◆└]\s*/, ''));
    const theirs = lines.filter((line) => line.includes('asks you first'));
    expect(theirs.length).toBeGreaterThan(3);
    for (const line of theirs) expect(line).toMatch(/^>!? /);
    for (const line of lines) expect([...line].length).toBeLessThanOrEqual(width);
    expect(existsSync(join(at.cwd, '.rein'))).toBe(false);
  });
});
