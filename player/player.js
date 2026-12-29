/**
 * The player of the page of `rein read` (ADR 0031, sections 4 to 6). `src/read/page.ts` puts this file whole inside the
 * page. It reads the documents as nodes and text, never writes HTML, asks nothing of the network and keeps nothing
 * between visits. The first functions need no browser, and the tests import them.
 */

/**
 * @typedef {{ start: number, end: number }} Span A stretch of a text.
 * @typedef {'en' | 'pt-BR'} Lang
 * @typedef {{ text: string, at: (index: number) => number }} Spoken What the voice gets, and where in the source each place of it comes from.
 * @typedef {{ node: Text, start: number }} Piece A text node, and where it starts in the text of its block.
 * @typedef {{ kind: 'text', text: string, start: number, pieces: Piece[], lang: Lang, block: Element }} Sentence
 * @typedef {{ kind: 'code', said: string, line: number, hasLines: boolean, start: number, end: number, pieces: Piece[], lang: Lang, block: Element }} CodeUnit `line` -1 is the announcement of the block.
 * @typedef {Sentence | CodeUnit} Unit
 */

/**
 * The sentences of `text`, without the space around each. A line end inside a paragraph ends no sentence.
 * @param {string} text
 * @param {string} lang
 * @returns {Span[]}
 */
export function sentences(text, lang) {
  /** @type {Span[]} */
  const found = [];
  for (const { index, segment } of new Intl.Segmenter(lang, { granularity: 'sentence' }).segment(text.replaceAll(/\s/g, ' '))) {
    const start = index + (segment.length - segment.trimStart().length);
    const end = index + segment.trimEnd().length;
    if (/[\p{L}\p{N}]/u.test(segment)) found.push({ start, end });
  }
  return found;
}

/**
 * `text` in parts of at most `max` characters, cut after a comma or the like, else at a space: the Google voices of
 * Chrome stop after some 14 seconds.
 * @param {string} text
 * @param {number} max
 * @returns {Span[]}
 */
export function parts(text, max) {
  /** @type {Span[]} */
  const found = [];
  let start = 0;
  while (text.length - start > max) {
    const piece = text.slice(start, start + max);
    const comma = Math.max(...[', ', '; ', ': '].map((mark) => piece.lastIndexOf(mark))) + 1;
    const cut = comma || piece.lastIndexOf(' ') + 1 || max;
    found.push({ start, end: start + cut });
    start += cut;
  }
  if (text.slice(start).trim()) found.push({ start, end: text.length });
  return found;
}

/**
 * A text as the voice gets it: an address is only named, a long hash is cut, and `&` is a word, because some voices of
 * Edge stop at it.
 * @param {string} text
 * @param {Lang} lang
 * @returns {Spoken}
 */
export function spoken(text, lang) {
  /** @type {{ out: number, from: number, length: number }[]} */
  const map = [];
  let out = '';
  let from = 0;
  /** @param {string} said @param {number} length */
  const add = (said, length) => {
    map.push({ out: out.length, from, length });
    out += said;
    from += length;
  };
  for (const { 0: match, index } of text.matchAll(/https?:\/\/[^\s)]+|\b(?=[a-f]*\d)[\da-f]{12,}\b|&/g)) {
    if (index > from) add(text.slice(from, index), index - from);
    if (match === '&') add(lang === 'en' ? 'and' : 'e', 1);
    else add(match.startsWith('http') ? 'link' : match.slice(0, 7), match.length);
  }
  if (from < text.length) add(text.slice(from), text.length - from);
  return {
    text: out,
    at: (index) => {
      const piece = map.findLast((one) => one.out <= index);
      return piece ? piece.from + Math.min(index - piece.out, piece.length) : 0;
    },
  };
}

const BLOCKS = 'h1,h2,h3,h4,h5,h6,p,li,td,th,blockquote,dt,dd,pre,div,article';

/**
 * What there is to say in an article, in order.
 * @param {Element} article
 * @returns {Unit[]}
 */
