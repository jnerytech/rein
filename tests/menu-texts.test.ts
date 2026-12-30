import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { byCode } from '../src/by-code.js';
import { lastChoicesPath } from '../src/interactive.js';
import { menuLanguage } from '../src/menu-language.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import type { Message } from '../src/message.js';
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

/** What the texts that take one object are filled with, by dotted key. */
const OBJECT_SAMPLES = new Map<string, object>([
  ['memory.preference.keptSince', { day: 'n1', names: ['n2', 'n3'] }],
  ['memory.judge.keptSince', { day: 'n1', count: 2, undo: ['n3'] }],
  ['profileCmd.summary', { name: 'n1', url: 'n2', models: ['n3'], family: 'n4', search: 'n5', mode: 'n6', file: 'n7', fileMode: 'n8', api: 'n9', thinking: 'n10' }],
]);

/** What a message in parts says: its sentences. The mark and the commands are the same in every language. */
const spoken = ({ title, text = [], next = [] }: Message): string => [title, ...text, ...next.map((one) => one.say)].join('\n');

/** Every text of a language by its dotted key, a function's filled with sample values. */
function flatten(node: object, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(node) as [string, Text | object][]) {
    const path = `${prefix}${key}`;
    if (typeof value === 'object') for (const [k, v] of flatten(value, `${path}.`)) out.set(k, v);
    else if (typeof value !== 'function') out.set(path, value);
    else {
      const fields = OBJECT_SAMPLES.get(path);
      const said: unknown = fields ? (value as unknown as (given: object) => unknown)(fields) : sample(value);
      out.set(path, typeof said === 'object' && said !== null && 'title' in said ? spoken(said as Message) : String(said));
    }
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
  // The line names git's own things, as written in both languages.
  'teamStatus.worktrees',
  'storage.stop',
  'storage.configRead',
  // Names of git's own and of the options, in the rows of `rein project store`.
  'storage.rows.git', 'storage.rows.specs', 'storage.rows.board',
  // Names and a path.
  'storage.teamsRow',
  'setup.fields.effort', 'restart.keys.enter', 'setup.keys.enter',
  'memory.facts.keys.enter', 'memory.judge.keys.enter', 'contextReview.question.changed.keys.enter', 'contextReview.question.new.keys.enter', 'contextReview.question.removed.keys.enter', 'memory.judge.why.what', 'memory.preference.keys.enter',
  // For a provider, its variable and address as they are.
  'connection.accountOf',
      'read.translation.where.host',
  'repoOnly.personas',
  // hook, plugin and skill are said so in Portuguese too.
  'bring.screen.kinds.hook', 'bring.screen.kinds.plugin', 'bring.screen.kinds.skill', 'bring.screen.count.hook', 'bring.screen.count.plugin', 'bring.screen.count.skill',
]);

describe('the subjects in src/texts', () => {
  // `menu-texts.ts` spreads them: of two texts with one key the last would win, and nothing would say so.
  it.each([['en', 'En'], ['pt-BR', 'Pt']] as const)('hold every %s text once', async (lang, suffix) => {
    const subjects = readdirSync(join(import.meta.dirname, '..', 'src', 'texts')).map((file) => file.replace(/\.ts$/, ''));
    const keys: string[] = [];
    for (const subject of subjects) {
      const module = (await import(`../src/texts/${subject}.ts`)) as Record<string, object>;
      // The export is the file's name in camel case.
      const name = subject.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
      keys.push(...Object.keys(module[`${name}${suffix}`]!));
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

  it('start no error with the name that is put before it', () => {
    // `rein: ` is written before what is caught (src/cli.ts). `promptCopy.refused` is a line of its own, not an error.
    const isError = (key: string): boolean => key !== 'promptCopy.refused' && /(^|\.)(problems|\w*Errors?)\.|(^|\.)refused\w*$/.test(key);
    for (const texts of [en, pt]) expect([...texts].filter(([key, text]) => isError(key) && /^rein:/.test(text)).map(([key]) => key)).toEqual([]);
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
