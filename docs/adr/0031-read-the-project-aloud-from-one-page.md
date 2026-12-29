---
id: "0031"
title: "The project's documents are read, and heard, from one HTML file"
status: accepted
implementation: done
date: 2026-12-28
related: ["0011", "0020", "0023"]
supersedes: []
superseded-by: null
refs: ["src/read/command.ts", "src/read/collect.ts", "src/read/render.ts", "src/read/page.ts", "src/read/code-block.ts", "src/read/text-lang.ts", "player/player.js", "player/player.css"]
---
# ADR 0031: The project's documents are read, and heard, from one HTML file

Accepted on 2026-12-28. The user approved the change; the lead accepted this form, and the user can still change it.

## Context

Specs, research, notes, boards and ADRs are Markdown files, some of them in hidden folders, and often on a machine reached by SSH. The user wants to open them in a browser, read them, hear them, and practise by speaking along or repeating. Code is part of the text.

What the research of the same day found, from sources and not from listening:

- A browser speaks by itself (`speechSynthesis`), with voices that depend on the browser and the system. Some of them send the text to their maker. Not every voice says which word it is at, and the Google voices of Chrome stop after about 14 seconds.
- Those who hear code every day want little punctuation and the changes of depth. Reading it symbol by symbol is called unusable.
- No ready server of Markdown folders reads by sentence, and each shows the whole folder.

## Requirements and quality attributes

- **Private:** the page asks nothing of the network, and no text leaves the machine unless the person picks a voice that sends it.
- **Safe with a repository of a stranger:** nothing in a document runs, and no file outside the listed folders enters the page.
- **Works everywhere:** over SSH, on a phone, with no voice, with no script, with a screen reader.
- **Small:** no new runtime dependency.

## Options

1. **One HTML file, made by a command.** Copied like any file. It is a picture of a moment: made again to be current.
2. **A local server.** Always current, but it needs a port, a key in the address, checks of `Host` and `Origin`, and a tunnel over SSH.
3. **A neural voice shipped or fetched by rein.** 60 MB and more per voice, licences to study, and no source shows a good Brazilian Portuguese voice with word times in a browser.

## Decision

Option 1. A server can use the same page later.

### 1. The command

`rein read [--lang LANG]` writes the page, says where it is and what was left out, and stops. It does not open a browser. Over SSH it also prints the `scp` line.

- The file is `<state folder of rein>/read/<project key>.html`: outside the repository, folder 0700, file 0600, written whole under another name and renamed. On native Windows the mode protects nothing.
- A browser installed as a snap cannot open a hidden folder of the home. On Linux without SSH a line says so and gives the `cp` command.
- There is no option for another place: a copy does the same, and rein does not have to judge what is there or whether git would commit it.

### 2. What enters

An allow list, each folder as `projectPaths` gives it: specs, research, the sessions' notes, the facts of `memory/facts` (accepted here or not, as the page's heading says), the board of each recorded run and the shared one, the boards kept from deleted runs, and the ADRs. Only regular `.md` files, with no link in any part of the path below the project's root or the private folder.

