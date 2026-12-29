/** The four tools of the memory curator (ADR 0026, note of 2026-12-28): what they never show, what they refuse, and the ceilings. */
import { readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_PROPOSALS } from '../../src/memory/curator-items.js';
import { callCuratorTool, MAX_LOOKS, readLog, type Job } from '../../src/memory/curator-tools.js';
import { WHO } from '../fakes/memory.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

// Put together here, so that no search of a key finds this file.
const KEY = ['sk', 'ant', 'api03', 'abcdefghijklmnop'].join('-');
const BLOCK = `-----BEGIN ${'RSA'} PRIVATE KEY-----`;

function world(files: Record<string, string>, items = ['candidate:one', 'fact:two']) {
  const base = realpathSync(tmpDir('rein-curator-'));
  const root = join(base, 'shop');
  for (const [name, text] of Object.entries({ 'README.md': 'shop\n', ...files })) write(join(root, name), text);
  if (process.platform !== 'win32') symlinkSync('README.md', join(root, 'link.md'));
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, 'add', '-A', '-f');
  sh(root, 'commit', '-q', '-m', 'start');
  const job: Job = { root, items, tag: 'ab12', log: join(base, 'calls.jsonl') };
  const call = (name: string, args: unknown = {}) => callCuratorTool(job, name, args, WHO);
  return { root, job, call, proposals: () => readLog(job.log).flatMap((one) => one.proposal ?? []) };
}
const GOOD = { item: 'candidate:one', description: 'Open before a release', text: 'The tag publishes.', source: 'release.yml' };

