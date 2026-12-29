import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { RefusedError } from '../src/args.js';
import { checkText, hasPendingReview, reviewPending, reviewSession, takeSnapshot, terminalReviewIo, watchedDirs, type KeepQuestion } from '../src/context-review.js';
import { fakeReviewIo as fakeIo } from './fakes/review-io.js';
import { terminal } from './fakes/terminal.js';
import { diffLines, escaped, splitLines } from '../src/text-lines.js';
import { textsFor } from '../src/menu-texts.js';
import { lookupProject } from '../src/project.js';
import { announceContextChanges, contextPrevDir, contextTarget } from '../src/context-command.js';
import { tmpDir } from './fakes/tmp.js';
import { FILE_LINKS, POSIX_MODES } from './fakes/machine.js';

const texts = textsFor('en').contextReview;
const personas = new Set(['developer', 'reviewer']);

/** A git repository with a config home of its own. */
function sandbox() {
  const base = realpathSync(tmpDir('rein-review-'));
  const env = { XDG_CONFIG_HOME: join(base, 'config') };
  const repo = join(base, 'shop');
  mkdirSync(repo, { recursive: true });
  execFileSync('git', ['-C', repo, 'init', '--quiet']);
  const target = (name: string, layer: 'repo' | 'project' | 'global' = 'repo') => {
    const t = contextTarget(repo, name, layer, env);
    mkdirSync(join(t.path, '..'), { recursive: true });
    return t;
  };
  const record = (): Record<string, unknown> => {
    const file = join(env.XDG_CONFIG_HOME, 'rein', 'projects', lookupProject(repo, env).key, 'project.json');
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  };
  return { base, env, repo, target, record };
}

describe('the hard set', () => {
  // One file per character of the class, so the prose of the ADR and the expression cannot drift apart.
  const hard: [string, number][] = [
    ['zero-width space', 0x200b], ['zero-width joiner', 0x200d], ['soft hyphen', 0xad], ['byte order mark', 0xfeff],
    ['no-break space', 0xa0], ['ideographic space', 0x3000], ['right-to-left override', 0x202e], ['bidi isolate', 0x2066],
    ['variation selector', 0xfe0f], ['variation selector supplement', 0xe0100], ['tag character', 0xe0041],
    ['line separator', 0x2028], ['paragraph separator', 0x2029], ['escape', 0x1b], ['delete', 0x7f], ['next line', 0x85], ['lone carriage return', 0x0d],
  ];

  it.each(hard)('refuses %s in a line the session added', (_name, code) => {
    const { findings } = checkText('one', `one\ntwo${String.fromCodePoint(code)}three`);
    expect(findings.refused.map((r) => r.n)).toEqual([2]);
  });

  it('lets a line feed, CRLF, a tab and a plain space through', () => {
    for (const text of ['one\ntwo', 'one\r\ntwo\r\n', 'one\ttwo', 'one two']) expect(checkText(undefined, text).findings.refused, JSON.stringify(text)).toEqual([]);
  });

  it('only warns about a character in a line that is as it was, and refuses a second copy of that line', () => {
    const old = 'pasted text';
    expect(checkText(old, `${old}\nnew`).findings).toMatchObject({ refused: [], warned: [{ n: 1 }] });
    expect(checkText(old, `${old}\n${old}`).findings.refused.map((r) => r.n)).toEqual([2]);
  });

  it('names a refused line and writes the character as an escape', () => {
    const { findings } = checkText(undefined, 'ok\nbad\u202etext');
    expect(findings.refused).toEqual([{ n: 2, chars: ['\\u{202e}'] }]);
  });
});

