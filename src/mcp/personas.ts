/**
 * The personas another program gets (ADR 0020, section 4): rein's own and the user's, never a repository's or a project's
 * private ones, and not the lead, which makes no sense without a team. Read at each call, so an edit needs no restart, and
 * rendered for use alone: no placeholder is left, and no path of this machine comes from rein.
 */
import { isAbsolute } from 'node:path';
import { readBlock, replyLanguage } from '../blocks.js';
import { DEFAULT_LANG } from '../options.js';
import { builtinPersonaDir, loadPersonas, renderPersona, resolveVariant, userPersonaDir, type Persona, type PersonaCatalog } from '../personas.js';
import { clean, shownName } from './text.js';

/** A description of a user's own file is cut here: one of them must not fill the answer about all. */
const MAX_DESCRIPTION = 500;
/** A language is the name of a folder, so whoever wrote the folder chose it. */
const LANGUAGE_FOLDER = /^[A-Za-z0-9_-]{1,35}$/;
/** What a menu says of a user's persona: no description comes from a file (ADR 0020, section 1). */
const OWN_PERSONA = 'Your own persona, kept in rein';

export interface PersonaSummary {
  name: string;
  description: string;
  source: 'rein' | 'yours';
  languages: string[];
}

export interface PersonaText {
  name: string;
  source: 'rein' | 'yours';
  /** The language the text is written in; the one asked for is its last line. */
  language: string;
  /** The persona, and what rein ends every prompt with, apart: a text too long for an answer loses the persona's end alone. */
  text: string;
  ending: string;
}

/** A fixed code on standard error: what rein refused holds paths and what a file says. */
export const report = (code: 'refused' | 'unreadable' | 'no_prompt'): void => void process.stderr.write(`rein mcp: personas: ${code}\n`);

function catalogOf(env: NodeJS.ProcessEnv): PersonaCatalog {
  const folder = userPersonaDir(env);
  let catalog: PersonaCatalog;
  try {
    // A relative XDG_CONFIG_HOME would be read from the current folder, which the other program chose.
    catalog = loadPersonas(builtinPersonaDir(), isAbsolute(folder) ? folder : '');
  } catch {
    // A user's folder that cannot be read leaves rein's own personas. '' is a layer that is not there.
    report('unreadable');
    catalog = loadPersonas(builtinPersonaDir(), '');
  }
  if (catalog.refused?.length) report('refused');
  catalog.delete('lead');
  return catalog;
}

/** The English variant, else the first: the one that describes the persona. */
const described = (persona: Persona) => resolveVariant(persona, DEFAULT_LANG).variant;
const sourceOf = (persona: Persona): PersonaSummary['source'] => (described(persona).source === 'built-in' ? 'rein' : 'yours');
const oneLine = (text: string): string => clean(text).replace(/\n/g, ' ').slice(0, MAX_DESCRIPTION);

export function listPersonas(env: NodeJS.ProcessEnv): PersonaSummary[] {
  return [...catalogOf(env).values()].map((persona) => ({
    name: persona.name,
    description: oneLine(described(persona).description),
    source: sourceOf(persona),
    languages: [...persona.variants.keys()].filter((lang) => LANGUAGE_FOLDER.test(lang)).sort(),
  }));
}

/** What each persona is in a client's menu: its name, and a description that ships with rein. */
export function personaPrompts(env: NodeJS.ProcessEnv): { name: string; description: string }[] {
  return [...catalogOf(env).values()].map((persona) => ({ name: persona.name, description: sourceOf(persona) === 'rein' ? described(persona).description : OWN_PERSONA }));
}

/** The persona's text in `language`, cleaned; or which of the two was refused. */
export function personaText(name: unknown, language: unknown, env: NodeJS.ProcessEnv): PersonaText | 'no_persona' | 'bad_language' {
  const catalog = catalogOf(env);
  const persona = typeof name === 'string' ? catalog.get(name) : undefined;
  if (!persona) return 'no_persona';
  if (language !== undefined && typeof language !== 'string') return 'bad_language';
  let reply = '';
  try {
    if (language !== undefined) reply = replyLanguage(language);
  } catch {
    return 'bad_language';
  }
  const { variant } = resolveVariant(persona, language ?? DEFAULT_LANG);
  // These three name a block of Claude Code's or a file of the installation, which `renderPersona` always fills in.
  const body = variant.body
    .replaceAll('{{CLAUDE_CODE}}', '')
    .replaceAll('{{EARS_GUIDE}}', "rein's guide to writing specs")
    .replaceAll('{{MAINTAINER_GUIDE}}', "rein's outline of a maintainer");
  const rendered = renderPersona(body, {
    userDir: 'your rein personas folder',
    privateDir: 'your private folder for the project',
    projectDir: '.rein/personas',
    catalog,
    adrDir: 'docs/adr',
    specTemplate: "rein's short spec template",
  });
  // What was left out leaves a gap.
  const text = clean(rendered).replace(/\n{3,}/g, '\n\n').trim();
  // As in rein's own sessions: the writing block, then the language to answer in (ADR 0016).
  const ending = [readBlock('writing', DEFAULT_LANG), reply].filter(Boolean).join('\n\n');
  return { name: persona.name, source: sourceOf(persona), language: shownName(variant.lang, LANGUAGE_FOLDER), text, ending };
}
