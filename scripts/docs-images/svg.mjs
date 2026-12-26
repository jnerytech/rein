/**
 * A terminal screen as `tmux capture-pane -e` gives it, drawn as SVG: the program's own characters and colors in a
 * dark window, so it reads the same on a light and on a dark page. Text stays text. Every run of text is given its
 * exact width, so the columns line up with any monospace font; box and block characters are drawn as shapes.
 */
const CELL = 8.4;
const LINE = 18;
const PAD = 14;
const BAR = 30;
const FONT = "ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono','DejaVu Sans Mono',monospace";
const FG = '#d6d6d6';
const BG = '#16181d';
const PALETTE = ['#3b3f4a', '#f14c4c', '#23d18b', '#e5e510', '#3b8eea', '#d670d6', '#29b8db', '#d6d6d6', '#7f848e', '#f57373', '#4ce5a6', '#f5f543', '#6cb0f7', '#e28fe2', '#5ed0ea', '#ffffff'];

const WIDE = /\p{Emoji_Presentation}|[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/u;

const hex = (n) => Math.round(n).toString(16).padStart(2, '0');

function color256(n) {
  if (n < 16) return PALETTE[n];
  if (n >= 232) return `#${hex(8 + (n - 232) * 10).repeat(3)}`;
  const i = n - 16;
  const level = (v) => hex(v === 0 ? 0 : 55 + v * 40);
  return `#${level(Math.floor(i / 36))}${level(Math.floor(i / 6) % 6)}${level(i % 6)}`;
}

/** Applies one `ESC [ ... m` to the style. */
function sgr(style, params) {
  const codes = params === '' ? [0] : params.split(/[;:]/).map(Number);
  let next = { ...style };
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    const extended = () => {
      if (codes[i + 1] === 5) return color256(codes[(i += 2)]);
      const [r, g, b] = codes.slice(i + 2, i + 5);
      i += 4;
      return `#${hex(r)}${hex(g)}${hex(b)}`;
    };
    if (c === 0) next = {};
    else if (c === 1) next.bold = true;
    else if (c === 2) next.dim = true;
    else if (c === 3) next.italic = true;
    else if (c === 4) next.underline = true;
    else if (c === 7) next.reverse = true;
    else if (c === 22) next.bold = next.dim = false;
    else if (c === 23) next.italic = false;
    else if (c === 24) next.underline = false;
    else if (c === 27) next.reverse = false;
    else if (c >= 30 && c <= 37) next.fg = PALETTE[c - 30];
    else if (c >= 90 && c <= 97) next.fg = PALETTE[c - 82];
    else if (c === 38) next.fg = extended();
    else if (c === 39) next.fg = undefined;
    else if (c >= 40 && c <= 47) next.bg = PALETTE[c - 40];
    else if (c >= 100 && c <= 107) next.bg = PALETTE[c - 92];
    else if (c === 48) next.bg = extended();
    else if (c === 49) next.bg = undefined;
  }
  return next;
}

/** The screen as rows of cells `{ char, column, width, style }`, with the empty rows at the end left out. */
export function parse(ansi) {
  let style = {};
  const rows = ansi.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').split('\n').map((line) => {
    const cells = [];
    let column = 0;
    for (const [, params, char] of line.matchAll(/\x1b\[([0-9;:]*)m|\x1b\[[0-9;?]*[A-Za-z]|(.)/gu)) {
      if (params !== undefined) style = sgr(style, params);
      else if (char !== undefined && char !== '\x1b') {
        const width = WIDE.test(char) ? 2 : 1;
        cells.push({ char, column, width, style });
        column += width;
      }
    }
    return cells;
  });
  while (rows.length && rows.at(-1).every((cell) => cell.char === ' ' && !cell.style.bg)) rows.pop();
  return rows;
}