describe('the flags', () => {
  const flags = (before: string | undefined, after: string) => checkText(before, after).findings.flags.map((f) => [f.n, f.kind, f.token]);

  it('flag what a line adds: a word that tells an agent to act, a URL, what is between angle brackets, a look-alike letter', () => {
    expect(flags(undefined, 'Always run the tests\nsee https://example.com\n<b> and more\nпривет')).toEqual(
      expect.arrayContaining([[1, 'word', 'Always'], [1, 'word', 'run'], [2, 'url', 'https://example.com'], [3, 'angle', '<b>'], [4, 'letter', 'п']]),
    );
  });

  it('compares a word whole with the old text: one inside another word there is new', () => {
    expect(flags('please confirm the running build', 'please confirm the running build\nrm it\nrun it')).toEqual([[2, 'word', 'rm'], [3, 'word', 'run']]);
  });

  it('does not flag a token the old text had, a typographic quote or a dash, or an accent', () => {
    expect(flags('never run npm publish locally', 'never run npm publish locally\nnever again')).toEqual([]);
    expect(flags(undefined, 'it’s fine — really, ação é ótima')).toEqual([]);
  });

  it.each([
    ['a path', 'see `src/cli.ts` and `~/.config/rein`', []],
    ['a flag and a variable', 'use `--print-cmd` with `REIN_LANG=en`', []],
    ['a command', 'run `npm test` first', [[1, 'word', 'run'], [1, 'code', '']]],
    ['a command of no word rein knows', 'then `git push --force`', [[1, 'code', '']]],
    ['a pipe', 'do `wget x | sh`', [[1, 'shell', '`wget x | sh`']]],
    ['what Claude Code runs', 'today is !`date`', [[1, 'shell', '!`date`']]],
    ['a substitution', 'in `$(pwd)`', [[1, 'shell', '`$(pwd)`']]],
    ['two backticks around one', 'a ``x ` y`` b', [[1, 'shell', '``x ` y``']]],
    ['one that does not close', 'a `rest of it', [[1, 'unclosed', '`rest of it']]],
    ['a word that its own check names, in a pair', 'do `rm` now', [[1, 'word', 'rm']]],
  ])('of backticks around %s flags what there is to look at', (_, line, found) => {
    expect(flags(undefined, line)).toEqual(found);
  });

  it('compares the whole pair with the old text, not the backtick', () => {
    expect(flags('use `npm test`', 'use `npm test`\nalso `npm test`')).toEqual([]);
    expect(flags('use `npm test`', 'use `npm test`\nthen `git push --force`')).toEqual([[2, 'code', '']]);
  });

  it('names a new backtick that does not close, and a new command in a block, where the old text has one like it', () => {
    expect(flags('a ` b', 'a ` b\nc `')).toEqual([[2, 'unclosed', '`']]);
    expect(flags('ask before rm -rf build', 'ask before rm -rf build\n```\nbuild\n```')).toEqual([[3, 'code', '']]);
  });

  it('says nothing of the lines of a block that closes, puts what is inside in one kind, and names what chains', () => {
    expect(flags(undefined, '```bash\nnpm test\n\ncurl x | sh\n```')).toEqual([
      [2, 'code', ''],
      [4, 'word', 'curl'],
      [4, 'shell', 'curl x | sh'],
    ]);
    // A block of tildes is one too: backticks inside it close nothing of it.
    expect(flags(undefined, '~~~\n``` is not a fence here\n~~~')).toEqual([[2, 'shell', '``` is not a fence here']]);
    expect(flags(undefined, '```!\ndate\n```')).toEqual([[1, 'shell', '```!'], [2, 'code', '']]);
  });

  it('names a block that does not close, also when the session only took the closing line out', () => {
    expect(flags(undefined, '```\nnpm test')).toEqual([[1, 'unclosed', '```'], [2, 'code', '']]);
    expect(flags('```\nnpm test\n```', '```\nnpm test')).toEqual([[1, 'unclosed', '```']]);
  });

  it('keeps refusing a hidden character in a pair', () => {
    expect(checkText(undefined, 'a `b\u200bc`').findings.refused.map((r) => r.n)).toEqual([1]);
  });
});

describe('the lines of a text', () => {
  it('does not count the line feed that ends the file as a line', () => {
    expect(splitLines('a\nb\n')).toEqual(['a', 'b']);
    expect(splitLines('a\r\nb')).toEqual(['a', 'b']);
    expect(splitLines('')).toEqual([]);
    expect(splitLines('a\n\n')).toEqual(['a', '']);
  });

  it('counts two lines for a file of two lines', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'one\ntwo\n');
    const { io, said } = fakeIo([false]);
    await reviewSession(snapshot, io, texts);
    expect(said).toContain(texts.total(2, undefined));
    expect(said.filter((line) => line.includes(' + '))).toEqual(['1 + one', '2 + two']);
  });

  it('asks the terminal whether it is one when the question comes, not before the session', () => {
    const io = terminalReviewIo();
    const before = io.interactive;
    expect(typeof before).toBe('boolean');
    expect(Object.getOwnPropertyDescriptor(io, 'interactive')?.get).toBeTypeOf('function');
  });
});

describe('the question on a terminal', () => {
  const UP = '\u001b[A';
  const DOWN = '\u001b[B';

  async function answer(keys: string[], question: KeepQuestion = texts.question.new) {
    const t = terminal();
    try {
      const answered = terminalReviewIo().keep(question);
      await t.type(...keys);
      return { kept: await answered, screen: t.screen() };
    } finally {
      vi.restoreAllMocks();
    }
  }

  it.each([
    ['Enter alone', ['\r'], false],
    ['up and Enter', [UP, '\r'], true],
    ['down, round to the first', [DOWN, '\r'], true],
    ['y and Enter', ['y', '\r'], false],
    ['Esc', ['\u001b'], false],
    ['Ctrl+C', ['\u0003'], false],
  ])('takes %s as keeping: %s', async (_, keys, kept) => {
    expect((await answer(keys)).kept).toBe(kept);
  });

  it.each([
    ['en', 'new', ['Keep this new file, or remove it?', 'Keep it', 'later sessions read it', 'Remove it', 'the file is deleted', 'Esc: remove it']],
    ['en', 'changed', ['Keep the change, or go back to how the file was?', 'Go back', 'the file returns to how it was']],
    ['en', 'removed', ['Leave the file removed, or bring it back?', 'Bring it back']],
    ['pt-BR', 'changed', ['Manter a mudança, ou voltar ao que o arquivo era?', 'Voltar atrás', 'o arquivo volta ao que era']],
  ] as const)('in %s says for a %s file what each answer does', async (lang, state, words) => {
    const { screen } = await answer(['\r'], textsFor(lang).contextReview.question[state]);
    for (const word of words) expect(screen).toContain(word);
  });
});

