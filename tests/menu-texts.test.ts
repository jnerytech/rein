import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { byCode } from '../src/by-code.js';
import { lastChoicesPath } from '../src/interactive.js';
import { menuLanguage } from '../src/menu-language.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { tmpDir } from './fakes/tmp.js';

type Text = string | ((...args: (string | number)[]) => string);

/** A function's text with sample values: numbers, and lists of names for the texts that take them. */
function sample(text: (...args: (string | number)[]) => string): string {
  try {
    return text(2, 3, 4, 5);
  } catch {
    return text(...([2, 3, 4, 5].map((n) => [`n${n}`]) as unknown as number[]));
  }
}

/** Every text of a language by its dotted key, a function's filled with sample values. */
function flatten(node: object, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(node) as [string, Text | object][]) {
    const path = `${prefix}${key}`;
    if (typeof value === 'object') for (const [k, v] of flatten(value, `${path}.`)) out.set(k, v);
    else out.set(path, typeof value === 'function' ? sample(value) : value);
  }
  return out;
}

/** The same in both languages: loanwords, technical names and symbols. */
const SAME = new Set([
  'keys.enter',
  'personaSource.built-in',
  'start.persona',
  'session.persona',
  'session.effort',
  'summary.columns.persona',
  'team.entry.lead',
  'storage.stop',
  'storage.configRead',
  'memory.facts.line',
]);

describe('the subjects in src/texts', () => {
  // `menu-texts.ts` spreads them: of two texts with one key the last would win, and nothing would say so.
  it.each([['en', 'En'], ['pt-BR', 'Pt']] as const)('hold every %s text once', async (lang, suffix) => {
    const subjects = readdirSync(join(import.meta.dirname, '..', 'src', 'texts')).map((file) => file.replace(/\.ts$/, ''));
    const keys: string[] = [];
    for (const subject of subjects) {
      const module = (await import(`../src/texts/${subject}.ts`)) as Record<string, object>;
      keys.push(...Object.keys(module[`${subject}${suffix}`]!));
    }
    expect(keys.toSorted(byCode)).toEqual(Object.keys(MENU_TEXTS[lang]).toSorted(byCode));
  });
});

describe('menu texts', () => {
  const en = flatten(MENU_TEXTS.en);
  const pt = flatten(MENU_TEXTS['pt-BR']);

  it('have the same keys in every language', () => {
    expect([...pt.keys()].sort()).toEqual([...en.keys()].sort());
  });

  it('are translated in pt-BR, not copied', () => {
    expect([...en].filter(([key, text]) => pt.get(key) === text).map(([key]) => key).sort()).toEqual([...SAME].sort());
  });
});

describe('menuLanguage', () => {
  /** An environment whose last.json holds an old `lang`, as one written before the language stopped being remembered. */
  function env(lang?: string, reinLang?: string): NodeJS.ProcessEnv {
    const e = { XDG_CONFIG_HOME: tmpDir('rein-config-'), ...(reinLang ? { REIN_LANG: reinLang } : {}) };
    if (lang) {
      mkdirSync(dirname(lastChoicesPath(e)), { recursive: true });
      writeFileSync(lastChoicesPath(e), JSON.stringify({ lang }));
    }
    return e;
  }
  const spoken = (flag: string | undefined, e: NodeJS.ProcessEnv) => {
    const { texts, ...rest } = menuLanguage(flag, e);
    return { ...rest, menu: texts === MENU_TEXTS['pt-BR'] ? 'pt-BR' : 'en' };
  };

  it('takes the flag, else REIN_LANG, else English: an old last.json language counts for nothing', () => {
    expect(spoken('en', env('pt-BR', 'pt-BR'))).toEqual({ given: 'en', lang: 'en', menu: 'en' });
    expect(spoken(undefined, env('en', 'pt-BR'))).toEqual({ given: 'pt-BR', lang: 'pt-BR', menu: 'pt-BR' });
    expect(spoken(undefined, env('pt-BR'))).toEqual({ given: undefined, lang: 'en', menu: 'en' });
    expect(spoken(undefined, env())).toEqual({ given: undefined, lang: 'en', menu: 'en' });
  });

  it('speaks pt-BR to any Portuguese tag, as personas do', () => {
    for (const tag of ['pt', 'pt_BR', 'pt-PT']) expect(spoken(tag, env())).toEqual({ given: tag, lang: tag, menu: 'pt-BR' });
  });

  it('says so when a language that was asked for has no menu, and keeps it for personas', () => {
    expect(spoken('es', env('pt-BR'))).toEqual({ given: 'es', lang: 'es', menu: 'en', notice: 'no "es" version of the menu; using "en".' });
    expect(spoken(undefined, env(undefined, 'fr'))).toMatchObject({ menu: 'en', notice: 'no "fr" version of the menu; using "en".' });
    expect(spoken(undefined, env('es'))).toEqual({ given: undefined, lang: 'en', menu: 'en' });
  });
});

describe('the descriptions of the built-in personas', () => {
  const table = (lang: 'en' | 'pt-BR'): Record<string, string> => MENU_TEXTS[lang].personaDescriptions;
  const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
  const names = [...catalog.keys()].sort();

  it('have one text per built-in persona, in each language', () => {
    for (const lang of ['en', 'pt-BR'] as const) expect(Object.keys(table(lang)).sort()).toEqual(names);
  });

  it('say in English what the persona file says, so the two cannot drift apart', () => {
    for (const name of names) expect(table('en')[name]).toBe(catalog.get(name)!.variants.get('en')!.description);
  });

  it('are in the language of the interface', () => {
    for (const name of names) {
      expect(table('pt-BR')[name], name).not.toBe(table('en')[name]);
    }
  });
});
