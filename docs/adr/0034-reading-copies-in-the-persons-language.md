---
id: "0034"
title: Agents read English, and rein read shows the person a translated copy
status: proposed
implementation: partial
date: 2026-12-28
related: ["0011", "0015", "0016", "0026", "0031"]
supersedes: []
superseded-by: null
refs: [src/prompt-copy.ts, src/persona-copy.ts, src/read/command.ts, src/read/collect.ts, src/memory/reviewer.ts, src/memory/review.ts, .rein/research/translate-docs-2026-12-28.md]
---
# ADR 0034: Agents read English, and rein read shows the person a translated copy

## Context

The user said: files an agent reads are best in English, files a person reads are best in that person's language. So rein's documents should have a translated mirror, and `rein read` should open the mirror where there is one. A cheap model could translate.

What exists:

- **Reading copies** (ADR 0016, section 3): a translation of a context file or a built-in persona, in `projects/<key>/copies/<lang>/`, outside the repository. rein writes its first line, with the hash of the English file, and marks a copy out of date. A session of the persona-creator writes the copy.
- **`rein read`** (ADR 0031): one HTML page with specs, research, notes, facts, boards and ADRs, each in the language it was written in.
- **A single model call with no tools,** as the account of whoever asks: the memory's review (`reviewerFor`, `askReviewer`). ADR 0016 refused such a call for copies, because it would have been a second way to start Claude. ADR 0026 has made that way since.

What tester-01 measured (`translate-docs-2026-12-28.md`; one run per file and model):

- Sonnet 5.6 at low effort: no serious defect in a spec of 8,000 words, 11 small ones, and no order followed once the tag around the document was random. About US$ 0.036 per 1,000 words at list price; on a claude.ai login it is plan usage. Haiku costs 13 times less, changed meanings, broke code blocks and refused a file.
- By sections it costs the same, and one section takes some 13 seconds.
- `claude -p` adds the account's e-mail to the request, so the output has to be checked for it.
- A program finds broken structure. It does not find a wrong meaning.

What this project has today: about 11,000 words of specs, 26,000 of research, 10,000 of notes, facts and context, and 160,000 of ADRs. At that price the first three are about US$ 1.70 once, and the ADRs about US$ 5.80.

That agents work better from English is the user's premise and ADR 0016's. Nobody measured it here.

## Requirements and quality attributes

- **One source of truth:** the English file. No agent reads a copy, and no search of an agent falls on one.
- **Never a silent wrong:** what is not translated, or no longer matches its source, says so, and the original is one click away.
- **Exact:** code, paths, commands, links and numbers are checked by rein, not trusted to the model.
- **No waiting to read:** the page opens at once with what there is.
- **Cost said before it is spent,** and none when nothing needs translating.
- **One mechanism** for every kind of copy.

## Options

**A. Copies in rein's private folder, made when the person runs `rein read`.** Extends what exists. Each person has their language, nothing enters git, and nothing is spent by itself. The first reading of a large project is partly in English for a few minutes.

**B. A mirror in the repository** (`.rein/pt-BR/specs/…`). Seen on GitHub and shared. But every search of an agent finds each text twice, a change of the source leaves a stale file in every branch, two people translating make conflicts, and the repository chooses one language for everybody.

**C. A background process that translates as files change.** Always ready. But boards, notes and specs change all day, so most of what is paid for is never read, and it spends while nobody looks.

## Decision

**A.**

### 1. Source and copy

- **The English file is the only source,** for agents and for changes. A copy is never sent to a model, as ADR 0016 says.
- A file already in the person's language (`textLang`) is shown as it is: no call, no copy. So a project written in Portuguese costs nothing.
- **A copy is not to be edited.** It is written read-only, and its first line says where the source is. rein keeps the hash of what it wrote: a copy that somebody changed is moved to `<name>.edited.md` beside it and named once, never overwritten in silence. That move never goes over a file that exists, nor through a link. To change a document, change the source, or ask an agent.

### 2. Where

`projects/<key>/copies/<lang>/<group>/<path>.md`, in both storage modes, where `<group>` is `specs`, `research`, `notes`, `facts`, `context-private`, `context-repo`, `persona-private` or `persona-repo`, and later `boards` and `adr`. The private folder and the repository may each have an `all.md`, so each has its folder. Context copies of the persona-creator's sessions are in `context/`: rein reads one there when its hash matches, and writes none. Built-in personas keep their `copies/<lang>/personas/`. What the user keeps for every project is no document of this one.