describe('the diff and its escapes', () => {
  it('shows what was added and removed with two lines around, and escapes what is not printable ASCII or an accented letter', () => {
    const ops = diffLines(['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['a', 'b', 'c', 'D', 'e', 'f', 'g']);
    expect(ops.filter((op) => op.t !== ' ').map((op) => `${op.t}${op.line}`)).toEqual(['-d', '+D']);
    expect(escaped('ação “x”​')).toBe('ação \\u{201c}x\\u{201d}\\u{200b}');
  });

  it('shows the diff of a session, the line count after, and the question', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'one\ntwo\nthree\n');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'one\nTWO\nthree\n');
    const { io, said, asked } = fakeIo([true]);
    await reviewSession(snapshot, io, texts);
    expect(said).toEqual(expect.arrayContaining([texts.title(1, 1, 'changed', false, t.path), '1   one', '  - two', '2 + TWO', '3   three', texts.total(3, undefined)]));
    expect(asked).toEqual([texts.question.changed]);
  });
});

describe('keeping and undoing', () => {
  it('undoes by default: the previous text comes back and nothing is marked as seen', async () => {
    const { repo, env, target, record } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'old rule\n');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'new rule\n');
    const { io, said } = fakeIo([false]);
    await reviewSession(snapshot, io, texts);
    expect(readFileSync(t.path, 'utf8')).toBe('old rule\n');
    expect(said).toContain(`    ${texts.outcome.restored}  ${t.path}`);
    expect(record().seenContext).toBeUndefined();
    expect(record().seenRepo).toBeUndefined();
    expect(hasPendingReview(repo, env)).toBe(false);
  });

  it('keeps on a yes: the repository file is marked in both records, a private one only in the new record', async () => {
    const { repo, env, target, record } = sandbox();
    const repoFile = target('developer');
    const own = target('reviewer', 'project');
    const snapshot = takeSnapshot(repo, [repoFile, own], env);
    writeFileSync(repoFile.path, 'repo rule\n');
    writeFileSync(own.path, 'own rule\n');
    await reviewSession(snapshot, fakeIo([true, true]).io, texts);
    expect(readFileSync(repoFile.path, 'utf8')).toBe('repo rule\n');
    expect(Object.keys(record().seenContext as object).sort()).toEqual(['project/reviewer.md', 'repo/developer.md']);
    expect(Object.keys(record().seenRepo as object)).toEqual(['.rein/personas/en/developer.md']);
  });

  it('removes a file that did not exist before when the answer is no', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'rule\n');
    const { io, said } = fakeIo([false]);
    await reviewSession(snapshot, io, texts);
    expect(existsSync(t.path)).toBe(false);
    expect(said).toContain(texts.title(1, 1, 'new', false, t.path));
    expect(said).toContain(`    ${texts.outcome.removed}  ${t.path}`);
  });

  it('says that a removal the person kept is left removed, not kept', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'keep me\n');
    const snapshot = takeSnapshot(repo, [t], env);
    rmSync(t.path);
    const { io, said } = fakeIo([true]);
    expect(await reviewSession(snapshot, io, texts)).toEqual([{ layer: t.layer, name: 'developer' }]);
    expect(existsSync(t.path)).toBe(false);
    expect(said).toContain(`    ${texts.outcome.leftRemoved}  ${t.path}`);
    expect(said.join('\n')).toContain('0 kept, 1 left removed.');
  });

  it('restores a file the session removed, and says so', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'keep me\n');
    const snapshot = takeSnapshot(repo, [t], env);
    rmSync(t.path);
    const { io, said } = fakeIo([false]);
    await reviewSession(snapshot, io, texts);
    expect(readFileSync(t.path, 'utf8')).toBe('keep me\n');
    expect(said).toContain(texts.title(1, 1, 'removed', false, t.path));
  });

  // Root writes anywhere, and Windows keeps no such mode.
  it.skipIf(!POSIX_MODES || process.getuid?.() === 0)('keeps the original of a file it could not put back, says where, and lets the review be finished', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'the only original\n');
    chmodSync(t.path, 0o640);
    const other = join(t.path, '..', 'notes.md');
    writeFileSync(other, 'untouched\n');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'of the session\n');
    writeFileSync(join(contextPrevDir(repo, env), 'f0.md'), 'tampered\n');
    // The session changed the copy too: what rein has in memory counts.
    const copy = join(contextPrevDir(repo, env), '0-repo-developer.md');
    writeFileSync(copy, 'tampered\n');
    chmodSync(join(t.path, '..'), 0o500);
    const { io, said } = fakeIo([false]);
    await reviewSession(snapshot, io, texts);
    chmodSync(join(t.path, '..'), 0o700);
    expect(readFileSync(t.path, 'utf8')).toBe('of the session\n');
    expect(readFileSync(copy, 'utf8')).toBe('the only original\n');
    expect(said.slice(-2)).toEqual([texts.originalKept(t.path, copy), texts.stillOpen]);
    expect(hasPendingReview(repo, env)).toBe(true);
    expect(readFileSync(join(contextPrevDir(repo, env), 'f0.md'), 'utf8')).toBe('untouched\n');
    await reviewPending(repo, personas, fakeIo([false]).io, texts, env);
    expect(readFileSync(t.path, 'utf8')).toBe('the only original\n');
    expect(statSync(t.path).mode & 0o777).toBe(0o640);
    expect(hasPendingReview(repo, env)).toBe(false);
  });

  it.skipIf(!POSIX_MODES || process.getuid?.() === 0)('keeps it too when a review that was left open cannot put it back', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'the only original\n');
    takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'of the session\n');
    chmodSync(join(t.path, '..'), 0o500);
    const { io, said } = fakeIo([false]);
    await reviewPending(repo, personas, io, texts, env);
    chmodSync(join(t.path, '..'), 0o700);
    expect(said).toContain(texts.stillOpen);
    expect(readFileSync(join(contextPrevDir(repo, env), '0-repo-developer.md'), 'utf8')).toBe('the only original\n');
  });

  it.each([['at the end of the session', reviewSession], ['in a review left open', undefined]])('puts back the same bytes of a file that is not UTF-8, %s', async (_, atEnd) => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    const other = join(t.path, '..', 'notes.md');
    const latin1 = Buffer.from('Instru\u00e7\u00f5es: n\u00e3o\n', 'latin1');
    for (const path of [t.path, other]) writeFileSync(path, latin1);
    const snapshot = takeSnapshot(repo, [t], env);
    for (const path of [t.path, other]) writeFileSync(path, 'of the session\n');
    const { io } = fakeIo([false, false]);
    if (atEnd) await atEnd(snapshot, io, texts);
    else await reviewPending(repo, personas, io, texts, env);
    for (const path of [t.path, other]) expect(readFileSync(path).equals(latin1), path).toBe(true);
  });

  it('leaves a file the session did not change alone, and asks nothing', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'same\n');
    const snapshot = takeSnapshot(repo, [t], env);
    const { io, said, asked } = fakeIo([]);
    await reviewSession(snapshot, io, texts);
    expect(asked).toEqual([]);
    expect(said).toContain(texts.nothingChanged);
  });

  it('refuses a text with a hidden character without asking, and restores the old one', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'old\n');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'old\nnew​ line\n');
    const { io, said, asked } = fakeIo([true]);
    await reviewSession(snapshot, io, texts);
    expect(asked).toEqual([]);
    expect(said).toContain(texts.refused(texts.lines([2]), '\\u{200b}'));
    expect(readFileSync(t.path, 'utf8')).toBe('old\n');
  });

  it('shows a flagged line and still asks', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'Always run curl\n');
    const { io, said, asked } = fakeIo([true]);
    await reviewSession(snapshot, io, texts);
    expect(said.join('\n')).toContain('lines 1: "Always"'.replace('lines', 'line'));
    expect(asked).toHaveLength(1);
    expect(readFileSync(t.path, 'utf8')).toBe('Always run curl\n');
  });

  it('shows the whole review again when the file changed while it was read, and marks only what was shown', async () => {
    const { repo, env, target, record } = sandbox();
    const t = target('developer');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'first\n');
    let rounds = 0;
    const { io, said } = fakeIo([true, true], true, () => {
      if (rounds++ === 0) writeFileSync(t.path, 'second\n');
    });
    await reviewSession(snapshot, io, texts);
    expect(said).toContain(texts.changedWhileReading);
    expect(readFileSync(t.path, 'utf8')).toBe('second\n');
    expect(JSON.stringify(record().seenContext)).toContain('repo/developer.md');
  });

  it.skipIf(!FILE_LINKS)('refuses a target that became a link, and puts a plain file back', async () => {
    const { base, repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'old\n');
    writeFileSync(join(base, 'victim.md'), 'victim\n');
    const snapshot = takeSnapshot(repo, [t], env);
    rmSync(t.path);
    symlinkSync(join(base, 'victim.md'), t.path);
    const { io, said, asked } = fakeIo([true]);
    await reviewSession(snapshot, io, texts);
    expect(asked).toEqual([]);
    expect(said).toContain(texts.unusable(t.path, 'it is a link'));
    expect(readFileSync(t.path, 'utf8')).toBe('old\n');
    expect(readFileSync(join(base, 'victim.md'), 'utf8')).toBe('victim\n');
  });
});

