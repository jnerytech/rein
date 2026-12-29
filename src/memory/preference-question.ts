/** The question of one preference, on a screen of its own (ADR 0026, section 2). */
import type { MenuTexts } from '../menu-texts.js';
import type { PreferenceAnswer, PreferenceAsked } from './preferences.js';
import { askOnScreen, quoted } from '../question-screen.js';

/** The person's own words the rule was written from: a yes loads the rule, so it is read beside them. */
function theirs({ judge, preference }: MenuTexts['memory'], words: string | undefined) {
  return words === undefined ? ['', judge.wordsGone] : ['', judge.youSaid, { lines: quoted(words, preference.empties), above: preference.above }];
}

/** Asks about one preference. Enter alone decides nothing: the choice starts on "later". */
export function askPreferenceTerminal(texts: MenuTexts['memory'], { preference, replaced, index, total, heard }: PreferenceAsked): Promise<PreferenceAnswer> {
  const t = texts.preference;
  return askOnScreen<'yes' | 'no' | 'later'>({
    about: 'preference',
    parts: [
      t.title(index, total),
      '',
      { lines: quoted(preference.rule, t.empties), above: t.above },
      ...(replaced === undefined ? [] : [t.replaces, { lines: quoted(replaced, t.empties), above: t.above }]),
      '',
      t.from(preference.name, preference.author),
      { lines: quoted(preference.source, t.empties), above: t.above },
      ...(heard === undefined ? [] : theirs(texts, heard.words)),
    ],
    options: [
      { value: 'yes', label: t.keep, hint: t.keepHint },
      { value: 'no', label: t.discard, hint: t.discardHint },
      { value: 'later', label: t.later, hint: t.laterHint },
    ],
    initialValue: 'later',
    keys: t.keys,
  });
}