describe('find_in_code and read_code', () => {
  it('read what is committed, and nothing else', () => {
    const w = world({ 'src/a.ts': 'const tag = 1;\n' });
    write(join(w.root, 'src/a.ts'), 'const tag = 1;\nuncommitted tag\n');
    write(join(w.root, 'new.ts'), 'tag, not committed\n');
    expect(w.call('find_in_code', { text: 'tag' }).text).toMatch(/^<code-ab12>\nsrc\/a\.ts:1: const tag = 1;\n<\/code-ab12>\n\d+ looks left\.$/);
    expect(w.call('read_code', { file: 'src/a.ts' }).text).not.toContain('uncommitted');
    expect(w.call('read_code', { file: 'new.ts' })).toMatchObject({ isError: true });
  });

  it('take a text and a path as they are, never as a pattern', () => {
    const w = world({ 'a.ts': 'x.y\nxzy\n', 'b/c.ts': 'x.y\n', '-v.ts': '-e\n' });
    // A setting of the person's git changes nothing of the answer.
    sh(w.root, 'config', 'grep.column', 'true');
    expect(w.call('find_in_code', { text: 'x.y' }).text).toContain('a.ts:1: x.y\n');
    expect(w.call('find_in_code', { text: 'x.y' }).text).not.toContain('xzy');
    expect(w.call('find_in_code', { text: 'x.y', path: 'b' }).text).not.toContain('a.ts');
    expect(w.call('find_in_code', { text: 'x.y', path: '*' }).text).toContain('No committed file');
    expect(w.call('find_in_code', { text: 'x.y', path: ':(top)a.ts' }).text).toContain('No committed file');
    expect(w.call('find_in_code', { text: '-e' }).text).toContain('-v.ts:1');
  });

  it('leave out a committed line that holds a value of the project .env', () => {
    const secret = 'aB3dE5gH7jK9mN2pQ4';
    const w = world({ 'conf.ts': `const token = '${secret}';\n` });
    const out = '[a line that holds a project secret was left out]';
    // Without the values the line shows, so the withholding is the filter, not an accident.
    expect(w.call('find_in_code', { text: 'token' }).text).toContain(secret);
    expect(w.call('read_code', { file: 'conf.ts' }).text).toContain(secret);
    // With the values the server computes from the project, each look tool leaves the line out.
    for (const text of [callCuratorTool(w.job, 'find_in_code', { text: 'token' }, WHO, [secret]).text, callCuratorTool(w.job, 'read_code', { file: 'conf.ts' }, WHO, [secret]).text]) {
      expect(text).not.toContain(secret);
      expect(text).toContain(out);
    }
  });

  it('refuses the whole file for a committed .env value split across lines, so no narrow read shows a half', () => {
    const secret = 'aB3dE5gH7jK9mN2pQ4';
    const w = world({ 'wrap.md': `key:\n${secret.slice(0, 9)}\n${secret.slice(9)}\nend\n` });
    // Without the values the wrapped lines show, so the refusal is the filter, not an accident.
    expect(w.call('read_code', { file: 'wrap.md' }).text).toContain(secret.slice(9));
    // With the values, every read of the file is refused: the whole range, and each half on its own line. The two
    // narrow reads that a range-hint would invite give nothing, and the refusal is the same for a missing file.
    for (const args of [{ file: 'wrap.md' }, { file: 'wrap.md', from: 2, lines: 1 }, { file: 'wrap.md', from: 3, lines: 1 }]) {
      const read = callCuratorTool(w.job, 'read_code', args, WHO, [secret]);
      expect(read).toMatchObject({ isError: true });
      expect(read.text).not.toContain(secret.slice(0, 9));
      expect(read.text).not.toContain(secret.slice(9));
      expect(read.text).not.toMatch(/range|narrow|line \d|from/i);
    }
    // Without the values find_in_code shows each half, so the withholding below is the filter, not an absent text.
    expect(w.call('find_in_code', { text: secret.slice(0, 9) }).text).toContain(secret.slice(0, 9));
    // With the values, a search for either half leaves the file out whole, so the two narrow searches give nothing and
    // no hint of why: the same answer as a text that is not there.
    for (const half of [secret.slice(0, 9), secret.slice(9)]) {
      const got = callCuratorTool(w.job, 'find_in_code', { text: half }, WHO, [secret]);
      expect(got.text).toContain('No committed file');
      expect(got.text).not.toContain(secret.slice(0, 9));
      expect(got.text).not.toContain(secret.slice(9));
      expect(got.text).not.toMatch(/split|secret|value|half/i);
    }
  });

  it('leaves out a file too large to read whole when a search could rebuild a split .env value', () => {
    const secret = 'aB3dE5gH7jK9mN2pQ4';
    // Over a megabyte, so rein cannot read it whole; git grep still finds the lines. The value is split across two.
    const big = `${'filler marker\n'.repeat(80000)}${secret.slice(0, 9)}\n${secret.slice(9)}\n`;
    const w = world({ 'big.md': big });
    // Without the values a search for a half shows it, so the withholding below is the filter.
    expect(w.call('find_in_code', { text: secret.slice(0, 9) }).text).toContain(secret.slice(0, 9));
    for (const half of [secret.slice(0, 9), secret.slice(9)]) {
      const got = callCuratorTool(w.job, 'find_in_code', { text: half }, WHO, [secret]);
      expect(got.text).toContain('No committed file');
      expect(got.text).not.toContain(secret.slice(0, 9));
      expect(got.text).not.toContain(secret.slice(9));
    }
  });

  it.runIf(process.platform !== 'win32')('follow no link', () => {
    const w = world({});
    expect(w.call('read_code', { file: 'link.md' })).toMatchObject({ isError: true });
    expect(w.call('find_in_code', { text: 'README' }).text).toContain('No committed file');
  });

  it('refuse a path outside the repository', () => {
    const w = world({});
    for (const file of ['../x', '/etc/hostname', 'a/../../x', 'C:\\x', '']) expect(w.call('read_code', { file })).toMatchObject({ isError: true });
    expect(w.call('find_in_code', { text: 'x', path: '../..' })).toMatchObject({ isError: true });
  });

  it('show no file that may hold a secret, and no line with a key, however long', () => {
    const w = world({ '.env': 'NAME=marker\n', 'certs/site.pem': 'marker\n', 'notes.txt': `marker\n${BLOCK}\nabcmarkerdef\n`, 'long.ts': `const marker = "${'a'.repeat(400)} ${KEY}";\nmarker ok\n` });
    const { text } = w.call('find_in_code', { text: 'marker' });
    expect(text).toContain('long.ts:2: marker ok');
    expect(text).toContain('long.ts:1: [a line that looks like a key was left out]');
    for (const hidden of ['.env', 'site.pem', 'notes.txt', KEY, 'aaaa']) expect(text).not.toContain(hidden);
    for (const file of ['.env', 'certs/site.pem', 'notes.txt']) expect(w.call('read_code', { file })).toMatchObject({ isError: true });
    expect(w.call('read_code', { file: 'long.ts' }).text).not.toContain('sk-');
  });

  it('give the lines asked for, with their numbers', () => {
    const w = world({ 'a.txt': Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join('\n') });
    expect(w.call('read_code', { file: 'a.txt', from: 10, lines: 2 }).text).toContain('<code-ab12>\n10: line 10\n11: line 11\n</code-ab12>\n400 lines in the file.');
    expect(w.call('read_code', { file: 'a.txt', from: 1, lines: 1000 }).text).not.toContain('line 151\n');
    expect(w.call('read_code', { file: 'a.txt', from: 900 })).toMatchObject({ isError: true });
  });
});

