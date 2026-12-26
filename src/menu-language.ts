/** The language a run of rein starts in, and the words its menus use for it (ADR 0009). */
import { matchLang } from './lang.js';
import { MENU_TEXTS, textsFor, type MenuTexts } from './menu-texts.js';
import { DEFAULT_LANG } from './options.js';

export const LANG_LABELS: Record<string, string> = {
  en: 'English',
  'pt-BR': 'Português (Brasil)',
};

export interface MenuLanguage {
  /** `--lang`/`--pt`, else REIN_LANG: personas and teams take it without being asked. */
  given?: string;
  /** The language personas and teams start with: `given`, else English. A language chosen in a menu is for that run only. */
  lang: string;
  /** The menu's own words: `lang`'s, else English. */
  texts: MenuTexts;
  /** Set when the menu has no words for `given`. */
  notice?: string;
}

export function menuLanguage(flag?: string, env: NodeJS.ProcessEnv = process.env): MenuLanguage {
  const given = flag || env.REIN_LANG || undefined;
  const lang = given ?? DEFAULT_LANG;
  const found = matchLang(lang, Object.keys(MENU_TEXTS));
  return {
    given,
    lang,
    texts: textsFor(lang),
    ...(given && !found ? { notice: `no "${given}" version of the menu; using "${DEFAULT_LANG}".` } : {}),
  };
}
