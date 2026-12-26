/**
 * The one function that cleans text crossing to or from another program (ADR 0020, sections 3 and 8). A member writes much
 * of what rein reads, and the other program may act on it. Pure, so the rein hub can use a copy.
 */

const ESC = '\u001b';
const BEL = '\u0007';

/** Whether the character of `text` at `at` is one of `from` to `to`; false past the end. */
const isWithin = (text: string, at: number, from: string, to: string): boolean => at < text.length && text[at]! >= from && text[at]! <= to;

/**
 * Where the terminal code that starts with the `ESC` at `at` ends, or `at` when none does: `ESC [`, parameters, then one
 * final character, or `ESC ]` up to `BEL` or `ESC \`.
 */
function terminalCodeEnd(text: string, at: number): number {
  let end = at + 2;
  if (text[at + 1] === '[') {
    while (isWithin(text, end, '0', '?')) end++;
    while (isWithin(text, end, ' ', '/')) end++;
    return isWithin(text, end, '@', '~') ? end + 1 : at;
  }
  if (text[at + 1] !== ']') return at;
  while (end < text.length && text[end] !== BEL && text[end] !== ESC) end++;
  if (text[end] === BEL) return end + 1;
  return text[end] === ESC && text[end + 1] === '\\' ? end + 2 : at;
}

/** `text` without its terminal codes, each taken whole, or their tail would stay as text. */
function withoutTerminalCodes(text: string): string {
  let out = '';
  let kept = 0;
  for (let at = text.indexOf(ESC); at !== -1; ) {
    const end = terminalCodeEnd(text, at);
    if (end > at) {
      out += text.slice(kept, at);
      kept = end;
    }
    at = text.indexOf(ESC, Math.max(end, at + 1));
  }
  return out + text.slice(kept);
}

/**
 * What does not show: controls, format, private and unassigned characters, lone surrogates, line and paragraph separators,
 * and everything Unicode marks as ignorable when shown (tag characters and variation selectors can write a hidden order).
 */
const UNSEEN = /(?!\n)[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

/** `text` with only what a person sees; line breaks stay, tabs become spaces. */
export function clean(text: string): string {
  return withoutTerminalCodes(text.replaceAll(/\r\n?/g, '\n').replaceAll('\t', ' ')).replaceAll(UNSEEN, '');
}