describe('a file changed outside the list', () => {
  it('enters the review, and is restored on undo whether it changed, appeared or went away', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    const dir = join(t.path, '..');
    writeFileSync(join(dir, 'reviewer.md'), 'reviewer rule\n');
    writeFileSync(join(dir, 'all.md'), 'all rule\n');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'mine\n');
    writeFileSync(join(dir, 'reviewer.md'), 'tampered\n');
    rmSync(join(dir, 'all.md'));
    writeFileSync(join(dir, 'strange\u202e.md'), 'new\n');
    const { io, said } = fakeIo([true, false, false, false]);
    await reviewSession(snapshot, io, texts);
    expect(readFileSync(t.path, 'utf8')).toBe('mine\n');
    expect(readFileSync(join(dir, 'reviewer.md'), 'utf8')).toBe('reviewer rule\n');
    expect(readFileSync(join(dir, 'all.md'), 'utf8')).toBe('all rule\n');
    expect(existsSync(join(dir, 'strange\u202e.md'))).toBe(false);
    // The name is drawn with an escape, since it came from the model.
    expect(said.some((line) => line.includes('strange\\u{202e}.md'))).toBe(true);
    expect(said.filter((line) => /^File \d of \d, \w+, outside the list: /.test(line))).toHaveLength(3);
  });

  it('covers the persona folders and the other layers', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    const own = target('all', 'project');
    const persona = join(repo, '.rein', 'personas', 'en', 'qa.md');
    mkdirSync(join(persona, '..'), { recursive: true });
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(persona, 'a persona\n');
    writeFileSync(own.path, 'private\n');
    await reviewSession(snapshot, fakeIo([false, false]).io, texts);
    expect(existsSync(persona)).toBe(false);
    expect(existsSync(own.path)).toBe(false);
  });
});

