/**
 * The menus' question of what language Claude answers in, for a single session and for a team, and how a summary says
 * the answer (ADR 0016). It is not the menu's own language, which `--lang` and REIN_LANG alone set.
 */
import { text } from './clack.js';
import { languageName, normalizeLang } from './lang.js';
import { LANG_LABELS } from './menu-language.js';
import type { MenuTexts } from './menu-texts.js';
import { askStep, BACK, choose } from './prompts.js';

/** No tag: the language the person writes in. */
const AS_WRITTEN = '';
const OTHER = '\u0000other';

/** A chosen tag as the menu names it; `undefined` is the language the person writes in. */
export function answerLanguage(t: MenuTexts, reply: string | undefined): string {
  if (reply === undefined) return t.answers.asWritten;
  return LANG_LABELS[reply] ?? `${languageName(reply) ?? reply} (${reply})`;
}

/** Asks for the language of the answers, starting on `current`; undefined means the one the person writes in. */
export async function askAnswerLanguage(t: MenuTexts, current: string | undefined): Promise<string | undefined | typeof BACK> {
  const words = t.answers;
  // The languages rein's menus speak, and the one already chosen when it is another.
  const tags = [...new Set([...Object.keys(LANG_LABELS).toReversed(), ...(current === undefined ? [] : [current])])];
  for (;;) {
    const picked = await choose<string>(
      t,
      words.question,
      [{ value: AS_WRITTEN, label: words.theOneIWrite }, ...tags.map((tag) => ({ value: tag, label: answerLanguage(t, tag) })), { value: OTHER, label: words.other }],
      current ?? AS_WRITTEN,
    );
    if (picked === BACK) return BACK;
    if (picked === AS_WRITTEN) return undefined;
    if (picked !== OTHER) return picked;
    const typed = await askStep(
      text({
        message: words.typeCode,
        placeholder: 'es',
        validate: (input) => {
          const tag = (input ?? '').trim();
          return languageName(tag) === undefined ? t.invalidLanguage(JSON.stringify(tag)) : undefined;
        },
      }),
      t,
    );
    // Back from the typed code: the list again.
    if (typed !== BACK) return normalizeLang(typed.trim());
  }
}