- Outside the repository, so no agent's search, index or `git status` shows them. Where a project keeps its documents in the private folder, `copies/` is beside them and not inside: no index lists it.
- **Every session rein starts is denied `Read` and `Edit`** on `<config>/copies`, `projects/*/copies` and `projects/<key>/copies`, with the pieces and the record of hashes in them. The persona-creator's joins them in step 6: until then it writes copies, and its guard lets it write no other file. Without the second, a session could write a text that the person reads as rein's. This stops a mistake, not a shell.
- Never in git. Somebody who wants to share a translation copies it.
- The existing test that looks for a marker of a copy in every composed prompt covers the new groups.

### 3. When, and what the person sees

`rein read`, for a person whose language is not English:

1. It writes the page at once: copies that match, and the English text of the rest, marked "English: not translated yet" or "English: changed since the translation".
2. It says in one line what it translates and what that uses, and starts: "Translating 6 documents to Portuguese (about 9,000 words, with your Claude plan, ana@example.com). You can read now; Esc stops." It names where the text goes: the account, or the host of the gateway. The e-mail stays in the terminal and never goes into the page. The first time in a project it waits five seconds after this line, so that Esc comes before the first piece is sent. On an API key it says the estimate in dollars. Before the first page, a copy that needs only pieces rein has, such as a renamed document's, is written with no question: nothing is sent.
3. It translates in this terminal, newest file first, one line of progress, and writes the page again at the end: "Reload the page". Esc or Ctrl+C stops it and keeps what is done.
4. The next time only what changed is translated.

**On by default** for a person whose language is not English: the user said that by default the documents "should be duplicated". The setup (ADR 0033) says so where it asks for the language. It asks, on a screen with the arrows, starting on "not now" and with "never in this project" as the third answer, in two cases:

- **The first time the text goes to a place** that is not the person's own claude.ai plan: a gateway, an API key, or a login that is billed by use or may be (the Claude Console's, Claude Enterprise's: only Pro, Max and Team are taken as a fixed price). A yes to a key is kept with the name of what gives it, never with anything made from the key, so it holds for a later key there: the question says so. The question names the host or the account, and says "including what these documents say about people and machines". The yes is kept with that place, so a new profile or address asks again, that of a cloud provider too, under 20,000 words too. The person's claude.ai account is named and not asked, since they wanted this by default. A login rein cannot name, such as a token in a variable, is asked about as a gateway is. A change to another claude.ai account asks once: a project's documents would go to another organisation.
- **Above 20,000 words at once,** with the number and the place.

`rein read --no-translate` turns it off for the project and `--translate` on again; the project settings of the menu have the same switch.

In the page, each translated document says "Translated by a model" and has a link to the original, which is an article of its own and links back. A section that stayed in English says so in its place. Voice and language marks follow the text shown.

With no terminal, from a session, or with `CI`, it translates nothing and shows the copies there are.

### 4. Fresh or not, by section

- A document is cut at headings of level 2, and where a piece is over 6,000 characters, at level 3 and then at empty lines, outside a list where that is enough, and never inside a code block. Pieces are not joined: joining would move every border after a change.
- Each translated piece is kept under the hash of what made it: the text without its code, the language, the model and the text of the prompt. So a change of code alone costs nothing. A piece whose two answers were refused is kept as that, or each `rein read` would pay for it again. Beside it is the hash of its own text, checked each time it is used: a piece that does not match is thrown away and made again. Without this, a changed piece would enter the next copy, and that copy would get a good hash. The copy of the document is its pieces put together, under rein's first line with the hash of the whole source.
- So a document is current when that hash matches, a changed one pays for its changed pieces, and a renamed one pays nothing. Pieces that no document has used for 30 days are deleted.

### 5. The call, the account and the cost

- One new module, `src/copies/translate.ts`, on what the review uses (`reviewerFor`; `askReviewer` gives its process part to both). Sonnet at low effort, no tools, no settings of the project, an empty folder, tester-01's prompt with a random tag in each call, no prompt cache (`DISABLE_PROMPT_CACHING=1`: the tag makes each call new, so a cache is paid for and never read), a time limit, and a limit on the size of the answer, all set in one place. Three calls at a time.
- **Account:** the person's own, or the project's profile, as the review does. A gateway whose profile names no Sonnet model translates nothing: rein says so, and the page stays in English. Never another account instead.
- **Ceiling:** nothing runs by itself, so there is no daily ceiling to set. Over 20,000 words at once it asks again with the number. While a team of the project runs and is at the stop level of its quota limit, it does not translate, and says why.

