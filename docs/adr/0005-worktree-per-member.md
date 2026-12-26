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

> **Replaced by section 9 (2026-12-22):** where the folder is. The branch, the base and the path fixed
> per member still hold.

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
| **merged and clean** | the worktree has no changes (tracked or untracked, ignored files excepted: `git status --porcelain --ignore-submodules=dirty` is empty) and no submodule checked out (section 9.5), and the checked tip `T` adds nothing to the base. That means `T` is an ancestor of the base, **or** `git merge-tree --write-tree <base> T` gives the base's own tree, which also catches squash and rebase merges | **reset**, only while the member is **idle** (below). The worktree stays, because it is the member's cwd and holds its installed dependencies | **removed:** `git worktree unlock`, then `git worktree remove` without `--force`; what git refuses is kept (section 9.5). Then `git branch -D <branch>` (the content is in the base, checked just before) |
| **has new commits** | the branch adds content to the base | kept as it is: work in progress | **kept**, reported as unmerged work |
| **has uncommitted changes** | the `git status` above is not empty, or a submodule is checked out | kept: work in progress | **kept**, reported as uncommitted work |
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
- **Lead guard (ADR 0004):** the deny rules gain `Edit(//<stateDir>/worktrees/<run>/**)` (the recorded
  folder since section 9). The hook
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

### 9. The place of the worktrees, and how the user changes it (2026-12-22, replaces D3)

> **Amended by section 10 (2026-12-25):** the default place. The choices, the recorded folder, the checks
> and the removal rules still hold.

**Why.** The user wants to find the worktrees easily and to choose their place. Decided by the user: the
default stays outside the repository, "something like rein/{project}/worktrees", and it is configurable.
The rest was accepted by the lead on 2026-12-22, within that request; the user is told and may still change
it. Findings of reviewer-01 and security-01 on the first version are included.

**What matters here, in order:** no work is lost and nothing of the user's is deleted; the place is easy
to find; a conversation still resumes. Speed and disk use do not change.

**Facts checked** (git 2.43, temporary repositories):

| Probe | Result |
|---|---|
| The member's folder is gone because its disk is, with an uncommitted file in it; `worktree remove --force` | **succeeds.** When the disk is back the file is there, but git no longer knows the worktree. rein can do this today, when `worktrees/` in the state folder is on a disk of its own: `state` reads a missing folder as "nothing uncommitted" (`src/team/worktree.ts`), and `ensureWorktree` drops the entry before it makes a new one |
| The member's folder is a link to the moved worktree; `remove --force` | git reports an error, but **has emptied the folder the link points to** |
| The run's folder is a link; `remove` | succeeds, through the link |
| The member's folder is a plain folder of the user's, or a link to one; `remove --force` | refused, and the user's files stay |
| A locked worktree with a missing folder; `git worktree prune --expire=now` | its entry stays |
| A worktree inside a repository loses its `.git` file; `git rev-parse --show-toplevel` in it (security-01) | gives the outer checkout, so a `git reset --hard` there acts on the main checkout |
| Claude Code 2.1.356 started in folders with paths of 109, 231 and 292 characters | the conversation folder has the full name for 109; for the other two, 200 characters, a hyphen and a hash |
| A worktree in an ignored folder of the repository; `git clean -ffdx` in the main checkout | **would delete it** (`-fdx` skips it) |

#### 9.1 The place

| Choice | A member's folder |
|---|---|
| **Default** | `~/rein/<project>/worktrees/<run>/<member>` |
| **A folder for all projects**, `<folder>` | `<folder>/<project>/worktrees/<run>/<member>` |
| **A folder for one project**, `<folder>` | `<folder>/<run>/<member>` |
| **Inside the repository**, for one project | `<main checkout>/.rein/worktrees/<run>/<member>` |

- The project's choice wins over the one for all projects, which wins over the default.
- `<project>` is the name of the main checkout's folder, written as run ids write it (`runFolderName`:
  lowercase letters, digits and hyphens).
