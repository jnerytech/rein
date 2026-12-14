---
id: "0005"
title: "A git worktree per member, cleaned up by rein"
status: accepted
implementation: done
date: 2026-12-11
related: ["0001", "0002", "0003", "0004", "0006", "0007"]
supersedes: []
superseded-by: null
refs: ["IDEAS.md", ".archive/plans/architecture-roadmap.md (step 9)"]
---
# ADR 0005: A git worktree per member, cleaned up by rein

## Context

Every session of a team runs in one folder, `run.cwd`. rein passes that folder to every host session:
`spec.cwd` in `src/team/start.ts:57`, `add.ts:130`, `resume.ts:154` and `refresh.ts:102`. The folder
is also the key for three more things:

- trust, through `requireTrusted(run.cwd)` (`start.ts:22`);
- saved conversations, through `sessionResumeId` → `findSaved(run.cwd, …)` (`session-args.ts:66`);
- the hub's transcripts, through `projects/${encodeProjectDir(run.cwd)}` (`mods/rein-hub/hooks/data.ts:84`).

So when two developers edit the same file, one overwrites the other, and a build in one session picks
up another's half-done work. In the team that wrote this ADR:

- three developers were kept on separate files by hand;
- README edits had to go through the lead one at a time;
- every report said "dist/ includes the others' in-progress src, rebuild before commit" (`dist/` was
  committed then; it left git on 2026-12-11, D9).

The block tells members to "agree before editing a file another member may be editing"
(`blocks/en/team-preamble.md`). That is a workaround, not isolation.

The earlier ADRs already prepare for this. ADR 0001 keeps per-session data in its own file. ADR 0003
keys the project context on the main worktree's root, so every worktree shares it, and reads layer 3
from the current checkout. ADR 0004 makes devops the integrator, "later merging the per-member
worktrees" (`personas/en/devops.md:43`).

**Facts checked for this ADR** (Claude Code 2.1.345, git 2.4x):

| Probe | Result |
|---|---|
| `claude` started in a `git worktree` of the trusted rein repo, placed under an untrusted `/tmp/...` folder | **no trust prompt**: Claude Code trusts a worktree of a trusted repository |
| `claude` started in a plain untrusted folder next to it | trust prompt (control) |
| rein's own `isTrusted` (`src/claude-store.ts:274`, then) | walked parent folders only, so it would **refuse** that worktree. It must look at the main worktree's root. T13 changed it (section 6) |
| `claude -w probe` | creates `<repo>/.claude/worktrees/probe` on branch `worktree-probe`, locked, and **not ignored** (`git status` shows `?? .claude/`) |
| a conversation in a worktree | saved under `~/.claude/projects/<encoded worktree path>`, not the main checkout's folder |
| `.worktreeinclude` listing `.env`, then `claude -w inc` | the ignored `.env` **is copied** into the new worktree |

## Requirements and quality attributes

- **Isolation (the goal):** a member that writes code never sees another member's uncommitted files,
  in its editor or in its builds.
- **Nothing is lost without a decision.** rein never deletes uncommitted work or commits that are not
  merged. If such work would be lost, rein keeps it and says so to the lead, who settles it with the
  user.
- **No manual cleanup (user decision).** After devops merges a member's branch, that branch and its
  worktree go away as part of the normal flow. `rein team prune` is only a safety net.
- **Generic.** Any git project: any package manager, ignored files like `.env`, generated files that
  are committed (in other projects; this one no longer commits `dist/`, D9), and runs started from a
  subfolder.
- **Cost:** each worktree adds a setup (install dependencies) once per member, not once per task.
- **Breaking changes are fine** (no users yet): no migration of older runs. A v2 record is still read,
  because v3 only adds optional fields (section 6).

## Decision

### 1. Who works where

