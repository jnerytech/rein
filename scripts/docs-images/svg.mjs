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

// Two columns wide in a terminal: emoji, Chinese, Japanese and Korean letters, and full width forms.
const WIDE = /\p{Emoji_Presentation}|[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/u;

const hex = (n) => Math.round(n).toString(16).padStart(2, '0');

function color256(n) {
  if (n < 16) return PALETTE[n];
  if (n >= 232) return `#${hex(8 + (n - 232) * 10).repeat(3)}`;
  const i = n - 16;
  const level = (v) => hex(v === 0 ? 0 : 55 + v * 40);
  return `#${level(Math.floor(i / 36))}${level(Math.floor(i / 6) % 6)}${level(i % 6)}`;
}

/** What each code of `ESC [ ... m` changes, but for the colors. */
const ATTRIBUTES = {
  1: { bold: true },
  2: { dim: true },
  3: { italic: true },
  4: { underline: true },
  7: { reverse: true },
  22: { bold: false, dim: false },
  23: { italic: false },
  24: { underline: false },
  27: { reverse: false },
  39: { fg: undefined },
  49: { bg: undefined },
};

/** The first color of each run of codes, and where it starts in the palette. */
const COLORS = [
  ['fg', 30, 0],
  ['fg', 90, 8],
  ['bg', 40, 0],
  ['bg', 100, 8],
];

/** A color given as `38;5;n` or `38;2;r;g;b`, from the codes after the 38 or 48: the color and how many it took. */
function extended([kind, a, b, c]) {
  if (kind === 5) return [color256(a), 2];
  return [`#${hex(a)}${hex(b)}${hex(c)}`, 4];
}

/** Applies one `ESC [ ... m` to the style. */
function sgr(style, params) {
  const codes = params === '' ? [0] : params.split(/[;:]/).map(Number);
  let next = { ...style };
  while (codes.length) {
    const code = codes.shift();
    const color = COLORS.find(([, first]) => code >= first && code < first + 8);
    if (code === 0) next = {};
    else if (color) next[color[0]] = PALETTE[color[2] + code - color[1]];
    else if (code === 38 || code === 48) {
      const [value, taken] = extended(codes);
      next[code === 38 ? 'fg' : 'bg'] = value;
      codes.splice(0, taken);
    } else Object.assign(next, ATTRIBUTES[code]);
  }
  return next;
}

// The characters that start and end a terminal's sequences, by name: they are not to be seen in a pattern.
const ESC = '\u001b';
const BEL = '\u0007';
/** An operating system command, as a window's title or a link. */
const OS_COMMAND = new RegExp(String.raw`${ESC}\][^${BEL}${ESC}]*(${BEL}|${ESC}\\)`, 'g');
/** A colour or style (its numbers captured), any other control sequence, or one character. */
const TOKEN = new RegExp(String.raw`${ESC}\[([0-9;:]*)m|${ESC}\[[0-9;?]*[A-Za-z]|(.)`, 'gu');

/** The screen as rows of cells `{ char, column, width, style }`, with the empty rows at the end left out. */
export function parse(ansi) {
  let style = {};
  const rows = ansi.replaceAll(OS_COMMAND, '').split('\n').map((line) => {
    const cells = [];
    let column = 0;
    for (const [, params, char] of line.matchAll(TOKEN)) {
      if (params !== undefined) style = sgr(style, params);
      else if (char !== undefined && char !== ESC) {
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

const left = (column) => n(PAD + column * CELL);

function colorsOf({ style }) {
  const fg = style.fg ?? FG;
  return style.reverse ? { fg: style.bg ?? BG, bg: fg } : { fg, bg: style.bg };
}

/** One rectangle for each stretch of cells with the same background. */
function backgrounds(cells, top) {
  const out = [];
  let start = 0;
  cells.forEach((cell, i) => {
    const { bg } = colorsOf(cell);
    if (i + 1 < cells.length && colorsOf(cells[i + 1]).bg === bg) return;
    const width = cell.column + cell.width - cells[start].column;
    if (bg) out.push(`<rect x="${left(cells[start].column)}" y="${top}" width="${n(width * CELL)}" height="${LINE}" fill="${bg}"/>`);
    start = i + 1;
  });
  return out;
}

const blank = (cell) => cell?.char === ' ' && !cell.style.underline;

/** Cells of one style as one piece of text, or nothing when they show none. */
function textRun(cells, top) {
  let [from, to] = [0, cells.length];
  while (from < to && blank(cells[from])) from++;
  while (to > from && blank(cells[to - 1])) to--;
  const run = cells.slice(from, to);
  if (!run.length) return '';
  const [{ style, column }] = run;
  const attrs = [
    `x="${left(column)}"`,
    `y="${n(top + LINE * 0.72)}"`,
    `textLength="${n((run.at(-1).column + run.at(-1).width - column) * CELL)}"`,
    'lengthAdjust="spacingAndGlyphs"',
    `fill="${colorsOf(run[0]).fg}"`,
    style.bold ? 'font-weight="bold"' : '',
    style.italic ? 'font-style="italic"' : '',
    style.underline ? 'text-decoration="underline"' : '',
    style.dim ? 'opacity=".6"' : '',
  ].filter(Boolean);
  // A viewer may collapse two spaces into one, whatever the document asks; a no-break space stays.
  const words = run.map((c) => c.char).join('').replaceAll(' ', '\u00a0');
  return `<text ${attrs.join(' ')}>${escape(words)}</text>`;
}

/** A box or block character as a shape, or nothing for any other character. */
function shape(cell, top) {
  const { char, column, style } = cell;
  const { fg } = colorsOf(cell);
  const faded = style.dim ? ' opacity=".6"' : '';
  if (LINES[char]) return `<path d="${LINES[char](CELL, LINE)}" transform="translate(${left(column)} ${top})" stroke="${fg}" fill="none"${faded}/>`;
  return BLOCKS[char]
    ?.map(([x, y, w, h]) => `<rect x="${n(PAD + (column + x / 2) * CELL)}" y="${top + (y * LINE) / 2}" width="${n((w * CELL) / 2)}" height="${(h * LINE) / 2}" fill="${fg}"${faded}/>`)
    .join('');
}

function drawRow(cells, top) {
  const out = backgrounds(cells, top);
  let run = [];
  const flush = () => {
    out.push(textRun(run, top));
    run = [];
  };
  for (const cell of cells) {
    const drawn = shape(cell, top);
    if (drawn !== undefined) {
      flush();
      out.push(drawn);
      continue;
    }
    // A character outside ASCII may come from another font: on its own, it moves nothing beside it.
    const alone = cell.char.codePointAt(0) > 0x7e && !/\p{Script=Latin}/u.test(cell.char);
    if (alone || (run.length && run[0].style !== cell.style)) flush();
    run.push(cell);
    if (alone) flush();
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

function svgDocument(size, title, content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}" role="img" aria-label="${escape(title)}" font-family="${FONT}" font-size="14"><title>${escape(title)}</title>${content}</svg>\n`;
}

/** One screen as a picture; `title` is its alt text. */
export function terminalSvg(ansi, title) {
  const rows = parse(ansi);
  const size = frame(columnsOf([rows]), rows.length);
  return svgDocument(size, title, chrome(size) + body(rows));
}

/** When one frame of the animation is seen: from and to are percentages of the whole round. */
function keyframes(from, to) {
  const start = from === 0 ? '0%{opacity:1}' : `0%{opacity:0}${from}%{opacity:1}`;
  return to >= 100 ? `${start}100%{opacity:1}` : `${start}${to}%,100%{opacity:0}`;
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
  let elapsed = 0;
  const css = [];
  const groups = frames.map(([, text, seconds], i) => {
    const from = percent(elapsed);
    elapsed += seconds;
    css.push(`@keyframes k${i}{${keyframes(from, percent(elapsed))}}.f${i}{animation:k${i} ${total}s step-end infinite}`);
    const shown = i === frames.length - 1 ? 1 : 0;
    const label = caption(size.width, `${i + 1}/${frames.length}  ${text}`);
    return `<g class="f${i}" opacity="${shown}">${label}${body(screens[i])}</g>`;
  });
  const style = `<style>${css.join('')}@media (prefers-reduced-motion:reduce){g{animation:none!important}}</style>`;
  return svgDocument(size, title, style + chrome(size) + groups.join(''));
}
