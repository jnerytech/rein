/**
 * Text as HTML, for the page of `rein read` (ADR 0031, section 3): safe in an element and in a quoted attribute, with
 * each control, invisible and direction character written as an escape, so that what is seen is what is there.
 */
const ENTITY: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** As in `shared/clean-text.ts`, but a tab stays. */
const UNSEEN = /(?![\n\t])[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
/** The two that make an emoji, where they do: the colour selector after one, and the joiner between two. */
const IN_EMOJI = /(?<=(?<!\uFE0F)\p{Emoji})\uFE0F|(?<=\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)\u200D(?=\p{Extended_Pictographic})/gu;

/** `text` with its unseen characters as escapes. In `code` those of an emoji are written too: there each one counts. */
export function visible(text: string, { code = false } = {}): string {
  const plain = text.replaceAll('\r\n', '\n');
  const kept = new Set(code ? [] : [...plain.matchAll(IN_EMOJI)].map(({ index }) => index));
  return plain.replaceAll(UNSEEN, (char, at: number) => (kept.has(at) ? char : String.raw`\u{${char.codePointAt(0)!.toString(16)}}`));
}

export function escapeHtml(text: string, opts: { code?: boolean } = {}): string {
  return visible(text, opts).replaceAll(/[&<>"']/g, (char) => ENTITY[char]!);
}
