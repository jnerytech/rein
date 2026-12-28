---
id: "0030"
title: "A session keeps its work through a compaction"
status: accepted
implementation: done
date: 2026-12-28
related: ["0016", "0021", "0023", "0024", "0028"]
supersedes: []
superseded-by: null
refs: ["src/compaction.ts", "src/claude-settings.ts", "src/hooks/compaction.ts", "src/git-status.ts", "blocks/en/compaction-summary.md", "https://code.claude.com/docs/en/hooks#precompact-output"]
---
# ADR 0030: A session keeps its work through a compaction

Accepted on 2026-12-28. The user approved the change; the lead accepted this form after the trial below, and the user can still change it.

## Context

When the context fills up, Claude Code replaces the conversation with a summary the model writes. In 158 compactions of this project's own sessions, 80% of the files edited just before and 72% of the last commit ids sent in messages were still in the summary. Some of what was missing no longer mattered.

Claude Code has a place on each side of it. What a `PreCompact` hook prints becomes instructions for the summary. What a `SessionStart` hook with the source `compact` prints enters the new context; rein already loads the project's notes there (ADR 0023).

**Tried with Claude Code 2.1.358 and a fake model**, in a single session: both texts arrive after `/compact`, after an automatic compaction and with `--repo-only`. What the user typed after `/compact` comes first, then the user's own hook, then rein's. With `--repo-only` the user's own hook stayed out.

**Tried with real models**, the default against ours. It is an indication, not proof: three summaries per side, and a conversation well below the 400,000 tokens at which rein's sessions compact.

- **One compaction** of a conversation of 92,000 tokens, Sonnet 5.6 and Opus 5.6: no measurable gain. The default kept almost everything, and ours lost nothing it had kept.
- **A second one on top of it**, Sonnet 5.6: a small gain. Of 51 items the default kept 45, 48 and 49, ours 50, 51 and 50. Of 15 changed files it kept 10, 12 and 15, ours all three times.
- The whole commit id was kept in 1 of 3 against 3 of 3. Part of that comes from the state of git printed after the first compaction, not from the instructions.
- A failed attempt was kept less often with ours: 1 of 3, against 2 of 3.
- A made-up token was copied by the default in one of three runs with Sonnet, never by ours. Too few to call it an effect.
- Our summaries are 18 to 20% longer and take 3 to 10 seconds more.

## Requirements and quality attributes

- Paths, ids, names, the user's words and what was already done outside survive better than today, above all when a session compacts more than once.
- A compaction is never blocked, and git does not hold the session for more than 3 seconds.
- The repository is not trusted: git runs nothing it names, and its names are data.
- A summary does not turn a teammate's request into the user's approval.
- Short: the vendor warns that additions to the summary's instructions can lose context.

## Options

1. **Instructions before, state of git after.** The model keeps what only the conversation has; git gives again what it knows better.
2. **Instructions only.** Less code, but a branch or a commit id would still depend on the model.
3. **A file each session keeps up to date.** Exact, but it costs a write at each step and one more thing to go stale. The notes already serve a pause.

## Decision

Option 1.

1. **The instructions are one constant text,** `blocks/en/compaction-summary.md`, in English (ADR 0016). It is an order to the model that writes the summary, so no name, branch or path goes in it. It does not repeat what the user typed, which Claude Code already passes, and says that other instructions win over it, except on keys and passwords.
2. **It asks for who said what:** an approval in the user's words with what it covers, everything else as information, and "not confirmed" for an action whose result was not seen.
3. **It asks to leave out the values of keys.** That lowers a risk and guarantees nothing, and the guides say so.
4. **After a compaction only, a second hook prints** the folder, the branch, the full commit id, how far it is from the base, and at most 60 changed files. The base is the team's for a member with a worktree, else the branch HEAD follows; where it follows none, or git cannot count, a line says so. A team session gets the state of its own folder; a single session, of the folder it is in by then. It is a hook of its own beside the one of the notes: it starts only when needed, and one that fails does not take the other along.
5. **Left out:** commit subjects, authors, remote addresses and other worktrees. The first are free text by others, an address may hold a token, and `--repo-only` promises nothing from elsewhere. So `--repo-only` changes nothing here.
6. **git is asked through `quietStatus`:** no file-system monitor, no hook, no content filter, nothing inside submodules, no lock on the index. Where `core.worktree` points at another folder, nothing is listed.
7. **Names are written as data:** between tags with a random part, control and direction characters and `<` `>` as escapes, each name cut at 200 characters and the list at 4,000.
8. **When git fails or is slow, it says that the state could not be read,** never that nothing changed. The list says that changes inside submodules were not looked at. The hook always exits 0.

**A member on opencode gets neither.** By its documentation, opencode summarises by itself and keeps about the last 15,000 tokens as they are. Its hook for this is a plugin's, and rein loads no plugin in a member. Not tried.

**How to know later:** after some days of use, count again over this project's real sessions, as was done for the 80% and the 72% (`.rein/research/compaction-and-prompt-guides-2026-12-28.md`).

## Alternatives considered

- **Options 2 and 3:** for the reasons above.
- **The state of git inside the instructions:** names from a repository would become part of an order.
- **Commit subjects in the state:** useful to read, but `git log` gives them, and they are where a stranger can write a sentence.

## Consequences

- After a `/compact`, Claude Code shows the instructions on the screen and keeps that output in the new context: about 250 tokens. An automatic compaction does not.
- With content filters off, a file of git-lfs that was only touched may be listed as changed.
- A name outside Latin letters is shown as escapes; `git status` shows it as it is.
- Where settings turn hooks off, nothing of this arrives.
- A session already open gets it when it is resumed.
- Easy to undo: two hooks and one text. No one-way door.

## Implementation plan

1. The two hooks, their text, the guides, and tests of each guard. Done.
2. A comparison with real models, with and without the instructions. Done, see Context.
3. The count over real sessions, after some days of use.

## Open questions

- Is a longer summary worth a small gain? Proposed answer: yes. Long sessions compact many times, and what one summary loses the next cannot bring back.
- Is the failed attempt lost more often because of the text? Proposed answer: three runs cannot tell. Look at it again if a session repeats what had failed.
- Should a member on opencode get the state of git too? Proposed answer: not until one was seen to lose its place.
