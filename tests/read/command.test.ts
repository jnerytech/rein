import { lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseArgs } from '../../src/args.js';
import { writeCopy } from '../../src/copies/store.js';
import { textsFor } from '../../src/menu-texts.js';
import { projectPaths } from '../../src/project.js';
import { copyFirstLine } from '../../src/prompt-copy.js';
import { runRead, type ReadPorts } from '../../src/read/command.js';
import { projectRuns } from '../../src/team/active-runs.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const windows = process.platform === 'win32';

let base: string;
let root: string;
let said: string[];

beforeEach(() => {
  base = tmpDir('rein-read-');
  root = join(base, 'shop');
  mkdirSync(root, { recursive: true });
  sh(root, 'init', '--quiet');
  vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
  said = [];
  const spy = vi.spyOn(console, 'log').mockImplementation((text) => void said.push(`${text}\n`));
  return () => {
    spy.mockRestore();
    vi.unstubAllEnvs();
  };
});

// Not the connection the tests may run over.
const local = (): NodeJS.ProcessEnv => ({ ...process.env, SSH_CONNECTION: '', SSH_TTY: '' });
const run = (more: Partial<ReadPorts> = {}) => runRead({ cwd: root, env: local(), platform: 'linux', lang: 'en', texts: textsFor('en'), runs: [], ...more });
const output = () => said.join('');
const folder = () => join(base, 'state', 'rein', 'read');
const written = () => join(folder(), `${projectPaths(root, process.env, () => {}).key}.html`);

