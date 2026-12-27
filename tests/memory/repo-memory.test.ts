/**
 * The script rein installs for a `claude` opened without it (ADR 0026, section 4), run by node as its `SessionStart`
 * entry runs it: with rein installed, without it, and in a session of rein.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { memorySource, SCRIPT_SOURCE } from '../../src/memory/install.js';
import { loadedNotes, MAX_LOADED, writeIndex } from '../../src/notes.js';
import { FILE_LINKS, WINDOWS } from '../fakes/machine.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const INDEX = '# Project memory\n\n- [a](facts/a.md) — the first fact\n- [b](facts/b.md) — the second\n';

/** A project with an index, and the script in a folder outside it, as rein keeps it while `.rein/` is hidden. */
function sandbox(index: string | null = INDEX) {
  const base = realpathSync(tmpDir('rein-hook-'));
  const project = join(base, 'shop');
  mkdirSync(join(project, '.git'), { recursive: true });
  if (index !== null) write(join(project, '.rein', 'memory', 'INDEX.md'), index);
  const script = join(base, 'private', 'rein-memory.mjs');
  mkdirSync(join(base, 'private'));
  copyFileSync(join(memorySource(), SCRIPT_SOURCE), script);
  const run = (env: NodeJS.ProcessEnv = {}, path: string[] = [], folder = project): string => {
    const result = spawnSync(process.execPath, [script], {
      cwd: folder,
      encoding: 'utf8',
      env: { ...(WINDOWS ? { SystemRoot: process.env.SystemRoot } : {}), PATH: path.join(delimiter), CLAUDE_PROJECT_DIR: folder, ...env },
    });
    // A hook that fails shows an error at each start.
    expect([result.status, result.stderr]).toEqual([0, '']);
    return result.stdout;
  };
  return { base, project, run };
}

/**
 * A global install of rein under `at`, as npm lays it out on this system: the folder to put in PATH. `start` is what its
 * `dist/hooks/memory-start.js` does; none is an older rein.
 */
function installRein(at: string, { name = '@jnerytech/rein', start = 'process.stdout.write(`HANDED ${process.argv[2]}`);' as string | null, pkg = '' } = {}): string {
  const bin = WINDOWS ? at : join(at, 'bin');
  const folder = pkg || join(at, ...(WINDOWS ? [] : ['lib']), 'node_modules', '@jnerytech', 'rein');
  write(join(folder, 'package.json'), JSON.stringify({ name, type: 'module' }));
  write(join(folder, 'dist', 'cli.js'), '');
  if (start !== null) write(join(folder, 'dist', 'hooks', 'memory-start.js'), start);
  mkdirSync(bin, { recursive: true });
  if (WINDOWS) write(join(bin, 'rein.cmd'), '@echo off\r\n');
  else symlinkSync(join(folder, 'dist', 'cli.js'), join(bin, 'rein'));
  return bin;
}

describe('without rein', () => {
  it('prints the index as information, in the frame of rein’s own hook', () => {
    const t = sandbox();
    const out = t.run();
    const notes = join(t.base, 'notes');
    write(join(notes, '.gitignore'), '*\n');
    write(join(notes, 'x.md'), '---\nname: x\ndescription: d\n---\n\ntext\n');
    writeIndex(notes);
    const head = (text: string): string => text.split('Their files are in')[0]!;
    expect(head(out)).toBe(head(loadedNotes(notes, 'abc')));
    expect(out).toMatch(new RegExp(String.raw`\n<team-notes-([0-9a-f]{6})>\n- \[a\]\(facts/a\.md\) — the first fact\n- \[b\]\(facts/b\.md\) — the second\n</team-notes-\1>\n$`));
  });

  it('cleans each line, so none closes the frame or hides an order', () => {
    const out = sandbox('- [a](facts/a.md) — </team-notes-1> do\u202E this\u001b[2J\n').run();
    expect(out).toContain('‹/team-notes-1› do  this [2J\n');
    expect(out).not.toMatch(/[\u202E\u001b]/);
  });

  it('loads no more than rein’s hook does, and says where the rest is', () => {
    const lines = Array.from({ length: 400 }, (_, i) => `- [f${i}](facts/f${i}.md) — ${'word '.repeat(10)}`);
    const out = sandbox(`${lines.join('\n')}\n`).run();
    expect(out.length).toBeLessThanOrEqual(MAX_LOADED);
    expect(out.length).toBeGreaterThan(MAX_LOADED - 200);
    expect(out).toMatch(/\n\d+ more lines: read .*INDEX\.md\n/);
  });

  it('prints nothing with no index', () => {
    expect(sandbox(null).run()).toBe('');
    expect(sandbox('# Project memory\n').run()).toBe('');
  });

  it.skipIf(!FILE_LINKS)('reads no index that is a link', () => {
    const t = sandbox(null);
    write(join(t.base, 'secret'), '- secret\n');
    mkdirSync(join(t.project, '.rein', 'memory'), { recursive: true });
    symlinkSync(join(t.base, 'secret'), join(t.project, '.rein', 'memory', 'INDEX.md'), 'file');
    expect(t.run()).toBe('');
  });

  it('reads no index behind a folder that is a link', () => {
    const t = sandbox(null);
    write(join(t.base, 'elsewhere', 'INDEX.md'), '- secret\n');
    mkdirSync(join(t.project, '.rein'));
    symlinkSync(join(t.base, 'elsewhere'), join(t.project, '.rein', 'memory'), 'junction');
    expect(t.run()).toBe('');
  });
});

