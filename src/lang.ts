/**
 * The language of a session as a tag the model can be told about (ADR 0016). `--lang`, `REIN_LANG` and a
 * run's `run.json` take any text, and a prompt is built from what comes out of here, so only a plain
 * language tag passes: `pt-BR`, `fr`, `pt_BR` (read as `pt-BR`). Anything else is refused.
 */
import { LocalizedError } from './args.js';
import type { MenuTexts } from './menu-texts.js';

const TAG = /^[a-z]{2,3}(-[A-Z]{2})?$/;

/** `pt_BR` as `pt-BR`; the same text when it is not a plain tag. */
export function normalizeLang(tag: string): string {
  return tag.replace('_', '-');
}

/** The English name of the language of `tag` (`pt-BR`: "Brazilian Portuguese"); undefined for a tag that is not a plain one or that the platform does not know. */
export function languageName(tag: string): string | undefined {
  const lang = normalizeLang(tag);
  if (!TAG.test(lang)) return undefined;
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(lang);
    return name && name !== lang ? name : undefined;
  } catch {
    return undefined;
  }
}

/** The tag is English (`en`, `en-GB`): a session in it needs no reply instruction. */
export function isEnglish(tag: string): boolean {
  return normalizeLang(tag).toLowerCase().split('-')[0] === 'en';
}

/** The refusal of a language tag that is not a plain, known one. */
export function invalidLanguage(tag: string): LocalizedError {
  return new LocalizedError(`"${tag}" is not a language tag rein can use (e.g. en, pt-BR).`, (texts: MenuTexts) => texts.invalidLanguage(tag));
}
