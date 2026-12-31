/** The language a run of rein starts in, and the words its menus use for it (ADR 0009). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from './fs-util.js';
import { matchLang } from './lang.js';
import { insideSession, reinConfigDir } from './locations.js';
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

/** The language of rein's own screens as rein's `config.json` keeps it for this person (ADR 0009, note of 2026-12-30). */
export interface KeptScreens {
  lang: string;
  /** The person chose it in Project settings: a later setup does not replace it. */
  chosen: boolean;
}

const configFile = (env: NodeJS.ProcessEnv): string => join(reinConfigDir(env), 'config.json');

/** `config.json` as an object, `{}` with none; undefined for one rein cannot read, which it then does not write over. */
function configOf(env: NodeJS.ProcessEnv): Record<string, unknown> | undefined {
  try {
    const data: unknown = JSON.parse(readFileSync(configFile(env), 'utf8').replace(/^\uFEFF/, ''));
    return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? {} : undefined;
  }
}

/** A language the menus have no words for is taken as none. */
export function keptScreens(env: NodeJS.ProcessEnv = process.env): KeptScreens | undefined {
  const screens = configOf(env)?.screens as { lang?: unknown; chosen?: unknown } | undefined;
  if (typeof screens?.lang !== 'string' || !Object.hasOwn(MENU_TEXTS, screens.lang)) return undefined;
  return { lang: screens.lang, chosen: screens.chosen === true };
}

/** Keeps `lang` for rein's screens; false where the file cannot be written. `chosen`: the person picked it themselves. */
export function keepScreens(env: NodeJS.ProcessEnv, lang: string, chosen = false): boolean {
  const old = configOf(env);
  if (!old) return false;
  try {
    writeJsonAtomic(configFile(env), { ...old, screens: { lang, ...(chosen ? { chosen: true } : {}) } });
    return true;
  } catch {
    return false;
  }
}

/** Where the words go: what rein prints to a person, or what it says of an error. */
type Output = 'out' | 'err';

/**
 * The kept language, where it counts: for a person in a terminal. A session, a pipe, a file and `--json` read what rein
 * said before there was one.
 */
function shownIn(env: NodeJS.ProcessEnv, output: Output): string | undefined {
  if (insideSession(env) || process.argv.includes('--json') || !(output === 'err' ? process.stderr : process.stdout).isTTY) return undefined;
  return keptScreens(env)?.lang;
}

/** Whether a team was told its language; one that was not is recorded with English. */
export const toldLang = ({ lang, langChosen }: { lang: string; langChosen?: true }): boolean => langChosen === true || lang !== DEFAULT_LANG;

/** The language of a recorded team's screens: the team's when it was told one, else that of rein's screens. */
export function recordedLang(options: { lang: string; langChosen?: true }, env: NodeJS.ProcessEnv = process.env): string {
  return (toldLang(options) ? undefined : shownIn(env, 'out')) ?? options.lang;
}

export const recordedTexts = (options: { lang: string; langChosen?: true }, env: NodeJS.ProcessEnv = process.env): MenuTexts => textsFor(recordedLang(options, env));

export function menuLanguage(flag?: string, env: NodeJS.ProcessEnv = process.env, output: Output = 'out'): MenuLanguage {
  const given = flag || env.REIN_LANG || undefined;
  const lang = given ?? DEFAULT_LANG;
  const found = matchLang(lang, Object.keys(MENU_TEXTS));
  return {
    given,
    lang,
    // The kept language is for the words alone: what sessions and teams take stays `given` and `lang`.
    texts: textsFor(given ?? shownIn(env, output) ?? DEFAULT_LANG),
    ...(given && !found ? { notice: `no "${given}" version of the menu; using "${DEFAULT_LANG}".` } : {}),
  };
}