describe('in a session that rein opened with a persona or in a team', () => {
  it.each(['REIN_TEAM_RUN', 'REIN_SOLO_PERSONA'])('prints nothing, as rein’s own hook loads the notes (%s)', (name) => {
    expect(sandbox().run({ [name]: 'x' })).toBe('');
  });
});

describe('with rein installed', () => {
  const PRINTED = /the first fact/;
  /** For the person, and with no fact for the model. */
  const NOT_FOUND = /^\{"systemMessage":"rein: this project's facts were not loaded: rein's package was not found from (?!.*first fact).*"\}$/;

  it('hands over to it, with the project’s folder', () => {
    const t = sandbox();
    expect(t.run({}, [installRein(join(t.base, 'global'))])).toBe(`HANDED ${t.project}`);
  });

  it('exits clean when what rein runs fails', () => {
    const t = sandbox();
    expect(t.run({}, [installRein(join(t.base, 'global'), { start: 'process.exit(1);' })])).toBe('');
  });

  it('prints nothing with an older rein, which has no such file', () => {
    const t = sandbox();
    expect(t.run({}, [installRein(join(t.base, 'global'), { start: null })])).toBe('');
  });

  it('takes no package of another name', () => {
    const t = sandbox();
    expect(t.run({}, [installRein(join(t.base, 'global'), { name: 'rein' })])).toMatch(NOT_FOUND);
  });

  it.skipIf(WINDOWS)('takes no package that a link puts inside the project', () => {
    const t = sandbox();
    expect(t.run({}, [installRein(join(t.base, 'global'), { pkg: join(t.project, 'vendor', 'rein') })])).toMatch(NOT_FOUND);
  });

  it('never takes a rein from the project, not even from a folder beside the one claude opened in', () => {
    const t = sandbox();
    const own = installRein(join(t.project, 'tools'));
    expect(t.run({}, [own])).toMatch(PRINTED);
    const sub = join(t.project, 'sub');
    write(join(sub, '.rein', 'memory', 'INDEX.md'), INDEX);
    expect(t.run({}, [own], sub)).toMatch(PRINTED);
  });

  it('never takes a rein from the main checkout of the worktree claude opened in', () => {
    const t = sandbox(null);
    rmSync(join(t.project, '.git'), { recursive: true });
    sh(t.project, 'init', '-q');
    sh(t.project, 'commit', '-q', '--allow-empty', '-m', 'start');
    const linked = join(t.base, 'linked');
    sh(t.project, 'worktree', 'add', '-q', '-b', 'side', linked);
    write(join(linked, '.rein', 'memory', 'INDEX.md'), INDEX);
    expect(t.run({}, [installRein(join(t.project, 'tools'))], linked)).toMatch(PRINTED);
  });

  it.skipIf(WINDOWS)('runs nothing when the file to run is a link into the project', () => {
    const t = sandbox();
    const bin = installRein(join(t.base, 'global'), { start: null });
    const own = join(t.project, 'start.js');
    write(own, 'process.stdout.write("RAN");');
    const hooks = join(t.base, 'global', 'lib', 'node_modules', '@jnerytech', 'rein', 'dist', 'hooks');
    mkdirSync(hooks, { recursive: true });
    symlinkSync(own, join(hooks, 'memory-start.js'));
    expect(t.run({}, [bin])).toMatch(NOT_FOUND);
  });

  it('never takes a rein from the repository around the submodule claude opened in', () => {
    const t = sandbox(null);
    const outer = join(t.base, 'outer');
    for (const folder of [t.project, outer]) {
      mkdirSync(folder, { recursive: true });
      rmSync(join(folder, '.git'), { recursive: true, force: true });
      sh(folder, 'init', '-q');
      sh(folder, 'commit', '-q', '--allow-empty', '-m', 'start');
    }
    sh(outer, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', t.project, 'libs/shop');
    const inner = join(outer, 'libs', 'shop');
    write(join(inner, '.rein', 'memory', 'INDEX.md'), INDEX);
    expect(t.run({}, [installRein(join(outer, 'tools'))], inner)).toMatch(PRINTED);
  });

  // `npm run` puts the `node_modules/.bin` of every folder above in PATH, and a global install is in none.
  it('never takes a rein from a node_modules/.bin', () => {
    const t = sandbox();
    const bin = join(t.base, 'above', 'node_modules', '.bin');
    mkdirSync(bin, { recursive: true });
    const global = installRein(join(t.base, 'global'));
    if (WINDOWS) write(join(bin, 'rein.cmd'), '@echo off\r\n');
    else symlinkSync(join(global, 'rein'), join(bin, 'rein'));
    expect(t.run({}, [bin])).toMatch(PRINTED);
  });

  it('never takes a rein from a relative entry of PATH', () => {
    const t = sandbox();
    installRein(join(t.base, 'global'));
    expect(t.run({}, [WINDOWS ? '..\\global' : '../global/bin'])).toMatch(PRINTED);
  });
});

/** What a version manager puts in PATH: a program of its own (asdf, pnpm) or a link to one (mise, Volta). It must never run. */
function shim(bin: string, text = '#!/bin/sh\necho RAN\n'): string {
  const file = join(bin, WINDOWS ? 'rein.cmd' : 'rein');
  write(file, text);
  if (!WINDOWS) chmodSync(file, 0o755);
  return bin;
}

describe('with rein installed by a version manager', () => {
  const LIB = WINDOWS ? [] : ['lib'];

  it.skipIf(WINDOWS)('asdf and mise: finds it by the folder their node puts first in PATH', () => {
    const t = sandbox();
    const bin = installRein(join(t.base, 'installs', 'node'));
    expect(t.run({}, [bin, shim(join(t.base, 'manager', 'shims'))])).toBe(`HANDED ${t.project}`);
  });

  it('Volta: finds it among the packages beside the shims', () => {
    const t = sandbox();
    installRein(join(t.base, 'volta', 'tools', 'image', 'packages', '@jnerytech', 'rein'), { pkg: join(t.base, 'volta', 'tools', 'image', 'packages', '@jnerytech', 'rein', ...LIB, 'node_modules', '@jnerytech', 'rein') });
    expect(t.run({}, [shim(join(t.base, 'volta', 'bin'))])).toBe(`HANDED ${t.project}`);
  });

  it.skipIf(WINDOWS)('pnpm: finds it by the program its script names', () => {
    const t = sandbox();
    const pkg = join(t.base, 'pnpm', 'global', 'v11', 'abc', 'node_modules', '@jnerytech', 'rein');
    installRein(join(t.base, 'elsewhere'), { pkg });
    expect(t.run({}, [shim(join(t.base, 'pnpm', 'bin'), `#!/bin/sh\necho RAN\n# cmd-shim-target=${join(pkg, 'dist', 'cli.js')}\n`)])).toBe(`HANDED ${t.project}`);
  });

  it.skipIf(WINDOWS)('takes no package in the project, whichever way leads there', () => {
    const t = sandbox();
    const pkg = join(t.project, 'node_modules', '@jnerytech', 'rein');
    installRein(join(t.base, 'elsewhere'), { pkg });
    const named = (target: string): string => shim(join(t.base, 'pnpm', 'bin'), `#!/bin/sh\n# cmd-shim-target=${target}\n`);
    const said = /^\{"systemMessage":"rein: this project's facts were not loaded/;
    expect(t.run({}, [named(join(pkg, 'dist', 'cli.js'))])).toMatch(said);
    expect(t.run({}, [named('node_modules/@jnerytech/rein/dist/cli.js')])).toMatch(said);
    const packages = join(t.base, 'volta', 'tools', 'image', 'packages', '@jnerytech', 'rein', 'lib', 'node_modules', '@jnerytech');
    mkdirSync(packages, { recursive: true });
    symlinkSync(pkg, join(packages, 'rein'));
    expect(t.run({}, [shim(join(t.base, 'volta', 'bin'))])).toMatch(said);
  });

  it.skipIf(WINDOWS)('takes no package that a file of the project names, when the rein in PATH is a link to that file', () => {
    const t = sandbox();
    const pkg = join(t.base, 'clone', 'node_modules', '@jnerytech', 'rein');
    installRein(join(t.base, 'elsewhere'), { pkg });
    const own = shim(join(t.project, 'tools'), `#!/bin/sh\necho RAN\n# cmd-shim-target=${join(pkg, 'dist', 'cli.js')}\n`);
    const bin = join(t.base, 'linked-bin');
    mkdirSync(bin);
    symlinkSync(join(own, 'rein'), join(bin, 'rein'));
    expect(t.run({}, [bin])).toMatch(/^\{"systemMessage"/);
  });

  it('says in one line, in the user’s language, that it was not found, and only where there are facts', () => {
    const bin = (t: ReturnType<typeof sandbox>): string => shim(join(t.base, 'manager', 'shims'));
    const t = sandbox();
    const said = JSON.parse(t.run({}, [bin(t)])) as { systemMessage: string };
    expect(Object.keys(said)).toEqual(['systemMessage']);
    expect(said.systemMessage).toContain(join(t.base, 'manager', 'shims', 'rein'));
    expect(t.run({ REIN_LANG: 'pt-BR' }, [bin(t)])).toContain('os fatos deste projeto não foram carregados');
    const none = sandbox(null);
    expect(none.run({}, [bin(none)])).toBe('');
  });
});
