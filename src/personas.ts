import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LANG } from './options.js';

export type PersonaSource = 'built-in' | 'user';

export interface PersonaVariant {
  lang: string;
  source: PersonaSource;
  path: string;
  description: string;
  body: string;
}

export interface Persona {
  name: string;
  /** Keyed by language tag, e.g. `en`, `pt-BR`. */
  variants: Map<string, PersonaVariant>;
}

export type PersonaCatalog = Map<string, Persona>;

/** Persona names become CLI flags, so keep them flag-friendly. */
const PERSONA_NAME = /^[a-z0-9][a-z0-9-]*$/;

export function builtinPersonaDir(): string {
  // Works from both src/ (tests) and dist/ (installed), which sit next to personas/.
  return fileURLToPath(new URL('../personas/', import.meta.url));
}

export function userPersonaDir(env: NodeJS.ProcessEnv = process.env): string {
  const configHome = env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(configHome, 'rein', 'personas');
}

/** Splits optional `---` frontmatter from the prompt body. Only `description:` is read. */
export function parsePersonaFile(text: string): { description: string; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return { description: '', body: text.trim() };
  const [, header = '', body = ''] = match;
  const line = header.split(/\r?\n/).find((l) => /^description\s*:/.test(l));
  const description = line ? line.replace(/^description\s*:\s*/, '').replace(/^["']|["']$/g, '') : '';
  return { description: description.trim(), body: body.trim() };
}

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((entry) => statSync(join(dir, entry)).isDirectory());
}

function addVariants(catalog: PersonaCatalog, rootDir: string, source: PersonaSource): void {
  for (const lang of listDirs(rootDir)) {
    const langDir = join(rootDir, lang);
    for (const file of readdirSync(langDir)) {
      if (!file.endsWith('.md')) continue;
      const name = file.slice(0, -3);
      if (!PERSONA_NAME.test(name)) continue;
      const path = join(langDir, file);
      const { description, body } = parsePersonaFile(readFileSync(path, 'utf8'));
      if (!body) continue;
      const persona = catalog.get(name) ?? { name, variants: new Map() };
      // User files are loaded last, so they replace a built-in variant of the same language.
      persona.variants.set(lang, { lang, source, path, description, body });
      catalog.set(name, persona);
    }
  }
}

/** Loads built-in personas, then user personas on top. Layout: `<root>/<lang>/<name>.md`. */
export function loadPersonas(
  builtinDir: string = builtinPersonaDir(),
  userDir: string = userPersonaDir(),
): PersonaCatalog {
  const catalog: PersonaCatalog = new Map();
  addVariants(catalog, builtinDir, 'built-in');
  addVariants(catalog, userDir, 'user');
  return new Map([...catalog.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export interface ResolvedPersona {
  variant: PersonaVariant;
  /** True when the requested language was missing and another one was used. */
  fellBack: boolean;
}

/** Picks the requested language, then English, then whatever exists. */
export function resolveVariant(persona: Persona, lang: string): ResolvedPersona {
  const exact = persona.variants.get(lang);
  if (exact) return { variant: exact, fellBack: false };
  const fallback = persona.variants.get(DEFAULT_LANG) ?? persona.variants.values().next().value;
  if (!fallback) throw new Error(`Persona "${persona.name}" has no files.`);
  return { variant: fallback, fellBack: true };
}