function unitsOf(article) {
  /** @type {Unit[]} */
  const units = [];
  /** @type {Piece[]} */
  let pieces = [];
  /** @type {Element | undefined} */
  let block;
  /** @param {Element} el @returns {Lang} */
  const langOf = (el) => (el.closest('[lang]')?.getAttribute('lang') === 'en' ? 'en' : 'pt-BR');
  const flush = () => {
    if (block) {
      const text = pieces.map(({ node }) => node.data).join('').replaceAll(/\s/g, ' ');
      const lang = langOf(block);
      for (const { start, end } of sentences(text, lang)) units.push({ kind: 'text', text: text.slice(start, end), start, pieces, lang, block });
    }
    pieces = [];
  };
  const walker = document.createTreeWalker(article.querySelector('.text') ?? article, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) =>
    node instanceof Element && node.matches('figcaption') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLBRElement) flush();
    if (!(node instanceof Text)) continue;
    const code = node.parentElement?.closest('code[data-said]');
    if (code instanceof HTMLElement) {
      flush();
      block = undefined;
      units.push(...codeUnits(code, node, langOf(/** @type {Element} */ (code.closest('figure')))));
      continue;
    }
    const owner = node.parentElement?.closest(BLOCKS) ?? article;
    if (owner !== block) flush();
    block = owner;
    const last = pieces.at(-1);
    pieces.push({ node, start: last ? last.start + last.node.length : 0 });
  }
  flush();
  return units;
}

/**
 * The announcement of a block of code and, where it came with words, each of its lines.
 * @param {HTMLElement} code
 * @param {Text} node
 * @param {Lang} lang
 * @returns {CodeUnit[]}
 */
function codeUnits(code, node, lang) {
  /** @type {string[]} */
  const said = JSON.parse(code.dataset.lines ?? '[]');
  const shared = { kind: /** @type {const} */ ('code'), hasLines: said.some(Boolean), pieces: [{ node, start: 0 }], lang, block: /** @type {Element} */ (code.closest('pre')) };
  /** @type {CodeUnit[]} */
  const units = [{ ...shared, said: code.dataset.said ?? '', line: -1, start: 0, end: node.length }];
  let start = 0;
  node.data.split('\n').forEach((line, i) => {
    if (said[i]) units.push({ ...shared, said: said[i], line: i, start, end: start + line.length });
    start += line.length + 1;
  });
  return units;
}

/**
 * The range of `start` to `end` of a block's text.
 * @param {Piece[]} pieces
 * @param {number} start
 * @param {number} end
 */
function rangeOf(pieces, start, end) {
  const range = new Range();
  const first = pieces.findLast((piece) => piece.start <= start);
  const last = pieces.findLast((piece) => piece.start < end) ?? first;
  if (first && last) {
    range.setStart(first.node, Math.min(start - first.start, first.node.length));
    range.setEnd(last.node, Math.min(end - last.start, last.node.length));
  }
  return range;
}