- **Never opened:** the rest of `runs/`, `worktrees/`, `config.json`, `personas/` (since ADR 0034, section 8, this project's context files and personas are read), `teams/`, memory candidates and archive. The two indexes of the notes stay out too: the page has its own list.
- **Left out and named, without the line or the value:** a file where `keyLine` finds what looks like a key. It knows some formats only, so the guides do not promise that no key is there.
- **Limits:** 1 MB per file, 500 files, 10 MB in all. What passes a limit is named.

### 3. The shape between the collector and the page

`src/read/page.ts` declares it:

```ts
export type ReadLang = 'en' | 'pt-BR';
export type ReadGroup = 'specs' | 'research' | 'notes' | 'facts' | 'boards' | 'adrs';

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
  /** Safe HTML, see below. */
  html: string;
}

export interface LeftOut { path: string; why: 'key' | 'size' | 'count' | 'unreadable' }

export interface ReadInput {
  /** The project's name, plain text. */
  project: string;
  made: Date;
  /** The language of the page's own words. */
  lang: ReadLang;
  documents: readonly ReadDocument[];
  leftOut: readonly LeftOut[];
}

/** The whole file, ready to write. */
export function readPage(input: ReadInput): string;
```

**`html` is made by rein, never copied from a document.** Its elements are `h1` to `h6`, `p`, `ul`, `ol`, `li`, `blockquote`, `table` and its parts, `hr`, `br`, `strong`, `em`, `del`, `code`, `a`, `input type="checkbox" disabled`, and what `codeBlockHtml` returns.

- HTML in the Markdown is shown as text. An image becomes its alternative text and its address.
- A link is `http:` or `https:`, parsed by `URL`, with `rel="noopener noreferrer"`; its address is visible unless the text is exactly the address as `URL` writes it. A relative link to a document of the page becomes `#d3`. Any other becomes text.
- An `id` is made from the document's: `d3-h7`. No `style`, `class`, `on…` or `data-…` outside a code block.
- `lang` goes on a `p` or `li` whose `textLang` differs from the document's.
- The first heading, when it is the title, stays in `html`; the page adds no other.
- Control, invisible and direction characters are written as escapes, in code too.
- What a page would hide is shown: frontmatter as a code block, a link's definition and title as text, and the rest of the line that opens a code block.
- A document the parser fails on becomes one `<pre>` with its text. So does one with a line that opens a hundred lists or quotes, which the parser takes long over.

**Two helpers for the renderer:** `codeBlockHtml(code, info, lang)` of `src/read/code-block.ts` gives a whole code block, and `textLang(text)` of `src/read/text-lang.ts` gives `en`, `pt-BR`, or nothing when it cannot tell.

### 4. The page

- **Every document is in the body,** in an `<article>`. The script shows one at a time; without it all are shown, one after the other.
- **Policy,** as the first element after the character set: `default-src 'none'; script-src 'sha256-…'; style-src 'sha256-…'; base-uri 'none'; form-action 'none'`. The script reads the documents as nodes and text, and writes no HTML.
- **The player is plain JavaScript,** `player/player.js`, checked by TypeScript and read when the page is made. It keeps nothing between visits.
- **The marks change nothing in the document:** they are ranges (CSS Custom Highlight), so a screen reader finds the text as it was. A browser without them plays with no mark.

### 5. The voice

- One sentence at a time, and a long one in parts of about 10 seconds. The sentence is marked with every voice; the word, when the voice says where it is.
- Nothing is spoken before the person asks. Every utterance names its voice.
- The first voice is one the browser declares local. An online one is only used once the person picked it and confirmed a notice that the text leaves the machine. Nothing changes to an online voice by itself. What is local is the browser's word, not a proof.
- With no local voice, the page says so and lists the others. With no voice at all, the page stays one to read.
- **Training:** a pause after each sentence, as long as the sentence and a little more, to repeat it; or each sentence three times, to speak along.

### 6. Code

- By default a block is announced: its language and number of lines. Line by line and skipping are choices.
- **Line by line** exists for TypeScript and JavaScript, in a block with no line over 1,000 characters. Names are split into words, symbols are said by name, and the depth only when it changes. The words are prepared when the page is made (`src/read/code-block.ts`), in the document's language. Any other language is announced.
- A screen reader gets the code as written, in a block with a name that the keyboard can reach.

## Alternatives considered

- **@readium/speech:** covers voices and marks, but five dependencies and 286 KB for what fits in one script.
- **Marks as `<span>`:** works in older browsers, but it splits the text a screen reader reads.
- **Opening the browser:** often there is none on the machine, and one more program to start. Later, if asked.
- **A summary of each code block by a model:** costs money and sends code out.

## Consequences

- A person hears and practises with any project, with nothing installed.
- No test in the repository guards the rule on online voices, because it needs a browser. Whoever changes `utter`, `mayUse` or `listVoices` in `player/player.js` tries it again by hand: a picked voice that turns online, and an online voice with the address of a local one, must not speak without a yes.
- The quality of the voice is the browser's. No one listened to it before this was built.
- The page is as old as the last `rein read`, and a copy of it goes without the protection of the original.
- Every decision here can be undone: nothing else reads the page or depends on its shape.

## Implementation plan

1. The shape, the two helpers and the page with its player (`src/read/page.ts`, `page-texts.ts`, `code-block.ts`, `text-lang.ts`, `player/`), with their tests. Architect.
2. Collecting and rendering (`src/read/collect.ts`, `render.ts`), with `marked` at an exact version bundled into `dist/read/marked.js` and its licence beside it. Developer.
3. The command, the menu and the help (`src/read/command.ts`). Developer.
4. The guides in both languages. Tech writer.
5. A check in a real browser, by hand on a machine of the team and not in GitHub Actions: a hostile document runs nothing and asks nothing of the network, and an online voice is never the first.

## Open questions

- Is the voice good enough where the user listens? Proposed answer: they hear it when they can; if not, another browser first.
- Should the page remember the speed and the voice? Proposed answer: not now, because files opened from disk may share that storage.