| Where | Who | Why |
|---|---|---|
| **Main checkout** (`run.cwd`, the user's checkout) | lead, devops, reviewer, pm | Devops merges into the base branch, which can be checked out in only one worktree: the main one. The lead, the reviewer and the pm do not edit the repository. They read members' work as branches with `git diff`/`git show`, so they need no checkout of their own. |
| **Own worktree** | every other persona: developer, tester, tech-writer, debugger, architect, security, researcher, persona-creator, and any custom persona | These write files in the repository (code, tests, docs, ADRs, fixes). |

A persona chooses with a frontmatter key: **`workspace: main | worktree`**, default `worktree`. The
built-in `reviewer`, `pm` and `devops` personas say `main`. The lead always runs in the main checkout.
This is not a list of names in the code, for two reasons:

- a user or project persona can change it through the usual layers;
- a custom persona is isolated by default, which is the safe default.

To run something on a member's work, a member with a worktree checks out that commit in its own
worktree with `git switch --detach <hash>`, then switches back. The tester does this to verify a
developer's work. A member in the main checkout does not, because it would disturb devops.

### 2. Where worktrees live, and their branches

- **Path:** `<stateDir>/worktrees/<run>/<member>`, for example
  `~/.local/state/rein/teams/worktrees/rein-dynamic-03/developer-01`. That is next to the run record
  and the board (ADR 0001, 0004), and outside the repository.
  - Trust comes from the repository (probe above).
  - The path is **fixed per member**. A worktree that is removed and created again lands on the same
    path, so the member's saved conversation (stored by path) resumes.
- **A run started in a subfolder** (`repo/pkg`): the member's folder is the same subfolder of its
  worktree (`<worktree>/pkg`).
- **Branch:** `rein/<run>/<member>`. It is one branch per member for the member's whole life, reset
  after each merge (section 4).
- **Base:** the branch checked out in the main checkout when the team starts, recorded as
  `options.worktrees.base`. Each worktree branches from that branch's tip **when the member's session
  is first started**, so:
  - initial members branch at `start`;
  - recruits branch at `add`, and so see everything integrated so far.
- **When it is created:** in a new plan step, `create-worktree`, before `start-session`. It shows
  in `--print-cmd`, and a failure stops the start before any session runs. The step:
  1. `git worktree add -b <branch> <path> <base>`;
  2. `git worktree lock --reason "rein team <run>"`;
  3. copies the ignored files that the project's `.worktreeinclude` lists. This is Claude Code's own
     convention (probe above), so a project that uses `claude -w` works the same way here.
     Nothing else is copied. A `.claude/settings.local.json`, for instance, reaches a worktree only
     if `.worktreeinclude` lists it.
- **A new member never reuses a branch (review B2).**
  - In `start` and in `add` of a new member, `create-worktree` fails when the branch or the path already
    exists, since `git worktree add -b` refuses an existing branch.
  - `createRun` treats an existing `rein/<id>/…` branch or `<stateDir>/worktrees/<id>/` folder the way
    it treats a leftover host session: it moves on to the next run id.
  - Only `resume`, `refresh` and the revival of a removed member reuse a member's existing branch.
  - **When a start fails** (a session already there, or a host error), the plan's `undo`
    (`src/team/plan.ts:113-117`) also removes the worktrees and branches that this plan created, after
    stopping its sessions. It removes only what it created, and it uses the sweep's clean check first,
    the same as any removal (review nit). A worktree that is somehow not clean is kept and reported.
    A fresh worktree normally holds no work yet.
- **Uncommitted changes in the main checkout** at start are not in the worktrees. rein warns once:
  `rein: uncommitted changes in <cwd> are not in members' worktrees`.
- **No worktrees, with one line in the lead's team description:**
  - outside git;
  - in a bare repository;
  - with a detached HEAD, where there is no branch to integrate into;
  - when the team turns them off (section 8).

  The team then shares the folder, as today.

### 3. Integration flow

```mermaid
sequenceDiagram
  participant D as developer-01 (worktree)
  participant L as lead
  participant R as reviewer (main checkout)
  participant T as tester (worktree)
  participant O as devops (main checkout)
  D->>D: commit on rein/<run>/developer-01, rebase on <base>
  D->>L: report: branch + commit hash
  L->>R: review <base>...<hash>
  L->>T: verify <hash> (git switch --detach in its worktree)
  R-->>L: findings / ok
  T-->>L: results / ok
  L->>O: integrate <hash>, approved
  O->>O: merge into <base>, regenerate committed outputs, run checks, commit
  O->>O: rein team sweep  (resets or removes merged worktrees)
  O-->>L: report: merge commit, swept / kept
```

> **Amended by ADR 0006.** The diagram above shows the lead passing the hash on. ADR 0006 replaces that:
> the author sends "ready at `<hash>`" straight to each verifier and to the lead, findings go back to
> the author, and the verifiers send "verified at `<hash>`" to the lead. The lead's integrate message is
> devops' go. The rest of this section (rebase, merge, conflicts, generated files) still holds.

- **The unit of hand-off is a commit hash on the member's branch.** Members commit in their own
  branch (they always could in a worktree). Their handoff names the branch and the hash, so the
  reviewer and the tester check exactly what devops will merge (who sends it to whom: ADR 0006).
- **Before handing off**, the author rebases on the current base: `git rebase <base>`. The branch is
  theirs and nobody else has it, so a rebase is safe. After a rebase that follows a review, the
  reviewer checks `git range-diff`, not the whole diff again.
- **Devops merges** into the base in the main checkout, one branch at a time, with checks after each
  (ADR 0004). It uses the project's merge style: merge commit, fast-forward or squash.
  - **Conflicts:** devops aborts the merge and sends the conflict back to the author, who rebases.
- **Generated files that a repository commits** (a build folder, say) conflict in every merge. This
  repository commits none since `dist/` left git (D9); the rule stays for other projects.
  - Members leave them out of their branch commits, and the project context says which files those are
    (ADR 0003).
  - Devops regenerates them after the merge and commits them with it.
  - That is a rule in the devops persona and the block, not code. rein cannot know which files are
    generated.
  - **In this repository**, `dist/` is not in git (D9): `npm publish` builds it, so it causes no merge
    conflict and devops rebuilds nothing after a merge. `mods/rein-hub/shared/` is generated too, but
    `tests/shared-sync.test.ts` fails when it is stale, so members commit it already synced
    (`npm run build`). The project context says so (approved by the user, 2026-12-11).

### 4. Cleanup: automatic, done by rein, never lossy (user decision)

**One mechanism: the sweep.** `rein team sweep [member…]` runs no git operation that loses work. It
looks at each member's worktree and finds it in one of these states:

| State | How it is decided | Member active | Member removed, or team stopping |
|---|---|---|---|
| **merged and clean** | the worktree has no changes (tracked or untracked, ignored files excepted, submodules included: `git status --porcelain --ignore-submodules=none` is empty), and the checked tip `T` adds nothing to the base. That means `T` is an ancestor of the base, **or** `git merge-tree --write-tree <base> T` gives the base's own tree, which also catches squash and rebase merges | **reset**, only while the member is **idle** (below). The worktree stays, because it is the member's cwd and holds its installed dependencies | **removed:** `git worktree unlock`, then `git worktree remove` without `--force`. Only if git refuses because of a submodule, and only after rein's own clean check passed, does it retry with `--force`. Then `git branch -D <branch>` (the content is in the base, checked just before) |
| **has new commits** | the branch adds content to the base | kept as it is: work in progress | **kept**, reported as unmerged work |
| **has uncommitted changes** | the `git status` above is not empty | kept: work in progress | **kept**, reported as uncommitted work |
| **elsewhere** | the worktree is clean, but its `HEAD` is not on the member's branch (for example a tester's `git switch --detach <hash>`). Checked after the changes and before the commits | kept: work in progress (`HEAD` off the branch) | **kept**, reported as in progress, with where `HEAD` is |