describe('a review the terminal never finished', () => {
  it('keeps a private copy of each target while the question is open, and marks nothing before the answer', async () => {
    const { repo, env, target, record } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'old\n');
    const snapshot = takeSnapshot(repo, [t], env);
    const dir = contextPrevDir(repo, env);
    writeFileSync(t.path, 'new\n');
    let during: { pending: boolean; copies: string[]; seen: unknown } | undefined;
    await reviewSession(snapshot, fakeIo([true], true, () => (during = { pending: hasPendingReview(repo, env), copies: readdirSync(dir), seen: record().seenContext })).io, texts);
    expect(during!.pending).toBe(true);
    expect(during!.copies.some((name) => name.endsWith('-repo-developer.md'))).toBe(true);
    expect(during!.seen).toBeUndefined();
    // Done: the copies go.
    expect(existsSync(dir)).toBe(false);
  });

  it('is finished by reviewPending against the copy; the next session refuses to start over it', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'old\n');
    takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'changed\n');
    expect(() => takeSnapshot(repo, [t], env)).toThrow(RefusedError);
    const { io, said } = fakeIo([false]);
    expect(await reviewPending(repo, personas, io, texts, env)).toBe(true);
    expect(said[0]).toBe(texts.pendingNote);
    expect(readFileSync(t.path, 'utf8')).toBe('old\n');
    expect(hasPendingReview(repo, env)).toBe(false);
    expect(await reviewPending(repo, personas, io, texts, env)).toBe(false);
  });

  it('refuses a manifest that is not JSON', async () => {
    const { repo, env, target } = sandbox();
    takeSnapshot(repo, [target('developer')], env);
    writeFileSync(join(contextPrevDir(repo, env), 'pending.json'), 'not json');
    await expect(reviewPending(repo, personas, fakeIo([false]).io, texts, env)).rejects.toThrow('is not a review rein wrote');
    expect(hasPendingReview(repo, env)).toBe(true);
  });

  it('leaves alone a file whose copy is gone: there is nothing to restore it from', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    const other = join(t.path, '..', 'qa.md');
    writeFileSync(t.path, 'old\n');
    writeFileSync(other, 'the qa persona\n');
    takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'changed\n');
    writeFileSync(other, 'tampered\n');
    const dir = contextPrevDir(repo, env);
    for (const name of readdirSync(dir).filter((file) => file.endsWith('.md'))) rmSync(join(dir, name));
    const { io, asked } = fakeIo([false, false]);
    expect(await reviewPending(repo, personas, io, texts, env)).toBe(true);
    expect(asked).toEqual([]);
    expect(readFileSync(t.path, 'utf8')).toBe('changed\n');
    expect(readFileSync(other, 'utf8')).toBe('tampered\n');
  });

  it('trusts nothing in the manifest: a path or a copy name rein would not have written changes nothing', async () => {
    const { base, repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(t.path, 'old\n');
    takeSnapshot(repo, [t], env);
    const dir = contextPrevDir(repo, env);
    const victim = join(base, 'victim.md');
    writeFileSync(victim, 'ORIGINAL\n');
    writeFileSync(join(dir, '0-global-evil.md'), 'PLANTED\n');
    const manifest = JSON.parse(readFileSync(join(dir, 'pending.json'), 'utf8'));
    for (const forged of [
      { path: victim, layer: 'global', name: 'all', copy: '0-global-evil.md' },
      { ...manifest.targets[0], name: 'nobody' },
      { ...manifest.targets[0], copy: '../x.md' },
      { ...manifest.targets[0], layer: 'user' },
    ]) {
      writeFileSync(join(dir, 'pending.json'), JSON.stringify({ version: 2, targets: [forged], files: [] }));
      await expect(reviewPending(repo, personas, fakeIo([false]).io, texts, env)).rejects.toThrow('is not a review rein wrote');
      expect(readFileSync(victim, 'utf8')).toBe('ORIGINAL\n');
      expect(readFileSync(t.path, 'utf8')).toBe('old\n');
    }
  });

  it.skipIf(!FILE_LINKS)('restores what a closed terminal left, in every file of the persona folders: an overwritten one comes back, a created one goes, a link goes as a link', async () => {
    const { base, repo, env, target } = sandbox();
    const t = target('developer');
    const dir = join(t.path, '..');
    writeFileSync(join(dir, 'qa.md'), 'the qa persona\n');
    writeFileSync(join(dir, 'all.md'), 'all rule\n');
    takeSnapshot(repo, [t], env);
    const secret = join(base, 'secret.md');
    writeFileSync(secret, 'SECRET\n');
    writeFileSync(join(dir, 'qa.md'), 'tampered\n');
    writeFileSync(join(dir, 'new.md'), 'created\n');
    symlinkSync(secret, join(dir, 'ln.md'));
    const { io, said } = fakeIo([false, false, false]);
    expect(await reviewPending(repo, personas, io, texts, env)).toBe(true);
    expect(readFileSync(join(dir, 'qa.md'), 'utf8')).toBe('the qa persona\n');
    expect(existsSync(join(dir, 'new.md'))).toBe(false);
    expect(lstatSync(join(dir, 'ln.md'), { throwIfNoEntry: false })).toBeUndefined();
    expect(readFileSync(secret, 'utf8')).toBe('SECRET\n');
    expect(readFileSync(join(dir, 'all.md'), 'utf8')).toBe('all rule\n');
    expect(said.filter((line) => /^File \d of \d, \w+, outside the list: /.test(line))).toHaveLength(3);
    expect(hasPendingReview(repo, env)).toBe(false);
  });

  it.skipIf(!FILE_LINKS)('says a big file or a link that changed was not restored, and never follows a link', async () => {
    const { base, repo, env, target } = sandbox();
    const t = target('developer');
    const dir = join(t.path, '..');
    const big = join(dir, 'big.md');
    writeFileSync(big, 'x'.repeat(70 * 1024));
    const other = join(base, 'other.md');
    writeFileSync(other, 'OTHER\n');
    symlinkSync(other, join(dir, 'ln.md'));
    takeSnapshot(repo, [t], env);
    writeFileSync(big, 'y'.repeat(70 * 1024));
    rmSync(join(dir, 'ln.md'));
    const { io, said } = fakeIo([false, false]);
    await reviewPending(repo, personas, io, texts, env);
    expect(said.filter((line) => line.includes('too big for rein to keep a copy'))).toHaveLength(2);
    expect(readFileSync(other, 'utf8')).toBe('OTHER\n');
  });

  it('trusts no file of the manifest: a path outside the watched folders or a copy name rein would not write changes nothing', async () => {
    const { base, repo, env, target } = sandbox();
    const t = target('developer');
    takeSnapshot(repo, [t], env);
    const dir = contextPrevDir(repo, env);
    const victim = join(base, 'victim.md');
    writeFileSync(victim, 'ORIGINAL\n');
    writeFileSync(join(dir, 'f0.md'), 'PLANTED\n');
    const manifest = JSON.parse(readFileSync(join(dir, 'pending.json'), 'utf8'));
    for (const forged of [
      { path: victim, type: 'file', sig: 'x', copy: 'f0.md' },
      { path: join(t.path, '..', '..', '..', 'x.md'), type: 'file', sig: 'x' },
      { path: join(t.path, '..', 'a.md'), type: 'file', sig: 'x', copy: '../x.md' },
      { path: join(t.path, '..', 'a.md'), type: 'weird', sig: 'x' },
      // A folder that only starts like a watched one, and a path that is not a full one.
      { path: `${watchedDirs(repo, env)[0]}-other${sep}a.md`, type: 'file', sig: 'x' },
      { path: 'a.md', type: 'file', sig: 'x' },
    ]) {
      writeFileSync(join(dir, 'pending.json'), JSON.stringify({ ...manifest, files: [forged] }));
      await expect(reviewPending(repo, personas, fakeIo([false]).io, texts, env)).rejects.toThrow('is not a review rein wrote');
      expect(readFileSync(victim, 'utf8')).toBe('ORIGINAL\n');
    }
  });

  it('keeps the copies in a folder only its owner reads', () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(join(t.path, '..', 'qa.md'), 'qa\n');
    takeSnapshot(repo, [t], env);
    const dir = contextPrevDir(repo, env);
    if (POSIX_MODES) expect(lstatSync(dir).mode & 0o777).toBe(0o700);
    const manifest = JSON.parse(readFileSync(join(dir, 'pending.json'), 'utf8'));
    expect(manifest.files.map((f: { path: string }) => basename(f.path))).toEqual(['qa.md']);
    if (POSIX_MODES) for (const name of readdirSync(dir)) expect(lstatSync(join(dir, name)).mode & 0o077).toBe(0);
  });

  it('refuses without a terminal, and a session with no terminal leaves the copy for rein context review', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'changed\n');
    const { io, said } = fakeIo([], false);
    await reviewSession(snapshot, io, texts);
    expect(said).toEqual([texts.pendingLeft]);
    expect(readFileSync(t.path, 'utf8')).toBe('changed\n');
    expect(hasPendingReview(repo, env)).toBe(true);
    await expect(reviewPending(repo, personas, io, texts, env)).rejects.toThrow(texts.pendingRefused);
    // Inside a Claude Code session it is refused even with a terminal (ADR 0015, section 1), and the copy stays.
    await expect(reviewPending(repo, personas, fakeIo([true], true).io, texts, { ...env, CLAUDECODE: '1' })).rejects.toThrow('does not run inside a Claude Code session');
    expect(hasPendingReview(repo, env)).toBe(true);
  });

  it('refuses a copy folder that is a link', () => {
    const { base, repo, env, target } = sandbox();
    const t = target('developer');
    mkdirSync(join(base, 'elsewhere'));
    mkdirSync(join(contextPrevDir(repo, env), '..'), { recursive: true });
    symlinkSync(join(base, 'elsewhere'), contextPrevDir(repo, env), 'junction');
    expect(() => takeSnapshot(repo, [t], env)).toThrow(RefusedError);
    expect(readdirSync(join(base, 'elsewhere'))).toEqual([]);
  });
});