### 6. Exact and safe

Before the call, rein takes out each fenced code block and leaves a marker with a random part, so no code is sent or changed. A piece with code left in it, such as a block inside a quote, is not sent and stays in English. After the call, both texts are read with the Markdown reader of the page, and the piece is good only if:

- each marker is there once, in the same order, and no other; none of the prompt's random tags is left;
- headings with their levels, paragraphs, list items, table rows and columns are as many, in the same order;
- **block by block** (a paragraph, a list item, a table cell), the inline code, the addresses and the link targets are the same, and the numbers are the same in the same order. By piece it is not enough, nor in any order: "5 tries, 30 seconds" could become "30 tries, 5 seconds". Portuguese may change the separator of a number, and has to in "1,470", which reads there as 1.47;
- an address that is the visible text of a link is the same too, or it would say one place and lead to another;
- its length is 0.9 to 1.4 of the source, and for a piece under 300 characters at most the source plus 120;
- a block that says not, never, no, without or cannot has one of não, nunca, nem, nenhum, nenhuma, nenhuns, nenhumas, nada, ninguém, sem, jamais or tampouco. Text between double quotes in the source does not count: it is often a word of a program, kept in English. A lost "never" is the worst mistake; this sees about half of them (tester-01's trial), so it helps and guarantees nothing;
- it is not the source again, whole or in one of its blocks: a piece with more than a few words of prose that comes back unchanged was not translated;
- it has no e-mail or address that the source lacks, and no hidden character (`copyHardChars`).

**Then the whole document.** A piece that is right alone can still break it: a comment it leaves open takes the pieces after it, a link has its address in another piece, a paragraph falls out of its list. So rein reads the source and the joined copy whole, as the page does, and compares the shape, the code and where each link leads. A piece that breaks this goes back to English (`src/copies/join.ts`).

A "not" that was added, a last sentence that was dropped and a word taken in the wrong sense mostly pass all of this. One that fails is asked again once. If it fails again, that piece stays in English and says so. A call that fails twice holds back its own document and no other; the run ends when two documents fail in a row, or six pieces, as when a limit is reached. rein also puts back the empty lines at the borders, which the model drops.

- **Keys:** a file in which `keyLine` finds one is left out of the page already, and is not sent. rein looks at the whole file, before it is cut and before the code is taken out, as it is and again after `clean`: an invisible character would split a key. It knows the forms of well-known keys, not every password.
- **The project's own `.env`:** before a document is sent, rein also looks in it for the values of the project's `.env` — the same values the vault (ADR 0037) keeps out of a session, read on this machine and never printed — and holds back a document that carries one, as it does for a key, as it is or URL-encoded. A value that is not in the `.env` is not guessed at: a nameless high-entropy string would hold back whole documents for nothing. With no `.env`, or one rein cannot read, every document is sent as before.
- **Personal data** that a document holds goes to the account or gateway this project uses. That may not be the one that wrote the document: a member can have a profile of its own, or run on another program. So rein names the place.
- **Orders in a text** are translated like any sentence. A piece that obeyed one usually fails the checks; a call with no tools can do nothing else. What comes back is drawn as any document of the page, with everything escaped.
- **What no check finds is a wrong meaning.** So a copy approves nothing: reviews show the English text, as ADR 0015 says, and the page says a model translated it.

### 7. What language agents write in

- **In a team whose person has translation on, specs, research and notes are written in English,** whatever the team's language. The team's text (`blocks/<lang>/`) says it and gives the reason that is known: one source, translated for the person. It does not claim that agents work better. The person still gets every answer in their language. ADRs keep the project's rule until they are translated too (section 8), or a person would have no copy to read.
- With it off, as today: a person with no copy must be able to read what the team writes.
- A file that exists keeps its language: nobody translates a source.

### 8. The first version

pt-BR only, for specs, research, notes, facts, and the project's own context and personas.

- **Context and personas are new in the page.** ADR 0031 leaves `personas/` out because nobody had asked to read it there. The page gets a group "Instructions of the sessions", with the context files and the personas that this project has, from the repository and from the private folder. rein's built-in personas stay out: they are the same in every project, and `rein persona copy` makes their copies.
- **Today's copies are opened the same way.** A context copy that rein marked and that matches its source is shown, not made again. A copy of a project's own persona has no place today: it gets `copies/<lang>/persona/<name>.md`.
- A persona that has a file in the person's language in the project (`.rein/personas/pt-BR/`) is shown from it: a person wrote that one.

Later, each on its own: boards (a table is cut by rows, or one changed cell pays for all), ADRs (offered apart, with their size), other languages.

Context and persona copies then come from the same call, after the review kept the English file. The creator's session no longer writes them, so its edit guard loses those paths, and the deny rule of section 2 covers them.

## Alternatives considered

- **Haiku:** 13 times cheaper, but it changed meanings a person would act on, and no program catches that.
- **Whole files in one call:** same price; a small change pays for all, and one failure loses all.
- **Translate in the browser:** the page asks nothing of the network, by ADR 0031.
- **Wait for the translation before opening the page:** minutes the first time, for documents the person may not read.
- **Translate only the document the person opens:** the cheapest, but the page is a file with no process behind it. It returns with a server.
- **Both languages in one file:** every agent would pay for both, forever.

## Consequences

- Easier: agents work in one language and the person reads in theirs; the persona-creator's session has less to do and fewer files it may write.
- Harder: the page is about twice as large, as it holds both texts; the limits of ADR 0031 count the sources only.
- A term may be translated differently in two pieces. Not seen in the trial.
- A translation is one more place where a private document is, with mode 0600, in the folder where the document's own private files are. `rein project` commands that move or delete a project's files take the copies along.
- This changes how ADR 0016, section 3, makes a copy, not where it is, nor what it is for. Its first line stays, so existing copies are still recognised.
- No one-way door: everything here can be deleted and made again.

## Implementation plan

1. **Try the rest of the prompt, no product code (tester-01).** Done on 2026-12-28: 88 pieces of 10 files, Sonnet at low effort, one run, Portuguese only. Every check but the one of negations refused no good piece; that one refused 12, all false alarms, and 3 with the longer list and quotes left out, a list made on these same pieces. Pieces put together again were the same bytes. 115 seconds with three calls at a time, no limit reached.
2. **The pieces and the checks.** New `src/copies/pieces.ts`, `check.ts` and `join.ts`, pure. Tests: borders, code with headings inside, a piece that came back in English, each check with a text that breaks only it, and source equal to source after cutting and joining. Done on 2026-12-29. On the 88 real pieces of step 1 the checks refuse 6: 3 by the negations and 1 by the order of numbers, all good, and 2 with a thousand left as "1,470", which is wrong.
3. **The call and the store.** New `src/copies/translate.ts` and `store.ts`; the prompt also says to write thousands and decimals with the separators of the language, versions left as they are, and gives the words of this project that were taken wrong (a key is a secret, order as opposed to a wall, quoted lines); the process part of `src/memory/review.ts` moves to a shared file. The first part, `src/claude-call.ts`, is done. Tests with a stand-in `claude`: a good answer, two failures, a stop in the middle, a changed source, a stored piece that somebody changed, an edited copy with an `.edited.md` already there, a link in the way, a key split by an invisible character, the deny rules of each kind of session. **security-01 verifies.**
4. **`rein read`.** In two parts: the page with the copies there are, which sends nothing; then the translation, with its questions. Both done on 2026-12-29, with the switch in the project settings and the setup's line. By hand, with a claude.ai account: 3 documents, 5,550 words, under 50 seconds, one part of 21 left in English; the second run sent nothing. `src/read/collect.ts` (the group of context and personas), `command.ts`, `page.ts`, `render.ts`, `player/`, texts, docs. The switch in the project settings (`src/interactive.ts`) and the language line of ADR 0033's setup. Tests: no terminal, turned off, over 20,000 words, a new place after a yes, another claude.ai account, no e-mail in the page, HTML in a translated piece, Esc and Ctrl+C, a context copy that is there already, a project in Portuguese makes no call, the switch to the original with the keyboard. By hand: this project, with the time and usage it took.
5. **The language agents write in.** The block `blocks/en/team-documents-english.md`, given to the lead and to each member of a team in Portuguese whose project has the translation on, with the English spec template. Done on 2026-12-29.
6. **One mechanism.** Context and persona copies use the call; the paths leave the guard of the creator's session. **security-01 verifies.**

Steps 1 to 5 are the first version. The deny rule and the marker test go with step 3.

## Open questions

- Ask once per project, or on by default? Answered by the user's words, through the lead, 2026-12-28: on by default (section 3).
- Should the ADRs be in the first version? Proposed answer: no. They are three quarters of the words, mostly history, and the person can ask for them later.
- Should what a team already wrote in Portuguese be turned into English? Proposed answer: no; new files only.
- Does the user want the copies inside the repository after all, for people who read on GitHub? Proposed answer: not now, for the reasons under option B.