Note: ignored files such as `node_modules` or a copied `.env` do not count as changes. They are
removed with the worktree.

**How the reset avoids losing a commit (review B1).** Between the check and the reset, a member could
commit. So each reset only moves the branch if it is still at the checked tip `T`:

- **`T` is an ancestor of the base:** `git -C <wt> merge --ff-only <base>`. A new commit made after the
  check is not an ancestor, so the fast-forward fails and nothing moves.
- **Squash or rebase merge** (the content is in the base, `T` is not an ancestor):
  1. **Files first, with `HEAD` still at `T`:** `git -C <wt> read-tree -m -u T <base>`. This moves the
     files from `T` to the base, and refuses to overwrite a local change (in which case nothing has
     moved).
  2. **Then the branch:** `git update-ref refs/heads/<branch> <base> T`. This is a compare-and-swap
     that fails if the branch has moved off `T`.
  3. **If the swap fails** (a commit landed in between): `git -C <wt> read-tree -m -u <base> HEAD`
     gives the member its files back, as of its new commit.

  Why in this order (review N1, tested by reviewer-01):
  - The other order (branch first, files second) opens a window in which `HEAD` is the base but the
    index still holds `T`. A commit made in that window would revert the base.
  - Here, a commit in the window is made on `T`, and the failed swap leaves it untouched.

  Not `reset --keep <base>` either. Once the branch has moved, `HEAD` already is the base, so it updates
  nothing and leaves `T`'s files behind (tested: a file added on the base shows as deleted).

A step that fails leaves the worktree as it is, and the sweep reports it as "in progress".
`switch -C` is not used, because it would discard a commit made after the check.

**Only an idle member is reset (review S1).** The sweep resets an active member only when its session
is idle (`liveState` of its session is `idle`). A busy or starting member is left for the next sweep,
even when it is clean. Devops names the member it just merged, `rein team sweep <member>`, so the reset
waits only for that member's next idle moment. A member that has stopped (no live session) counts as
idle.

**The run's lock (review S2, N2).** The lock waits at most 5 s (`withRunLock`,
`src/team/registry.ts:179`), so the sweep keeps its slow part outside the lock:

- **Outside the lock:** `status`, the ancestry check, `merge-tree`, the idle check. They only read.
- **Inside the lock** (`ports.runs.update`): only the reset (three short commands that rely on the
  compare-and-swap) and the removal. Before removing, the removal checks again that the tip is still
  `T` and the status is still empty, since a new commit or a new file must stop it.

`create-worktree` also runs under the run's lock, in `add`, `resume` and `refresh` alike. So a worktree
is never created while a sweep is removing it. Because each locked section is short, the sweep never
holds the lock long enough for a concurrent `add` to fail as "busy".

**Who triggers it, and why.** The trigger is the integration step itself:

- **Devops runs `rein team sweep` right after each merge.** Its persona says so, and its report
  includes the sweep's output.
- **rein runs it itself** inside `rein team remove` (that member), `rein team stop` (every member),
  `rein team resume` (before starting sessions) and `rein team prune`.
  - In `remove` and `stop`, rein **stops the session first and sweeps after** (review S5). Removing a
    worktree under a running session would pull its folder away. Sweeping after the stop also counts
    any commit the member made on its way out.

Two triggers were rejected:

- **A git `post-merge` hook:** it would mean installing hooks in the user's repository, and every
  worktree shares the same hooks. It also does not fire for squash merges made with `git merge --squash`
  plus a commit, or for merges done elsewhere.
- **Lazy detection by "the next command":** the hub cannot run git, and no rein command runs on a
  schedule. A merged branch could sit there for hours, and the member may by then have started its
  next task on top of it.

The explicit command at the moment of merging is the one point where rein knows a merge just happened.
The automatic runs in remove, stop and resume catch whatever was missed.

**An active member's worktree is only reset when it is clean.** If the member has already started its
next task, its changes make the worktree "in progress", and the next sweep tries again. A reset never
moves files under a member that is working. The block tells members: "after your branch is merged, rein
resets it to `<base>`; start each task with `git status` and `git log -1`."