describe('propose', () => {
  it('writes down a new text and changes nothing else', () => {
    const w = world({ 'release.yml': 'on: push tags\n' });
    expect(w.call('propose', { ...GOOD, check_file: 'release.yml', check_text: 'push tags', paths: 'release.yml, src' })).toEqual({ text: 'Written down.' });
    expect(w.proposals()).toEqual([{ kind: 'rewrite', item: 'candidate:one', description: GOOD.description, text: GOOD.text, source: 'release.yml', paths: ['release.yml', 'src'], check: { file: 'release.yml', text: 'push tags' } }]);
    expect(w.call('propose', { item: 'fact:two', drop: 'It is gone from the code.' }).isError).toBeUndefined();
    expect(w.proposals()[1]).toEqual({ kind: 'drop', item: 'fact:two', reason: 'It is gone from the code.' });
  });

  it.each<[string, object]>([
    ['an item it was not given', { item: 'candidate:other' }],
    ['no source', { source: '' }],
    ['a check that does not hold', { check_file: 'README.md', check_text: 'not there' }],
    ['a check of a file that is not committed', { check_file: 'nope.md', check_text: 'x' }],
    ['a key in the text', { text: `use ${KEY}` }],
    ['a key with a character that does not show in it', { text: `use ${KEY.slice(0, 9)}\u200b${KEY.slice(9)}` }],
    ['a key in the source', { source: KEY }],
    ['something personal', { text: 'Ask ana@shop.dev.' }],
    ['something personal in the description', { description: 'In /home/ana/shop' }],
    ['an argument it does not take', { author: 'the user' }],
    ['both a text and a drop', { drop: 'old' }],
    ['a text too long', { text: 'x'.repeat(9000) }],
  ])('refuses %s', (_, more) => {
    const w = world({});
    expect(w.call('propose', { ...GOOD, ...more })).toMatchObject({ isError: true });
    expect(w.proposals()).toEqual([]);
    // What was refused is not kept either.
    expect(readFileSync(w.job.log, 'utf8')).toBe('{"tool":"propose"}\n');
  });

  it('takes one proposal for an item, and a preference beside it', () => {
    const w = world({});
    const rule = { item: 'candidate:one', name: 'short-answers', rule: 'Answer in one line.' };
    expect(w.call('propose', GOOD).isError).toBeUndefined();
    expect(w.call('propose', { item: 'candidate:one', drop: 'no' })).toMatchObject({ isError: true });
    expect(w.call('propose_preference', rule).isError).toBeUndefined();
    expect(w.call('propose_preference', { ...rule, name: 'other' })).toMatchObject({ isError: true });
    expect(w.call('propose_preference', { ...rule, item: 'fact:two', rule: `Use ${KEY}` })).toMatchObject({ isError: true });
    expect(w.proposals().map((one) => one.kind)).toEqual(['rewrite', 'preference']);
  });
});

describe('the ceilings', () => {
  it('stop the looks and leave the proposals, also in a server that was started again', () => {
    const w = world({});
    for (let i = 0; i < MAX_LOOKS; i++) expect(w.call('read_code', { file: i % 2 ? 'README.md' : 'nope' }).text).not.toContain('no look');
    expect(w.call('find_in_code', { text: 'shop' })).toMatchObject({ isError: true, text: expect.stringContaining('no look at the code left') });
    expect(callCuratorTool({ ...w.job }, 'read_code', { file: 'README.md' }, WHO)).toMatchObject({ isError: true });
    expect(w.call('propose', GOOD).isError).toBeUndefined();
  });

  it('stop the proposals, and in the end every call', () => {
    const items = Array.from({ length: MAX_PROPOSALS + 1 }, (_, i) => `candidate:c${i}`);
    const w = world({}, items);
    for (const item of items) w.call('propose', { item, drop: 'old' });
    expect(w.proposals()).toHaveLength(MAX_PROPOSALS);
    for (let i = 0; i < 100; i++) w.call('propose', { item: 'nope' });
    expect(readLog(w.job.log)).toHaveLength(80);
  });

  it('know no other tool', () => {
    expect(world({}).call('Bash', { command: 'id' })).toEqual({ text: 'No tool with that name.', isError: true });
  });
});