function start() {
  /** @template {HTMLElement} T @param {string} id @returns {T} */
  const $ = (id) => /** @type {T} */ (document.getElementById(id));
  const player = $('player');
  /** @type {import('../src/read/page-texts.ts').PageTexts['player']} */
  const texts = JSON.parse(player.dataset.texts ?? '{}');
  const articles = [...document.querySelectorAll('article')];
  /** @param {string} id @returns {HTMLSelectElement} */
  const list = (id) => $(id);
  const [speed, mode, codeMode, textLang] = [list('speed'), list('mode'), list('code'), list('text-lang')];
  const synth = globalThis.speechSynthesis;
  /** @param {number} ms */
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  /** @param {string} text */
  const say = (text) => ($('state').textContent = text);

  // ---- The document in sight ----
  /** @type {Unit[]} */
  let units = [];
  let now = 0;
  /** @type {HTMLElement | undefined} */
  let shown;
  function show() {
    const target = document.getElementById(location.hash.slice(1));
    const next = target?.closest('article') ?? shown ?? articles[0];
    if (!next) return;
    if (next !== shown) {
      if (playing) stop();
      shown = next;
      for (const article of articles) article.hidden = article !== shown;
      for (const link of document.querySelectorAll('nav a')) {
        if (link.getAttribute('href') === `#${shown.dataset.of}`) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
      textLang.value = shown.lang;
      units = unitsOf(shown);
      now = 0;
      mark();
      showVoiceState();
    }
    if (target) target.scrollIntoView();
    if (matchMedia('(max-width: 60rem)').matches) /** @type {HTMLDetailsElement} */ ($('list')).open = false;
  }

  // ---- The marks ----
  const marks = globalThis.Highlight && CSS.highlights ? { sentence: new Highlight(), word: new Highlight() } : undefined;
  if (marks) {
    marks.word.priority = 1;
    CSS.highlights.set('sentence', marks.sentence);
    CSS.highlights.set('word', marks.word);
  }
  /** @param {Unit} [unit] */
  function mark(unit) {
    marks?.sentence.clear();
    marks?.word.clear();
    if (!unit) return;
    const range = rangeOf(unit.pieces, unit.start, unit.kind === 'text' ? unit.start + unit.text.length : unit.end);
    marks?.sentence.add(range);
    const { top, bottom } = range.getBoundingClientRect();
    if (top < player.offsetHeight + 8 || bottom > innerHeight - 24) {
      scrollBy({ top: top - player.offsetHeight - innerHeight / 5, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }

  // ---- The voices ----
  /** @type {Record<Lang, SpeechSynthesisVoice | undefined>} */
  const picked = { en: undefined, 'pt-BR': undefined };
  /** The online voices the person said yes to, each by all that names it: a browser may give another voice the same address. */
  const agreed = new Set();
  /** @param {SpeechSynthesisVoice} voice */
  const nameOf = ({ voiceURI, name, lang }) => JSON.stringify([voiceURI, name, lang]);
  /** @param {SpeechSynthesisVoice} voice */
  const isOnline = (voice) => voice.localService !== true || /\bonline\b/i.test(voice.name);
  /** @param {SpeechSynthesisVoice} voice */
  const mayUse = (voice) => !isOnline(voice) || agreed.has(nameOf(voice));
  /** @param {SpeechSynthesisVoice} voice */
  const tag = (voice) => voice.lang.replace('_', '-').toLowerCase();
  /** @param {Lang} lang */
  const voiceList = (lang) => list(`voice-${lang}`);
  /** @type {readonly Lang[]} */
  const LANGS = ['en', 'pt-BR'];

  /** @param {Lang} lang */
  function showPicked(lang) {
    voiceList(lang).value = picked[lang] ? nameOf(picked[lang]) : '';
  }
  function listVoices() {
    const all = synth.getVoices();
    for (const lang of LANGS) {
      const wanted = lang === 'en' ? 'en-us' : 'pt-br';
      // The right country first, then what the browser says is on this machine.
      const fit = all
        .filter((voice) => tag(voice).split('-')[0] === wanted.split('-')[0])
        .sort((a, b) => Number(tag(b) === wanted) - Number(tag(a) === wanted) || Number(isOnline(a)) - Number(isOnline(b)) || a.name.localeCompare(b.name));
      const before = picked[lang] && nameOf(picked[lang]);
      picked[lang] = fit.find((voice) => nameOf(voice) === before && mayUse(voice)) ?? fit.find((voice) => !isOnline(voice));
      const choice = voiceList(lang);
      choice.replaceChildren(new Option(texts.pickVoice, ''), ...fit.map((voice) => new Option(`${voice.name} (${[voice.lang, ...(isOnline(voice) ? [texts.online] : [])].join(', ')})`, nameOf(voice))));
      showPicked(lang);
      choice.onchange = () => {
        const voice = fit.find((one) => nameOf(one) === choice.value);
        if (voice && !mayUse(voice)) askOnline(lang, voice);
        else pick(lang, voice);
      };
    }
    showVoiceState();
  }
  /** @param {Lang} lang @param {SpeechSynthesisVoice | undefined} voice */
  function pick(lang, voice) {
    picked[lang] = voice;
    $('online').hidden = true;
    if (playing) void play(now);
    else showVoiceState();
  }
  /** @param {Lang} lang @param {SpeechSynthesisVoice} voice */
  function askOnline(lang, voice) {
    if (playing) stop();
    // Until the answer, the voice in use is still the one before.
    for (const one of LANGS) showPicked(one);
    $('online').hidden = false;
    $('online-yes').onclick = () => {
      agreed.add(nameOf(voice));
      pick(lang, voice);
      showPicked(lang);
      voiceList(lang).focus();
    };
    $('online-no').onclick = () => {
      $('online').hidden = true;
      voiceList(lang).focus();
    };
    $('online-no').focus();
  }
  function showVoiceState() {
    const any = synth?.getVoices().length > 0;
    for (const id of ['play', 'previous', 'repeat', 'next']) /** @type {HTMLButtonElement} */ ($(id)).disabled = !any || !units.length;
    if (!any) say(texts.noVoice);
    else if (!picked[/** @type {Lang} */ (shown?.lang ?? 'en')]) say(texts.onlyOnline);
    else if (!playing) say('');
  }

  // ---- Playing ----
  let playing = false;
  /** Each start and each stop takes a new turn, and what an older one still waits for ends there. */
  let turn = 0;
  /** Chrome may lose the events of an utterance nobody holds. @type {SpeechSynthesisUtterance | undefined} */
  let held;

  /** @param {Unit} unit */
  function toSay(unit) {
    if (unit.kind === 'text') return unit.text;
    if (codeMode.value === 'skip') return '';
    if (codeMode.value === 'lines' && unit.hasLines) return unit.line >= 0 ? unit.said : '';
    return unit.line < 0 ? unit.said : '';
  }
  /**
   * Says one part and waits for its end. The last look at the voice is here: a browser may change what it says of one. A voice that never ends is given up after far longer than the part takes.
   * @param {string} text
   * @param {SpeechSynthesisVoice} voice
   * @param {(index: number) => void} onWord
   * @returns {Promise<{ ms: number, error?: string }>}
   */
  function utter(text, voice, onWord) {
    if (!mayUse(voice)) return Promise.resolve({ ms: 0, error: 'online' });
    return new Promise((done) => {
      const utterance = new SpeechSynthesisUtterance(text);
      held = utterance;
      utterance.voice = voice;
      utterance.lang = voice.lang.replace('_', '-');
      utterance.rate = Number(speed.value);
      const from = performance.now();
      const late = setTimeout(() => {
        synth.cancel();
        end();
      }, 6000 + (text.length * 160) / utterance.rate);
      /** @param {string} [error] */
      const end = (error) => {
        clearTimeout(late);
        done({ ms: performance.now() - from, ...(error ? { error } : {}) });
      };
      utterance.onboundary = (event) => {
        if (held === utterance && (!event.name || event.name === 'word')) onWord(event.charIndex);
      };
      utterance.onend = () => end();
      utterance.onerror = ({ error }) => end(error === 'interrupted' || error === 'canceled' ? undefined : error);
      synth.speak(utterance);
    });
  }
  /**
   * Says one unit, in parts. Returns how long it took, or an error.
   * @param {Unit} unit
   * @param {string} text
   * @param {SpeechSynthesisVoice} voice
   * @param {number} mine
   * @returns {Promise<{ ms: number, error?: string }>}
   */
  async function sayUnit(unit, text, voice, mine) {
    let ms = 0;
    // About 10 seconds of speech at this speed.
    for (const part of parts(text, Math.round(Math.min(200, 150 * Number(speed.value))))) {
      const words = unit.kind === 'text' ? spoken(text.slice(part.start, part.end), unit.lang) : { text: text.slice(part.start, part.end), at: undefined };
      const { at } = words;
      const said = await utter(words.text, voice, (index) => {
        if (mine !== turn || !at || unit.kind !== 'text') return;
        const from = part.start + at(index);
        const length = /^[\p{L}\p{N}'’_-]+/u.exec(text.slice(from))?.[0].length ?? 0;
        marks?.word.clear();
        if (length) marks?.word.add(rangeOf(unit.pieces, unit.start + from, unit.start + from + length));
      });
      if (said.error || mine !== turn) return said;
      ms += said.ms;
    }
    return { ms };
  }
  /** @param {string} error @param {Lang} lang @param {SpeechSynthesisVoice} voice */
  function failed(error, lang, voice) {
    stop(error === 'online' ? texts.paused : texts.failed);
    if (error === 'online') askOnline(lang, voice);
  }
  /** The silence after a sentence that took `ms`. @param {number} ms */
  function restAfter(ms) {
    if (mode.value === 'echo') return 700 + ms * 1.3;
    return mode.value === 'along' ? 500 : 120;
  }
  /**
   * Says one unit as the mode asks: once, once with a pause to repeat it, or three times. Returns whether this turn goes on.
   * @param {Unit} unit
   * @param {string} text
   * @param {number} mine
   */
  async function practise(unit, text, mine) {
    const lang = unit.lang === shown?.lang ? /** @type {Lang} */ (textLang.value) : unit.lang;
    const voice = picked[lang];
    if (!voice) {
      stop(texts.onlyOnline);
      return false;
    }
    const times = mode.value === 'along' ? 3 : 1;
    for (let n = 1; n <= times; n++) {
      say(times > 1 ? texts.along.replace('{n}', String(n)) : texts.reading);
      const { ms, error } = await sayUnit(unit, text, voice, mine);
      if (mine !== turn) return false;
      if (error) {
        failed(error, lang, voice);
        return false;
      }
      marks?.word.clear();
      if (mode.value === 'echo') say(texts.yourTurn);
      await wait(restAfter(ms));
      if (mine !== turn) return false;
    }
    return true;
  }
  /** @param {number} from */
  async function play(from) {
    const mine = ++turn;
    playing = true;
    $('play').textContent = texts.pause;
    if (synth.speaking || synth.pending) {
      synth.cancel();
      // Some browsers drop what is spoken right after a cancel.
      await wait(80);
      if (mine !== turn) return;
    }
    for (const [i, unit] of units.entries()) {
      const text = i < from ? '' : toSay(unit);
      if (!text) continue;
      now = i;
      mark(unit);
      if (!(await practise(unit, text, mine))) return;
    }
    stop(texts.end);
    now = 0;
    mark();
  }
  /** A pause drops the sentence: `pause()` of the browser does the same on Android, and so it is alike everywhere. */
  function stop(why = texts.paused) {
    turn++;
    playing = false;
    synth?.cancel();
    marks?.word.clear();
    $('play').textContent = texts.play;
    say(why);
  }
  /** @param {number} step */
  function move(step) {
    let i = now + step;
    while (units[i] && !toSay(/** @type {Unit} */ (units[i]))) i += step;
    if (units[i]) void play(i);
  }

  addEventListener('hashchange', show);
  addEventListener('pagehide', () => synth?.cancel());
  $('play').onclick = () => (playing ? stop() : void play(now));
  $('previous').onclick = () => move(-1);
  $('next').onclick = () => move(1);
  $('repeat').onclick = () => void play(now);
  for (const control of [speed, codeMode, textLang]) control.onchange = () => playing && void play(now);
  player.onkeydown = (event) => {
    if (!(event.target instanceof HTMLButtonElement) || event.ctrlKey || event.altKey || event.metaKey) return;
    const id = { ArrowLeft: 'previous', ArrowRight: 'next', r: 'repeat', R: 'repeat' }[event.key];
    if (!id) return;
    event.preventDefault();
    $(id).click();
  };
  document.querySelector('main')?.addEventListener('click', ({ target, clientX: x, clientY: y }) => {
    if (!(target instanceof Element) || target.closest('a') || String(getSelection()) || /** @type {HTMLButtonElement} */ ($('play')).disabled) return;
    const at = units.findIndex(
      (unit) =>
        toSay(unit) &&
        unit.block.contains(target) &&
        [...rangeOf(unit.pieces, unit.start, unit.kind === 'text' ? unit.start + unit.text.length : unit.end).getClientRects()].some((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom),
    );
    if (at >= 0) void play(at);
  });

  player.hidden = false;
  show();
  if (synth) {
    listVoices();
    synth.addEventListener?.('voiceschanged', listVoices);
  } else showVoiceState();
}

if (globalThis.document) start();
