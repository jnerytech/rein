# Worktrees inside the project: `.rein/worktrees/` by default

**Goal.** Whoever starts a team in a new project finds the worktrees in its `.rein/`, with nothing to configure. Decided by the user on 2026-12-25, knowing the costs. Recorded in ADR 0005, section 10.

## 1. The default and the words

| Choice | Folder of a run |
|---|---|
| none (**new default**) | `<main checkout>/.rein/worktrees/<run>`; when it cannot be used, `~/rein/<project>/worktrees/<run>` |
| `--worktrees <folder>` | `<folder>/<run>` (unchanged) |
| `--worktrees <folder> --all-projects` | `<folder>/<project>/worktrees/<run>` (unchanged) |
| `--worktrees repo` | inside, **required**: refuses instead of falling back. Also puts one project inside when a folder is chosen for all |
| `--worktrees default` | removes the choice (unchanged) |

- The old place needs no word: `--worktrees ~/rein --all-projects` gives exactly it. The help and the docs say so.
- `repo --all-projects` stays refused; its text now says "this is already the default: use default --all-projects".

## 2. When inside cannot be used

A start **without a choice** falls back and says one line: `worktrees go to <folder>: <why>`. A **choice** never falls back: it refuses, as today.

- **`external` storage:** falls back. The user asked for no rein files in the project.
- **A link in the way, or a `.gitignore` that lets files through** (`repoPlaceRefusal`): falls back.
- **`.rein/` tracked by the repository:** no obstacle. `.rein/worktrees/` has its own `.gitignore`.
- **The rules of ADR 0005, section 9.6** (others can write there, path over 200 characters, special characters, no write access): falls back.
- **Project on a Windows drive in WSL:** falls back, so `.env` is still copied and git stays fast.
- **Another disk that keeps no modes:** stays inside, and `.env` is not copied, each file named, as today. Finding this out needs a write before the start, so I left it.

If the fallback is refused too, the start is refused with that reason. `rein project store` and the menu show the place a team would really get: one function decides for them, for the start and for `rein team set --worktrees`.

A repository can cause the fallback (by a link or a `.gitignore`), but only to rein's own second place, never to a path it picks.

## 3. Teams and choices that exist

- A run keeps its recorded `dir`; a run without one stays in the state folder. Nothing moves. A saved choice still wins.
- **Do not miss:** `ownRunFolders` and `hasLeftovers` (`src/team/workspace.ts`) list the default place. They must list **both** inside and `~/rein/<project>/worktrees`; otherwise `--discard` asks about teams already there, and an id with leftovers is used again.

## 4. What rein does against the costs

| Cost (probed 2026-12-25, git 2.43) | Answer |
|---|---|
| A member's folder that loses its `.git` file acts on the main checkout | **Code:** the member's process gets `GIT_CEILING_DIRECTORIES=<run folder>` (added to the user's own value). Git then says "not a git repository"; a healthy worktree works as before |
| `git clean -ffdx` deletes the worktrees; `-fdx` keeps them but deletes `.rein/worktrees/.gitignore`, so git shows them | **Code:** write the `.gitignore` again on resume and sweep. **Docs:** warn about `-ffdx`; uncommitted work is lost, commits are not |
| vitest runs the copies' tests (seen) | **Docs:** `exclude: [...configDefaults.exclude, '.rein/**']`. Also in this repository's `vitest.config.ts` |
| ESLint ignores only `node_modules` and `.git` by default | **Docs:** `globalIgnores(['.rein/'])` |
| tsc | Default `include` skips dot folders (seen). **Docs:** only an `include` that names `.rein` needs `exclude` |
| Unity | Imports from `Assets/`, so `.rein/` at the project's root is not read. **Docs:** one line, no setting |
| A member also loads the main checkout's `CLAUDE.md` | **Docs** now. Later, perhaps: Claude Code's `claudeMdExcludes`; not tried, so not in these steps |
| Node finds a missing package in the main `node_modules` | **Docs:** install in the worktree |

Sweep and prune work by the recorded folder and need only section 3. Prune removes the run's empty folder and leaves `.rein/worktrees/`. `rein project store external` leaves live worktrees where they are; the next team falls back.

## 5. Steps (one developer, after R1 to R3 of `research-folder.md`)

| Step | Files | Tests that decide |
|---|---|---|
| W1. Both places are rein's own; git's ceiling; the `.gitignore` again | `src/team/workspace.ts`, `src/team/sweep.ts`, `src/team/resume.ts`, the member's launch (`src/team/member.ts`, `src/launch.ts`) and `src/team/opencode/supervisor.ts` | discard in each place asks nothing; a worktree without `.git` does not reach the main checkout |
| W2. The new default and its fallback | `src/worktrees-choice.ts`, `src/project-worktrees.ts`, `src/team/workspace.ts` (`choosePlace`), `src/team/place-rules.ts`, `src/menu-texts.ts` (both languages), `src/help.ts` | inside with no setup and `git status` clean; one case per fallback of section 2; `repo` still refuses; all-projects choice wins; an old team resumes, sweeps and prunes in `~/rein` |
| W3. Docs and this repository | `docs/{en,pt-BR}/{worktrees,project-files,teams}.md`, `vitest.config.ts`, ADR 0005 `implementation` | `tests/docs-structure.test.ts` |

W1 ships alone and is safe before W2. `src/project.ts` and `src/storage.ts` are not touched. Verify by: reviewer-02 and security-01 (W1, W2).

**Easy to undo:** each run records its own place, so the default can change again later.