- **No suffix when two projects share a name.** They share `~/rein/app/worktrees/`, and nothing collides:
  a run id is unique across all projects of the user (a start reserves it, `claimRun` in
  `src/team/registry.ts`), and an id whose folder exists is skipped (`hasLeftovers`). A suffix would need
  a registry of names, and a folder's name would depend on
  which project came first. `rein team status` says which run is whose.

#### 9.2 Setting it

- **Commands**, next to the other project choices:
  - `rein project store --worktrees <folder>|repo|default` for this project;
  - `rein project store --worktrees <folder>|default --all-projects` for all.

  `<folder>` is absolute or starts with `~/`, so a folder is never confused with the words. `default`
  removes the choice. `rein project store` alone, and the "Project settings" screen, show the place and
  where the choice comes from; the screen changes this project's.
- **Kept in the user's configuration only:** `worktrees` in `projects/<key>/project.json`, and in a new
  `~/.config/rein/config.json` for all projects. Each holds the folder's real path and its mount point
  (9.4), or `repo`.
- **A repository cannot choose.** rein reads no such key from `.rein/config.json` or a saved team, and
  there is no environment variable for it (a project's `.env` could carry one).
- **Only the user sets it:** `--worktrees` is refused inside a Claude Code session (`insideSession`), as
  context writes are. This stops an accident, not an agent that edits the file by hand.
- **A `project.json` or `config.json` that cannot be read stops the start** and is named. rein does not
  fall back to the default.

#### 9.3 One place per run, recorded

- **`options.worktrees` gains `dir`**, the run's own folder (`<place>/<run>`, absolute, links resolved),
  **and `mount`** (9.4), and `copyIgnored` when the user allowed that copy (9.6). They are written when the run
  gets worktrees: at `start`, or at the first `rein team set --worktrees`.
- **A new choice counts from the next team.** A running, stopped or resumed team keeps its `dir`, also for
  new members. So conversations keep their path, and one team is in one folder.
- **`RunMember.worktree` stays as it is.** `add` builds a member's path from `dir`; everything else reads
  the member's record.
- **One function, `runWorktreesDir(run)`, replaces `worktreesDir(run, env)`** in the guard, prune, add and
  undo. Nothing recomputes the path from the settings. `hasLeftovers` is the exception: it asks about an id
  that has no record yet, so it looks in the place just chosen.
- **A run without `dir`** (from before this section, the team that builds it included) is in
  `<stateDir>/worktrees/<run>`, with links resolved as `physical` does. That is one fallback in this
  function, not a migration.
- **The record version becomes 6.** An older rein would put a new member in the state folder, where check 2
  of 9.5 keeps it forever, and would treat a missing disk as a deletion. Reading version 6 as newer, it can
  list and stop the team, and neither sweeps nor writes it. Today's prune would still delete the record, and
  leave the worktrees with no team: step 1 makes prune keep a record of a newer rein, `--discard` included,
  and say why.
- **Teams with a version 5 record keep working, live ones included** (lead, 2026-12-22, an exception to "no
  migration code"). The new rein reads, resumes, refreshes, adds to, sweeps, stops, removes from and prunes
  them, with their worktrees where they are: the fallback above gives their `dir`, and the checks of 9.4 and
  9.5 use it. Only an older rein refuses version 6.
  - **The version is fixed when the record is made.** A new run is version 6, with or without worktrees. Every
    later write keeps the number the file had (2 to 4 still become 5). So a live version 5 team stays at 5,
    and its lead, whose process still runs the older code, can still write its record: the quota limit is
    enforced through that write (`src/team/quota-watch.ts`).
  - **Only a version 6 record gets `dir`.** `rein team set --worktrees` on a version 5 team without worktrees uses
    the fallback folder, and says that the chosen place counts from the next team.
  - For the developer: `migrateRun` must keep the file's number (today it replaces it in memory), and
    `recordToWrite` (`src/team/registry.ts`) is the only place that stamps it.
- **The hub needs no change:** it reads `worktree.cwd` and `workedIn`.

#### 9.4 A folder that is missing is not always deleted

Before anything reads a missing folder as "deleted by hand", one function, `placeState(run, member)`, says
which it is:

- **`mount`** is the topmost folder on the same device as the place (walk up while the device number of
  the parent is the same, up to `/`), found when the folder is chosen and again when the run
  starts. The number itself is not kept, since it can change on a restart.
- **`unavailable`:** the member's folder is not there and `mount` is no longer a mount point (it is gone, or
  is on its parent's device); or looking at the folder fails with anything but "does not exist" (`existsSync`
  answers false for "permission denied" too). **`/` always counts as mounted.**
- **`gone`:** the folder does not exist and its disk is there. Today's rules apply.
- **`there`:** the folder exists.
- **A run without `mount`** (from before this section) follows today's rules, except that a folder rein cannot
  look at is `unavailable`.

| Command | When the place is `unavailable` |
|---|---|
| start, add, resume, refresh, `set --worktrees`, `set --tier` (it restarts members) | refuses, names the folder and the mount point, and changes nothing. Never another place, never the main checkout |
| a member's own process (`src/team/launch.ts`) | stops with the same message, before it changes folder |
| sweep, stop, remove | the worktree and its branch are kept, with that reason |
| prune | the run is kept |
| `--discard` | the way out for a disk that will not come back: drops git's entry and the branch, and says that the files stay on that disk |
| status | shows the place as not available |

**When it is checked.** For every member the command affects, before the first session is stopped or started and
before the record is written; then again under the run's lock, right before a worktree is made. So a refresh
does not leave a member stopped, and a resume does not leave half a team running.

**At the start**, before the run is claimed, rein also refuses a place that it cannot write to, or whose disk is
not mounted. A folder that is only missing is made.

**Limits:** both of these read as `gone`: a mount of a folder of the same disk (`mount --bind`) that is absent,
and another disk mounted at the same point. git's entry is dropped then, but no file is deleted.

#### 9.5 What rein deletes

- **Folders:** a member's worktree, through `git worktree remove` only. Then the run's folder, with
  `rmdir`, once it is empty. rein deletes nothing above it, and nothing under a place recursively. So the
  user's own files in a chosen folder are never touched.
- **Before a reset, a removal or a discard**, in the checks and again under the run's lock, `ownWorktree`
  confirms all of these. If one fails, the worktree is kept, with the reason, `--discard` included. The record
  can be written by a member, so it is not enough that it agrees with itself:
  1. the run is the one the command asked for: `run.run` is the name of the record's file, compared before the
     sweep decides anything, and the last part of `dir` is that id. Otherwise a record of run A that names
     run B would have `prune --discard A` delete B's work;
  2. the member's name is a valid one (a single path part), the recorded path is exactly `<dir>/<member>`, and
     the branch exactly `rein/<run>/<member>`, since `--discard` deletes the branch it names;
  3. no part of the path is a link: the real path of the folder is the recorded one;
  4. git lists that path as a worktree of this repository, locked with `rein team <run>` or on the member's
     branch, and `git rev-parse --show-toplevel` in it gives that path, not an outer checkout.
- When the folder is `gone` or `unavailable`, 3 is checked on what exists of the path, and 4 needs no folder and
  also passes when git no longer lists it: only the branch is left to clean. It fails when git lists the
  member's branch at another path: the worktree is there, and the record is wrong.
- `ensureWorktree` and `undoWorktree` pass the same check before they drop an entry, and
  a member does not start in a folder that fails 4.
- **Not a boundary against the user's own processes:** a member with a shell can delete folders without
  rein. The check keeps rein from doing it by mistake, or through a changed record.
- **Git in a member's worktree (2026-12-23):** rein runs git there only when it is the one rein created, and
  every such call goes through `inWorktree` (`src/team/worktree.ts`), which checks again each time:
  - `.git` is a plain file naming a folder directly under `<common git dir>/worktrees` of the user's
    repository, whose `gitdir` names that file and whose `commondir` is `../..`;
  - its `config.worktree`, when there is one, is a plain file with no key but those `git sparse-checkout`
    writes and those the user's checkout has in its own `config.worktree` with the same values, read at
    that moment (`git worktree add` copies that file). `core.worktree` never counts, and an include only
    with a full path;
  - git runs there with `core.fsmonitor`, `core.hooksPath` and `submodule.recurse` switched off. Creating a
    worktree keeps the user's `post-checkout` hook;
  - rein does not look into a repository inside the worktree (`--ignore-submodules=dirty`). A checked-out
    submodule counts as work, so the worktree is not reset or removed by itself, and `git worktree remove`
    runs without `--force`.

  When a check fails, the worktree is kept, with the reason, `--discard` included, and the member does not
  start there.

#### 9.6 Which folders are accepted

Checked on the real path of the run's folder (`<place>/<run>`), not only on the folder the user typed:
`~/.config` for all projects would put a project called `rein` in `~/.config/rein/worktrees`. Checked when the choice is
made, with an example run id, and again whenever rein is about to make a worktree. For a run without `dir`
(9.3), which is where it is, only the rule about owners and write access refuses; the others warn.

| Folder | Answer |
|---|---|
| In this repository or one of its linked worktrees, other than `repo` | refused: it would show in `git status`, or go with that worktree. This includes the default when the repository is `~/rein` itself; the message gives the command to choose |
| In another git repository | refused: its `CLAUDE.md` and packages would reach the members, and a worktree that loses its `.git` file would act on it. Except a repository whose root is the home folder (settings kept in git), whose files reach every folder of the user already: accepted, with the last warning of `repo` below, since git commands there would act on the user's settings |
| In rein's configuration or state folder, or a Claude Code folder | refused: they hold settings, records and conversations, and rein deletes `<stateDir>/<run>` with everything in it |
| An existing part of the path, from `/` down, is owned by someone other than the user or root, or can be written by its group or by others and has no sticky bit | refused, with the `chmod` to run: whoever can write there could swap a member's folder. Write access of the user's private group (the primary group, with the same number as the user) is accepted, since a umask of 002 gives it to every folder. Not checked on a Windows drive, which keeps no modes |
| With a control character or one of `*?[]{}()!\` | refused: a permission rule would not match it as written |
| A member's working path over 200 characters | refused: Claude Code shortens the name of the conversation folder (probe above), and rein and the hub look for the full name, so the member would not resume |
| On a Windows drive from WSL | accepted, with a warning: slower, readable by other programs of Windows, and perhaps copied to a cloud (OneDrive). Ignored files are not copied there, see below |

- **rein makes every missing part of the path with mode 700**, whatever the umask, so copied secrets are readable
  by the user only. If something that is not the user's own plain folder is there, rein refuses it.
- **Ignored files are not copied to a place that cannot protect them** (lead, 2026-12-22 and 2026-12-23): one on
  a Windows drive, also when it is mounted to keep Linux modes, since programs of Windows and OneDrive read it
  anyway; or one where the run's folder does not keep mode 700 after rein sets it (a USB disk without modes).
  This holds wherever the main checkout is, on a Windows drive too: ignored files often hold passwords. rein
  skips the files that `.worktreeinclude` lists, names each one, and says which folder it is and why. Files it
  does copy to such a folder are named too. Two exceptions:
  - a run without `dir` (9.3) keeps getting its copies: it could not have asked;
  - the user allowed it with `--worktrees <folder>|repo --copy-ignored`. It is kept with that choice, and in the run's
    record, which is what counts when a worktree is made again.
- **A Windows drive is known by its filesystem** (`drvfs`, or `9p` with `aname=drvfs`, in `/proc/mounts`), not by
  `/mnt/<letter>`: the user can mount drives elsewhere (`wsl.conf`). This holds for every rule of this section.
- **A project under `/mnt` keeps the default** in the Linux home. git works across the two disks, and the
  lock keeps a `git gc` of Windows, which cannot see the folder, from dropping the entry.
- **Native Windows:** teams run in WSL only, so `--worktrees` is refused there and says so. No Windows path
  is stored, and the 260-character limit does not apply.

**Inside the repository (`repo`)**, rein makes `.rein/worktrees/` as it makes `.rein/runs/`: it refuses links
(`assertReinPath`) and writes a `.gitignore` with `*`, and it refuses one that lets files through
(`keepsOut`). `rein project store repo|external` never moves it. Choosing it prints this warning:

- tests, compilers and searches of the main checkout may read the copies;
- a member also reads the main checkout's `CLAUDE.md`, and Node finds packages missing from the worktree
  in the main checkout's `node_modules`, so a build can pass by mistake;
- `git clean -ffdx` deletes the worktrees, with the work in them;
- in a worktree that loses its `.git` file, git commands act on the repository around it: here, the main
  checkout. rein does not start a member there, but one that is running is not stopped.

#### 9.7 Rules built on the old path

- **The lead's deny rule** becomes `Edit(//<dir>/**)`, from the record. The guard hook does not change: it
  allows only Claude Code's memory folder, so it does not depend on the place.
- **Members** have no rule on the path. Trust comes from the repository (section 6), wherever the worktree is.
- **Texts:** the member's preamble already prints its own path. `rein team` prints the run's folder at the
  start, and `rein team status` always shows it.

#### 9.8 Alternatives

- **Keep the state folder and only print the path better, or add a link to it:** cheap, but the user asked
  for another place, and a link is one more thing to clean.
- **The place can change during a run:** members of one team in several folders, several deny rules, and a
  removal that must know them all.
- **Move the existing worktrees (`git worktree move`):** their conversations would not resume.
- **A marker file in each place** to tell a missing disk: it is lost with a folder the user deletes, and then
  every deletion by hand reads as a missing disk.
- **A hidden default (`~/.rein`):** harder to find, which is the complaint.

#### 9.9 Consequences

- Worktrees are visible in the home folder, so they are also easier to delete by hand. Unmerged commits
  survive that (they are in the repository); uncommitted work does not.
- A project whose disk is missing cannot be swept or pruned until the disk is back, or `--discard`.
- **One-way door:** record version 6, with `dir` and `mount`. The default and the commands can change later,
  since each run keeps its own place.

#### 9.10 Implementation plan

Each step is one commit, passes the three checks and leaves rein working. Tests use real git in temporary
folders and never the real `~/rein`. Security verifies steps 1 to 5.

1. **A missing disk is not a deleted worktree. Ships alone, first:** it fixes today's defect, in the state
   folder, and needs nothing of the other steps. `mount` in the record (a new optional field, still version 5),
   `placeState`, the table of 9.4 and when it is checked. The device lookup goes through the ports, so tests can
   take a disk away. Prune keeps a record written by a newer rein (9.3), so that the release before version 6
   already does.
   *Tests:* each row of 9.4; the disk comes back with its uncommitted file and `git status` works; a place on
   `/`, deleted by hand, is `gone` and is made again; a run without `mount` works as today; a folder rein cannot
   look at is kept; a refresh and a `set --tier` that are refused leave the member running and the record as it
   was; a resume that is refused starts nobody; a version 6 record survives `prune` and `prune --discard`.
2. **The recorded folder.** `dir`, version 6, `runWorktreesDir`, the guard, prune, add and undo. The place is
   still the state folder.
   *Tests:* a version 5 run is read, resumed, refreshed, added to, swept, stopped, has a member removed and is
   pruned, all in the old folder and with its conversations, also when the state folder is reached through a
   link; its record still says 5 after each write; `set --worktrees` on a version 5 run without worktrees
   leaves it at 5, without `dir`, in the old folder, also when turned off and on again; a new run says 6, without
   worktrees too, an older reader takes it as newer, and `set --worktrees` gives it `dir`; the deny rule and `add` follow a `dir` elsewhere; `runWorktreesDir` ignores a changed
   `XDG_STATE_HOME` when there is a `dir` (a unit test: the record is in that folder too).
3. **Safe removal.** `ownWorktree` in sweep, prune, undo and `ensureWorktree`.
   *Tests:* the member's or the run's folder is a link, and the target keeps its files; run A's record rewritten
   as run B's, with B's folder and members, then `prune --discard A`: B keeps everything; a record that names
   `main`, another path or a member `..` deletes nothing; a branch that git lists at another path is kept; a worktree without its `.git` file is kept, and its
   member does not start; a user's file in the place survives prune; a version 5 run passes the check and is
   swept, removed from and pruned as before.
4. **The choice.** `--worktrees`, `--all-projects`, both files, the checks of 9.6, `repo` with its warning, the
   settings screen in both languages, and the folder in the output of start and status. The default is still
   the state folder.
   *Tests:* which choice wins; a key in `.rein/config.json` or a saved team is ignored; refused inside a session
   and on Windows; each row of 9.6, warnings included; `<stateDir>`, and `~/.config` with a project called
   `rein`; `/tmp` with a folder of another user in the path; a umask of 002; ignored files are
   skipped and named in a place that keeps no modes and on a Windows drive that keeps them, the main checkout on
   that drive too, and copied with each exception; a drive mounted outside `/mnt` is recognised;
   a version 5 run whose path has parentheses, or over 200 characters, is still resumed and added to, with a
   warning; a chosen disk that is not mounted
   creates nothing on the disk below; a place without write permission leaves no run, branch or folder; an
   unreadable `project.json` or `config.json` stops the start; a running team keeps its place after a change;
   `.rein/worktrees` as a link, or with a `.gitignore` that lets files through, is refused; `git status` stays
   clean.
5. **The new default,** `~/rein/<project>/worktrees`.
   *Tests:* two projects with one name; a repository at `~/rein` is refused with the command to choose; a home
   folder that is a git repository works; a failed start leaves no empty run folder.
6. **Documentation**, English and Portuguese: `worktrees.md`, the examples in `teams.md`, `project-files.md`,
   `usage.md`, and the help. Then `implementation: done` here.

Step 1 is a release of its own. Steps 2 to 6 ship together.

#### 9.11 Decided

- **Decided (lead, 2026-12-22, the user may still change it):** the default of 9.1, with no suffix; `.rein/worktrees` is offered, for one
  project at a time and with its warning; a new choice counts from the next team.
- **Decided (lead, 2026-12-22 and 2026-12-23):** ignored files are not copied to a place that cannot protect them,
  with the two exceptions of 9.6. No question is open.

### 10. Inside the project by default (2026-12-25, replaces the default of 9.1)

**Decided by the user on 2026-12-25, knowing the costs:** with no choice made, a team's worktrees go in the
project's `.rein/worktrees/<run>/<member>`. Whoever starts a team in a new project finds them there with nothing
to configure.

**The reason for the old default, kept for the record:** on 2026-12-22 the user wanted the folder outside the
repository and easy to find, `~/rein/<project>/worktrees`. Outside, no tool of the main checkout reads the copies
and no `git clean` reaches them. The user now prefers one place per project over that protection.

1. **`~/rein/<project>/worktrees` becomes the second place.** A start without a choice uses it, and says why in one
   line, when the inside place cannot be used: `external` storage, a link in the way, a `.gitignore` that lets
   files through, a rule of 9.6, a `:` in the path (git reads the
   limit of point 4 as a list; `;` on native Windows), or a project on a Windows drive seen from WSL (ignored files
   would not be copied there). Falling back keeps a start without configuration working; both places are rein's own, so a repository
   that causes the fallback does not choose a path.
2. **A choice never falls back.** `repo` now means "inside, or refuse"; it also puts one project inside when a folder
   is chosen for all. `default` still removes the choice. The old place needs no word of its own:
   `--worktrees ~/rein --all-projects` gives exactly it.
3. **Teams that exist keep their place** (9.3), and a saved choice still wins. rein recognises a run's folder in both
   places, so a team in `~/rein` is swept, pruned and discarded as before.
4. **Against the costs.** Probed on 2026-12-25 with git 2.43:
   - A member's process gets `GIT_CEILING_DIRECTORIES` with the run's folder. A worktree that loses its `.git` file
     then gives "not a git repository", instead of the main checkout. A healthy worktree is not affected.
   - `git clean -fdx` keeps the worktrees but deletes `.rein/worktrees/.gitignore`, and git then shows them. rein
     writes it again on resume and sweep. `git clean -ffdx` deletes the worktrees: the docs warn.
   - vitest runs the tests of the copies; `tsc` with its default `include` does not read them. The docs give the lines
     to exclude `.rein/` for vitest and ESLint, and say what `tsc` and Unity need.

**Alternatives.** *Refuse instead of falling back:* a project in `external` mode could not start a team without
configuration. *Keep the old default and only offer `repo`:* what 9.1 did; the user decided against it. *A new word for
the old place:* one more word for what a folder already says.

**Consequences.** Worktrees go with the project's folder when it is deleted or moved. Tools without an exclusion may
read the copies. It is easy to undo, since each run records its place.

**Plan.** (a) Both places recognised, the ceiling and the `.gitignore` written again. (b) The new default and its
fallback. (c) Documentation in both languages, and this repository's `vitest.config.ts`.

## Alternatives considered

- **Worktrees inside the repository** (`.rein/worktrees/` or Claude Code's `.claude/worktrees/`):
  trust is inherited and the path is easy to find. But the main checkout then contains every member's
  copy, which shows in `git status` (probe) and gets picked up by test runners, `tsc` include globs and
  searches. vitest's default excludes, for example, do not cover `.claude/`. Rejected as the default;
  section 9 offers it as a choice.
- **A sibling folder** (`../<repo>.rein/<member>`): easy to see, but it writes outside the project into
  a folder rein does not own, and it clutters the user's source tree. The state folder already holds
  every other piece of rein's run data. (Section 9 replaces the state folder, and still rejects this one.)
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
  - the path of a worktree once it is made, which saved conversations are keyed on (section 9: the place
    of the next team can change, a made one cannot move);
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
      `status --porcelain --ignore-submodules=dirty`. Its order: changes, then `elsewhere` (`HEAD` not on
      the member's branch), then commits, then merged;
    - `reset(T)`: `merge --ff-only <base>` when `T` is an ancestor. Otherwise `read-tree -m -u T <base>`
      with `HEAD` still at `T`, then `update-ref refs/heads/<branch> <base> T`, and on a failed swap
      `read-tree -m -u <base> HEAD` (B1, N1). Never `switch -C`;
    - `remove`, which unlocks first, runs `worktree remove` without `--force` (S4, section 9.5). It
      handles a folder that was deleted by hand.

    It runs git through the ports.
  - The persona frontmatter key `workspace: main | worktree` (default `worktree`), with `main` in the
    built-in reviewer, pm and devops (en and pt-BR).
- **Observable result:**
  - Tests against real temporary repositories cover:
    - each row of section 4's table;
    - squash and rebase merges counted as merged;
    - a commit made between `state` and `reset` survives, for both reset paths (B1);
    - a checked-out submodule keeps its worktree (S4, section 9.5);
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
  **Replaced (user, 2026-12-22):** the default stays outside the repository, in a place that is easy to
  find, and the user can choose another. See section 9.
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
- **S4:** submodules are counted in the clean check (section 4, step 2). The `remove --force` retry is gone:
  section 9.5.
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
  check, which narrows the window between the check and the removal (section 4, step 2). Replaced by
  section 9.5: there is no retry.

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

## Note (2026-12-26)

The exception of section 9.3 for teams with a version 5 record is over: rein reads as a team only the version it writes
(ADR 0008). Such a run is listed and pruned, and its worktrees are left for the user to remove by hand.
