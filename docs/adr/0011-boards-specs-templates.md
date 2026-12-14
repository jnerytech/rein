---
id: "0011"
title: "Boards and specs per project in .rein/, with templates in files"
status: proposed
implementation: not-started
date: 2026-12-14
related: ["0003", "0005", "0006", "0007", "0008"]
supersedes: []
superseded-by: null
refs: ["src/storage.ts", "src/project.ts", "src/personas.ts", "src/team/run-factory.ts", "src/team/prune.ts", "personas/en/pm.md", "blocks/en/team-description.md"]
---
# ADR 0011: Boards and specs per project in .rein/, with templates in files

## Context

The user asked for three things (2026-12-14): boards in `.rein/`, specs in `.rein/`, and one standard
template for each, given to the pm.

**What exists today.**

- Storage has two modes (ADR 0007). `external` is the default: `readStorage` returns it when
  `.rein/config.json` is missing (`src/storage.ts:76-83`). In `repo` mode a new run keeps its board and
  specs in `<root>/.rein/runs/<run>/` (`src/project.ts:323`, `src/team/run-factory.ts:101-104`).
- `.rein/runs/` always has its own `.gitignore` (`*`) (`src/storage.ts:151, 160-174`).
- A `storage: repo` that came with the repository counts only after this machine confirms it
  (`storageSeen`, `src/project.ts:264-280`, ADR 0007 §2).
- The run records its folder as `options.workDir` (`src/shared/run-record.ts:126`). The board is
  `<workDir>/board.md` (`src/team/registry.ts:38`). `{{SPECS_DIR}}` is "`specs/` next to the board"
  (`src/personas.ts:443`).
- `rein team prune` deletes that folder (`src/team/prune.ts:169-180`), so boards and specs die with
  the run.
