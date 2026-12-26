/**
 * The team board and short spec templates (ADR 0011, section 5): the project's own in
 * `.rein/templates/`, else the ones that ship with rein, in the team's language or in English.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeProblem, repoFileProblem, type FileProblem } from './rein-path.js';
import { textsFor } from './menu-texts.js';
import { DEFAULT_LANG } from './options.js';
import { REIN_DIR } from './storage.js';

export type TemplateName = 'board' | 'spec';

/** The templates that ship with rein. */
export function builtinTemplateDir(): string {
  // Works from both src/ (tests) and dist/ (installed), which sit next to templates/.
  return fileURLToPath(new URL('../templates/', import.meta.url));
}

/** The template `name` that ships with rein, in `lang`, else in English. */
export function builtinTemplate(name: TemplateName, lang: string, dir: string = builtinTemplateDir()): string {
  const translated = join(dir, lang, `${name}.md`);
  return existsSync(translated) ? translated : join(dir, DEFAULT_LANG, `${name}.md`);
}

export interface Template {
  /** The file to read: absolute. */
  path: string;
  /** Why the project's own file, `file`, is not read. */
  refused?: { file: string; problem: FileProblem };
}

/**
 * The template `name` of the project whose main checkout is `root`, for a team in `lang`. A project's
 * file comes from the repository, so one behind a link or outside `.rein/` is refused.
 */
export function findTemplate(root: string, name: TemplateName, lang: string, dir: string = builtinTemplateDir()): Template {
  const layer = join(root, REIN_DIR, 'templates');
  const file = `${name}.md`;
  const own = join(layer, file);
  const problem = repoFileProblem(layer, file);
  if (!problem && existsSync(own)) return { path: own };
  const path = builtinTemplate(name, lang, dir);
  return problem ? { path, refused: { file: own, problem } } : { path };
}

/** The board a run starts with: the template, with the run's id and the day it started, in local time. */
export function renderBoard(root: string, lang: string, run: string, startedAt: string): Template & { text: string } {
  const template = findTemplate(root, 'board', lang);
  const text = readFileSync(template.path, 'utf8')
    .replaceAll('{{RUN}}', () => run)
    // `sv` writes a date as YYYY-MM-DD.
    .replaceAll('{{DATE}}', () => new Date(startedAt).toLocaleDateString('sv'));
  return { ...template, text };
}

/** The line that says a project's template is not used, in the team's language; none when it is. */
export function templateWarning({ refused }: Template, lang: string): string | undefined {
  if (!refused) return undefined;
  const { problems } = textsFor(lang);
  return problems.templateRefused(refused.file, describeProblem(refused.problem, problems.repoFile));
}
