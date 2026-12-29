# Where members work: git worktrees

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/worktrees.md)

In a git repository, each member that writes code works in its own
[git worktree](https://git-scm.com/docs/git-worktree), so one member never sees another's half-done files
and a build in one session never picks up another's changes.

![git worktree list in the project: your checkout on main, and the developer's folder on its own branch](../images/worktrees.en.svg)

- **Who.** The lead, devops, the reviewer and the pm work in your checkout (`workspace: main` in their
  persona). Every other persona, custom ones included, gets a worktree. A persona of your own chooses with
  `workspace: main` or `workspace: worktree` in its frontmatter.
- **Members on opencode.** Where rein can run one apart from the rest of your machine (Linux and WSL), it gets a folder
  with a repository of its own instead of a worktree, whatever its persona: `git` there says `not a git repository`, so look at its branch from your project.
  `rein team copy` makes no
  copy of that folder: what the member committed is on its branch, and the rest stays in the folder. See [Members on opencode](opencode.md).
- **Where.** In the project's `.rein/worktrees/<run>/<member>`, unless you
  [choose another place](#choosing-where-worktrees-go), on the branch `rein/<run>/<member>`. git does not see that folder.
  When it [cannot be used](#the-default-place), the worktrees go in `~/rein/<project>/worktrees/<run>/<member>`, and
  rein says why in one line. `<project>` is the name of the repository's folder, in lowercase letters, digits and
  hyphens; two projects with the same name share that folder, and their runs never collide. The base is the branch
  checked out in your checkout when the team starts; a member added later branches from that branch as it is then.
  `rein team status` says where members work, with the base and the folder (in a pipe, `worktrees: N (base <branch>)`), and the hub shows each member's branch.
- **What is in it.** The tracked files, plus the ignored files that the project's `.worktreeinclude` lists
  (Claude Code's convention: patterns like `.gitignore`, and only ignored files are copied). Nothing else is
  copied: a `.claude/settings.local.json` comes along only if `.worktreeinclude` lists it. There are no
  installed dependencies or build output: members set the worktree up as the
  [project context](project-context.md#project-context) says, and rein runs no install command. A copy stays while its worktree
  exists, so a `.env` listed there is a second copy of a secret. When git ignores a `.env` in the team's folder or at
  the repository's root and there is no `.worktreeinclude`, the start of a team says in one line that the members will
  not have it, and names the file to write; rein copies it into the worktrees made from then on. Some folders
  [get no copies](#ignored-files-and-folders-that-cannot-protect-them).
- **Uncommitted changes** in your checkout when the team starts are not in the worktrees. rein warns:
  `Your uncommitted changes in <folder> are not in the members' folders.`
- **Trust.** Claude Code trusts a worktree of a trusted repository, so one `claude` run at the repository's
  root is enough (see the [requirements](teams.md#requirements-and-limits)).
- **Off.** `rein team --no-worktrees`, `"worktrees": false` in a saved team, or the menu (a new team asks
  where members work; **Change where members work** changes it, for a new or saved team); for a running team, `rein team set --no-worktrees`, which applies to
  members new to it. There are none outside git, in a bare repository, with a detached HEAD, in a
  repository that has no commit yet, or when the folder is itself a linked worktree; the lead's prompt says
  so, and the members share the folder.

## Choosing where worktrees go

```sh
rein project store --worktrees ~/work/trees                  # this project: ~/work/trees/<run>/<member>
rein project store --worktrees ~/work/trees --all-projects   # all projects: ~/work/trees/<project>/worktrees/<run>/<member>
rein project store --worktrees repo                          # this project: .rein/worktrees/<run>/<member>
rein project store --worktrees default                       # remove this project's choice
```

The project's choice wins over the one for all projects, which wins over the default. `default` with
`--all-projects` removes the choice for all projects. `repo` puts the worktrees inside the project or refuses; it is
the way to keep one project inside when you chose a folder for all. A folder is a full path or starts with `~/`. `rein project store`
alone, and **Project settings** in the menu, show the place and whose choice it is; the menu changes this project's.

The choice is yours alone. rein keeps it in your configuration (`~/.config/rein/`), so a repository or an environment
variable cannot set it, and `--worktrees` is refused inside a Claude Code session. On native Windows rein refuses it too.

A new choice counts from the next team. A team keeps the place it started with for its whole life, also for members
added later, so their conversations resume.

### The default place

With no choice, a team that starts gets the project's `.rein/worktrees`. It gets `~/rein/<project>/worktrees` instead
when:

- the project keeps rein's files outside the repository (`rein project store external`);
- a symbolic link is in the way, or a `.gitignore` in `.rein/worktrees` lets git see files;
- [the folder is one rein does not accept](#folders-rein-accepts);
- the project is on a Windows drive seen from WSL, where ignored files would not be copied.

A choice you made is never changed this way: rein refuses it and says why. When `~/rein/<project>/worktrees` cannot be
used either, the team does not start. To keep every project's worktrees in `~/rein`, as rein did before:
`rein project store --worktrees ~/rein --all-projects`.

**Inside the project, keep in mind:**

- your tools may read the members' copies. vitest runs their tests unless you exclude them:
  `exclude: [...configDefaults.exclude, '.rein/**']`. ESLint needs `globalIgnores(['.rein/'])`. The default `include`
  of `tsc` skips folders that start with a dot; an `include` that names `.rein` needs an `exclude`. Unity reads
  `Assets/`, so it needs nothing;
- a member also reads your checkout's `CLAUDE.md`, and Node finds packages that the worktree is missing in your
  checkout's `node_modules`, so a build can pass by mistake: install the dependencies in the worktree;
- `git clean -fdx` keeps the worktrees but deletes the `.gitignore` that hides them; rein writes it again on the next
  `resume` or sweep. `git clean -ffdx` deletes the worktrees, with the work that is not committed;
- a member's git looks no higher than its run's folder, so in a worktree that lost its `.git` file it finds no
  repository instead of your checkout.

### Folders rein accepts

rein checks the place when you choose it, and again before it makes a worktree. It refuses a folder:

- inside this repository or one of its worktrees, except its own `.rein/worktrees`. So a project that is your home
  folder cannot use `~/rein`;
- inside another git repository. When that repository is your home folder, rein accepts it and warns;
- in rein's configuration or state folder, or in a Claude Code folder;
- below a folder that another user owns, or that others can write to (rein shows the `chmod` to run);
- with a control character, one of `*?[]{}()!\` or a `:` in its path (git reads the limit on where a member's git looks
  as a list separated by `:`);
- so long that a member's folder would pass 200 characters;
- that rein cannot write to, or on a disk that is not mounted.

rein makes the folders that are missing, for you alone (mode 700). From WSL, a folder on a Windows drive is accepted
with a warning: it is slower, other Windows programs can read it, and it may be copied to a cloud.

### Ignored files and folders that cannot protect them

Ignored files often hold passwords. rein does not copy the `.worktreeinclude` files to a folder that cannot keep them
private: one on a Windows drive, or on a disk that keeps no permissions. This counts wherever your repository is. rein
names the files it skipped, the folder and why. To have them copied anyway, for teams you start from then on:

```sh
rein project store --worktrees <folder>|repo --copy-ignored
```

## From a member's branch to the base

The member commits on its branch and rebases it on the base before it
says "ready". Devops merges each branch into the base in your checkout, one at a time. A conflict, or checks that
fail after the merge, go back to its author, and devops aborts that merge. After a merge that stands, devops runs `rein team sweep <member>`.

## Sweeping worktrees

`rein team sweep [<member>...] [--run <run>]` looks at each member's worktree and never loses work.
It decides without the run's lock and changes a worktree only inside it, checking again first:

| What it finds | What it does |
| --- | --- |
| Merged, clean, member active and idle | Resets the branch to the base. The worktree stays, so the member keeps its setup. |
| Merged and clean, member busy | Leaves it for the next sweep. |
| Merged and clean, member leaving (`remove`, `stop`, `prune`) | Removes the worktree and its branch. |
| New commits not in the base, uncommitted changes, or HEAD off the branch | Keeps it and says what is there, one row for each member: `developer-01  3 commits not in main, 2 changed files`. |
| The member's session is still open | Keeps it: a folder is not taken from under a running session. |

`rein team sweep`, `stop` and `remove` say the result first, then warn of what rein kept, with the folder that
holds it. When the member is leaving, the commands to type follow: `git merge <branch>` for the commits, and
`git branch keep-<member> <commit>` for a commit that is on no branch.

A folder that is not on its member's branch is judged by the commit it is at. Already in the base: nothing to
warn of. On another branch or a tag: the row names it. On no branch: rein says so and how to keep it. When git
cannot answer, the row says `rein could not check if it is in main`, also for a member on another program, in
whose repository rein runs no git.

rein runs the same sweep by itself in `rein team remove`, `stop`, `resume` and `prune`, so there is no manual
cleanup. A record written by a newer rein is not swept. `rein team stop` removes merged, clean worktrees;
`rein team resume` makes one again for each member it starts.

When a worktree is created, removed or swept, rein also looks after what could go wrong:

- **A failed create leaves nothing.** If git, the lock or the copy of a `.worktreeinclude` file fails, rein
  removes the worktree and the branch it had made, so the member's name is free again.
- **Submodules.** rein does not look into a submodule. A worktree with one checked out counts as work: it is
  not reset or removed by itself, and the sweep names the submodule. To clean it by hand, first commit and push
  what the submodule holds. Then, for a member that stays, empty the submodule's folder in its worktree and keep
  the folder itself: the next sweep resets the worktree. For a member that left, run
  `rein team remove <member> --discard` or `rein team prune --discard`: a plain removal keeps refusing while the
  git folder of a submodule is left, since commits in it would go with it. Both ways delete what was not pushed.
- **Ignored files** that git does not keep (build output, say) go with a removed worktree. They do not hold the
  removal back; the sweep names the first five in a warning. Files that `.worktreeinclude` copied are not named
  while they are still the same as in your checkout, which has them.
- **Your own worktrees stay.** rein drops only the entry of a member's worktree from git's list, never the
  ones you made with `git worktree add`, even when their folder is missing.
- **A renamed or deleted base.** When the base branch is gone (`master` renamed to `main`, say), a branch of
  yours that has the member's commits stands in for it, the one you have checked out first. With none, the
  sweep keeps the worktree and says the base is gone, without suggesting `--discard`: fix the base or merge
  the work by hand. `--discard` would still delete it, along with work rein could not check.
- **A worktree whose folder you deleted by hand.** When its member leaves, rein drops it from git's list, without
  a warning once the work was merged. When the member stays, the sweep says the worktree is gone, and
  `rein team resume` or `add` makes it again.

## Discarding unmerged work

`--discard` is the only way rein deletes work that is not merged: `rein team remove <member> --discard`
and `rein team prune --discard` remove the worktree and its branch with whatever is in them, and print what
they dropped. Without it, rein keeps the work and says so; the lead asks you before it uses `--discard`. A
run whose worktrees still hold work is kept by `prune`, and `prune --dry-run` says so.

`--discard` deletes on its own only a worktree that is clearly rein's: at `<folder>/<run>/<member>`, on the
branch `rein/<run>/<member>`, where `<folder>` is one rein picks itself or one your own settings name now. For
any other, rein first shows its full path and branch, says that uncommitted files are lost, and asks. Without
a terminal, or inside a Claude Code session, it keeps that worktree and says so, even with `--yes`.

## What rein checks before it deletes

The run record is a file a member can write, so rein does not delete on its word. Before a reset, a removal
or a discard, `--discard` included, it confirms that:

- the record is the one of the run you named, and its worktrees folder is named for that run;
- the folder is `<worktrees folder>/<member>` and the branch `rein/<run>/<member>`;
- no part of the path is a link;
- git lists that folder as this member's worktree, and shows the branch in no other folder.

When one of these fails, rein keeps the worktree and the branch and says why. A member does not start in a
folder that git does not confirm as its worktree: `resume` leaves that member out and brings back the
others, and `refresh` does not stop it. `resume` starts nothing when the record names a wrong worktrees
folder. `prune` removes only the worktrees rein made and then the run's folder once it is empty: files of
yours stay, and so does a link you made at that folder, with the folder it leads to. When the project folder
and the members' worktrees are gone, there is nothing left to protect, and `prune --discard` removes the run. While a
worktree of a project that is gone is still there, rein keeps the run, with `--discard` too, and says what to delete by
hand.

### Git in a member's worktree

rein runs git in a member's worktree only when it is the one rein created: its `.git` file and git's own folder
for it, in your repository, name each other as `git worktree add` wrote them. If that worktree has a settings
file of its own (`config.worktree`), it may set only what `git sparse-checkout` writes there, and what your
checkout's own `config.worktree` has with the same value, which git copies into a new worktree. An include
there must name a full path. Otherwise rein keeps the worktree and says why, and does not start the member
there. After you change such a value in your checkout, change it in the worktree's file too. When you moved the repository or the
folder, `git worktree repair` fixes it.

When rein reads or updates a member's worktree, git hooks and the file system monitor are off there. Creating a
worktree runs your `post-checkout` hook as usual.

## A disk that is not mounted

The folder of the worktrees can be on a disk of its own. When that disk is not mounted,
the worktrees are not there, but they were not deleted. rein records the mount point of the disk when the
run gets its worktrees, and while nothing is mounted there it drops none of them:

- `rein team add`, `resume`, `refresh`, `set --tier` and `set --worktrees` refuse, naming the folder and the
  mount point, and change nothing: `developer-01: <path> is not available: nothing is mounted at <mount>`.
  A member started by hand stops with the same message.
- `sweep`, `stop` and `remove` keep the worktree and its branch, and say why. `prune` keeps the run.
- `rein team status` names the member among the folders that rein cannot reach (in a pipe, `not available`).

Mount the disk and run the command again: the work is as it was. If the disk will not come back, `--discard`
(`remove` and `prune`) drops git's entry and the branch; the files stay on that disk. `remove --discard` also
works on a member that a plain `remove` already took out. If the disk does come back after that, the folder
is still there and git does not know it: `add` asks you to move it away first.

A folder rein cannot look at (permission denied, a failing disk) is treated the same way. A folder that is
missing while its disk is there was deleted: the rules of [sweeping](#sweeping-worktrees) apply, and
`rein team resume` makes it again. rein cannot tell a disk from one mounted in its place at the same point,
and a bind mount that is not there reads as a deleted folder. The mount point is recorded once: worktrees
moved to a disk of their own later are not covered.

## Git version

To tell that a branch was merged, rein uses `git merge-tree --write-tree` (git 2.38 or
later), which also sees squash and rebase merges. With an older git it checks ancestry only, so a
squash-merged branch looks unmerged and is kept until you use `--discard`.
