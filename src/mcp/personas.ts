/**
 * The personas another program gets (ADR 0020, section 4): rein's own and the user's, never a repository's or a project's
 * private ones. Not the lead, which makes no sense without a team, nor persona-creator, which writes where rein reads and
 * the other program cannot. Read at each call, so an edit needs no restart, and rendered for use alone: no placeholder is
 * left, and nothing that could be taken for a path of this machine comes from rein.
 */
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { readBlock, replyInstruction } from '../blocks.js';
import { DEFAULT_LANG } from '../options.js';
import { builtinPersonaDir, guidePath, loadPersonas, renderPersona, resolveVariant, userPersonaDir, type Persona, type PersonaCatalog } from '../personas.js';
import { clean, shownName } from './text.js';

/** A description of a user's own file is cut here: one of them must not fill the answer about all. */
const MAX_DESCRIPTION = 500;
/** A language is the name of a folder, so whoever wrote the folder chose it. */
const LANGUAGE_FOLDER = /^[A-Za-z0-9_-]{1,35}$/;
/** What a menu says of a user's persona: no description comes from a file (ADR 0020, section 1). */
const OWN_PERSONA = 'Your own persona, kept in rein';
const NOT_SERVED = ['lead', 'persona-creator'];
const NOT_HERE = '(not available here)';
/**
 * What the placeholder of a folder or a file says here: words that cannot be taken for a path, in place of the backticks
 * too. The guide to writing specs is added to the text. `{{CLAUDE_CODE}}` is about another program.
 */
const IN_WORDS: Readonly<Record<string, string>> = {
  CLAUDE_CODE: '',
  EARS_GUIDE: 'the end of this text',
  RESEARCH_DIR: `the folder where rein keeps a project's research reports ${NOT_HERE}`,
  MAINTAINER_GUIDE: `rein's installation ${NOT_HERE}`,
  SPEC_TEMPLATE: `rein's installation ${NOT_HERE}`,
  USER_PERSONA_DIR: `the folder where rein keeps your personas ${NOT_HERE}`,
  PRIVATE_PERSONA_DIR: `the folder where rein keeps your private personas of a project ${NOT_HERE}`,
  PROJECT_PERSONA_DIR: `the folder where a project keeps its personas for rein ${NOT_HERE}`,
};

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
  /** The persona, and what comes after it, apart: a text too long for an answer loses the persona's end alone. */
  text: string;
  ending: string;
}

/** A fixed code on standard error: what rein refused holds paths and what a file says. */
export const report = (code: 'refused' | 'unreadable' | 'no_prompt'): void => {
  process.stderr.write(`rein mcp: personas: ${code}\n`);
};

function catalogOf(env: NodeJS.ProcessEnv): PersonaCatalog {
  const folder = userPersonaDir(env);
  // A folder under a relative HOME would be read from the current folder, which the other program chose.
  const catalog = loadPersonas(builtinPersonaDir(), isAbsolute(folder) ? folder : '');
  if (catalog.unreadable) report('unreadable');
  if ((catalog.refused?.length ?? 0) > (catalog.unreadable ?? 0)) report('refused');
  for (const name of NOT_SERVED) catalog.delete(name);
  return catalog;
}

/** The English variant, else the first: the one that describes the persona. */
const described = (persona: Persona) => resolveVariant(persona, DEFAULT_LANG).variant;
const sourceOf = (persona: Persona): PersonaSummary['source'] => (described(persona).source === 'built-in' ? 'rein' : 'yours');
// Cleaned again after the cut, which may leave half of a character.
const oneLine = (text: string): string => clean(clean(text).replaceAll('\n', ' ').slice(0, MAX_DESCRIPTION));

/** The personas, and how many files or folders of the user's rein could not read. */
export function listPersonas(env: NodeJS.ProcessEnv): { personas: PersonaSummary[]; unreadable?: number } {
  const catalog = catalogOf(env);
  const personas = [...catalog.values()].map((persona) => ({
    name: persona.name,
    description: oneLine(described(persona).description),
    source: sourceOf(persona),
    languages: [...persona.variants.keys()].filter((lang) => LANGUAGE_FOLDER.test(lang)).sort((a, b) => a.localeCompare(b)),
  }));
  return { personas, ...(catalog.unreadable ? { unreadable: catalog.unreadable } : {}) };
}

/** What each persona is in a client's menu: its name, and a description that ships with rein. */
export function personaPrompts(env: NodeJS.ProcessEnv): { name: string; description: string }[] {
  return [...catalogOf(env).values()].map((persona) => ({ name: persona.name, description: sourceOf(persona) === 'rein' ? described(persona).description : OWN_PERSONA }));
}

/** The persona's text in `language`, else in REIN_LANG, cleaned; or which of the two was refused. */
export function personaText(name: unknown, language: unknown, env: NodeJS.ProcessEnv): PersonaText | 'no_persona' | 'bad_language' {
  const catalog = catalogOf(env);
  const persona = typeof name === 'string' ? catalog.get(name) : undefined;
  if (!persona) return 'no_persona';
  if (language !== undefined && typeof language !== 'string') return 'bad_language';
  // An empty value is none given; without one, REIN_LANG, as rein's other commands.
  const asked = language || env.REIN_LANG || undefined;
  let reply = '';
  try {
    // Nothing asked, nothing added: that client is not rein's.
    if (asked !== undefined) reply = replyInstruction(asked, true);
  } catch {
    return 'bad_language';
  }
  const { variant } = resolveVariant(persona, asked ?? DEFAULT_LANG);
  let body = variant.body;
  for (const [placeholder, words] of Object.entries(IN_WORDS)) body = body.replaceAll(`\`{{${placeholder}}}\``, () => words).replaceAll(`{{${placeholder}}}`, () => words);
  const rendered = renderPersona(body, {
    // Replaced above.
    userDir: '',
    projectDir: '',
    // Of rein's personas alone: no description or folder name of the user's enters the text of another persona.
    catalog: new Map([...catalog].filter(([, one]) => sourceOf(one) === 'rein')),
    adrDir: 'docs/adr',
  });
  // What was left out leaves a gap.
  const text = clean(rendered).replaceAll(/\n{3,}/g, '\n\n').trim();
  const guide = variant.body.includes('{{EARS_GUIDE}}') ? clean(readFileSync(guidePath('ears-specs'), 'utf8')).trim() : '';
  // The guide the persona reads, then as in rein's own sessions: the writing block, and the language to answer in (ADR 0016).
  const ending = [guide, readBlock('writing', DEFAULT_LANG), reply].filter(Boolean).join('\n\n');
  return { name: persona.name, source: sourceOf(persona), language: shownName(variant.lang, LANGUAGE_FOLDER), text, ending };
}
