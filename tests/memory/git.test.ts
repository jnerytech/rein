/**
 * What git sees of a project's memory (ADR 0026, section 1): nothing while `.rein/` is hidden, and only the reviewed
 * facts, their index and the two files that say so once the project lets git see `.rein/`.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messagesText } from '../../src/message.js';
import { notesProblem } from '../../src/notes.js';
import { setGitignore } from '../../src/project-storage.js';
import { keepsOut, prepareSelfIgnored, writeReinIgnore } from '../../src/storage.js';
import { memoryProject } from '../fakes/memory.js';
import { sh, write } from '../fakes/repo.js';

const SEEN = ['.gitattributes', '.gitignore', 'INDEX.md', 'archive/old.md', 'facts/build.md'];
const LOCAL = ['inbox/new.md', 'inbox/done/gone.md', 'MEMORY.md', 'solo_dev.md', 'facts/build.md.tmp', 'facts/sub/x.md', 'preferences.md'];

function project(shown: boolean) {
  const p = memoryProject();
  if (shown) rmSync(join(p.root, '.rein', '.gitignore'));
  rmSync(p.folder, { recursive: true, force: true });
  prepareSelfIgnored(p.root, 'memory');
  for (const file of [...SEEN.filter((name) => !name.startsWith('.git')), ...LOCAL]) write(join(p.folder, file), 'x\n');
  const seen = (): string[] =>
    sh(p.root, 'status', '--porcelain', '--untracked-files=all')
      .split('\n')
      .filter((line) => line.includes('.rein/memory/'))
      .map((line) => line.slice(3).replace('.rein/memory/', ''))
      .sort();
  return { ...p, seen };
}

describe('what git sees of the memory', () => {
  it('is nothing while .rein/ is hidden', () => {
    expect(project(false).seen()).toEqual([]);
  });

  it('is the reviewed facts, their index and the two files of git, once .rein/ is shown', () => {
    const p = project(true);
    expect(p.seen()).toEqual(SEEN);
    expect(readFileSync(join(p.folder, '.gitattributes'), 'utf8')).toBe('INDEX.md merge=union\n');
  });

  it('stays so after the .gitignore was deleted, as rein writes it again', () => {
    const p = project(true);
    rmSync(join(p.folder, '.gitignore'));
    prepareSelfIgnored(p.root, 'memory');
    expect(p.seen()).toEqual(SEEN);
  });

  it('takes the place of the file rein wrote before, and of no other', () => {
    const p = memoryProject();
    const file = join(p.folder, '.gitignore');
    writeFileSync(file, "# Written by rein\n# git does not see the team's notes.\n*\n");
    prepareSelfIgnored(p.root, 'memory');
    expect(readFileSync(file, 'utf8')).toContain('!facts/*.md');
    writeFileSync(file, '# mine\n*\n');
    prepareSelfIgnored(p.root, 'memory');
    expect(readFileSync(file, 'utf8')).toBe('# mine\n*\n');
  });

  it('accepts rein’s file by its exact text, whatever the line ends, and no other that lets something in', () => {
    const p = memoryProject();
    const file = join(p.folder, '.gitignore');
    rmSync(file);
    prepareSelfIgnored(p.root, 'memory');
    const own = readFileSync(file, 'utf8');
    expect(own).toContain('!facts/*.md');
    expect(keepsOut(p.folder)).toBe(true);
    writeFileSync(file, own.replaceAll('\n', '\r\n'));
    expect(keepsOut(p.folder)).toBe(true);
    writeFileSync(file, `${own}!inbox/\n`);
    expect(keepsOut(p.folder)).toBe(false);
    writeFileSync(file, '*\n!facts/\n');
    expect(keepsOut(p.folder)).toBe(false);
    // In any other folder that text lets something in.
    const specs = join(p.root, '.rein', 'specs');
    mkdirSync(specs);
    writeFileSync(join(specs, '.gitignore'), own);
    expect(keepsOut(specs)).toBe(false);
  });

  it('lets rein read the folder with the facts committed, and not with anything else committed in it', () => {
    const p = project(true);
    sh(p.root, 'add', '.rein');
    sh(p.root, 'commit', '-q', '-m', 'facts');
    expect(notesProblem(p.folder)).toBeUndefined();
    write(join(p.folder, 'MEMORY.md'), 'x\n');
    sh(p.root, 'add', '-f', '.rein/memory/MEMORY.md');
    expect(notesProblem(p.folder)).toBe('tracked');
  });
});

describe('when .rein/ is shown to git', () => {
  it('names the facts that hold something personal, and no line of them', () => {
    const p = memoryProject();
    rmSync(join(p.root, '.rein', '.gitignore'));
    writeReinIgnore(p.root);
    write(join(p.folder, 'facts', 'fine.md'), 'npm test\n');
    write(join(p.folder, 'facts', 'mail.md'), 'one\nask someone@example.org\n');
    write(join(p.folder, 'archive', 'old.md'), 'ask other@example.org\n');
    const said = messagesText(setGitignore(p.root, false, { env: p.env }));
    expect(said).toContain('.rein/memory/facts/mail.md:2');
    expect(said).toContain('.rein/memory/archive/old.md:1');
    expect(said).not.toContain('fine.md');
    expect(said).not.toContain('example.org');
  });

  it('is not shown while an archived fact holds a key', () => {
    const p = memoryProject();
    rmSync(join(p.root, '.rein', '.gitignore'));
    writeReinIgnore(p.root);
    const key = 'sk-' + 'a'.repeat(40);
    write(join(p.folder, 'archive', 'old.md'), `${key}\n`);
    expect(() => setGitignore(p.root, false, { env: p.env })).toThrow(normalize('.rein/memory/archive/old.md:1'));
    expect(sh(p.root, 'status', '--porcelain', '--untracked-files=all')).not.toContain('.rein/memory');
  });
});