- Both templates are written inside the pm persona (`personas/en/pm.md`, section "In a team: board and
  short specs"). The pm has 1310 of its 1350 words in English (`tests/persona-structure.test.ts:42`).
- The pm works in the main checkout (`workspace: main`). That is also where devops merges
  (`personas/en/devops.md:44`).

**User decisions (2026-12-14)**, recorded as D1–D4 below:

1. Specs: per project, with one mode tracked by git in `.rein/specs/` and one mode ignored.
2. Board: either per run (archived at prune in `.rein/boards/<run>.md`) or one per project.
3. `repo` becomes the default storage in git projects. `rein project store external` stays.
4. Templates live in files: `templates/<lang>/board.md` and `spec.md` in the package, replaceable in
   `.rein/templates/`. rein writes the board from its template. The pm gets the spec template's path
   through a placeholder. The spec gains `run` and `task`, and the board gains "Open questions". The
   persona keeps only the rules.

No users yet: no migration.

## Requirements and quality attributes

- **Specs outlive runs.** Numbering `SP-NN` runs across the whole project.
- **Everyone reads the same board and specs live**, members in worktrees included (ADR 0007 §4).
- **Tracked specs reach git without dirtying the main checkout** where devops merges.
- **Two teams never overwrite one project board.**
- **The pm persona shrinks.** Templates leave its prompt.
- **Safe defaults.** Nothing is committed unless the user chose tracked specs.

## Decision

### 1. `repo` is the default in git projects (D3)

- `readStorage` returns `repo` when `config.json` is missing or has no `storage` key **and** the
  project is a git repository. Outside git, the default stays `external`: there is no repository to
  hold `.rein/`.
- `storageSeen` and the "this repository asks…" line go away. They guarded `storage: repo` from a
  cloned repository, and `repo` is now the default anyway. A file that says `external` needs no
  confirmation, as today.
- `rein project store external` writes `storage: external`, as today.
- The lead's setup question (ADR 0007 §6c) becomes only "should git ignore `.rein/`?". It is asked
  when the project has no `.rein/config.json`.

### 2. Where each file lives

| File | `repo` (default in git) | `external` |
|---|---|---|
| Specs | `<root>/.rein/specs/SP-NN-<slug>.md` | `projects/<key>/specs/` |
| Board, per run (default) | `<root>/.rein/runs/<run>/board.md` | `<stateDir>/<run>/board.md` |
| Board archive, after prune | `<root>/.rein/boards/<run>.md` | `projects/<key>/boards/<run>.md` |
| Board, per project | `<root>/.rein/board.md` | `projects/<key>/board.md` |
| Project templates | `<root>/.rein/templates/board.md`, `spec.md` | the same (they are part of the repository) |

- `<root>` is the main checkout (`contextRoot`), as for every `.rein/` path (ADR 0007 §4). Every path
  in a prompt is absolute. A member in a worktree reads the live file in the main checkout.
- Boards are always ignored by git, in both board modes: they change on every status update (ADR 0007
  rejected a tracked board). rein writes `.gitignore` (`*`) in `.rein/runs/`, `.rein/boards/` and,
  for a project board, a rule for `.rein/board.md` in `.rein/.gitignore` (see §3).
- The run records where its board and specs are, fixed at its start, as `workDir` is today:
  `options.board` (absolute file) and `options.specs` (absolute folder). `options.workDir` stays
  only as the folder that prune archives and deletes. Switching modes later does not move a running
  team's files.

### 3. Specs: tracked or ignored (D1)

**The setting.** `.rein/config.json` gains `"specs": "ignored" | "tracked"`. **Default: `ignored`.**
Tracked specs mean commits on the base branch, which should be a choice.

**The command**, next to the storage mode:

```
rein project store [repo|external] [--gitignore|--no-gitignore] [--specs ignored|tracked] [--board run|project]
```

- With no argument it prints the current state, now with the specs and board lines.
- `--specs tracked` is refused in `external` mode and outside git: there is nothing to track.
- Both flags are refused while a team of this project runs, as a mode switch is (ADR 0007 §7.0).
- The menu's "Project settings" (ADR 0007 §6b) gains two items: "Specs in git: yes/no" and "Board: one
  per team / one per project".

**How git sees `.rein/specs/`:**

- `ignored`: rein writes `.rein/specs/.gitignore` with `*`, as for `.rein/runs/`.
- `tracked`: rein removes that file, if it is rein's own. When `.rein/` itself is ignored by rein's
  `.rein/.gitignore` (ADR 0007 §3), rein rewrites that file as `*`, `!specs/`, `!specs/**`. If a
  user-written rule ignores `.rein/`, rein refuses and names the rule (`ignoreRule`).
- Switching from `tracked` to `ignored` leaves files that git already tracks. rein says to run
  `git rm --cached -r .rein/specs` and commit, as ADR 0007 does for files that leave a tracked `.rein/`.

**Who commits a tracked spec: the pm, in the main checkout, only its spec files.**

- The pm writes every spec at the absolute path in the main checkout, in both modes. So members see a
  spec as soon as it is written, with no merge in between.
- In `tracked` mode, when a spec is ready (before the task that uses it is assigned), the pm commits
  it alone: `git add <spec>` then `git commit -m "<message>" -- <spec>`. The pathspec commits only
  that file, even if devops has staged other changes.
- During a merge, git refuses a partial commit. The pm waits and tries again after devops finishes.
- Devops pushes these commits with the rest, with the user's approval as today.
- The pm's text for this comes from a block, `team-specs-tracked`, that rein adds only in tracked
  mode. So ignored-mode teams pay no words for it.

### 4. Board: per run or per project (D2)

**The setting.** `.rein/config.json` gains `"board": "run" | "project"`. **Default: `run`.**

**Per run** (today's place):

- At prune, rein moves `board.md` to `.rein/boards/<run>.md` (external: `projects/<key>/boards/`),
  then deletes the run folder as today. `prune --discard` deletes it without archiving.
- The archive is never deleted by any cleanup, like `adr/`.

**Per project:**

- One board, `.rein/board.md`, kept across runs. Task and decision IDs continue across runs.
- **Only one running team uses it at a time.** At start, rein looks for an active run of the same
  project (`sameProject` and `isRunActive`, as ADR 0007 §7.0) whose `options.board` is the project
  board.
  - If there is one, the new team gets a run board instead, and rein prints one line: "the project
    board is in use by team X: this team uses `<path>`".
  - This never blocks a start, and two teams never write one file.
- Prune does not touch the project board.

### 5. Templates in files (D4)

**Where they live, first match wins:**

1. `<root>/.rein/templates/board.md` and `spec.md`: the project's own, in any language.
2. `templates/<lang>/board.md` and `spec.md` in the package, in the team's language. If that language
   has none, the English one is used.

`package.json` `files` gains `templates`.

**How they are used.**

- **Board:** at team start, if the board file does not exist, rein writes it from the template. It
  replaces `{{RUN}}` and `{{DATE}}`. The pm fills in the rest. A project board is written once.
- **Spec:** the pm reads the template file. A new placeholder, `{{SPEC_TEMPLATE}}`, gives its absolute
  path. Templates never enter the system prompt, so they cost no prompt words.
- `{{SPECS_DIR}}` comes from `options.specs`, no longer from "next to the board". Outside a team, it
  stays the plain words of today (`src/personas.ts:413-415`).

**The board template** (en; pt-BR has the same structure):

```markdown
# Board: {{RUN}}, <goal in one line>
Flow: <who does what, in order> · Done: <checks> · Status: todo · doing · review · integrating · done · blocked · dropped

| ID | Task | Spec | Owner (now) | Status | Note |
|---|---|---|---|---|---|

## Decisions

## Open questions

## Backlog
```

**The spec template:**

```markdown
---
id: SP-NN
title: <title>
size: S | M | L
priority: <n>
depends: []
run: <run>
task: <board ID>
---
# SP-NN <title>
**Responsibility:** <one sentence, no "and">
**Decisions:** <board IDs>
## Problem
## Current state (checked)
## Behaviour (EARS)
R01 (D1) When <trigger>, the <system> shall <response>.
R02 If <unwanted condition>, then the <system> shall <response>.
## Out of scope
## Open questions
```

- `run` and `task` replace `board`. A spec now outlives its run, so it names the run and the task it
  was written for.
- In a project board, `run` is still the run that wrote the spec.

**The pm persona keeps only the rules.** Its section becomes, in short:

- keep the board in `{{BOARD}}`, in the format rein wrote there;
- write specs in `{{SPECS_DIR}}`, named `SP-NN-<slug>.md`, numbered after the highest one there, from
  `{{SPEC_TEMPLATE}}`;
- the current bullet rules (criteria in the spec, owner now, decision IDs, listed statuses only,
  version on integration, status only on the board).

This frees about 180 words. The pm's cap in `tests/persona-structure.test.ts:42` goes down to the
standard 1000 if the text fits, or to the new length rounded up.

### 6. Texts

| Where | en | pt-BR |
|---|---|---|
| team blocks (`team-description`, `team-preamble`) | Short specs: {{SPECS_DIR}} (written by the pm). | Specs curtas: {{SPECS_DIR}} (escritas pelo pm). |
| `store` status | Specs: {{MODE}} in git, in {{DIR}}. · Board: one per team · Board: one per project | Specs: {{MODE}} no git, em {{DIR}}. · Board: um por equipe · Board: um por projeto |
| board fallback | The project board is in use by team {{RUN}}: this team uses {{PATH}}. | O board do projeto está em uso pela equipe {{RUN}}: esta equipe usa {{PATH}}. |
| prune | Archived the board of {{RUN}} in {{PATH}}. | Board de {{RUN}} arquivado em {{PATH}}. |
| tracked → ignored | Git still tracks the specs already committed: run git rm --cached -r .rein/specs and commit. | O git ainda versiona as specs já commitadas: rode git rm --cached -r .rein/specs e faça o commit. |

`{{MODE}}` is "tracked"/"ignored", "versionadas"/"ignoradas". The `team-specs-tracked` block says, in
both languages, the two commands of §3 and "commit only your spec files".

## Alternatives considered

- **Tracked specs committed by the pm from its own worktree.** It is clean in git, but members see a
  spec only after devops merges it, and every spec adds a merge. Rejected for latency.
- **Tracked specs committed by devops at integration.** One committer, but the spec reaches git late,
  only with its task, and devops would need to tell spec files apart from anything else left in the
  main checkout.
- **Project board split into one section per run.** Two pms would still write the same file, and an
  edit could still overwrite another's. Rejected: the fallback gives each team its own file.
- **A lock that refuses the second team.** It is safe, but it blocks work for a file. The fallback
  never blocks.
- **Templates in a block injected into the prompt.** The words would still be in every pm prompt, and
  the project could not replace them without a persona override.
- **A user layer for templates** (`~/.config/rein/templates/`), like personas. Not asked for. It can be
  added later without changing anything here.

## Consequences

- **Easier:** specs are a project's product record, and with `tracked` they are reviewed in git like
  ADRs. A board can last across teams. The pm prompt is shorter. A project can set its own formats.
- **Harder:** the pm commits on the base branch in tracked mode, the only role besides devops that
  does. It is limited to its spec files by the pathspec. A git project now gets `.rein/` on its first
  team. With `.rein/` not ignored, the user sees `.rein/context` and `.rein/adr` in `git status` and
  decides whether to commit them.
- **One-way doors:**
  - The default `repo` puts files in the user's repositories. Flipping back later leaves `.rein/`
    folders behind.
  - Tracked specs in git history cannot be taken back.
  Both are user decisions (D1, D3).
- **Run record:** `options.board` and `options.specs` are new. With no users, they are written by
  every new run, with no version change in today's version 3. ADR 0008's version 4 lists them as
  required when it is implemented.

## Implementation plan

Each step ships alone. Gate for each: `npm run typecheck`, `npm test`, `npm run build`.

1. **`repo` by default in git projects.** `readStorage` and `projectStorage` change. `storageSeen`
   and its line go. The setup block keeps only the gitignore question (en and pt-BR). Tests: a git
   project without `config.json` is `repo`; a folder outside git is `external`; `external` in the
   file wins. README "Project files".
2. **Board and specs paths in the record.** `createRun` writes `options.board` and `options.specs`.
   Specs move to the project folder of §2. `{{SPECS_DIR}}` reads `options.specs`. The team blocks and
   `src/manual.ts:28-29` change. Tests: a new run's specs path is per project in both modes; a member
   in a worktree gets the main checkout's absolute path.
3. **Templates.** Add `templates/en|pt-BR/board.md` and `spec.md`, the lookup, the board written at
   start, and `{{SPEC_TEMPLATE}}`. Trim the pm personas in both languages and lower the cap. Tests:
   the project template wins; the language falls back to en; an existing board is not overwritten;
   en and pt-BR templates have matching headings.
4. **Board archive at prune.** Tests: prune moves the board to `boards/<run>.md`; `--discard` does
   not; `.rein/boards/.gitignore` is written.
5. **`--board project`.** Config key, `store` flag, the fallback at start. Tests: the second active
   team gets a run board and the line; a stopped team frees the board.
6. **`--specs tracked`.** Config key, `store` flag, the `.gitignore` handling of §3, and the
   `team-specs-tracked` block. Tests: each `.gitignore` case, including the refusal on a user rule;
   the block appears only in tracked mode.
7. **Menu.** The two items under Project settings, texts in `src/menu-texts.ts` (en and pt-BR).
8. **Docs, in the same commits.** README "Project files" and "Teams"; the devops persona's `git clean`
   line names `.rein/board.md` and `.rein/specs/` too.

## Open questions

- Should the default stay `ignored` for specs? Proposed answer: yes. Tracked means commits on the base
  branch, which the user should opt into per project.
- Should the default board stay per run? Proposed answer: yes (the lead's recommendation too). A
  project board fits a project with one team at a time.
- When `repo` becomes the default, should `.rein/` be ignored by default in a project that has no
  `config.json` yet? Proposed answer: no. The lead's setup asks. Without an answer, `.rein/` is
  tracked, so `git status` shows the new files and the user decides.
- Should the pm number specs by reading the folder, or should rein give the next number? Proposed
  answer: the pm reads the folder. Two pms at once is rare, and a duplicate number is visible in review.
