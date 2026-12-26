import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { refuseContextWrite } from '../src/context-command.js';
import { editorCommand } from '../src/editor-command.js';
import { RefusedError, UsageError } from '../src/errors.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { parsePersonaNew, personaNameProblem } from '../src/persona-new.js';
import { linkProject, movedHint } from '../src/project.js';
import { personaCopyPath } from '../src/prompt-copy.js';
import { saidIn } from '../src/say.js';
import { writeStorage } from '../src/storage.js';
import { tmpDir } from './fakes/tmp.js';

// ADR 0009: these errors are said in the user's language, with the same English as before, and what is refused does not change.

function thrown(work: () => unknown): UsageError {
  try {
    work();
  } catch (err) {
    return err as UsageError;
  }
  throw new Error('nothing was refused');
}
const inPt = (err: unknown): string => saidIn(err, MENU_TEXTS['pt-BR']);

describe('the errors of context, personas, project and editor', () => {
  it('say the same in Portuguese, and a refusal still points at no help', () => {
    const err = thrown(() => refuseContextWrite('context new', {}, false));
    expect(err).toBeInstanceOf(RefusedError);
    expect(err.message).toBe('rein context new needs a terminal, to ask you before anything changes. Run it in one. Nothing changed.');
    expect(inPt(err)).toBe('rein context new precisa de um terminal, para perguntar antes de mudar algo. Rode em um. Nada mudou.');
    const typed = thrown(() => parsePersonaNew(['--mode', 'fast']));
    expect(typed).not.toBeInstanceOf(RefusedError);
    expect(inPt(typed)).toContain('--mode aceita um destes valores: ');
  });

  it('word the problem of a persona name in the language of who asks, in the command and in the menu', () => {
    const err = thrown(() => parsePersonaNew(['Bad_Name']));
    expect(err.message).toBe(personaNameProblem('Bad_Name'));
    expect(inPt(err)).toBe(personaNameProblem('Bad_Name', MENU_TEXTS['pt-BR']));
    expect(inPt(err)).toContain('não é um nome de persona');
  });

  it.skipIf(process.platform === 'win32')('name the link that is in the way, and write nothing through it', () => {
    const root = tmpDir('rein-errors-');
    const other = tmpDir('rein-errors-other-');
    symlinkSync(other, join(root, '.rein'));
    const err = thrown(() => writeStorage(root, 'repo'));
    expect(err.message).toBe(`${join(root, '.rein')} is a symbolic link, and rein does not write through one. Nothing changed.`);
    expect(inPt(err)).toBe(`${join(root, '.rein')} é um link simbólico, e o rein não escreve através de um. Nada mudou.`);
  });

  it('say which way a settings file is broken', () => {
    const root = tmpDir('rein-errors-');
    mkdirSync(join(root, '.rein'));
    const file = join(root, '.rein', 'config.json');
    for (const [text, en, pt] of [['{', 'not valid JSON', 'não é um JSON válido'], ['[]', 'not a JSON object', 'não é um objeto JSON']] as const) {
      writeFileSync(file, text);
      const err = thrown(() => writeStorage(root, 'repo'));
      expect(err.message).toBe(`${file}: ${en}; fix or delete it. Nothing changed.`);
      expect(inPt(err)).toBe(`${file}: ${pt}; corrija ou apague o arquivo. Nada mudou.`);
    }
  });

  it('show a control character escaped, in both languages', () => {
    const name = 'a\u001b[31m';
    const copy = thrown(() => personaCopyPath(name, 'pt-BR', {}));
    const editor = thrown(() => editorCommand('/tmp/a\u001b.md', { EDITOR: 'vi' }, 'win32'));
    for (const err of [copy, editor]) for (const text of [err.message, inPt(err)]) expect(text).not.toMatch(/\p{Cc}/u);
  });

  it('show no control character of a project key that was typed, or of the folder in its record', () => {
    const base = tmpDir('rein-errors-');
    const env = { XDG_CONFIG_HOME: base };
    const folder = join(base, 'rein', 'projects', 'shop-00000000');
    // A folder that exists, with a character that turns the text around: every system rein runs on takes it in a name.
    const owner = join(base, 'a\u202eb');
    mkdirSync(owner);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'project.json'), JSON.stringify({ path: owner }));
    const missing = thrown(() => linkProject(base, 'a\u001b[31m', env));
    const taken = thrown(() => linkProject(tmpDir('rein-errors-other-'), 'shop-00000000', env));
    expect(taken.message).toContain('shop-00000000 belongs to ');
    for (const err of [missing, taken]) for (const text of [err.message, inPt(err)]) expect(text).not.toMatch(/[\p{Cc}\u202e]/u);
  });

  it('quote a project key with a space in the command to run, in both languages', () => {
    const moved = { key: 'my shop-00000000', path: '/work/my shop' };
    for (const texts of [MENU_TEXTS.en, MENU_TEXTS['pt-BR']]) expect(movedHint(moved, texts)).toMatch(/: rein context link (['"])my shop-00000000\1$/);
  });

  it('name the project key that does not exist', () => {
    const base = tmpDir('rein-errors-');
    expect(inPt(thrown(() => linkProject(base, '../x', { XDG_CONFIG_HOME: base })))).toContain('Não há projeto "../x" em ');
  });
});
