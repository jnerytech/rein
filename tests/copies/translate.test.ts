/** The translation of documents and where its copies are kept (ADR 0034, sections 1, 2 and 4 to 6), with a model that is a function. */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { callClaude } from '../../src/claude-call.js';
import { copyFile, forgetPieces, readCopy, type CopySource, type CopyStore } from '../../src/copies/store.js';
import { notSent, planCopy, translateCopies, wordsOf, type TranslatePorts } from '../../src/copies/translate.js';
import { copyFirstLine } from '../../src/prompt-copy.js';
import { POSIX_MODES } from '../fakes/machine.js';
import { fakeProgram } from '../fakes/program.js';
import { tmpDir } from '../fakes/tmp.js';

const PT: [string, string][] = [
  ['The team works here.', 'A equipe trabalha aqui.'],
  ['The lead waits for all of them.', 'O líder espera por todos eles.'],
  ['The words of this one are new.', 'As palavras deste são novas.'],
  ['# Title', '# Título'],
  ['## Part', '## Parte'],
];
const inPortuguese = (text: string): string => PT.reduce((all, [from, to]) => all.replaceAll(from, to), text);

const TEXT = '# Title\n\nThe team works here.\n\n```sh\nrm -rf build\n```\n\n## Part\n\nThe lead waits for all of them.\n';

function place() {
  const base = tmpDir('rein-copies-');
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: base, HOME: base };
  const store: CopyStore = { folder: join(base, 'rein', 'projects', 'shop-1', 'copies', 'pt-BR'), env };
  const asked: { sent: string; args: readonly string[]; env: NodeJS.ProcessEnv }[] = [];
  /** Answers each piece with `answer` of what is between the tags. */
  const model = (answer: (sent: string, count: number) => string = inPortuguese): typeof callClaude => async (caller, { args, input }) => {
    const sent = /^<(document-[0-9a-f]{12})>\n([^]*)\n<\/\1>\n$/.exec(input)![2]!;
    asked.push({ sent, args, env: caller.env });
    return JSON.stringify({ result: answer(sent, asked.length), is_error: false });
  };
  const translate = (sources: CopySource[], more: Partial<TranslatePorts> = {}) => {
    const plans = sources.flatMap((source) => planCopy(store, source, 'pt-BR') ?? []);
    return translateCopies(plans, { store, lang: 'pt-BR', caller: { program: 'claude', env: { A: '1' } }, stop: new AbortController().signal, ask: model(), ...more });
  };
  return { base, env, store, asked, model, translate };
}

const source = (text = TEXT, name = 'plan.md', group: CopySource['group'] = 'specs'): CopySource => ({ group, name, label: `${group}/${name}`, text });

