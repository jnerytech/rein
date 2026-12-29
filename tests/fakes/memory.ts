/** A project with a memory folder, rein's folders outside it, and the notes a test puts there. */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { type Message, messageLines } from '../../src/message.js';
import { noteText, type Note } from '../../src/notes.js';
import { lookupProject } from '../../src/project.js';
import { sh, write } from './repo.js';
import { tmpDir } from './tmp.js';

export const WHO = { home: '/home/ana', user: 'ana', host: 'thinkpad', email: 'ana@shop.dev' };

/** What the messages say where the output is not a terminal. */
export const wordsOf = (...messages: Message[]): string => messages.flatMap((message) => messageLines(message, { width: undefined, colour: false, unicode: true })).join('\n');

export function memoryProject() {
  const base = realpathSync(tmpDir('rein-memory-'));
  const root = join(base, 'shop');
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  write(join(root, 'README.md'), 'shop\n');
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, 'add', '.');
  sh(root, 'commit', '-q', '-m', 'start');
  const folder = join(root, '.rein', 'memory');
  // As rein leaves a project by default: `.rein/` hidden from git.
  write(join(root, '.rein', '.gitignore'), '*\n');
  write(join(folder, '.gitignore'), '*\n');
  const note = (name: string, more: Partial<Note> = {}): Note => ({ name, description: `about ${name}`, modified: '2026-12-20T12:00:00.000Z', ...more });
  return {
    base,
    root,
    env,
    folder,
    key: lookupProject(root, env).key,
    note,
    /** Writes `<dir>/<name>.md` by hand, as nothing of rein's did. */
    put: (dir: string, name: string, body = 'text', more: Partial<Note> = {}) => write(join(folder, dir, `${name}.md`), noteText(note(name, more), body)),
    has: (path: string) => existsSync(join(folder, path)),
    text: (path: string) => readFileSync(join(folder, path), 'utf8'),
  };
}