describe('rein read', () => {
  it('writes one page of the documents in its own folder, says where, and changes nothing of the project', async () => {
    write(join(root, '.rein', 'specs', 'a.md'), '# The spec\n\nIt says.\n');
    await run();
    const page = readFileSync(written(), 'utf8');
    expect(page.startsWith('<!doctype html>')).toBe(true);
    expect(page).toContain('<title>shop: documents</title>');
    expect(page).toContain('>The spec</h1>');
    expect(output()).toContain(`rein wrote a page with 1 document:\n  ${written()}\n`);
    expect(output()).toContain('Do not share it');
    expect(output()).not.toContain('scp ');
    expect(readdirSync(root, { recursive: true }).sort()).toEqual(['.git', ...readdirSync(join(root, '.git'), { recursive: true }).map((path) => join('.git', String(path))), '.rein', join('.rein', 'specs'), join('.rein', 'specs', 'a.md')].sort());
    if (!windows) {
      expect(lstatSync(written()).mode & 0o777).toBe(0o600);
      expect(lstatSync(folder()).mode & 0o777).toBe(0o700);
    }
    // Made again over its own page, and nothing is left beside it.
    await run();
    expect(readdirSync(folder())).toHaveLength(1);
  });

  it('writes nothing where there is nothing to read, and names what was left out', async () => {
    write(join(root, '.rein', 'specs', 'a.md'), `ghp_${'a'.repeat(30)}`);
    await run();
    expect(output()).toContain('Nothing to read');
    expect(output()).toContain('.rein/specs/a.md: looks like it holds a key');
    expect(output()).not.toContain('ghp_');
    expect(lstatSync(folder(), { throwIfNoEntry: false })).toBeUndefined();
  });

  it('writes through no link where its folder is', async () => {
    write(join(root, '.rein', 'specs', 'a.md'), '# a\n');
    mkdirSync(join(base, 'elsewhere'));
    mkdirSync(join(base, 'state', 'rein'), { recursive: true });
    symlinkSync(join(base, 'elsewhere'), folder(), 'junction');
    await expect(run()).rejects.toThrow(/does not write the page/);
    expect(readdirSync(join(base, 'elsewhere'))).toEqual([]);
  });

  it.runIf(!windows)('writes through no link where its file is', async () => {
    write(join(root, '.rein', 'specs', 'a.md'), '# a\n');
    mkdirSync(folder(), { recursive: true });
    writeFileSync(join(base, 'victim'), 'kept');
    symlinkSync(join(base, 'victim'), written());
    await expect(run()).rejects.toThrow(/does not write the page/);
    expect(readFileSync(join(base, 'victim'), 'utf8')).toBe('kept');
  });

  it('gives the line that fetches the page over SSH', async () => {
    write(join(root, '.rein', 'specs', 'a.md'), '# a\n');
    await run({ env: { ...local(), SSH_CONNECTION: '192.0.2.1 5000 192.0.2.7 22' } });
    expect(output()).toMatch(/\n {2}scp \S*@192\.0\.2\.7:\S+\.html'? \.\n/);
  });

  it('shows the copies there are, sends nothing, and says what has none', async () => {
    const english = 'The order is sent when the payment is done, and it is not sent before that.\n';
    for (const name of ['done', 'old', 'none', 'odd name']) write(join(root, '.rein', 'specs', `${name}.md`), english);
    write(join(root, '.rein', 'specs', 'ours.md'), 'O pedido é enviado quando o pagamento termina, e não é enviado antes de uma confirmação.\n');
    write(join(root, '.rein', 'board', 'board.md'), english);
    write(join(root, '.rein', 'personas', 'en', 'all.md'), english);
    const { key } = projectPaths(root, process.env, () => {});
    const store = { folder: join(base, 'config', 'rein', 'projects', key, 'copies', 'pt-BR'), env: process.env };
    const copy = (name: string, text: string) => writeCopy(store, { group: 'specs', name, label: name, text }, { text: `Cópia de ${name}.\n`, english: [] }, '2026-12-29');
    copy('done.md', english);
    copy('old.md', 'It was another text.\n');
    // Written by a session of the persona-creator, in its own folder.
    write(join(store.folder, 'context', 'all.md'), `${copyFirstLine('repo/all.md', english, '2026-12-29')}\nCópia do contexto.\n`);
    await run({ lang: 'pt-BR', texts: textsFor('pt-BR') });
    const page = readFileSync(written(), 'utf8');
    const of = (path: string) => [...page.matchAll(/<article[^]*?<\/article>/g)].map(([article]) => article).filter((article) => article.includes(`>${path}</p>`));
    expect(of('.rein/specs/done.md')).toEqual([expect.stringContaining('Cópia de done.md.'), expect.stringContaining('The order is sent')]);
    expect(of('.rein/personas/en/all.md')).toEqual([expect.stringContaining('Cópia do contexto.'), expect.stringContaining('The order is sent')]);
    expect(of('.rein/specs/old.md')).toEqual([expect.stringContaining('mudou depois da tradução')]);
    for (const path of ['.rein/specs/none.md', '.rein/specs/odd name.md']) expect(of(path)).toEqual([expect.stringContaining('ainda não traduzido')]);
    for (const path of ['.rein/specs/ours.md', '.rein/board/board.md']) expect(of(path)[0]).not.toContain('class="copy"');
    expect(page).not.toContain('rein copy of');
    // In English there is nothing of it.
    await run();
    expect(readFileSync(written(), 'utf8')).not.toMatch(/Cópia|class="copy"/);
  });

  it('speaks Portuguese where asked', async () => {
    write(join(root, '.rein', 'specs', 'a.md'), '# a\n');
    await run({ lang: 'pt-BR', texts: textsFor('pt-BR') });
    expect(output()).toContain('O rein gravou uma página com 1 documento:');
    expect(readFileSync(written(), 'utf8')).toContain('<html lang="pt-BR">');
  });
});

describe('the words of rein read', () => {
  const parsed = (...argv: string[]) => parseArgs(argv, new Set(['architect']), {});

  it('takes the language flags, and whether to translate', () => {
    expect(parsed('read', '--no-translate')).toEqual({ action: 'read', translate: false });
    expect(parsed('read', '--translate', '--pt')).toEqual({ action: 'read', lang: 'pt-BR', translate: true });
    expect(parsed('read')).toEqual({ action: 'read' });
    expect(parsed('read', '--pt')).toEqual({ action: 'read', lang: 'pt-BR' });
    expect(parsed('--lang', 'pt-BR', 'read')).toEqual({ action: 'read', lang: 'pt-BR' });
    expect(parsed('read', '--help')).toEqual({ action: 'help', topic: 'read' });
    expect(parsed('help', 'read')).toEqual({ action: 'help', topic: 'read' });
  });

  it('refuses an option it does not know, and sends a request that opens with the word to claude', async () => {
    for (const words of [['read', '--out'], ['read', '--out', 'x.html'], ['read', '-o', 'x.html']]) expect(() => parsed(...words)).toThrow(/Unknown option/);
    for (const request of [['read', 'the', 'spec'], ['read', 'the spec', '--verbose']]) expect(parsed(...request).action).toBe('launch');
  });
});

describe('the teams whose boards are read', () => {
  it('are those of this project, started from any of its checkouts', async () => {
    sh(root, '-c', 'user.name=a', '-c', 'user.email=a@b', 'commit', '--allow-empty', '-qm', 'one');
    sh(root, 'worktree', 'add', '-q', join(base, 'away'));
    mkdirSync(join(base, 'other'));
    sh(join(base, 'other'), 'init', '--quiet');
    const runs = [['shop-team-01', root], ['shop-team-02', join(base, 'away')], ['other-01', join(base, 'other')]].map(([id, cwd]) => ({ run: id, cwd }));
    const ports = { ...realPorts(), env: { ...process.env }, runs: { list: () => runs } } as unknown as TeamPorts;
    expect(projectRuns(root, ports)).toEqual(['shop-team-01', 'shop-team-02']);
  });
});
