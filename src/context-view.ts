/** How the review after a guided session draws a file and what it flags in it (ADR 0015, section 4). */
import type { Flag, FlagKind } from './context-flags.js';
import type { MenuTexts } from './menu-texts.js';
import type { Message } from './message.js';
import { escaped, type Op } from './text-lines.js';

type Texts = MenuTexts['contextReview'];

/** Lines of the diff kept around a change. */
const AROUND = 2;

/** `text`, escaped, in pieces of at most `room` characters, cut after a space where there is one; nothing of it is lost. */
function pieces(text: string, room: number, further: number): string[] {
  const out: string[] = [];
  let rest = text;
  let fits = room;
  while (rest.length > fits) {
    const space = rest.lastIndexOf(' ', fits - 1);
    const cut = space > 0 ? space + 1 : fits;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
    fits = further;
  }
  out.push(rest);
  return out;
}

/** `text` behind `margin`, wrapped for `width` columns: what goes on is set in further than any line starts. */
export function wrappedBehind(margin: string, text: string, width: number): string[] {
  const indent = ' '.repeat(margin.length + 4);
  const room = Math.max(8, width - margin.length);
  return pieces(escaped(text), room, Math.max(8, width - indent.length)).map((piece, i) => `${i ? indent : margin}${piece}`.trimEnd());
}

/** The lines of the diff with `AROUND` lines around each change; undefined where lines were left out. */
export function shownOps(ops: readonly Op[]): (Op | undefined)[] {
  const show = new Set<number>();
  ops.forEach((op, i) => {
    if (op.t === ' ') return;
    for (let k = Math.max(0, i - AROUND); k <= Math.min(ops.length - 1, i + AROUND); k++) show.add(k);
  });
  const out: (Op | undefined)[] = [];
  let last = -1;
  for (const i of [...show].sort((x, y) => x - y)) {
    if (last >= 0 && i > last + 1) out.push(undefined);
    out.push(ops[i]);
    last = i;
  }
  return out;
}

/** What `shownOps` keeps, each line with its number in the new text, a `…` where lines were left out. */
export function numbered(ops: readonly Op[], width: number): string[] {
  const digits = String(Math.max(1, ...ops.map((op) => op.at ?? 0))).length;
  return shownOps(ops).flatMap((op) => (op ? wrappedBehind(`${String(op.at ?? '').padStart(digits)} ${op.t} `, op.line, width) : ['…']));
}

/** The rows in the order they are read: what runs something first, what is only there to be seen last. */
const ORDER: (FlagKind | 'hidden')[] = ['shell', 'unclosed', 'word', 'url', 'angle', 'letter', 'hidden', 'code'];

/** One row for each kind, with the lines it is in and the pieces of text; undefined when there is nothing to look at. */
export function warnings(flags: readonly Flag[], warned: readonly { n: number; chars: string[] }[], texts: Texts): Message | undefined {
  const all = [...flags, ...warned.flatMap(({ n, chars }) => chars.map((token) => ({ n, kind: 'hidden' as const, token })))];
  const rows = ORDER.flatMap((kind) => {
    const of = all.filter((flag) => flag.kind === kind);
    if (!of.length) return [];
    const lines = [...new Set(of.map((flag) => flag.n))].sort((a, b) => a - b);
    const tokens = [...new Set(of.flatMap((flag) => (flag.token ? [`"${kind === 'hidden' ? flag.token : escaped(flag.token)}"`] : [])))];
    const said = tokens.length ? `: ${tokens.join(', ')}` : '';
    return [{ cells: [texts.kinds[kind], `${texts.lines(lines)}${said}`] }];
  });
  return rows.length ? { mark: 'attention', title: texts.look, rows } : undefined;
}
