/**
 * What rein writes of a review's answer, and taking it back (ADR 0026, sections 1 and 3): each outcome, what is refused,
 * what a review by itself never does, and undo.
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acceptFacts, factsOf, reviewDir } from '../../src/memory/accepted.js';
import { planReview, writePlan, type Decision, type PlanInput, type Why } from '../../src/memory/apply.js';
import { listCandidates } from '../../src/memory/inbox.js';
import { keepCopies, listReviews, undoReview } from '../../src/memory/undo.js';
import { memoryProject, WHO } from '../fakes/memory.js';
import { write } from '../fakes/repo.js';

const NOW = new Date('2026-12-25T12:00:00Z');

function review() {
  const p = memoryProject();
  const accepted = () => factsOf(p.folder, p.key, p.env).accepted;
  const plan = (decisions: Decision[], more: Partial<PlanInput> = {}) =>
    planReview({ folder: p.folder, candidates: listCandidates(p.folder), facts: accepted(), decisions, now: NOW, auto: false, who: WHO, passes: (note) => !!note.check, ...more });
  const run = (decisions: Decision[], more: Partial<PlanInput> = {}, now = NOW) => {
    const planned = plan(decisions, more);
    const id = keepCopies(p.key, planned, now, p.env);
    writePlan(p.folder, planned, p.key, WHO, p.env);
    return { ...planned, id };
  };
  const fact = (name: string, body = 'text') => {
    p.put('facts', name, body, { source: 'docs', modified: '2026-12-01T12:00:00.000Z' });
    acceptFacts(p.root, [name], p.env);
  };
  const candidate = (name: string, body = 'new text', more: Parameters<typeof p.put>[3] = {}) => p.put('inbox', name, body, { author: 'rein-cc-01_developer-01', source: 'a test', ...more });
  return { ...p, accepted, plan, run, fact, candidate, undo: (id?: string) => undoReview(p.folder, p.key, WHO, id, p.env) };
}

describe('each outcome', () => {
  it('creates a fact with the candidate’s own text, author and source, verified only when its check passed', () => {
    const r = review();
    r.candidate('build', 'npm run build', { check: { file: 'README.md', text: 'shop' } });
    r.candidate('deploy', 'by tag');
    const done = r.run([
      { id: 'build', outcome: 'create' },
      { id: 'deploy', outcome: 'create', name: 'how-to-deploy' },
    ]);
    expect(done.added).toEqual(['build', 'how-to-deploy']);
    expect(r.text('facts/build.md')).toContain('verified: 2026-12-25T12:00:00.000Z');
    expect(r.text('facts/how-to-deploy.md')).not.toContain('verified');
    expect(r.text('facts/how-to-deploy.md')).toContain('author: rein-cc-01_developer-01');
    expect(r.accepted().map((one) => `${one.name}: ${one.body}`)).toEqual(['build: npm run build', 'how-to-deploy: by tag']);
    expect(r.text('INDEX.md')).toContain('- [build](facts/build.md)');
    expect([r.has('inbox/build.md'), r.has('inbox/done/build.md')]).toEqual([false, true]);
  });

  it('never takes a name that is there, also of a fact that waits for a yes', () => {
    const r = review();
    r.put('facts', 'build', 'put here by hand');
    r.candidate('build');
    expect(r.run([{ id: 'build', outcome: 'create' }]).added).toEqual(['build-2']);
    expect(r.text('facts/build.md')).toContain('put here by hand');
  });

  it('merges the exact piece, replaces and archives, and notes what was known', () => {
    const r = review();
    r.fact('tests', 'run npm test on Node 24');
    r.fact('ci', 'no CI');
    r.fact('lint', 'no linter');
    r.candidate('node', 'Node 26');
    r.candidate('actions', 'GitHub Actions runs on push');
    r.candidate('linter', 'there is no linter');
    const done = r.run([
      { id: 'node', outcome: 'merge', fact: 'tests', find: 'Node 24', with: 'Node 26 ($1 stays as typed)' },
      { id: 'actions', outcome: 'replace', fact: 'ci' },
      { id: 'linter', outcome: 'known', fact: 'lint' },
    ]);
    expect(done).toMatchObject({ merged: ['tests'], replaced: ['ci'], known: ['linter'], added: [], left: [] });
    expect(r.accepted().map((one) => `${one.name}: ${one.body}`)).toEqual(['ci: GitHub Actions runs on push', 'lint: no linter', 'tests: run npm test on Node 26 ($1 stays as typed)']);
    expect(r.text('facts/tests.md')).toContain('source: "docs"');
    expect(r.text('archive/ci.md')).toContain('no CI');
    expect(listCandidates(r.folder)).toEqual([]);
  });

  it.each<[why: string, decision: Decision, said: string, code: Why]>([
    ['a bad name', { id: 'x', outcome: 'create', name: '../../AGENTS' }, 'bad name', { code: 'unfit' }],
    ['a name of a session’s note', { id: 'x', outcome: 'create', name: 'solo_dev' }, 'bad name', { code: 'unfit' }],
    ['a fact it was not given', { id: 'x', outcome: 'known', fact: 'nope' }, 'not given', { code: 'unfit' }],
    ['a piece that is not in the fact', { id: 'x', outcome: 'merge', fact: 'tests', find: 'Node 18', with: 'Node 26' }, 'not once', { code: 'unfit' }],
    ['a key', { id: 'x', outcome: 'merge', fact: 'tests', find: 'npm test', with: `sk-ant-${'b'.repeat(30)}` }, 'key', { code: 'key' }],
    ['its own word', { id: 'x', outcome: 'leave', reason: 'it reports an approval' }, 'it reports an approval', { code: 'said', words: 'it reports an approval' }],
  ])('leaves the candidate in the inbox for %s', (_why, decision, said, code) => {
    const r = review();
    r.fact('tests', 'npm test');
    r.candidate('x');
    const done = r.run([decision]);
    expect(done.left).toEqual([{ id: 'x', why: expect.stringContaining(said), code }]);
    expect(done.changes).toEqual([]);
    expect(r.has('inbox/x.md')).toBe(true);
  });

  it('heeds neither an id it did not send nor a second word on one', () => {
    const r = review();
    r.candidate('x');
    const done = r.run([
      { id: '../facts/x', outcome: 'discard' },
      { id: 'x', outcome: 'discard' },
      { id: 'x', outcome: 'create' },
    ]);
    expect(done).toMatchObject({ discarded: ['x'], added: [], left: [] });
  });
});

describe('a review that runs by itself', () => {
  it('never changes, replaces or archives a fact', () => {
    const r = review();
    r.fact('tests', 'npm test');
    r.fact('ci', 'no CI');
    r.candidate('a');
    r.candidate('b');
    const before = [r.text('facts/tests.md'), r.text('facts/ci.md')];
    const done = r.run(
      [
        { id: 'a', outcome: 'merge', fact: 'tests', find: 'npm test', with: 'npm t' },
        { id: 'b', outcome: 'replace', fact: 'ci' },
      ],
      { auto: true },
    );
    expect(done.left.map((one) => one.id)).toEqual(['a', 'b']);
    expect([r.text('facts/tests.md'), r.text('facts/ci.md')]).toEqual(before);
    expect(r.has('archive')).toBe(false);
  });

  it('does not decide what a member on another program wrote', () => {
    const r = review();
    r.candidate('x', 'text', { program: 'opencode' });
    expect(r.run([{ id: 'x', outcome: 'create' }], { auto: true }).left).toEqual([{ id: 'x', why: expect.stringContaining('opencode'), code: { code: 'program', program: 'opencode' } }]);
    expect(r.run([{ id: 'x', outcome: 'create' }]).added).toEqual(['x']);
  });

  it.each([
    ['the home folder', 'see /home/ana/notes', 'a home folder'],
    ['the home folder of a Windows path', 'see C:\\Users\\ana\\notes', 'your account'],
    ['the account in another path', 'the copy is in /mnt/disk/ana/work', 'your account'],
    ['an e-mail address', 'ask bob@client.example.com', 'e-mail'],
    ['the machine', 'it only runs on THINKPAD', 'this machine'],
    ['a private address', 'the database is at 192.168.1.20', 'private network address'],
    ['a private host', 'open http://db.internal:5432', 'private network'],
    ['a .local host', 'ssh build.local', 'private network'],
  ])('writes no fact with %s, and says the line, never the value', (_what, line, said) => {
    const r = review();
    r.candidate('x', `first\n${line}`);
    const done = r.run([{ id: 'x', outcome: 'create' }], { auto: true });
    expect(done.added).toEqual([]);
    expect(done.left).toEqual([{ id: 'x', why: expect.stringMatching(new RegExp(`^line \\d+ holds .*${said}`)), code: { code: 'personal' } }]);
    expect(done.left[0]!.why).not.toContain(line);
  });

  it.each([
    'the entry is in .claude/settings.local.json and .env.local',
    'import from @clack/prompts@1.2.3',
    'the address 127.0.0.1 and the version 10.0.1',
    'see src/banana/thinkpads.ts and analysis of analogies',
  ])('takes %s for nothing personal', (line) => {
    const r = review();
    r.candidate('x', line);
    expect(r.run([{ id: 'x', outcome: 'create' }], { auto: true }).added).toEqual(['x']);
  });

  it.each<[line: string, who: Partial<typeof WHO>]>([
    ['send the noise to /dev/null', { user: 'dev' }],
    ['clone git@github.com:shop/app.git', {}],
    ['open http://localhost:3000', { host: 'localhost' }],
  ])('takes %s for nothing personal on a machine where it looks like it', (line, who) => {
    const r = review();
    r.candidate('x', line);
    expect(r.run([{ id: 'x', outcome: 'create' }], { auto: true, who: { ...WHO, ...who } }).added).toEqual(['x']);
  });

  it('takes a personal line with the yes of a review the user started, and with nobody there does not ask', () => {
    const r = review();
    r.candidate('x', 'the database is at 192.168.1.20');
    const asked: string[] = [];
    const allow = (id: string, line: number, what: string) => asked.push(`${id} ${line} ${what}`) > 0;
    expect(r.plan([{ id: 'x', outcome: 'create' }], { auto: true, allowPersonal: allow }).added).toEqual([]);
    expect(asked).toEqual([]);
    expect(r.plan([{ id: 'x', outcome: 'create' }], { allowPersonal: allow }).added).toEqual(['x']);
    expect(asked[0]).toMatch(/^x \d+ a private network address$/);
  });
});

describe('undo', () => {
  it('takes back the last review, and leaves what changed since', () => {
    const r = review();
    r.fact('tests', 'npm test');
    r.fact('ci', 'no CI');
    r.candidate('node', 'Node 26');
    r.candidate('actions', 'Actions');
    r.candidate('new', 'a fact');
    const { id } = r.run([
      { id: 'node', outcome: 'merge', fact: 'tests', find: 'npm test', with: 'npm t' },
      { id: 'actions', outcome: 'replace', fact: 'ci' },
      { id: 'new', outcome: 'create' },
    ]);
    write(join(r.folder, 'facts', 'new.md'), `${r.text('facts/new.md')}edited\n`);
    expect(r.undo()).toEqual({ id, person: false, restored: ['facts/ci.md', 'archive/ci.md', 'facts/tests.md'], left: ['facts/new.md'] });
    expect(r.text('facts/ci.md')).toContain('no CI');
    expect(r.has('archive/ci.md')).toBe(false);
    expect(r.accepted().map((one) => one.name)).toEqual(['ci', 'tests']);
    // The candidates do not come back, or the next review would do the same again.
    expect(listCandidates(r.folder)).toEqual([]);
    expect(r.undo()).toBeUndefined();
  });

  it('keeps a review it took nothing back of, to be taken back once the files are as it left them', () => {
    const r = review();
    r.candidate('a');
    const { id } = r.run([{ id: 'a', outcome: 'create' }]);
    const left = r.text('facts/a.md');
    write(join(r.folder, 'facts', 'a.md'), `${left}edited\n`);
    expect(r.undo()).toEqual({ id, person: false, restored: [], left: ['facts/a.md'] });
    write(join(r.folder, 'facts', 'a.md'), left);
    expect(r.undo()).toEqual({ id, person: false, restored: ['facts/a.md'], left: [] });
  });

  it('takes back a review that is not the last, by its name', () => {
    const r = review();
    r.candidate('a');
    const first = r.run([{ id: 'a', outcome: 'create' }]).id;
    r.candidate('b');
    const second = r.run([{ id: 'b', outcome: 'create' }], {}, new Date('2026-12-25T13:00:00Z')).id;
    expect([first, second]).toEqual(['2026-12-25', '2026-12-25-2']);
    expect(r.undo(first)).toMatchObject({ restored: ['facts/a.md'] });
    expect(r.has('facts/b.md')).toBe(true);
    expect(r.undo('2026-01-01')).toBeUndefined();
  });

  it('keeps the copies of the last 10 reviews, for the user alone', () => {
    const r = review();
    for (let day = 10; day < 22; day++) {
      r.candidate(`f${day}`);
      r.run([{ id: `f${day}`, outcome: 'create' }], {}, new Date(`2026-12-${day}T12:00:00Z`));
    }
    expect(listReviews(r.key, r.env).map((one) => one.id)).toEqual(Array.from({ length: 10 }, (_, i) => `2026-12-${12 + i}`));
    const copies = join(reviewDir(r.key, r.env), 'undo');
    expect(readdirSync(copies)).toHaveLength(10);
    if (process.platform !== 'win32') expect(statSync(copies).mode & 0o777).toBe(0o700);
  });

  it('follows no path of a record that a review could not have changed', () => {
    const r = review();
    write(join(reviewDir(r.key, r.env), 'undo', '2026-12-25.json'), JSON.stringify({ id: '2026-12-25', at: NOW.toISOString(), report: {}, changes: [{ path: '../../README.md', before: 'x', after: 'shop\n' }] }));
    expect(listReviews(r.key, r.env)).toEqual([]);
    expect(r.undo()).toBeUndefined();
  });
});
