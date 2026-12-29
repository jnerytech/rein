/**
 * The page of `rein read` (ADR 0031): one HTML file with the project's documents and the player that reads them aloud.
 * It asks nothing of the network, and its policy runs the player's script alone. What a document holds comes in as safe
 * HTML (`render.ts`); every other text is escaped here.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { escapeHtml } from './html.js';
import { pageTexts } from './page-texts.js';

export type ReadLang = 'en' | 'pt-BR';
export type ReadGroup = 'specs' | 'research' | 'notes' | 'facts' | 'instructions' | 'boards' | 'adrs';

export interface ReadDocument {
  /** `d1`, `d2`, … in the order of the page. */
  id: string;
  group: ReadGroup;
  /** Plain text: the first heading, else the file's name. */
  title: string;
  /** Plain text: the path from the project's root, or from its private folder. */
  path: string;
  /** The language of most of it: `textLang` of its Markdown, else the page's. */
  lang: ReadLang;
  /** Safe HTML, as section 3 of the ADR lists it. */
  html: string;
  /** The same document as it was written, when this one is its reading copy (ADR 0034). */
  original?: Pick<ReadDocument, 'lang' | 'html'>;
  /** Why it is in English on a page that is not: no copy yet, or one of an older text. */
  english?: 'new' | 'changed';
}

/** The `id` of the original of a document. */
export const originalId = (id: string): string => `${id}-original`;

export interface LeftOut {
  path: string;
  why: 'key' | 'size' | 'count' | 'unreadable';
}

export interface ReadInput {
  /** The project's name, plain text. */
  project: string;
  made: Date;
  /** The language of the page's own words. */
  lang: ReadLang;
  documents: readonly ReadDocument[];
  leftOut: readonly LeftOut[];
}

const GROUPS: readonly ReadGroup[] = ['specs', 'research', 'notes', 'facts', 'instructions', 'boards', 'adrs'];
const LANGS: readonly ReadLang[] = ['pt-BR', 'en'];
const SPEEDS = ['0.6', '0.75', '0.9', '1', '1.25', '1.5', '2'];

/** A file of `player/`, which sits beside both src/ (tests) and dist/ (installed). A browser reads each line end as `\n`, and the policy's digest is of what it reads. */
const playerFile = (name: string): string => readFileSync(new URL(`../../player/${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const digest = (text: string): string => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

const option = (value: string, label: string, selected = false): string => `<option value="${escapeHtml(value)}"${selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
const select = (id: string, label: string, options: string): string => `<label>${escapeHtml(label)} <select id="${id}">${options}</select></label>`;
const button = (id: string, label: string): string => `<button id="${id}" type="button">${escapeHtml(label)}</button>`;

/** The whole file, ready to write. */
export function readPage({ project, made, lang, documents, leftOut }: ReadInput): string {
  const t = pageTexts(lang);
  const [script, style] = [playerFile('player.js'), playerFile('player.css')];
  const policy = `default-src 'none'; script-src ${digest(script)}; style-src ${digest(style)}; base-uri 'none'; form-action 'none'`;
  const when = new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeStyle: 'short' }).format(made);
  const items = GROUPS.map((group) => {
    const links = documents.filter((doc) => doc.group === group).map((doc) => `<li><a href="#${escapeHtml(doc.id)}" lang="${doc.lang}">${escapeHtml(doc.title)}</a></li>`);
    return links.length ? `<h2>${escapeHtml(t.groups[group])}</h2><ul>${links.join('')}</ul>` : '';
  }).join('');
  const out = leftOut.map(({ path, why }) => `<li>${escapeHtml(path)}: ${escapeHtml(t.why[why])}</li>`).join('');
  const article = (id: string, of: string, doc: Pick<ReadDocument, 'lang' | 'html' | 'path'>, note: string): string =>
    `<article id="${escapeHtml(id)}" data-of="${escapeHtml(of)}" lang="${doc.lang}"><p class="path" lang="${lang}">${escapeHtml(doc.path)}</p>\n${note}<div class="text">${doc.html}</div></article>`;
  const about = (words: string): string => `<p class="copy" lang="${lang}">${words}</p>\n`;
  const articles = documents
    .flatMap((doc) => {
      const { id, path, original, english } = doc;
      if (!original) return [article(id, id, doc, english ? about(escapeHtml(t.english[english])) : '')];
      // Two articles and a link between them: the player shows one at a time, and the browser's "back" works.
      return [
        article(id, id, doc, about(`${escapeHtml(t.translated)} <a href="#${escapeHtml(originalId(id))}">${escapeHtml(t.toOriginal)}</a>`)),
        article(originalId(id), id, { ...original, path }, about(`${escapeHtml(t.original)} <a href="#${escapeHtml(id)}">${escapeHtml(t.toCopy)}</a>`)),
      ];
    })
    .join('\n');
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(t.title(project))}</title>
<style>${style}</style>
</head>
<body>
<section id="player" aria-label="${escapeHtml(t.controls)}" data-texts="${escapeHtml(JSON.stringify(t.player))}" hidden>
<div class="row">${button('play', t.player.play)}${button('previous', t.previous)}${button('repeat', t.repeat)}${button('next', t.next)}
${select('speed', t.speed, SPEEDS.map((speed) => option(speed, `${new Intl.NumberFormat(lang).format(Number(speed))}×`, speed === '1')).join(''))}
${select('mode', t.mode, option('listen', t.modes.listen) + option('echo', t.modes.echo) + option('along', t.modes.along))}</div>
<details><summary>${escapeHtml(t.settings)}</summary><div class="row">
${LANGS.map((one) => select(`voice-${one}`, t.voices[one], '')).join('\n')}
${select('code', t.code, option('announce', t.codes.announce) + option('lines', t.codes.lines) + option('skip', t.codes.skip))}
${select('text-lang', t.textLang, LANGS.map((one) => option(one, t.langs[one])).join(''))}
</div><p>${escapeHtml(t.keys)}</p></details>
<div id="online" role="alert" hidden><p>${escapeHtml(t.onlineNotice)}</p>${button('online-yes', t.onlineYes)}${button('online-no', t.onlineNo)}</div>
<p id="state"></p>
</section>
<div id="columns">
<nav aria-label="${escapeHtml(t.documents)}"><details id="list" open><summary>${escapeHtml(t.documents)}</summary>
${items || `<p>${escapeHtml(t.empty)}</p>`}
${out && `<details><summary>${escapeHtml(t.leftOut(leftOut.length))}</summary><ul>${out}</ul></details>`}
<p class="made">${escapeHtml(t.made(when))}</p>
</details></nav>
<main>
${articles}
</main>
</div>
<script type="module">${script}</script>
</body>
</html>
`;
}
