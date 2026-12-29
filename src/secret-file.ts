/**
 * Adding a name to a project's `.env` and refusing in one message (ADR 0037). Never changes or removes a line, and says
 * no value.
 */
import { fstatSync, lstatSync, closeSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { readDotenvFile } from './dotenv-file.js';
import { gitChecks } from './env-profile.js';
import { HIDDEN, openPlain } from './fs-util.js';
import type { MenuTexts } from './menu-texts.js';
import type { Message } from './message.js';
import { drawnRefused, usage } from './say.js';
import { isReinName, readSecrets, SECRET_FILES, type Secrets } from './secret-entries.js';
import { lineNaming } from './secret-env.js';

const NEW_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const LONGEST_PURPOSE = 200;

/** A refusal that is one message in every output; its sentence, for a log and a test, is the same words. */
export function refusal(message: (texts: MenuTexts) => Message): Error {
  return drawnRefused((t) => {
    const { title, text = [], next = [] } = message(t);
    const words = [title, ...text].map((one) => (typeof one === 'string' ? one : one.piped));
    return [...words, ...next.flatMap(({ say, commands }) => [say, ...commands])].join(' ');
  }, message);
}

export interface Added {
  /** `there`: the name is in a file already, and nothing was written. */
  added: boolean;
  file: string;
  line: number;
  set: boolean;
}

/** The text of `name` in `root` before a line is added to it; `''` with none. Refuses what rein does not write to. */
function textToAppend(file: string): string {
  const read = readDotenvFile(file);
  if (!('unreadable' in read)) return read.text;
  const { unreadable } = read;
  if (unreadable === 'missing') return '';
  throw refusal((t) => t.secret.unwritable(file, t.secret.why[unreadable]));
}

function checkGit(root: string, env: NodeJS.ProcessEnv, file: string): void {
  const { refuse, warnings } = gitChecks({ root, env }, SECRET_FILES[0], file);
  if (refuse?.code === 'tracked') throw refusal((t) => t.secret.tracked(file, SECRET_FILES[0]));
  if (refuse) throw refusal((t) => t.secret.gitUnknown(file, refuse.detail ?? ''));
  if (warnings.some(({ code }) => code === 'not-ignored')) throw refusal((t) => t.secret.notIgnored(file, join(root, '.gitignore')));
}

/** Where `name` already is, if it is in either file, in whatever form a reader may take it. */
function found(secrets: Secrets, name: string): Added | undefined {
  const entry = secrets.entries.findLast((one) => one.name === name);
  if (entry) return { added: false, file: entry.file, line: entry.line, set: entry.value !== '' };
  for (const fileName of SECRET_FILES) {
    const file = join(secrets.root, fileName);
    const read = readDotenvFile(file);
    const line = 'unreadable' in read ? 0 : lineNaming(read.text, name);
    if (line) return { added: false, file, line, set: false };
  }
  return undefined;
}

/**
 * Adds `NAME=` to the project's `.env`, under `# purpose`, for the person to fill in. A name that is there is left as
 * it is. Refuses a file that is in git or that git would see, a link, and another user's file.
 */
export function addSecret(cwd: string, env: NodeJS.ProcessEnv, name: string, purpose: string | undefined): Added {
  if (isReinName(name)) throw refusal((t) => t.secret.reinName(name));
  if (!NEW_NAME.test(name)) throw usage((t) => t.secret.badName(name));
  if (purpose !== undefined && (purpose.length > LONGEST_PURPOSE || HIDDEN.test(purpose))) throw usage((t) => t.secret.badPurpose);
  const secrets = readSecrets(cwd);
  const there = found(secrets, name);
  if (there) return there;

  const file = join(secrets.root, SECRET_FILES[0]);
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw refusal((t) => t.secret.unwritable(file, t.secret.why.link));
  const before = textToAppend(file);
  checkGit(secrets.root, env, file);
  const eol = before.includes('\r\n') ? '\r\n' : '\n';
  const start = before && !before.endsWith('\n') ? eol : '';
  const comment = purpose ? `# ${purpose}${eol}` : '';
  const added = `${start}${comment}${name}=${eol}`;
  const fd = openPlain(file, 'append', 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw refusal((t) => t.secret.unwritable(file, t.secret.why['not-file']));
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw refusal((t) => t.secret.unwritable(file, t.secret.why['not-owner']));
    writeSync(fd, added);
  } finally {
    closeSync(fd);
  }
  return { added: true, file, line: `${before}${added}`.split('\n').length - 1, set: false };
}
