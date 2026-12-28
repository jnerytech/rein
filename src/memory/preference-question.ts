/** The question of one preference, on a screen of its own, answered with the arrows (ADR 0026, section 2). */
import { PassThrough } from 'node:stream';
import { select, SELECT_INSTRUCTIONS } from '../clack.js';
import { stopReading } from '../context-review.js';
import type { MenuTexts } from '../menu-texts.js';
import { wordKeyHints } from '../prompts.js';
import type { PreferenceAnswer, PreferenceAsked } from './preferences.js';

/** How long what is typed is thrown away before a question shows: a second Enter must not answer the next one. */
const SETTLE_MS = 100;

/**
 * Asks about one preference. The terminal stays in raw mode all along and clack reads a copy of its keys, so clack never
 * changes the mode while a read runs (see `stopReading`). Enter alone decides nothing: the choice starts on "later".
 */
export async function askPreferenceTerminal(texts: MenuTexts['memory'], { preference, replaced, index, total }: PreferenceAsked): Promise<PreferenceAnswer> {
  const t = texts.preference;
  const input = process.stdin;
  const keys = new PassThrough();
  let live = false;
  let cancelled = false;
  const forward = (chunk: Buffer | string): void => {
    if (!live) return;
    const typed = String(chunk);
    cancelled ||= typed.includes('\u0003');
    // Ctrl+D closes clack's reader, and the question would wait for ever: it leaves as Esc does.
    keys.write(typed.includes('\u0004') ? '\u001b' : typed);
  };
  const ended = (): void => {
    keys.write('\u001b');
  };
  const hints = [...SELECT_INSTRUCTIONS];
  wordKeyHints({ keys: t.keys }, true);
  if (typeof input.setRawMode === 'function') input.setRawMode(true);
  input.on('data', forward).once('end', ended);
  input.resume();
  try {
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    live = true;
    const answer = await select<'yes' | 'no' | 'later'>({
      message: [t.title(index, total), '', `“${preference.rule}”`, ...(replaced === undefined ? [] : [`${t.replaces} “${replaced}”`])].join('\n'),
      detail: t.from(preference.name, preference.author, preference.source),
      options: [
        { value: 'yes', label: t.keep, hint: t.keepHint },
        { value: 'no', label: t.discard, hint: t.discardHint },
        { value: 'later', label: t.later, hint: t.laterHint },
      ],
      initialValue: 'later',
      input: keys,
      // Where the rest of what rein says of the memory goes.
      output: process.stderr,
    });
    // The one thing that is not a choice is clack's mark of a question that was left.
    if (typeof answer === 'string') return answer;
    return cancelled ? 'cancel' : 'leave';
  } finally {
    input.off('data', forward).off('end', ended);
    SELECT_INSTRUCTIONS.splice(0, SELECT_INSTRUCTIONS.length, ...hints);
    await stopReading();
  }
}