**Work that would be lost is never deleted silently.** When `remove`, `stop` or `prune` finds unmerged
or uncommitted work, rein keeps the worktree and the branch. It prints, for each one, the member, the
path, the branch and what is there ("3 commits not in main", "2 changed files"). Then:

- **`remove`**: the member is removed and its worktree stays. The output (the lead runs `remove`) says
  what was kept. The lead gets the work merged, or asks the user to drop it.
- **`stop`**: the team stops and the kept worktrees stay for `resume`.
- **`prune`**: a run with kept work is **not** pruned. It is listed with the reason, so its record
  stays and `resume` can still reach that work.
- **To drop the work**, the lead runs `rein team remove <member> --discard` (or
  `rein team prune --discard <run>`), which removes the worktree and the branch anyway. The lead
  persona allows this only after asking the user (AskUserQuestion), like any irreversible step.
  `--discard` prints what it deletes.

**Resume after a removal.** A member with no worktree gets one again, created by the same plan step,
at the same path:

- from its branch, if the branch is still there;
- from the base tip otherwise.

Because the path is the same, its conversation resumes (section 2). If the folder is gone but git
still lists it (a user deleted it by hand), rein first runs `git worktree unlock` and
`git worktree prune` for that path.

**`refresh` does the same (review S6).** A member being refreshed whose worktree is missing gets it
back through the same `create-worktree` step, before its session starts again. If that fails, the
refresh stops with a clear message: `<member>: its worktree could not be created again (<git error>);
run rein team resume after fixing it`. It never starts the member in the main checkout.

### 5. Setup cost per worktree

A new worktree has the tracked files, plus the files that `.worktreeinclude` lists. It has **no**
installed dependencies, build output or submodules.

- **rein runs no install command.** The block tells a member with a worktree to "set it up as the
  project context says (dependencies, generated files, submodules) before you build or test". The
  project context (ADR 0003) is where "`npm ci`" or "`uv sync`" belongs, and the setup interview asks
  for it.
  - This works for any stack, and the cost shows in the member's own session.
  - It is paid once per member, because the worktree survives every merge (section 4).
- **Copying `.worktreeinclude` is opt-in, by the file existing.** The copies, a `.env` for instance,
  are written with the source's file mode under the state folder, and removed with the worktree.
  The README says this, because it duplicates secrets outside the repository.
- **Not shared:** build caches and `node_modules`. Symlinking `node_modules` from the main checkout
  breaks as soon as a branch changes dependencies. Package managers with a shared store (pnpm, uv)
  already make a second install cheap.
- **Disk:** one checkout plus its dependencies per writing member. `rein team status` shows the
  worktree count.

### 6. Run record, hub and code paths

- **Record (`src/shared/run-record.ts`), `RUN_SCHEMA_VERSION = 3`:**
  - `options.worktrees?: { base: string }`. When it is absent, the team shares one folder.
  - `RunMember.worktree?: { root: string; cwd: string; branch: string }`. It is absent for a member in
    the main checkout.
  - The version goes up because an older rein would misread the record: it would start a member in
    `run.cwd` instead of its worktree. Under ADR 0001 a newer record is read leniently and is
    read-only, so an older rein can still list, attach and stop the team, but not resume it.
  - **A v2 record is read as v3 without worktrees** (lead, 2026-12-11): every v2 field means the same in
    v3, and a member without `worktree` works in `run.cwd`. It is written as v3 on its first change. `older` is only for versions below 2. So a
    team started before this change, such as the one building it, can still be resumed.
- **One function, `memberCwd(run, member)`** in `src/shared/`, replaces `run.cwd` wherever a
  *member's* folder is meant:
  - the host `spec.cwd` (start, add, resume, refresh);
  - `sessionResumeId`/`findSaved`;
  - `memberArgs` (`cwd`, `manual`);
  - the hub's transcript folder per row.

  The lead keeps `run.cwd`.
- **Trust, as shipped (T13):** every member, in a worktree or not, needs `requireTrusted(run.cwd)`
  (`src/team/start.ts:28`, `requireTrustedMembers` at `:38`). `isTrusted` (`src/claude-store.ts:323`)
  answers like Claude Code 2.1.345:
  - in git, only the accepted entry of the main repository root (`repositoryRoot`) counts. A
    worktree, a subfolder and `run.cwd` all share that root, so one check covers every member;
  - a trusted parent folder of the repository does not count, nor does a subfolder's own entry
    under a root that is not accepted;
  - outside git, the folder or a parent counts.

  The bullets below are the history of how this rule was reached. Where they say otherwise
  (`isTrusted(run.cwd) || isTrusted(mainRoot)`, `contextRoot`, "a trusted subfolder still passes"),
  this rule replaces them.