const n = (value) => Number(value.toFixed(1));
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** Box lines as moves in a cell of width w and height h, from its top left corner. */
const LINES = {
  '─': (w, h) => `M0 ${h / 2}h${w}`,
  '━': (w, h) => `M0 ${h / 2}h${w}`,
  '│': (w, h) => `M${w / 2} 0v${h}`,
  '╭': (w, h) => `M${w} ${h / 2}Q${w / 2} ${h / 2} ${w / 2} ${h}`,
  '╮': (w, h) => `M0 ${h / 2}Q${w / 2} ${h / 2} ${w / 2} ${h}`,
  '╰': (w, h) => `M${w / 2} 0Q${w / 2} ${h / 2} ${w} ${h / 2}`,
  '╯': (w, h) => `M${w / 2} 0Q${w / 2} ${h / 2} 0 ${h / 2}`,
  '┌': (w, h) => `M${w} ${h / 2}H${w / 2}V${h}`,
  '┐': (w, h) => `M0 ${h / 2}H${w / 2}V${h}`,
  '└': (w, h) => `M${w / 2} 0V${h / 2}H${w}`,
  '┘': (w, h) => `M${w / 2} 0V${h / 2}H0`,
  '├': (w, h) => `M${w / 2} 0v${h}M${w / 2} ${h / 2}H${w}`,
  '┤': (w, h) => `M${w / 2} 0v${h}M${w / 2} ${h / 2}H0`,
};

/** Block characters as filled parts of a cell: [x, y, width, height] in halves. */
const BLOCKS = {
  '█': [[0, 0, 2, 2]],
  '▀': [[0, 0, 2, 1]],
  '▄': [[0, 1, 2, 1]],
  '▌': [[0, 0, 1, 2]],
  '▐': [[1, 0, 1, 2]],
  '▘': [[0, 0, 1, 1]],
  '▝': [[1, 0, 1, 1]],
  '▖': [[0, 1, 1, 1]],
  '▗': [[1, 1, 1, 1]],
  '▛': [[0, 0, 2, 1], [0, 1, 1, 1]],
  '▜': [[0, 0, 2, 1], [1, 1, 1, 1]],
  '▙': [[0, 0, 1, 1], [0, 1, 2, 1]],
  '▟': [[1, 0, 1, 1], [0, 1, 2, 1]],
};

function drawRow(cells, top) {
  const out = [];
  const x = (column) => n(PAD + column * CELL);
  const colors = ({ style }) => {
    const fg = style.fg ?? FG;
    return style.reverse ? { fg: style.bg ?? BG, bg: fg } : { fg, bg: style.bg };
  };

  for (let i = 0; i < cells.length; ) {
    const { bg } = colors(cells[i]);
    let j = i + 1;
    while (j < cells.length && colors(cells[j]).bg === bg) j++;
    const width = cells[j - 1].column + cells[j - 1].width - cells[i].column;
    if (bg) out.push(`<rect x="${x(cells[i].column)}" y="${top}" width="${n(width * CELL)}" height="${LINE}" fill="${bg}"/>`);
    i = j;
  }

  let text = [];
  const flush = () => {
    while (text.length && text[0].char === ' ' && !text[0].style.underline) text.shift();
    while (text.length && text.at(-1).char === ' ' && !text.at(-1).style.underline) text.pop();
    if (!text.length) return;
    const [{ style, column }] = text;
    const width = text.at(-1).column + text.at(-1).width - column;
    const attrs = [
      `x="${x(column)}"`,
      `y="${n(top + LINE * 0.72)}"`,
      `textLength="${n(width * CELL)}"`,
      'lengthAdjust="spacingAndGlyphs"',
      `fill="${colors(text[0]).fg}"`,
      style.bold ? 'font-weight="bold"' : '',
      style.italic ? 'font-style="italic"' : '',
      style.underline ? 'text-decoration="underline"' : '',
      style.dim ? 'opacity=".6"' : '',
    ].filter(Boolean);
    // A viewer may collapse two spaces into one, whatever the document asks; a no-break space stays.
    out.push(`<text ${attrs.join(' ')}>${escape(text.map((c) => c.char).join('').replaceAll(' ', '\u00a0'))}</text>`);
    text = [];
  };

  for (const cell of cells) {
    const { char, column, style } = cell;
    const fg = colors(cell).fg;
    const faded = style.dim ? ' opacity=".6"' : '';
    if (LINES[char]) {
      flush();
      out.push(`<path d="${LINES[char](CELL, LINE)}" transform="translate(${x(column)} ${top})" stroke="${fg}" fill="none"${faded}/>`);
    } else if (BLOCKS[char]) {
      flush();
      for (const [bx, by, bw, bh] of BLOCKS[char]) {
        out.push(`<rect x="${n(PAD + (column + bx / 2) * CELL)}" y="${top + (by * LINE) / 2}" width="${n((bw * CELL) / 2)}" height="${(bh * LINE) / 2}" fill="${fg}"${faded}/>`);
      }
    } else {
      // A character outside ASCII may come from another font: on its own, it moves nothing beside it.
      const alone = char.codePointAt(0) > 0x7e && !/\p{Script=Latin}/u.test(char);
      if (alone || (text.length && text[0].style !== style)) flush();
      text.push(cell);
      if (alone) flush();
    }
  }
  flush();
  return out.join('');
}

