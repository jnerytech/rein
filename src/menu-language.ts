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

/** The language `--lang`, `--pt` or `REIN_LANG` names, before the `--` after which the words are claude's. */
function namedToRein(env: NodeJS.ProcessEnv, args: readonly string[]): string | undefined {
  if (args.includes('--pt')) return 'pt-BR';
  const at = args.findIndex((arg) => arg === '--lang' || arg.startsWith('--lang='));
  if (at === -1) return env.REIN_LANG === '' ? undefined : env.REIN_LANG;
  return args[at] === '--lang' ? args[at + 1] : args[at]!.slice('--lang='.length);
}

/**
 * The language of what rein prints where no session or team has one of its own: the one rein is told, else the kept one.
 * For a person in a terminal alone: a session, a pipe, a file, `--json` and `-p` read what rein said before there was one.
 */
function shownIn(env: NodeJS.ProcessEnv, output: Output): string | undefined {
  const end = process.argv.indexOf('--');
  const args = end === -1 ? process.argv : process.argv.slice(0, end);
  if (insideSession(env) || args.some((arg) => arg === '--json' || arg === '-p' || arg === '--print') || !(output === 'err' ? process.stderr : process.stdout).isTTY) return undefined;
  const named = namedToRein(env, args);
  if (named === undefined) return keptScreens(env)?.lang;
  return matchLang(named, Object.keys(MENU_TEXTS));
}

/** Whether a team was told its language; one that was not is recorded with English. */
export const toldLang = ({ lang, langChosen }: { lang: string; langChosen?: true }): boolean => langChosen === true || lang !== DEFAULT_LANG;

/**
 * The language of what rein prints about a session or a team, whose own language stays what it is for claude: that one
 * when it was chosen, else that of rein's screens.
 */
export function recordedLang(options: { lang: string; langChosen?: true }, env: NodeJS.ProcessEnv = process.env, output: Output = 'out'): string {
  return (toldLang(options) ? undefined : shownIn(env, output)) ?? options.lang;
}

export const recordedTexts = (options: { lang: string; langChosen?: true }, env: NodeJS.ProcessEnv = process.env, output: Output = 'out'): MenuTexts => textsFor(recordedLang(options, env, output));

/** `recordedLang` of a team not started yet: its definition's language, else `fallback`, the one the command was given. */
export const definedLang = (def: { lang?: string }, fallback: string = DEFAULT_LANG): string =>
  recordedLang(def.lang === undefined ? { lang: fallback } : { lang: def.lang, langChosen: true });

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