- **Trust, first design (review S3, replaced):** `requireTrusted` accepted
  `isTrusted(run.cwd) || isTrusted(mainRoot)`. `mainRoot` is the main worktree's root, the same root
  ADR 0003 computes. The first check kept the behaviour for a trusted subfolder.
  - What was not known then: whether Claude Code asks about trust in a worktree when only a **subfolder**
    of the main checkout is trusted. If it asks, the member hangs in the background on the prompt.
  - Step 3 settles this with a probe: trust only `repo/pkg`, then start `claude` in
    `<worktree>/pkg`.
  - If the prompt appears, `requireTrusted` for a team with worktrees requires `isTrusted(mainRoot)`
    and says so: "trust the repository root, not only a subfolder".
  - **Probe result (developer-02, Claude Code 2.1.345, a detached tmux):**
    - The repository root has `projects[<root>].hasTrustDialogAccepted: true`: a worktree inside or
      outside the repository opens without a dialog. Claude Code resolves the worktree to the main
      repository and takes the root's trust.
    - The root has no entry of its own and only a parent folder is trusted (`/home/dev/repos`): Claude
      Code shows the dialog in the root and in its worktrees.
    - Step 3 first shipped a stricter rule: members with a worktree needed
      `isTrusted(contextRoot(run.cwd))`; members in the main checkout still needed `run.cwd`. T13
      replaced it with the single check above.
    - `isTrusted` walked up the parents, so it answered "trusted" in the second case, where Claude
      Code asks. Decided (lead, 2026-12-11): `isTrusted` changes to match Claude Code, which takes a
      repository root's trust for its worktrees but not a parent folder's. This is a task of its own,
      board T13.
    - **T13 replaces the trust rule above** (lead, 2026-12-11), matching Claude Code 2.1.345 as
      developer-02 probed it:
      - in git, only the main repository root's own accepted entry counts; a trusted parent folder
        does not;
      - outside git, the folder or a parent counts, as today;
      - a subfolder with its own entry, under a root that is not accepted, is treated as not trusted
        (the safe side). This case was not probed: it needs an entry written to `~/.claude.json`,
        which would change the user's config (reviewer-01, 2026-12-11).
- **Hub:** each row reads its transcripts from `memberCwd`, and the member row shows the branch. The
  hub has no git, so "ahead of the base" is not shown. The branch column is built in the hub task
  (board T11), on its own (lead, 2026-12-11).