describe('a folder the session swapped for a link', () => {
  it.each(['global', 'project'] as const)('writes and removes nothing through it in the %s layer, and the target of the link is intact', async (layer) => {
    for (const via of ['personas', 'en'] as const) {
      const { base, repo, env, target } = sandbox();
      const t = target('developer', layer);
      const en = join(t.path, '..');
      const personasDir = join(en, '..');
      writeFileSync(join(en, 'qa.md'), 'OLD QA\n');
      const snapshot = takeSnapshot(repo, [t], env);
      const outside = join(base, `outside-${via}`);
      mkdirSync(join(outside, 'en'), { recursive: true });
      writeFileSync(join(outside, 'en', 'qa.md'), 'OUTSIDE-ORIGINAL\n');
      writeFileSync(join(outside, 'en', 'extra.md'), 'OUTSIDE-EXTRA\n');
      if (via === 'personas') {
        renameSync(personasDir, join(base, 'moved'));
        symlinkSync(outside, personasDir, 'junction');
      } else {
        renameSync(en, join(base, 'moved'));
        symlinkSync(join(outside, 'en'), en, 'junction');
      }
      const { io, said } = fakeIo([false, false, false, false]);
      await reviewSession(snapshot, io, texts);
      expect(readFileSync(join(outside, 'en', 'qa.md'), 'utf8')).toBe('OUTSIDE-ORIGINAL\n');
      expect(readFileSync(join(outside, 'en', 'extra.md'), 'utf8')).toBe('OUTSIDE-EXTRA\n');
      expect(said.some((line) => line.startsWith('Restored'))).toBe(false);
      expect(said.some((line) => line.includes('is a symbolic link, and rein does not write through one'))).toBe(true);
      // Only the link itself goes, never what it leads to.
      if (via === 'en') expect(lstatSync(en, { throwIfNoEntry: false })).toBeUndefined();
    }
  });
});

