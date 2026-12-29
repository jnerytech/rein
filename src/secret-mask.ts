/**
 * Takes passwords out of what a command prints (ADR 0037): each value as it is and as tools commonly write it, found by
 * bytes across the pieces of a stream. It hides what is printed by accident, not what is printed to get past it: a value
 * reversed or cut in pieces gets through. Pure.
 */

export interface Hidden {
  name: string;
  value: string;
}

/** A piece of a base64 text shorter than this is in too much ordinary output to be taken for a value. */
const LEAST_PIECE = 4;

/** `value` as base64 has it inside a longer text: the characters that its own bytes alone decide, at each of the three places it may start. */
function base64Pieces(bytes: Buffer, encoding: 'base64' | 'base64url'): string[] {
  return [0, 1, 2].map((place) => {
    const all = Buffer.concat([Buffer.alloc(place), bytes]).toString(encoding);
    return all.slice(Math.ceil((place * 8) / 6), Math.floor(((place + bytes.length) * 8) / 6));
  });
}

/** The ways `value` may be printed. */
export function formsOf(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8');
  const hex = bytes.toString('hex');
  const url = encodeURIComponent(value.toWellFormed());
  const json = JSON.stringify(value).slice(1, -1);
  const coded = [
    hex,
    hex.toUpperCase(),
    url,
    url.replaceAll(/%[0-9A-F]{2}/g, (code) => code.toLowerCase()),
    new URLSearchParams([['', value]]).toString().slice(1),
    json,
    json.replaceAll('/', String.raw`\/`),
    ...(['base64', 'base64url'] as const).flatMap((encoding) => [bytes.toString(encoding), ...base64Pieces(bytes, encoding)]),
  ];
  return [...new Set([value, ...coded.filter((form) => form.length >= LEAST_PIECE)])];
}

interface Span {
  start: number;
  end: number;
  /** Whose mark to write; undefined for what was marked with the piece before. */
  name?: string;
}

/** Where each form is in `text`, spans that overlap made one, so that nothing of either value is left. */
function spansOf(text: string, forms: ReadonlyMap<string, string>, marked: number): Span[] {
  const found: Span[] = marked ? [{ start: 0, end: marked }] : [];
  for (const [form, name] of forms) {
    for (let at = text.indexOf(form); at >= 0; at = text.indexOf(form, at + 1)) found.push({ start: at, end: at + form.length, name });
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const spans: Span[] = [];
  for (const span of found) {
    const last = spans.at(-1);
    if (last && span.start < last.end) last.end = Math.max(last.end, span.end);
    else spans.push({ ...span });
  }
  return spans;
}

/** Where the ending of `text` that may be the start of a form begins: its length when there is none. */
function pending(text: string, forms: ReadonlyMap<string, string>): number {
  let from = text.length;
  for (const form of forms.keys()) {
    for (let at = text.indexOf(form[0]!, Math.max(0, text.length - form.length + 1)); at >= 0 && at < from; at = text.indexOf(form[0]!, at + 1)) {
      if (form.startsWith(text.slice(at))) {
        from = at;
        break;
      }
    }
  }
  return from;
}

export interface Masker {
  /** What of the output can be written now. Only an ending that may be the start of a value is held back. */
  push(piece: Buffer): Buffer;
  /** What was held, when the output is over. */
  end(): Buffer;
}

/** A masker for one stream. An empty value hides nothing: it is between every two letters. */
export function masker(hidden: readonly Hidden[]): Masker {
  // Latin-1 is a character for each byte: what is no text is not changed.
  const forms = new Map<string, string>();
  for (const { name, value } of hidden) {
    if (!value) continue;
    for (const form of formsOf(value)) {
      const bytes = Buffer.from(form, 'utf8').toString('latin1');
      if (!forms.has(bytes)) forms.set(bytes, name);
    }
  }
  let held = '';
  /** How much of `held` is of a value whose mark is written already. */
  let marked = 0;
  const run = (text: string, over: boolean): Buffer => {
    const spans = spansOf(text, forms, marked);
    const upTo = over ? text.length : pending(text, forms);
    let out = '';
    let done = 0;
    marked = 0;
    for (const { start, end, name } of spans) {
      // What was marked before is carried on even when all of this piece is held.
      if (name !== undefined && start >= upTo) break;
      out += text.slice(done, start);
      if (name !== undefined) out += Buffer.from(`[secret ${name}]`, 'utf8').toString('latin1');
      done = Math.min(end, upTo);
      marked = Math.max(0, end - upTo);
    }
    out += text.slice(done, upTo);
    held = text.slice(upTo);
    return Buffer.from(out, 'latin1');
  };
  return {
    push: (piece) => run(held + piece.toString('latin1'), false),
    end: () => run(held, true),
  };
}