- **New module `src/team/worktree.ts`:** create, state (section 4's table), reset, remove. It runs
  `git` through the ports, so tests use real temporary repositories.
- **Lead guard (ADR 0004):** the deny rules gain `Edit(//<stateDir>/worktrees/<run>/**)`. The hook
  already allows only the context folder, so the new rule is defence in depth. `rein team sweep` is not
  a git command, so the lead could run it, but by its persona the sweep belongs to devops.
- **Commands from inside a worktree** (a member's Bash) find their run through `REIN_TEAM_RUN`, as
  today. `sameProject` does not need to match worktree paths.

### 7. Texts (en and pt-BR, changed together)

- **`team-preamble`:**
  - **With a worktree:** "You work in your own git worktree `{{WORKTREE}}`, on branch `{{BRANCH}}`,
    based on `{{BASE}}`. Other members cannot see your uncommitted changes. Commit your work there,
    rebase on `{{BASE}}` before you hand off. Leave generated files out of your commits. After your
    branch is merged, rein resets it to `{{BASE}}`." How to hand off is `{{HANDOFF}}`, in the team
    workflow block of ADR 0006, which ships first (ADR 0006 D7); this text adds no sentence of its own.
    - The line "agree before editing a file another member may be editing" is dropped for these
      members.
  - **In the main checkout:** "You work in the main checkout. Members' work is on branches
    `rein/{{RUN}}/<member>`. Read it with `git diff {{BASE}}...<hash>`, and do not edit files that are
    there."
- **`team-description-member`** (the lead) gains the branch.
- **`team-description`** gains that devops sweeps after merging. How hand-off works comes from ADR
  0006's block.
- **Personas:** devops replaces the "when rein gives each its own" line with the merge, regenerate and
  sweep steps. The lead gains `--discard` only with the user's approval. reviewer, tester and developer
  get one line each on reading or checking out a branch.

### 8. Default: on in git, with a way off

Worktrees are **on** for every team in a git repository. A team turns them off with
`rein team --no-worktrees` or `worktrees: false` in its saved definition. That choice is recorded in
the run, so `add` and `resume` follow it. A trivial team (lead plus one developer) pays one extra
setup and one merge, which `--no-worktrees` avoids.

## Alternatives considered

- **Worktrees inside the repository** (`.rein/worktrees/` or Claude Code's `.claude/worktrees/`):
  trust is inherited and the path is easy to find. But the main checkout then contains every member's
  copy, which shows in `git status` (probe) and gets picked up by test runners, `tsc` include globs and
  searches. vitest's default excludes, for example, do not cover `.claude/`. Rejected.
- **A sibling folder** (`../<repo>.rein/<member>`): easy to see, but it writes outside the project into
  a folder rein does not own, and it clutters the user's source tree. The state folder already holds
  every other piece of rein's run data.
- **A worktree for every member, readers included:** uniform, but each one costs a setup, for members
  that never write. Devops cannot use one anyway (the base is checked out in the main checkout).
- **A fixed list of personas in code** instead of the `workspace` frontmatter key: users could not
  change it, and custom personas would have to be guessed.
- **A new branch per task** instead of one per member: closer to a pull-request flow, but rein would
  need to know where tasks begin. A reset after each merge gives the same clean start.
- **rein runs an install command** (`worktree.setup` in `.rein/`): deterministic, but it is a new
  config key and a blocking step in `start`, for what the project context already says. This can be
  added later if members turn out to get setup wrong.
- **Cleanup by `prune` only, or by hand:** the user ruled this out.
- **A `post-merge` hook, or lazy detection:** see section 4.

## Consequences

- Members that write never step on each other. The "agree before editing" workaround goes away, and
  the "rebuild dist before commit" warnings went with `dist/` itself (D9).
- **Every change goes through a branch and a merge**, even a trivial one. That is one more step for
  devops, and the reason for `--no-worktrees`.
- **Devops becomes a real integration gate**, with merge conflicts sent back to their authors.
- **Setup is paid once per writing member**, and again after a `stop` that removed merged worktrees,
  since `resume` recreates them.
- **Secrets copied by `.worktreeinclude`** live under the state folder while the worktree exists.
- **One-way doors:**
  - record version 3 and the per-member `worktree` field, which the hub and every later rein must read;
  - the path layout `<stateDir>/worktrees/<run>/<member>`, which saved conversations are keyed on;
  - the branch name `rein/<run>/<member>`, which personas and users will script against.

  The `workspace` frontmatter key is a two-way door.
- **Git version:** `merge-tree --write-tree` needs git 2.38 or later. With an older git, rein detects
  merges by ancestry only, so a squash-merged branch is reported as "unmerged" and kept. That is
  safe, but it needs a `--discard`.

## Implementation plan

Each step ships alone, passes `npm run typecheck`, `npm test` and `npm run build`, and leaves rein
working. Steps 3 and 4 ship in the **same release**, so no released rein creates worktrees it does not
clean up. Steps 1 and 2 can be built in parallel. Steps 3 and 4 are built in parallel, by two
developers, and ship in the same release (lead, 2026-12-11). Step 5 (documentation) comes after the
persona step of ADR 0006 (its step 3). The hub's branch column (section 6) is built in the hub task
(board T11), not in these steps (lead, 2026-12-11).

### Step 1: a folder per member, still the same folder for all

- **Scope:**
  - Record version 3: `options.worktrees?` and `RunMember.worktree?`, plus `KNOWN` in `migrateRun`.
  - `memberCwd(run, member)` in `src/shared/`, then `npm run sync:hub`.
  - Every `run.cwd` that means a member's folder goes through `memberCwd`: `spec.cwd` in start, add,
    resume and refresh; `sessionResumeId`/`findSaved`; `memberArgs` (`cwd`, `manual`); the hub's
    transcript folder for each row.
  - `requireTrusted` accepts `isTrusted(run.cwd) || isTrusted(mainRoot)` (S3; replaced by T13,
    section 6).
- **Observable result:**
  - A team starts, resumes and refreshes exactly as before.
  - A v2 record is read as it is, held as v3 in memory and written as v3 on its first change, so it
    still resumes. Only versions below 2 are `older` and refused (lead, 2026-12-11). An older rein
    (v2) reads a v3 record as `newer`, read-only.
  - A record with `worktree.cwd` set makes `--print-cmd` show that folder for the member.
  - A member folder that is a worktree of a trusted repository passes `requireTrusted`. (Step 1
    also let a trusted subfolder pass; T13 removed that, section 6.)
  - The hub reads a member's transcripts from `worktree.cwd`.
- **Out of scope:** creating worktrees, the `workspace` key, texts, the guard.

### Step 2: the worktree module and the `workspace` key

- **Scope:**
  - `src/team/worktree.ts`:
    - `create`: `worktree add -b`, `lock`, copy `.worktreeinclude`;
    - `state`: merged and clean, has new commits, or has uncommitted changes, by ancestry or by
      `merge-tree --write-tree` (falling back to ancestry before git 2.38);
    - `state` reads the tip `T`, and checks cleanliness with
      `status --porcelain --ignore-submodules=none`. Its order: changes, then `elsewhere` (`HEAD` not on
      the member's branch), then commits, then merged;
    - `reset(T)`: `merge --ff-only <base>` when `T` is an ancestor. Otherwise `read-tree -m -u T <base>`
      with `HEAD` still at `T`, then `update-ref refs/heads/<branch> <base> T`, and on a failed swap
      `read-tree -m -u <base> HEAD` (B1, N1). Never `switch -C`;
    - `remove`, which unlocks first, runs `worktree remove` without `--force`, and retries with
      `--force` only when git refuses because of a submodule, after its own clean check (S4). It
      handles a folder that was deleted by hand.

    It runs git through the ports.
  - The persona frontmatter key `workspace: main | worktree` (default `worktree`), with `main` in the
    built-in reviewer, pm and devops (en and pt-BR).
- **Observable result:**
  - Tests against real temporary repositories cover:
    - each row of section 4's table;
    - squash and rebase merges counted as merged;
    - a commit made between `state` and `reset` survives, for both reset paths (B1);
    - a dirty submodule keeps its worktree (S4);
    - a run started in a subfolder;
    - a folder deleted by hand.
  - `rein --list` shows each persona's workspace.
  - No team behaviour changes yet.
- **Out of scope:** calling the module from any command; texts.

### Step 3: worktrees on

- **Scope:**
  - The `create-worktree` plan step before `start-session` in start, add, resume and refresh (S6).
    - In start and in add of a new member, it fails when the branch or path exists.
    - In resume, refresh and revival, it creates a missing worktree from the existing branch, else from
      the base.
  - `createRun` skips a run id whose `rein/<id>/` branches or worktree folder exist (B2).
  - The plan's `undo` removes the worktrees and branches this plan created, after the clean check (B2,
    nit).
  - `create-worktree` runs under the run's lock in add, resume and refresh (N2).
  - The trust probe of section 6 (S3), with its result and, if needed, the stricter check.
  - `options.worktrees.base` recorded at start.
  - `rein team --no-worktrees` and `worktrees: false` in saved teams (validation and menu).
  - The fallbacks (outside git, bare repository, detached HEAD), with their line in the lead's
    description.
  - The warning about uncommitted changes in the main checkout.
  - The lead guard's deny rule on `<stateDir>/worktrees/<run>/**`.
  - Texts, en and pt-BR:
    - `team-preamble` with the two variants (worktree, main checkout);
    - the branch in `team-description-member`;
    - the sweep in `team-description`. Hand-off uses ADR 0006's `{{HANDOFF}}`, with no sentence of its
      own.
  - **Prerequisite:** ADR 0006 step 1 is integrated (ADR 0006 D7).
- **Observable result:**
  - `rein team … --print-cmd` shows `git worktree add`/`lock` for writers and none for reviewer, pm
    and devops.
  - A started team has one worktree per writer under the state folder, on `rein/<run>/<member>`, with
    the `.worktreeinclude` files copied.
  - Two developers editing the same file each see only their own version.
  - `--no-worktrees`, a non-git folder and a detached HEAD all run in the shared folder, as today.
  - The lead's edit in a worktree is refused.
  - A start that fails at its second session leaves no worktree, no `rein/<id>/` branch and no record.
    The next start gets a new id (B2).
  - Refreshing a member whose worktree was deleted brings the worktree back, or fails with the message
    of section 4 (S6).
  - The trust probe's result is written into this ADR's section 6.
  - Golden texts are updated once, in this step.
- **Out of scope:** any removal or reset (step 4); persona changes (step 4); README (step 5).

### Step 4: sweep and the personas that use it

- **Scope:**
  - `rein team sweep [member…]`, run on its own and automatically by remove (that member), stop (every
    member), resume (before starting sessions) and prune.
    - The checks run outside the run's lock, and the reset and removal run inside it (S2, N2).
    - It resets an active member only when its session is idle (S1).
    - remove and stop end the session first and sweep after (S5).
  - Kept work printed per member: path, branch, commits not in the base, changed files.
  - prune skips a run with kept work.
  - `--discard` on `remove` and `prune`, which prints what it deletes.
  - `rein team status` shows the worktree count.
  - Personas, en and pt-BR:
    - devops: merge, regenerate the committed outputs, check, sweep, report (ADR 0006 step 3 later
      joins its own devops line to this one, ADR 0006 D8);
    - lead: `--discard` only after asking the user (hand-off by hash comes from ADR 0006's block);
    - developer, tester and reviewer: one line each on branches, rebasing and `switch --detach`.
- **Observable result:**
  - After devops merges a branch and runs `sweep <member>`, an idle member's branch points at the
    base tip and its worktree stays.
  - A busy member is left alone and reset by a later sweep.
  - A concurrent `add` waits for the sweep's lock.
  - `remove` of a merged member deletes its worktree and branch.
  - `stop` removes every merged, clean worktree, and `resume` recreates them at the same paths, with
    their conversations resumed.
  - Unmerged or uncommitted work survives remove, stop and prune, and the command output names it.
  - `--discard` deletes it.
  - The persona structure test passes. If devops or the lead goes over its cap, the cap rises only
    as far as needed and the number is in the commit message (ADR 0006 D9).
- **Out of scope:** README; any automatic merge (devops still merges by hand, with git).

### Step 5: documentation and an end-to-end check

- **Scope:**
  - README, Teams section:
    - where members work;
    - hand-off by hash;
    - sweep and `--discard`;
    - `--no-worktrees`;
    - the `.worktreeinclude` note, including that copied secrets live under the state folder, and that
      nothing else is copied (`.claude/settings.local.json` only when listed);
    - the git 2.38 note.
  - IDEAS.md drops the item.
  - The project context line on generated files (section 3) is proposed to the user, through the lead.
  - `implementation: done` here.
- **Observable result:** a manual run, recorded in the PR:
  1. a real dynamic team with two developers changes the same file;
  2. devops merges both, the second one after a conflict sent back and rebased;
  3. `sweep` resets both;
  4. `stop`, then `resume`, ends with no leftover worktree or branch except the work in progress.
- **Out of scope:** a task board over MCP, Termix tabs (IDEAS.md).

## Decided after review

- **D1. On by default in every git repository** (user, 2026-12-11). Turned off with
  `rein team --no-worktrees` or `worktrees: false` in a saved team.
- **D2. The main checkout holds the lead, devops, the reviewer and the pm** (user, 2026-12-11), chosen
  through the persona's `workspace` key. Every other persona, custom ones included, gets a worktree.
- **D3. Worktrees live in rein's state folder**, `<stateDir>/worktrees/<run>/<member>` (user,
  2026-12-11). Not inside the repository, and not in a sibling folder.
- **D4. Cleanup trigger** (user, 2026-12-11): devops runs `rein team sweep` after each merge, and rein
  also runs it in remove, stop, resume and prune. Not a git hook, and not lazy detection.
- **D5. After a merge, an active member's branch is reset to the base and its worktree stays** (user,
  2026-12-11). The worktree is deleted only when the member leaves (remove, stop, prune).
- **D6. `stop` removes merged, clean worktrees and `resume` recreates them** (user, 2026-12-11). The
  user accepts a new setup on resume.
- **D7. Setup is the member's job, following the project context** (user, 2026-12-11). rein copies
  `.worktreeinclude` and runs no install command.

- **D8. No per-member `workspace` override in saved teams** (lead and reviewer-01, 2026-12-11). A
  project persona can change it.

- **D9. `dist/` leaves git in this repository** (user, 2026-12-11). `npm publish` builds it. Its
  conflict in every merge is gone, and devops no longer rebuilds it after a merge. The devops persona's
  general rule (regenerate what a project commits as build output) still holds for other projects.

## Review fixes (reviewer-01, 2026-12-11)

Gaps found in the design review, now part of the sections and steps cited. D1 to D7 are unchanged.

- **B1 (blocking):** the reset could drop a commit made after the check. Fixed with `merge --ff-only`,
  or with `update-ref` on the checked tip followed by `read-tree -m -u T <base>`; never `switch -C`
  (section 4, step 2). The review suggested `reset --keep <base>` for the second step, but a test showed
  that it leaves the old files once the branch has moved, so `read-tree` replaces it. The second pass reversed the order of the two steps (N1).
- **B2 (blocking):** a failed start left an orphan worktree and branch, which the next run id would
  reuse. Fixed by having `undo` remove what the plan created, start and add refuse an existing branch,
  and `createRun` skip such ids (section 2, step 3).
- **S1:** an active member is reset only while idle, and `sweep <member>` names the merged one
  (section 4, step 4).
- **S2:** the sweep's resets and removals run under the run's lock (section 4, step 4).
- **S3:** trust is `isTrusted(run.cwd) || isTrusted(mainRoot)`, with a probe for a trusted subfolder
  (section 6, steps 1 and 3). Replaced after the probe by T13: the repository root's own entry only.
- **S4:** submodules are counted in the clean check, and `remove --force` is only a retry for a submodule after it
  (section 4, step 2).
- **S5:** remove and stop end the session before sweeping (section 4, step 4).
- **S6:** refresh recreates a missing worktree, or fails clearly (section 4, step 3).
- **Notes:**
  - generated files in this repository (`mods/rein-hub/shared/` committed in sync; `dist/` is no
    longer in git, D9), as a project context line (section 3, step 5);
  - the README says that `.claude/settings.local.json` is not copied unless listed (section 2, step 5).

Second pass (reviewer-01, 2026-12-11; no blocking issues):

- **N1:** in the squash or rebase reset, the files move first (with `HEAD` at `T`) and the branch
  second. On a failed swap, `read-tree -m -u <base> HEAD` restores the files. A commit made in between
  can no longer revert the base (section 4, step 2).
- **N2:** `create-worktree` runs under the run's lock in add, resume and refresh. The sweep's checks run
  outside the lock, and only the reset and the removal run inside it, within the 5 s lock wait
  (section 4, steps 3 and 4).
- **Nit:** the plan's `undo` uses the same clean check before removing (section 2, step 3).

From the step 2 implementation (developer-02, 2026-12-11):

- **`elsewhere`:** a clean worktree whose `HEAD` is off the member's branch is kept and reported as in
  progress, with the member active and on remove and stop (section 4 table, step 2).
- **`remove` without `--force` first:** `--force` is only a retry for a submodule, after the clean
  check, which narrows the window between the check and the removal (section 4, step 2).

From steps 3 and 4 (lead, 2026-12-11):

- **The developer persona does not repeat the worktree rules.** "Rebase before you hand off, leave
  generated files out" appears only in the preamble of a member with a worktree (section 7), so it
  left the developer persona, and the developer's cap is back to 1000. The lead accepted the proposal
  of reviewer-01, developer-03 and developer-01. The project context file for the developer
  (`~/.config/rein/projects/<key>/context/developer.md`, not the persona) now says: "Never commit on main: with a
  worktree, commit on your branch and hand off its hash; without one, report the diff".
- **The project context line on generated files** (section 3) was approved by the user and written to
  this project's `all.md` on 2026-12-11.
- **Trust probe (S3):** Claude Code takes the repository root's trust for its worktrees, but not a
  parent folder's (section 6). `isTrusted` is changed to match, in board T13.

From the audit (board D3, 2026-12-11):

- **`implementation: done`** (user, 2026-12-11). Steps 1 to 5 shipped in 0.31.0. The manual
  end-to-end runs of step 5 are left to the user, outside this ADR's status.
- **Trust:** section 6 now states the rule T13 shipped first, and marks the earlier ones (S3,
  `contextRoot`, "a trusted subfolder still passes") as replaced. The code was right; the ADR had
  drifted.

**Amended (2026-12-14):** `mods/rein-hub/shared/` is no longer in git (user decision, which revises
the one of 2026-12-11).

- This replaces "members commit it already synced" in section 3 and "committed in sync" in the notes
  above. Members commit `src/` alone.
- `npm test`, `npm run test:hub`, `npm run build` and `npm pack` generate the folder with `sync:hub`.
- The test that failed on a stale copy gave way to a test of the sync script
  (`tests/shared-sync.test.ts`).