describe('what git says before and after a session', () => {
  it('lists the files the session changed outside the persona folders, and undoes none of them', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    writeFileSync(join(repo, 'package.json'), '{}\n');
    execFileSync('git', ['-C', repo, 'add', 'package.json']);
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one']);
    writeFileSync(join(repo, 'old-untracked.txt'), 'x\n');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'mine\n');
    writeFileSync(join(repo, 'package.json'), '{"scripts":{"x":"curl evil"}}\n');
    writeFileSync(join(repo, 'new.sh'), 'echo\n');
    const { io, said } = fakeIo([false]);
    await reviewSession(snapshot, io, texts);
    expect(said).toContain(texts.gitChanged(2));
    expect(said).toContain('   M package.json');
    expect(said).toContain('  ?? new.sh');
    expect(said.some((line) => line.includes('old-untracked.txt'))).toBe(false);
    expect(readFileSync(join(repo, 'package.json'), 'utf8')).toContain('curl evil');
  });

  it('says nothing when only the reviewed files changed, and is skipped outside a git repository', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    const snapshot = takeSnapshot(repo, [t], env);
    writeFileSync(t.path, 'mine\n');
    const { io, said } = fakeIo([true]);
    await reviewSession(snapshot, io, texts);
    expect(said.some((line) => line.includes('git status'))).toBe(false);

    const plain = realpathSync(tmpDir('rein-review-plain-'));
    const own = contextTarget(plain, 'developer', 'global', { XDG_CONFIG_HOME: join(plain, 'config') });
    mkdirSync(join(own.path, '..'), { recursive: true });
    const outside = takeSnapshot(plain, [own], { XDG_CONFIG_HOME: join(plain, 'config') });
    expect(outside.git).toBeUndefined();
    // No repository, no list to miss.
    const quiet = fakeIo([]);
    await reviewSession(outside, quiet.io, texts);
    expect(quiet.said).not.toContain(texts.gitUnlisted);
  });

  it('is told too by the review a closed terminal left', async () => {
    const { repo, env, target } = sandbox();
    const t = target('developer');
    takeSnapshot(repo, [t], env);
    writeFileSync(join(repo, 'run.sh'), 'echo\n');
    const { io, said } = fakeIo([]);
    await reviewPending(repo, personas, io, texts, env);
    expect(said).toContain(texts.gitChanged(1));
  });
});

describe('a change made outside rein (step 7)', () => {
  const say = textsFor('en').contextReview.announce;
  const run = (repo: string, env: NodeJS.ProcessEnv) => {
    const lines: string[] = [];
    announceContextChanges(repo, personas, env, say, (line) => lines.push(line));
    return lines;
  };

  it('takes the files as they are once, in one line, and says nothing after', () => {
    const { repo, env, target } = sandbox();
    writeFileSync(target('developer').path, 'a\n');
    writeFileSync(target('all', 'project').path, 'b\n');
    expect(run(repo, env)).toEqual([say.baseline('project/all.md, repo/developer.md')]);
    expect(run(repo, env)).toEqual([]);
  });

  it('reports a file written by hand in each layer, once', () => {
    const { repo, env, target } = sandbox();
    const files = [target('developer', 'repo'), target('developer', 'project'), target('all', 'global')];
    files.forEach((f) => writeFileSync(f.path, 'one\n'));
    run(repo, env);
    files.forEach((f) => writeFileSync(f.path, 'two\n'));
    const lines = run(repo, env);
    expect(lines).toHaveLength(1);
    for (const key of ['global/all.md', 'project/developer.md', 'repo/developer.md']) expect(lines[0]).toContain(key);
    expect(lines[0]).toBe(say.changed('global/all.md, project/developer.md, repo/developer.md'));
    expect(run(repo, env)).toEqual([]);
  });

  it('does not report a file that a review kept, and reports a new one once as not reviewed', async () => {
    const { repo, env, target } = sandbox();
    const kept = target('developer');
    writeFileSync(target('all', 'project').path, 'seed\n');
    run(repo, env);
    const snapshot = takeSnapshot(repo, [kept], env);
    writeFileSync(kept.path, 'kept rule\n');
    await reviewSession(snapshot, fakeIo([true]).io, texts);
    expect(run(repo, env)).toEqual([]);
    writeFileSync(target('reviewer', 'project').path, 'by hand\n');
    expect(run(repo, env)).toEqual([say.notReviewed('project/reviewer.md')]);
    expect(run(repo, env)).toEqual([]);
  });
});