const columnsOf = (screens) => Math.max(80, ...screens.flat().map((row) => (row.length ? row.at(-1).column + row.at(-1).width : 0)));

function frame(columns, height) {
  return { width: n(PAD * 2 + columns * CELL), height: n(BAR + height * LINE + PAD * 2) };
}

function chrome({ width, height }) {
  const dot = (i, fill) => `<circle cx="${PAD + 6 + i * 18}" cy="${BAR / 2}" r="5.5" fill="${fill}"/>`;
  return `<rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="10" fill="${BG}" stroke="#4a4f5c"/>${dot(0, '#ff5f57')}${dot(1, '#febc2e')}${dot(2, '#28c840')}<path d="M0 ${BAR}h${width}" stroke="#2b2f38"/>`;
}

const caption = (width, text) => `<text x="${n(width / 2)}" y="${BAR / 2 + 4}" text-anchor="middle" fill="#9aa0ad" font-size="12">${escape(text)}</text>`;

const body = (rows) => rows.map((cells, i) => drawRow(cells, BAR + PAD + i * LINE)).join('');

function document(size, title, content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}" role="img" aria-label="${escape(title)}" font-family="${FONT}" font-size="14"><title>${escape(title)}</title>${content}</svg>\n`;
}

/** One screen as a picture; `title` is its alt text. */
export function terminalSvg(ansi, title) {
  const rows = parse(ansi);
  const size = frame(columnsOf([rows]), rows.length);
  return document(size, title, chrome(size) + body(rows));
}

/**
 * Screens shown one after the other, again and again: `frames` is `[ansi, caption, seconds]`. Whoever asks for less
 * motion, and a viewer with no CSS animation, sees the last one.
 */
export function animate(frames, title) {
  const screens = frames.map(([ansi]) => parse(ansi));
  const size = frame(columnsOf(screens), Math.max(...screens.map((rows) => rows.length)));
  const total = frames.reduce((sum, [, , seconds]) => sum + seconds, 0);
  const percent = (seconds) => n((seconds / total) * 100);
  let at = 0;
  const css = [];
  const groups = frames.map(([, text, seconds], i) => {
    const [from, to] = [percent(at), percent((at += seconds))];
    const steps = i === 0 ? `0%{opacity:1}${to}%,100%{opacity:0}` : `0%{opacity:0}${from}%{opacity:1}${to >= 100 ? '100%' : `${to}%,100%`}{opacity:${to >= 100 ? 1 : 0}}`;
    css.push(`@keyframes k${i}{${steps}}.f${i}{animation:k${i} ${total}s step-end infinite}`);
    const last = i === frames.length - 1;
    return `<g class="f${i}" opacity="${last ? 1 : 0}">${caption(size.width, `${i + 1}/${frames.length}  ${text}`)}${body(screens[i])}</g>`;
  });
  const style = `<style>${css.join('')}@media (prefers-reduced-motion:reduce){g{animation:none!important}}</style>`;
  return document(size, title, style + chrome(size) + groups.join(''));
}
