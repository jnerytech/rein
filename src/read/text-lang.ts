/**
 * Whether a text is in English or in Portuguese, by its commonest words (ADR 0031, section 3). It picks the voice and
 * the `lang` of a document or a paragraph, so it answers nothing when it cannot tell.
 */
import type { ReadLang } from './page.js';

/** Words that are frequent in one of the two and are no word of the other. */
const COMMON: Record<ReadLang, ReadonlySet<string>> = {
  en: new Set('the of and to is in that it for on with this are be by not or from an when which its has only one at each what'.split(' ')),
  'pt-BR': new Set('de que não em um uma para com os as dos das na nos ao por mais se é são ou quando já ela ele seu sua pelo pela está isso'.split(' ')),
};
/** Fewer common words than this is too little to go by. */
const ENOUGH = 4;

export function textLang(text: string): ReadLang | undefined {
  // Code and addresses are in no language of the two.
  const prose = text.replaceAll(/```[\s\S]*?(?:```|$)|`[^`\n]*`|https?:\/\/\S+/g, ' ').toLowerCase();
  const count = { en: 0, 'pt-BR': 0 };
  for (const [word] of prose.matchAll(/\p{L}+/gu)) {
    if (COMMON.en.has(word)) count.en++;
    if (COMMON['pt-BR'].has(word)) count['pt-BR']++;
  }
  const lang = count.en > count['pt-BR'] ? 'en' : 'pt-BR';
  const [most, least] = [Math.max(count.en, count['pt-BR']), Math.min(count.en, count['pt-BR'])];
  return most >= ENOUGH && most >= 2 * least ? lang : undefined;
}