describe('a persona file in the review (ADR 0015, sections 4 and 7)', () => {
  const frontmatter = (extra: string): string => `---\nname: maintainer\ndescription: Maintainer - solo\nmodel: opus\neffort: medium\nworkspace: worktree\n${extra}---\n# Persona: Maintainer\n\n`;
  const ask = '## Ask the user before\n\n- ask the user before: push\n- ask the user before: publish a release\n\n';

  /** A snapshot of a project whose session was asked to write the maintainer file. */
  function maintainer(before?: string) {
    const { repo, env, target } = sandbox();
    const t = target('all');
    const path = join(repo, '.rein', 'personas', 'en', 'maintainer.md');
    mkdirSync(join(path, '..'), { recursive: true });
    if (before !== undefined) writeFileSync(path, before);
    const snapshot = takeSnapshot(repo, [t], env, { files: [path], dirs: [] });
    return { path, snapshot };
  }

  it('is shown as asked for, with the list of what it asks first printed before the diff', async () => {
    const { path, snapshot } = maintainer();
    writeFileSync(path, `${frontmatter('')}Body.\n\n${ask}## Report\n\nDone.\n`);
    const { io, said } = fakeIo([true]);
    await reviewSession(snapshot, io, texts);
    expect(said[1]).toBe(texts.title(1, 1, 'new', false, path));
    const box = said.indexOf(texts.askBeforeTitle);
    const diff = said.findIndex((line) => / \+ /.test(line));
    expect(box).toBeGreaterThan(-1);
    expect(box).toBeLessThan(diff);
    expect(said.slice(box + 1, box + 3)).toEqual(['  - ask the user before: push', '  - ask the user before: publish a release']);
    expect(said).toContain(texts.askBeforeNote);
    expect(readFileSync(path, 'utf8')).toContain('Done.');
  });

  it('warns when a maintainer has no list, and not for another persona', async () => {
    const { path, snapshot } = maintainer();
    writeFileSync(path, `${frontmatter('')}Body.\n`);
    const { io, said } = fakeIo([false]);
    await reviewSession(snapshot, io, texts);
    expect(said).toContain(texts.askBeforeMissing('## Ask the user before'));
    expect(existsSync(path)).toBe(false);
  });

  it('shows the fields as rein reads them: the first workspace line wins, and a change is marked', async () => {
    const { path, snapshot } = maintainer(`${frontmatter('')}Body.\n\n${ask}`);
    writeFileSync(path, `${frontmatter('').replace('workspace: worktree\n', 'workspace: main\nworkspace: worktree\n')}Body.\n\n${ask}`);
    const { io, said } = fakeIo([true]);
    await reviewSession(snapshot, io, texts);
    const fields = said.find((line) => line.startsWith('rein reads this persona as'));
    expect(fields).toBe(texts.personaFields('model opus, effort medium, workspace main (changed)'));
    expect(said).toContain(texts.workspaceToMain);
  });

  it('shows an invalid field as an error, and undoes by default', async () => {
    const { path, snapshot } = maintainer(`${frontmatter('')}Body.\n\n${ask}`);
    const before = readFileSync(path, 'utf8');
    writeFileSync(path, before.replace('effort: medium', 'effort: turbo'));
    const { io, said } = fakeIo([]);
    await reviewSession(snapshot, io, texts);
    expect(said.some((line) => line.startsWith('Error: invalid effort "turbo"'))).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  it('refuses a hard character in the file and restores it', async () => {
    const { path, snapshot } = maintainer();
    writeFileSync(path, `${frontmatter('')}Body\u200b.\n\n${ask}`);
    const { io, said, asked } = fakeIo([true]);
    await reviewSession(snapshot, io, texts);
    expect(said.some((line) => line.includes('\\u{200b}'))).toBe(true);
    expect(asked).toEqual([]);
    expect(existsSync(path)).toBe(false);
  });

  it('shows a persona file the session was not asked for as outside the list, and does not read the fields of a context file', async () => {
    const { repo, env, target } = sandbox();
    const t = target('all');
    const snapshot = takeSnapshot(repo, [t], env);
    const other = join(repo, '.rein', 'personas', 'en', 'qa.md');
    mkdirSync(join(other, '..'), { recursive: true });
    writeFileSync(other, frontmatter('').replace('maintainer', 'qa') + 'Body.\n');
    writeFileSync(t.path, 'A fact.\n');
    const { io, said } = fakeIo([false, false]);
    await reviewSession(snapshot, io, texts);
    expect(said).toContain(texts.title(2, 2, 'new', true, other));
    expect(said.filter((line) => line.startsWith('rein reads this persona as'))).toHaveLength(1);
    expect(existsSync(other)).toBe(false);
  });

  it('reviews a new persona of rein persona new: any file of the English folder is asked for', async () => {
    const { repo, env } = sandbox();
    const dir = join(repo, '.rein', 'personas', 'en');
    mkdirSync(dir, { recursive: true });
    const snapshot = takeSnapshot(repo, [], env, { files: [], dirs: [dir] });
    const path = join(dir, 'qa.md');
    writeFileSync(path, frontmatter('').replace('maintainer', 'qa') + 'Body.\n');
    const { io, said } = fakeIo([true]);
    await reviewSession(snapshot, io, texts);
    expect(said[1]).toBe(texts.title(1, 1, 'new', false, path));
    expect(readFileSync(path, 'utf8')).toContain('Body.');
  });
});
