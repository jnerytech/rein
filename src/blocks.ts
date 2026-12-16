/**
 * The shared text blocks personas and team texts pull in: `<dir>/<lang>/<name>.md`, plain markdown.
 * Kept apart from `personas.ts` so that `context.ts` can read a block without importing it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { invalidLanguage, isEnglish, languageName } from './lang.js';
import { DEFAULT_LANG } from './options.js';

/** The blocks that ship with rein. */
export function builtinBlockDir(): string {
  // Works from both src/ (tests) and dist/ (installed), which sit next to blocks/.
  return fileURLToPath(new URL('../blocks/', import.meta.url));
}

/**
 * A shared block in `lang`, else in English, else '' (a user persona with the placeholder on an
 * install that has no such block still renders).
 */
export function readBlock(name: string, lang: string, dir: string = builtinBlockDir()): string {
  for (const candidate of new Set([lang, DEFAULT_LANG])) {
    try {
      return readFileSync(join(dir, candidate, `${name}.md`), 'utf8').trim();
    } catch {
      // Not in this language; try the next.
    }
  }
  return '';
}

/**
 * The one instruction that tells the model which language to answer the user in (ADR 0016): the last text
 * of every prompt, empty when the session is in English. A tag that is not a plain, known one is refused.
 */
export function replyLanguage(lang: string, dir: string = builtinBlockDir()): string {
  const name = languageName(lang);
  if (name === undefined) throw invalidLanguage(lang);
  if (isEnglish(lang)) return '';
  return readBlock('reply-language', DEFAULT_LANG, dir).replaceAll('{{LANGUAGE}}', name);
}