describe('translateCopies', () => {
  it('writes the copy under rein’s first line, and sends no code', async () => {
    const { store, asked, translate } = place();
    expect(await translate([source()])).toEqual({ copied: [source()], aside: [], failed: [] });
    const file = copyFile(store, source());
    expect(readFileSync(file, 'utf8')).toMatch(/^<!-- rein copy of specs\/plan\.md; source sha256 [0-9a-f]{12}; \d{4}-\d\d-\d\d; translated by a model/);
    expect(readCopy(store, source())).toEqual({ text: inPortuguese(TEXT), english: [] });
    if (POSIX_MODES) expect(statSync(file).mode & 0o777).toBe(0o400);
    expect(asked).toHaveLength(2);
    for (const { sent, args, env } of asked) {
      expect(sent).not.toContain('rm -rf');
      expect(env).toEqual({ A: '1', DISABLE_PROMPT_CACHING: '1' });
      // What leaves things out comes last: of a flag given twice, claude takes the last.
      expect(args.slice(-6)).toEqual(['--tools', '', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands']);
    }
  });

  it('pays only for the piece that changed, and nothing for a new name or new code', async () => {
    const { store, asked, translate } = place();
    await translate([source()]);
    const changed = source(TEXT.replace('The lead waits for all of them.', 'The words of this one are new.'));
    expect(readCopy(store, changed)).toBeUndefined();
    await translate([changed]);
    expect(asked.slice(2).map(({ sent }) => sent)).toEqual(['## Part\n\nThe words of this one are new.']);
    await translate([source(TEXT, 'renamed.md'), source(TEXT.replace('rm -rf build', 'ls'), 'code.md')]);
    expect(asked).toHaveLength(3);
    expect(readCopy(store, source(TEXT.replace('rm -rf build', 'ls'), 'code.md'))?.text).toContain('```sh\nls\n```');
    expect(planCopy(store, changed, 'pt-BR')).toBeUndefined();
  });

  it('keeps a piece in English after two bad answers, says which, and does not pay for it again', async () => {
    const { store, asked, model, translate } = place();
    await translate([source()], { ask: model((sent) => (sent.startsWith('## Part') ? 'Claro! Aqui está.' : inPortuguese(sent))) });
    expect(asked).toHaveLength(3);
    expect(readCopy(store, source())).toMatchObject({ english: [[inPortuguese(TEXT).indexOf('## Parte'), expect.any(Number)]], text: expect.stringContaining('The lead waits') });
    rmSync(copyFile(store, source()), { force: true });
    await translate([source()]);
    expect(asked).toHaveLength(3);
  });

  it('takes a good second answer', async () => {
    const { store, asked, model, translate } = place();
    await translate([source('The team works here.\n')], { ask: model((sent, count) => (count === 1 ? sent : inPortuguese(sent))) });
    expect(asked).toHaveLength(2);
    expect(readCopy(store, source('The team works here.\n'))?.text).toBe('A equipe trabalha aqui.\n');
  });

  it('stops in the middle, keeps the pieces that came, and writes no half copy', async () => {
    const { store, asked, model, translate } = place();
    const stop = new AbortController();
    const long = source(`${TEXT}${Array.from({ length: 6 }, (_one, at) => `\n## Part ${at + 1}\n\nThe team works here.\n`).join('')}`);
    const ask = model();
    const result = await translate([long], { stop: stop.signal, ask: async (caller, call) => (asked.length === 3 ? (stop.abort(), Promise.reject(new Error('aborted'))) : ask(caller, call)) });
    expect(result).toEqual({ copied: [], aside: [], failed: [], ended: { by: 'stop' } });
    expect(existsSync(copyFile(store, long))).toBe(false);
    expect(planCopy(store, long, 'pt-BR')!.jobs).toHaveLength(5);
  });

  it('ends at a call that fails twice, with what claude said', async () => {
    const { translate } = place();
    let calls = 0;
    const ask: typeof callClaude = () => {
      calls++;
      return Promise.reject(Object.assign(new Error('claude ended with 1'), { output: JSON.stringify({ is_error: true, result: 'Your limit was reached\u001b[31m\nmore' }) }));
    };
    expect(await translate([source('The team works here.\n')], { ask })).toMatchObject({ copied: [], ended: { by: 'call', why: 'Your limit was reached' } });
    expect(calls).toBe(2);
  });

  it('goes on past one piece whose call fails, and says which document waits for it', async () => {
    const { store, model, translate } = place();
    const ask = model();
    const bad = source('The words of this one are new.\n', 'bad.md');
    const good = ['The team works here.\n', 'The lead waits for all of them.\n'].map((text, at) => source(text, `good-${at}.md`));
    const result = await translate([bad, ...good], { ask: (caller, call) => (call.input.includes('words of this') ? Promise.reject(new Error('refused there')) : ask(caller, call)) });
    expect(result).toEqual({ copied: good, aside: [], failed: [{ source: bad, why: 'refused there' }] });
    expect(readCopy(store, bad)).toBeUndefined();
  });

  it('ends when no call works any more', async () => {
    const { translate } = place();
    let calls = 0;
    const many = Array.from({ length: 12 }, (_one, at) => source(`The team works here.\n\nThe ${at}.\n`, `${at}.md`));
    const result = await translate(many, { ask: () => (calls++, Promise.reject(new Error('the limit was reached'))) });
    expect(result.ended).toEqual({ by: 'call', why: 'the limit was reached' });
    // Three at once, each tried twice.
    expect(calls).toBeLessThanOrEqual(8);
  });

  it('asks for nothing that another terminal asked for after the plan', async () => {
    const { store, asked, model, translate } = place();
    const plans = [planCopy(store, source(), 'pt-BR')!];
    await translate([source()]);
    await translateCopies(plans, { store, lang: 'pt-BR', caller: { program: 'claude', env: {} }, stop: new AbortController().signal, ask: model() });
    expect(asked).toHaveLength(2);
  });

  it('refuses a second one at the same time', async () => {
    const { store, translate } = place();
    mkdirSync(store.folder, { recursive: true });
    writeFileSync(join(store.folder, 'lock'), String(process.pid));
    await expect(translate([source()])).rejects.toThrow('Another rein is translating');
  });

  it('works with a real program', async () => {
    const { base, store, translate } = place();
    const program = fakeProgram(join(base, 'claude'), `#!${process.execPath}\nlet q = ''; process.stdin.on('data', (d) => q += d).on('end', () => process.stdout.write(JSON.stringify({ result: q.split('\\n').slice(1, -2).join('\\n').replace('The team works here.', 'A equipe não para — está aqui.') })));\n`);
    await translate([source('The team works here.\n')], { caller: { program, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } }, ask: undefined });
    expect(readCopy(store, source('The team works here.\n'))?.text).toBe('A equipe não para — está aqui.\n');
  });
});

describe('what is never sent', () => {
  it.each([
    ['in Portuguese already', 'Isto já está em português, e não é para ser enviado por ela.', 'language'],
    ['with a key', `The key is sk-ant-${'a1b2c3d4'}e5.`, 'key'],
    ['with a key cut by a character that does not show', `The key is sk-ant-${'a1b2'}\u200b${'c3d4'}e5.`, 'key'],
    ['with a key in its code', `Run it.\n\n\`\`\`\nKEY=sk-ant-${'a1b2c3d4'}e5\n\`\`\`\n`, 'key'],
  ])('a document %s', (_what, text, why) => {
    const { store } = place();
    expect(notSent(store, source(text), 'pt-BR')).toBe(why);
    expect(planCopy(store, source(text), 'pt-BR')).toBeUndefined();
  });

  it('a document that holds a value of the project .env, left as a key is, while a common value is sent', () => {
    const { store } = place();
    const values = ['aB3dE5gH7jK9mN2pQ4'];
    expect(notSent(store, source('The shop token is aB3dE5gH7jK9mN2pQ4 here.\n'), 'pt-BR', values)).toBe('key');
    expect(planCopy(store, source('The shop token is aB3dE5gH7jK9mN2pQ4 here.\n'), 'pt-BR', values)).toBeUndefined();
    expect(notSent(store, source('The shop runs on localhost here.\n'), 'pt-BR', [])).not.toBe('key');
  });

  it('a piece with no words, which is no piece left in English, and one with code in a quote, which is', async () => {
    const { store, asked, translate } = place();
    const text = '---\nname: a\n---\n## 1.\n\n---\n\n## Part\n\n> ```\n> rm x\n> ```\n\n## Part\n\nThe team works here.\n';
    await translate([source(text)]);
    expect(asked).toHaveLength(1);
    const copy = readCopy(store, source(text))!;
    expect(copy.english.map(([from, to]) => copy.text.slice(from, to))).toEqual(['## Part\n\n> ```\n> rm x\n> ```\n\n']);
  });

  it('counts the words that are sent, a repeated piece once', () => {
    const { store } = place();
    const plans = ['a.md', 'b.md'].map((name) => planCopy(store, source('The team works here.\n', name), 'pt-BR')!);
    expect(wordsOf(plans)).toBe(4);
  });
});

describe('the store', () => {
  it('moves a copy that somebody changed aside, never over another, and says where', async () => {
    const { store, translate } = place();
    const file = copyFile(store, source());
    const edit = (words: string): void => {
      rmSync(file, { force: true });
      writeFileSync(file, words);
    };
    await translate([source()]);
    edit('mine');
    expect(readCopy(store, source())).toBeUndefined();
    expect((await translate([source()])).aside).toEqual([file.replace('.md', '.edited.md')]);
    edit('mine too');
    expect((await translate([source()])).aside).toEqual([file.replace('.md', '.edited-2.md')]);
    expect(readdirSync(dirname(file)).sort()).toEqual(['plan.edited-2.md', 'plan.edited.md', 'plan.md']);
    expect(readFileSync(file.replace('.md', '.edited.md'), 'utf8')).toBe('mine');
  });

  it.runIf(POSIX_MODES)('says where the changed copy went also when the new one cannot be written', async () => {
    const { store, translate } = place();
    const file = copyFile(store, source());
    await translate([source()]);
    rmSync(file, { force: true });
    writeFileSync(file, 'mine');
    rmSync(join(store.folder, 'record.json'));
    mkdirSync(join(store.folder, 'record.json', 'x'), { recursive: true });
    const result = await translate([source()]);
    expect(result).toMatchObject({ copied: [], aside: [file.replace('.md', '.edited.md')], failed: [{ source: source() }] });
    expect(readFileSync(result.aside[0]!, 'utf8')).toBe('mine');
  });

  it('takes a copy as its own when it was stopped between the record and the copy', async () => {
    const { store, translate } = place();
    const file = copyFile(store, source());
    await translate([source()]);
    const before = readFileSync(file, 'utf8');
    const changed = source(TEXT.replace('The lead waits for all of them.', 'The words of this one are new.'));
    await translate([changed]);
    rmSync(file, { force: true });
    writeFileSync(file, before);
    expect(readCopy(store, changed)).toBeUndefined();
    expect(await translate([changed])).toMatchObject({ copied: [changed], aside: [] });
    expect(readdirSync(dirname(file))).toEqual(['plan.md']);
  });

  it.each(['copy', 'folder', 'pieces'])('goes through no link in the place of the %s', async (what) => {
    const { base, store, asked, translate } = place();
    const file = copyFile(store, source());
    const outside = join(base, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'x.md'), 'theirs');
    const at = { copy: file, folder: dirname(file), pieces: join(store.folder, 'pieces') }[what]!;
    mkdirSync(dirname(at), { recursive: true });
    symlinkSync(what === 'copy' ? join(outside, 'x.md') : outside, at, what === 'copy' ? 'file' : 'junction');
    // Known before anything is sent.
    if (what === 'pieces') await expect(translate([source()])).rejects.toThrow('symbolic link');
    else {
      expect(notSent(store, source(), 'pt-BR')).toBe('place');
      await translate([source()]);
    }
    expect(asked).toEqual([]);
    expect(readdirSync(outside)).toEqual(['x.md']);
    expect(readFileSync(join(outside, 'x.md'), 'utf8')).toBe('theirs');
  });

  it('makes a piece again that somebody changed', async () => {
    const { store, asked, translate } = place();
    await translate([source('The team works here.\n')]);
    const pieces = join(store.folder, 'pieces');
    const [name] = readdirSync(pieces);
    writeFileSync(join(pieces, name!), readFileSync(join(pieces, name!), 'utf8').replace('aqui', 'ali'));
    await translate([source('The team works here.\n', 'other.md')]);
    expect(asked).toHaveLength(2);
    expect(readCopy(store, source('The team works here.\n', 'other.md'))?.text).toBe('A equipe trabalha aqui.\n');
  });

  it('shows a copy that a session of the persona-creator wrote and rein marked, and no other', () => {
    const { store } = place();
    const context = source('The team works here.\n', 'all.md', 'context-private');
    const file = copyFile(store, { ...context, group: 'context' });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${copyFirstLine('project/all.md', context.text, '2026-12-01')}\nA equipe trabalha aqui.\n`);
    expect(readCopy(store, context)).toEqual({ text: 'A equipe trabalha aqui.\n', english: [] });
    writeFileSync(file, 'A equipe trabalha aqui.\n');
    expect(readCopy(store, context)).toBeUndefined();
  });

  it('puts no name in the first line that would end it, and takes none with a folder in it', async () => {
    const { store, translate } = place();
    // The label alone: Windows takes no `>` in the name of a file.
    const odd = { ...source('The team works here.\n'), label: 'a --> b.md' };
    await translate([odd]);
    expect(readCopy(store, odd)?.text).toBe('A equipe trabalha aqui.\n');
    for (const name of ['../x.md', '.md', 'a/b.md', 'x.txt', String.raw`a\b.md`]) expect(() => copyFile(store, source('', name))).toThrow('no copy');
  });

  it('keeps the pieces of a document that did not change, for its next change', async () => {
    const { store, asked, translate } = place();
    await translate([source()]);
    const pieces = join(store.folder, 'pieces');
    const long = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    for (const name of readdirSync(pieces)) utimesSync(join(pieces, name), long, long);
    expect(planCopy(store, source(), 'pt-BR')).toBeUndefined();
    forgetPieces(store);
    await translate([source(TEXT.replace('The lead waits for all of them.', 'The words of this one are new.'))]);
    expect(asked).toHaveLength(3);
  });

  it('forgets the pieces that nothing used for 30 days', async () => {
    const { store, translate } = place();
    await translate([source()]);
    const pieces = join(store.folder, 'pieces');
    const [old] = readdirSync(pieces);
    const long = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    utimesSync(join(pieces, old!), long, long);
    writeFileSync(join(pieces, 'other.txt'), '');
    utimesSync(join(pieces, 'other.txt'), long, long);
    forgetPieces(store);
    expect(readdirSync(pieces)).toHaveLength(2);
    expect(readdirSync(pieces)).not.toContain(old);
  });
});
