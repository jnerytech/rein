import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinTemplateDir, findTemplate, templateWarning } from '../src/templates.js';
import { tmpDir } from './fakes/tmp.js';

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const builtin = (lang: string, name: string) => join(builtinTemplateDir(), lang, `${name}.md`);

describe('findTemplate', () => {
  it('takes the project\'s own file before rein\'s, whatever the team\'s language', () => {
    const root = tmpDir('rein-template-');
    write(join(root, '.rein', 'templates', 'spec.md'), 'ours');
    expect(findTemplate(root, 'spec', 'pt-BR')).toEqual({ path: join(root, '.rein', 'templates', 'spec.md') });
    expect(findTemplate(root, 'board', 'pt-BR')).toEqual({ path: builtin('pt-BR', 'board') });
  });

  it('takes the English one for a language rein has no template in', () => {
    expect(findTemplate(tmpDir('rein-template-'), 'board', 'es')).toEqual({ path: builtin('en', 'board') });
    expect(readFileSync(builtin('en', 'board'), 'utf8')).toContain('# Board: {{RUN}}');
  });

  it.each(['file', 'folder'])('refuses a project template behind a linked %s, and says why', (linked) => {
    const root = tmpDir('rein-template-');
    const elsewhere = tmpDir('rein-elsewhere-');
    write(join(elsewhere, 'board.md'), 'secret');
    const own = join(root, '.rein', 'templates', 'board.md');
    mkdirSync(join(root, '.rein'));
    if (linked === 'folder') symlinkSync(elsewhere, join(root, '.rein', 'templates'));
    else {
      mkdirSync(join(root, '.rein', 'templates'));
      symlinkSync(join(elsewhere, 'board.md'), own);
    }
    const found = findTemplate(root, 'board', 'en');
    expect(found.path).toBe(builtin('en', 'board'));
    expect(templateWarning(found, 'en')).toMatch(`using rein's template, not ${own}: `);
    expect(templateWarning(found, 'en')).toContain('symbolic link');
    expect(templateWarning(found, 'pt-BR')).toContain(`usando o template do rein, não ${own}: `);
  });
});
