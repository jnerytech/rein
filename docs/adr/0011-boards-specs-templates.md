---
id: "0011"
title: "Boards and specs per project in .rein/, with templates in files"
status: accepted
implementation: done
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
  (`storageSeen`, `src/project.ts:264-280`, ADR 0007 §2). This guards **writing**, not reading: layer
  3 is read in every mode (`src/context.ts:124`). Without it, a repository could make the lead write
  the user's context, and the architect its ADRs, into tracked files that a later `git add -A`
  pushes to someone else (ADR 0007, review B2).
- The run records its folder as `options.workDir` (`src/shared/run-record.ts:126`). The board is
  `<workDir>/board.md` (`src/team/registry.ts:38`). `{{SPECS_DIR}}` is "`specs/` next to the board"
  (`src/personas.ts:443`).
- `rein team prune` deletes that folder (`src/team/prune.ts:169-180`), so boards and specs die with
  the run.
- Both templates are written inside the pm persona (`personas/en/pm.md`, section "In a team: board and
  short specs"). The pm has 1310 of its 1350 words in English (`tests/persona-structure.test.ts:42`).
- The pm works in the main checkout (`workspace: main`). That is also where devops merges
  (`personas/en/devops.md:44`).

The user's decisions are listed under "Decided after review". No users yet: no migration.

## Requirements and quality attributes

- **Specs outlive runs.** Numbering `SP-NN` runs across the whole project.
- **Everyone reads the same board and specs live**, members in worktrees included (ADR 0007 §4).
- **Nothing of the user's reaches git unless the user chose it on this machine.**
- **Tracked specs reach git without disturbing the main checkout** where devops merges.
- **Two teams never write one project board.**
- **The pm persona shrinks.** Templates leave its prompt.

## Decision

### 1. `repo` by default in git projects, `.rein/` ignored until this machine chooses to track it

- `readStorage` returns `repo` when `config.json` is missing or has no `storage` key **and** the
  project is a git repository. Outside git, the default stays `external`.
- **`.rein/` starts ignored.** Before rein writes anything under `<root>/.rein/`, it makes sure
  `.rein/.gitignore` exists. If it is missing **and this machine has no `tracking.rein`**, rein
  writes it with `# Written by rein` and `*`. The file ignores itself, so it stays on this machine
  and never reaches the repository. Once the user chose to track `.rein/`, rein never writes it back.
- **Tracking is a choice made on this machine.** `project.json` (outside the repository, per project
  key) gets `tracking: { rein?: true, specs?: true }`. It replaces `storageSeen`.
  - `rein project store --no-gitignore`, or the menu, removes rein's `.rein/.gitignore` and records
    `tracking.rein`. The lead's setup asks the user and runs that command with the answer.
  - `rein project store --specs tracked` records `tracking.specs` (§3).
  - A repository cannot set either: a fresh clone gets a new project key with neither.
- **Where context and ADRs are written** depends on what git does with `.rein/` (`ignoreState`,
  `src/storage.ts:125`):

  | State of `.rein/` | Context and ADRs go to |
  |---|---|
  | `ignored` | `.rein/context`, `.rein/adr` (absolute, in the main checkout) |
  | `tracked` or `ignored-tracked`, with `tracking.rein` | `.rein/context`, `.rein/adr`, as in ADR 0007 |
  | `tracked` or `ignored-tracked`, without `tracking.rein` | the private places, `projects/<key>/context` and `adr` |

  Without `tracking.rein`, rein has already written its `.rein/.gitignore`, so `tracked` or
  `ignored-tracked` appear only in a clone that commits files under `.rein/`.
  The last row is that clone: a repository that tracks `.rein/` on purpose. rein writes nothing of the
  user's there until the user chooses. It prints one line, once per process: "This repository keeps
  .rein/ in git: rein keeps your context and ADRs outside it until you run rein project store
  --no-gitignore."
- Boards, archives and ignored specs always go into `.rein/`: each of their folders also carries its
  own `.gitignore` (`*`), whatever `.rein/` does.
- `storage: repo` in a repository's `config.json` needs no confirmation any more: with the rules above
  it can no longer make rein write into tracked files. `rein project store external` writes
  `storage: external`, as today.
- **The lead's setup question** (ADR 0007 §6c) becomes: "rein keeps this project's files in `.rein/`,
  ignored by git. Should git track `.rein/`, so the team shares the context and ADRs?" Default: no.
  It is asked when this machine has no `tracking.rein` and the project has no context yet.

> **Amended (2026-12-14), while implementing step 1:**
> - rein also writes `.rein/.gitignore` when a session opens in a `repo` project: the session is given
>   paths under `.rein/` and writes there itself. `--print-cmd` writes it too, and nothing else: the
>   command it prints opens the same session.
> - A bare repository has no checkout to hold `.rein/`, so its default is `external`.
> - `rein project store repo` gathers the context and ADRs kept outside into `.rein/`, even when the
>   mode is `repo` already. It never moves the files of a tracked `.rein/` out of a clone that chose
>   nothing.
> - A link at `.rein/context` or `.rein/adr` keeps the context and ADRs outside.

> **Amended (2026-12-25):** where git would see it in `.rein/`, the context rein keeps outside the repository no longer
> goes there with `rein project store repo` by itself: it may be private on purpose. rein names the files and asks in a
> terminal; with none, or from inside a session, they stay. `--no-gitignore` does not suggest the move, and names the
> context and persona files of `.rein/` that git does not track yet, with no question, as they enter git at the next commit. ADRs
> move as before, and with `.rein/` hidden from git nothing changes. The memory's facts are asked about in the same
> question (ADR 0026, section 1).

### 2. Where each file lives

| File | `repo` (default in git) | `external` |
|---|---|---|
| Specs | `<root>/.rein/specs/SP-NN-<slug>.md` | `projects/<key>/specs/` |
| Board, per run (default) | `<root>/.rein/runs/<run>/board.md` | `<stateDir>/<run>/board.md` |
| Board archive, after prune | `<root>/.rein/boards/<run>.md` | `projects/<key>/boards/<run>.md` |
| Board, per project | `<root>/.rein/board/board.md` | `projects/<key>/board/board.md` |
| Project templates | `<root>/.rein/templates/board.md`, `spec.md` | the same (they are part of the repository) |

- `<root>` is the main checkout (`contextRoot`), as for every `.rein/` path (ADR 0007 §4). Every path
  in a prompt is absolute. A member in a worktree reads the live file in the main checkout.
- Boards are always ignored by git, in both board modes: they change on every status update (ADR 0007
  rejected a tracked board). rein writes `.gitignore` (`*`) in `.rein/runs/`, `.rein/boards/` and
  `.rein/board/`. It never edits `.rein/.gitignore` for a board.

> **Amended (2026-12-14), while implementing step 2:** a repository can commit its own `.gitignore` in
> `.rein/specs/` or `.rein/runs/`. When the one there does not ignore everything, rein does not use
> that folder: the specs or the board go to the private folder, and rein says so.

- In external mode, prune moves the board from the state root (`<stateDir>/<run>/`) to the config
  root (`projects/<key>/boards/`).
- Archives and specs are never deleted by any cleanup, like `adr/`. A storage switch (ADR 0007 §7)
  moves specs, archives and the project board with the context and the ADRs, with the same copy,
  check and delete steps.
> **Amended (2026-12-25):** research reports have a place of their own: `<root>/.rein/research/`, or
> `projects/<key>/research/` in `external`. They follow the rules of the ignored specs (their own `.gitignore`,
> moved by `rein project store`, kept by prune), are named `YYYY-MM-DD-<subject>.md` and have no index. The
> researcher writes them.

> **Amended (2026-12-14), while implementing step 4:**
> - A run id is used again once its run is pruned, so an archive whose name is taken gets
>   `<run>.2.md`, `<run>.3.md`, and so on. No archive is written over.
> - A board that is still what the template gave is not archived: it holds nothing.
> - When the project folder of a run is gone, its board goes to `projects/<key>/boards/`.
> - A storage switch from inside the caller's own team leaves the specs and the project board where
>   they are, and says so. A team resumed after a switch reads the specs from their new folder when
>   the recorded one holds nothing.

- The run records where its board and specs are, fixed at its start, as `workDir` is today:
  `options.board` (absolute file) and `options.specs` (absolute folder). `options.workDir` stays
  only as the folder that prune archives and deletes. Switching modes later does not move a running
  team's files.

### 3. Specs: ignored or tracked (D1)

**The setting.** `.rein/config.json` gains `"specs": "ignored" | "tracked"`. **Default: `ignored`**
(D5). Specs are tracked only when the file says `tracked` **and** this machine has
`tracking.specs`. Otherwise they are ignored, and `rein project store` says why.

**The command**, next to the storage mode:

```
rein project store [repo|external] [--gitignore|--no-gitignore] [--specs ignored|tracked] [--board run|project]
```

- With no argument it prints the current state, now with the specs and board lines.
- `--specs tracked` is refused in `external` mode and outside git: there is nothing to track.
- Both new flags are refused while a team of this project runs, as a mode switch is (ADR 0007 §7.0).
- The menu's "Project settings" (ADR 0007 §6b) gains two items: "Specs in git: yes/no" and "Board: one
  per team / one per project".

**How git sees `.rein/specs/`:**

- `ignored`: rein writes `.rein/specs/.gitignore` with `# Written by rein` and `*`.
- `tracked`: rein removes that file. When `.rein/` itself is ignored by rein's `.rein/.gitignore`,
  rein rewrites that file as `# Written by rein`, `*`, `!specs/`, `!specs/**`. If a rule the user
  wrote ignores `.rein/`, rein refuses and names the rule (`ignoreRule`).
- **Which `.gitignore` files are rein's:** every file rein writes starts with the line
  `# Written by rein`. rein recognises its own by that first line, not by the rest. So
  `--no-gitignore`, a mode switch and the refusal above treat the `*` file and the `!specs/` variant
  alike. A file without that line is the user's: rein never edits or deletes it.
- Switching from `tracked` to `ignored` leaves files that git already tracks. rein says to run
  `git rm --cached -r .rein/specs` and commit, as ADR 0007 does for files that leave a tracked `.rein/`.

**Who commits a tracked spec: the pm, in the main checkout, only its spec files (D8).**

- The pm writes every spec at the absolute path in the main checkout, in both modes. So members see a
  spec as soon as it is written, with no merge in between.
- In tracked mode, when a spec is ready (before the task that uses it is assigned), the pm commits it
  alone:
  1. **Check first** that no merge, rebase or cherry-pick is in progress:
     `git rev-parse -q --verify MERGE_HEAD`, and the same for `REBASE_HEAD` and `CHERRY_PICK_HEAD`.
     If any exists, wait and try later. Otherwise `git add` would put the spec in devops' merge commit.
  2. `git add <spec>`, then `git commit -m "<message>" -- <spec>`. The pathspec commits only that
     file, even if other changes are staged.
  3. If git says `index.lock` exists, devops is using git: try again a little later. If the commit is
     refused after the add, run `git restore --staged <spec>` and try later.
- These commits move the base branch. Devops cannot count on a fast-forward when it integrates a
  member's hash: it merges in the project's style (`personas/en/devops.md:44`). The devops persona
  gains one line saying the base can move between "ready" and the merge.
- Devops pushes these commits with the rest, with the user's approval as today.
- The pm's text for this is a block, `team-specs-tracked`, that rein adds only in tracked mode. So
  teams with ignored specs pay no words for it.

> **Amended (2026-12-14), while implementing step 6:**
> - Committed specs do not make a repository one that "keeps `.rein/` in git" (§1): rein looks for tracked
>   files outside `.rein/specs/`. Otherwise the first committed spec would move the context and ADRs out.
> - "A rule the user wrote ignores `.rein/`" is found by asking git, after rein's own files are written,
>   whether it would see a new spec. If not, rein puts its files back and names the rule.
> - A switch to `external` moves committed specs only on the machine that chose to track them, and says to
>   untrack them. On any other, they are the repository's and stay.

### 4. Board: per run or per project (D2)

**The setting.** `.rein/config.json` gains `"board": "run" | "project"`. **Default: `run`** (D6).

**Per run** (today's place):

- At prune, rein moves `board.md` to the archive (§2), then deletes the run folder as today.
  `prune --discard` deletes it without archiving.

**Per project:**

- One board, kept across runs. Task and decision IDs continue across runs. Prune does not touch it.
- **Only one running team uses it at a time.**
  - **At start**, rein looks for an active run of the same project (`sameProject` and `isRunActive`,
    as ADR 0007 §7.0) whose `options.board` is the project board. If there is one, the new team gets a
    run board instead, and rein prints one line: "the project board is in use by team X: this team
    uses `<path>`". A start is never blocked.
  - **At resume**, the same check. A stopped team A that recorded the project board, while team B is
    active on it, is **refused**: "the project board is in use by team B: stop it first, then resume
    A." Switching A to a run board would split its history from the board it wrote.
  - Both checks, and the choice of the board, run under the project's lock
    (`projects/<key>/store.lock`, the one `rein project store` uses, `src/project.ts:515-517`). Two
    `rein team` at once cannot both take the project board.

> **Amended (2026-12-14), while implementing step 5:** a team is not "active" until a session of it is up,
> so the run record also keeps the rein process that started or resumed it on the project board
> (`options.boardHolder`, pid and start time). A team that is not stopped holds the board while that
> process is alive or the run is active. The board is chosen when the run is built and checked again, under
> the lock, when the run is claimed; a start that loses that race takes a board of its own. A resumed team
> whose project board was moved by a storage switch follows it, as it follows the specs.

### 5. Templates in files (D4)

**Where they live, first match wins (D9):**

1. `<root>/.rein/templates/board.md` and `spec.md`: the project's own, in any language.
2. `templates/<lang>/board.md` and `spec.md` in the package, in the team's language. If that language
   has none, the English one is used.

`package.json` `files` gains `templates`.

**Project templates are files from the repository**, so they get the same refusals as the other
`.rein/` files (ADR 0007 §4): no symbolic link, and no real path outside `.rein/` (`repoFileProblem`
and `assertReinPath`, as `src/team/definition.ts:273` uses them). A refused template is not read:
rein uses the package's and prints one line naming the file and why. `{{SPEC_TEMPLATE}}` points only
to a file that passed the check, or to the package's.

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
| tracked repository, not chosen | This repository keeps .rein/ in git: rein keeps your context and ADRs outside it until you run rein project store --no-gitignore. | Este repositório versiona o .rein/: o rein guarda o seu contexto e os ADRs fora dele até você rodar rein project store --no-gitignore. |
| board fallback | The project board is in use by team {{RUN}}: this team uses {{PATH}}. | O board do projeto está em uso pela equipe {{RUN}}: esta equipe usa {{PATH}}. |
| resume refused | The project board is in use by team {{OTHER}}: stop it first, then resume {{RUN}}. | O board do projeto está em uso pela equipe {{OTHER}}: pare-a primeiro e depois retome {{RUN}}. |
| prune | Archived the board of {{RUN}} in {{PATH}}. | Board de {{RUN}} arquivado em {{PATH}}. |
| template refused | {{FILE}} is not used ({{WHY}}): using rein's template. | {{FILE}} não foi usado ({{WHY}}): usando o template do rein. |
| tracked → ignored | Git still tracks the specs already committed: run git rm --cached -r .rein/specs and commit. | O git ainda versiona as specs já commitadas: rode git rm --cached -r .rein/specs e faça o commit. |

`{{MODE}}` is "tracked"/"ignored", "versionadas"/"ignoradas". The `team-specs-tracked` block says, in
both languages, the three steps of §3 and "commit only your spec files".

## Alternatives considered

- **`.rein/` tracked by default, with only the lead's setup question.** It was the first proposal.
  Until the question is answered, or in a cloned repository that tracks `.rein/`, the user's context
  and ADRs would land in tracked files (review B2). Rejected by the user (D7).
- **Ignoring `.rein/` through `.git/info/exclude`.** Local too, but invisible and outside `.rein/`. The
  self-ignoring `.rein/.gitignore` keeps everything rein writes in one place (ADR 0007 §3).
- **Tracked specs committed by the pm from its own worktree.** Clean in git, but members see a spec
  only after devops merges it, and every spec adds a merge. Rejected for latency.
- **Tracked specs committed by devops at integration.** One committer, but the spec reaches git late,
  only with its task, and devops would need to tell spec files apart from anything else left in the
  main checkout.
- **Project board split into one section per run.** Two pms would still write the same file. Rejected:
  the fallback gives each team its own file.
- **A lock that refuses the second team at start.** Safe, but it blocks work for a file. The fallback
  never blocks a start. Resume refuses, because there the board already has a history.
- **Templates in a block injected into the prompt.** The words would still be in every pm prompt, and
  the project could not replace them without a persona override.
- **A user layer for templates** (`~/.config/rein/templates/`), like personas. Not asked for. It can be
  added later without changing anything here (D9).

## Consequences

- **Easier:** specs are a project's product record, and with `tracked` they are reviewed in git like
  ADRs. A board can last across teams. The pm prompt is shorter. A project can set its own formats.
  Running rein in someone else's repository writes nothing that git sees.
- **Harder:**
  - The pm commits on the base branch in tracked mode, the only role besides devops that does. The
    pathspec limits it to its spec files, and it checks for a merge first.
  - Every git project gets a `.rein/` folder on its first team, ignored by itself.
  - A team that wants to share context and ADRs in git must choose it once per machine. A teammate's
    fresh clone starts ignored too.
- **One-way doors:**
  - The default `repo` puts files in the user's repositories. Going back later leaves `.rein/`
    folders behind, though git ignores them.
  - Tracked specs in git history cannot be taken back.
  Both are user decisions (D1, D3).
- **Run record:** `options.board` and `options.specs` are new. With no users, every new run writes
  them, with no version change in today's version 3. ADR 0008's version 4 lists them as required
  when it is implemented.
- **`project.json`:** `storageSeen` becomes `tracking`. With no users, it needs no migration.

## Implementation plan

Each step ships alone. Gate for each: `npm run typecheck`, `npm test`, `npm run build`.

1. **`repo` by default, `.rein/` ignored until chosen.** `readStorage` defaults to `repo` in git.
   rein writes the self-ignoring `.rein/.gitignore` before its first write. `tracking` replaces
   `storageSeen`, and `projectPaths` follows the table of §1. The setup question and the notice change
   (en and pt-BR). Tests:
   - a git project without `config.json` is `repo`, and its `.rein/` is ignored;
   - a clone that tracks `.rein/` without `tracking.rein` gets context and ADRs in `projects/<key>/`
     and the line;
   - `--no-gitignore` records `tracking.rein` and moves writes into `.rein/`, and a later write does
     not write `.rein/.gitignore` again;
   - outside git it is `external`; `external` in the file wins.

   README "Project files".
2. **Board and specs paths in the record.** `createRun` writes `options.board` and `options.specs`.
   Specs move to the project folder of §2. `{{SPECS_DIR}}` reads `options.specs`. The team blocks and
   `src/manual.ts:28-29` change. Tests: a new run's specs path is per project in both modes; a member
   in a worktree gets the main checkout's absolute path.
3. **Templates.** Add `templates/en|pt-BR/board.md` and `spec.md`, the lookup with the link checks,
   the board written at start, and `{{SPEC_TEMPLATE}}`. Trim the pm personas in both languages and
   lower the cap. Tests:
   - the project template wins;
   - a linked project template is refused, and the package's is used;
   - the language falls back to en;
   - an existing board is not overwritten;
   - the en and pt-BR templates have matching headings.
4. **Board archive at prune.** Tests:
   - prune moves the board to `boards/<run>.md`, from `<stateDir>` to `projects/<key>/` in external
     mode;
   - `--discard` does not archive;
   - `.rein/boards/.gitignore` is written;
   - a storage switch moves archives and specs.
5. **`--board project`.** Config key, `store` flag, the fallback at start and the refusal at resume,
   both under the project lock. Tests:
   - the second active team gets a run board and the line;
   - a stopped team frees the board;
   - resuming a team whose board is in use is refused;
   - two concurrent starts get one project board.
6. **`--specs tracked`.** Config key, `tracking.specs`, the `store` flag, the `.gitignore` handling of
   §3 with the `# Written by rein` header, and the `team-specs-tracked` block. One line in the devops
   persona about the base that moves. Tests:
   - each `.gitignore` case: the `!specs/` variant is recognised as rein's, and a rule the user wrote
     is refused;
   - `tracked` in `config.json` without `tracking.specs` stays ignored;
   - the block appears only in tracked mode.
7. **Menu.** The two items under Project settings, texts in `src/menu-texts.ts` (en and pt-BR).
8. **Docs, in the same commits.** README "Project files" and "Teams". The devops persona's
   `git clean` line names `.rein/board/` and `.rein/specs/` too.

## Decided after review

- **D1. Specs per project, in a tracked or an ignored mode** (user, 2026-12-14).
- **D2. Board per run, archived at prune, or one per project** (user, 2026-12-14).
- **D3. `repo` is the default storage in git projects**; `rein project store external` stays (user,
  2026-12-14).
- **D4. Templates in files, in the package and replaceable in `.rein/templates/`**; the spec gains
  `run` and `task`, and the board gains "Open questions"; the pm keeps only the rules (user,
  2026-12-14).
- **D5. Specs are `ignored` by default** (user, 2026-12-14).
- **D6. The board is per run by default** (user, 2026-12-14).
- **D7. `.rein/` starts ignored by git in each project, until the user chooses to track it on this
  machine**, directly or when the lead asks (user, 2026-12-14). It replaces a first answer, "not
  ignored, the lead asks", after review finding 1 showed it would write the user's files into
  tracked ones.
- **D8. In tracked mode the pm commits only its spec files, on the base branch** (user, 2026-12-14).
- **D9. Two template layers, project then package; no user layer for now** (lead, 2026-12-14).

## Open questions

- Should the pm number specs by reading the folder, or should rein give the next number? Proposed
  answer: the pm reads the folder. Two pms at once is rare, and a duplicate number shows in review.
- Should `rein project store --no-gitignore` on one machine be enough for a team whose members use
  several machines? Proposed answer: yes. Each machine chooses once, which is the protection D7 asks
  for.
