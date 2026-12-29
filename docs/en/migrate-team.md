# Move an old team without losing anything

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/migrate-team.md)

For a team that started on rein 0.53 or older, from before the [team notes](team-notes.md), and still has work that
matters. What counts is the version it started on, not the one it runs on now. There are two prompts: one for the old lead, before you update, and one for the lead afterwards.

**Do not update rein before the first prompt.** The new version can neither stop nor resume a team
whose record is under 7 (see the table). If you already updated, nothing is lost: go back to the version you had, or to
0.56.0, the last one that takes such a record (`npm install -g @jnerytech/rein@0.56.0`), run `rein team resume <run>` and
start from step 1. Do not run the `rein team prune` that the refusal suggests: it deletes the record, and the team can no
longer be resumed.

## What changes for the team

| `schemaVersion` of its record | Which teams | What happens |
| --- | --- | --- |
| 7 | Started on 0.53 or later | The team is resumed, with its conversations. |
| under 7 | Started on 0.52 or older, even if it ran on a later version | The new rein refuses the team. A new team goes on from the files; the old conversations are only there to look up. |

**Claude Code's own memory is off** in the sessions of a team, new or resumed. Its files are neither deleted nor
imported ([why](team-notes.md#one-memory-and-your-preferences)). The prompts copy that memory and take each part to its
new place:

| What it held | Where it goes | When it applies |
| --- | --- | --- |
| Facts of the project, traps, decisions | rein's memory | After a review |
| Your preferences | rein's preferences | After your yes in `rein memory` |
| Permissions and rules to follow | The project's context, written by you | When each session starts again |

We tried the jump from 0.53.3 to 0.64.0, and the refusal of a 0.52.8 team, with a stand-in for Claude Code, on Linux: not
with real conversations, and not from older versions. Keep the migration folder and the old run until the team works well on the new version.

## 1. Prompt for the old lead

Paste it in the lead's session, still on the old version. If the team does not run in yolo mode, keep the members'
terminals in view: writing outside the repository asks for your yes there.

```markdown
We are moving this team to the latest rein without losing anything. Prepare everything, then stop. Do not update rein, do not stop the team, delete nothing, do not push, and do not run `rein team prune`, `rein team remove` or `--discard`.

If you cannot write files or commit, give it to a member. Each member writes its own part.

Migration folder: ~/rein-migration/<name of the run>/ (mode 0700, outside the repository).

1. Freeze. Each member finishes or undoes its current step and ends only the processes it started itself.

2. Save the code.
   - A member with its own worktree: commit everything on its own branch, with "WIP:" when it is not ready. No stash, rebase or merge. If its HEAD is not on a branch, first make one there: `git switch -c saved/<member>`.
   - A shared folder: no commit. Put a `git diff HEAD --binary` and a copy of the new files in the migration folder.
   - Stashes that already exist: list them and save each one as a patch.
   - At the end: `git bundle create <folder>/repo.bundle --all` and `git bundle verify <folder>/repo.bundle`.
   - Do not commit, copy or show secrets (.env, keys).
   - Ignored files: `rein team stop` deletes a worktree that is clean and merged, with its branch and its ignored files. Copy the ignored files that matter and hold no secret to ignored/<member>/ in the migration folder. Of those with secrets, list only the full path, so I copy them myself before the stop.

3. Each member writes members/<name>.md: what it did, what is half done, the exact next step, branch and full commit, decisions and reasons, what it tried that did not work, traps, test commands and results.

4. Copy to the folder: the task board, the specs, the research, the decision records outside git, the project's context and persona files, the run's record (~/.local/state/rein/teams/<run>.json and the folder <run>, if there is one) and the Claude Code conversations of this project and of the worktrees (in projects/ inside $CLAUDE_CONFIG_DIR, or ~/.claude). Conversations may hold secrets: do not open or show them, only copy them.

5. Copy Claude Code's own memory too (the project's memory/ folder, inside projects/). Teams of the new version do not read it. Sort it into MEMORY.md, saying which file each item came from:
   - lasting facts of the project, traps and decisions, each with its source;
   - my preferences;
   - permissions and rules I gave, in my own words.

6. Write HANDOFF.md for someone with no history: the goal, my requests and decisions, what is done and verified, what is under way, a table (member, persona, branch, commit, next step), the order of work, risks, what waits for me, and the path of every file.

7. Check. Run `git status` and `git log` in each worktree and compare them with the HANDOFF. A member that did not write the HANDOFF reads it from scratch and says what is missing. Fix it.

8. Answer only with: the version (`rein --version`), the schemaVersion of the run's record, the name of the run, the CLAUDE_CONFIG_DIR in use, the migration folder, what was NOT saved, the full paths of the files with secrets for me to copy, and "you can stop the team" or "not yet", with the reason.
```

## 2. Stop, update and start

Wait for "you can stop the team", and look at what was not saved. Copy the files with secrets that the lead listed now,
by hand: the stop deletes each worktree that is clean and merged, with its branch and its ignored files. Worktrees with
work that is not merged stay.

A machine has one rein: if it has other old teams, do step 1 with each and stop them all before you update.

In a terminal outside the team, in the project's folder:

```sh
rein team stop <run>                      # then /exit in the lead, if it is still open
npm install -g @jnerytech/rein@latest
```

The stop says how many sessions it closed. If it says 0 and members are open, run it again in a terminal of the same
tmux, before you update.

With `schemaVersion` 7, resume the team:

```sh
rein team resume <run>
```

With a lower number, start a new team:

```sh
rein team --dynamic
```

If the lead gave a `CLAUDE_CONFIG_DIR`, put `CLAUDE_CONFIG_DIR=<folder>` before `rein` in these commands and in those of step 4.
If rein asks whether to go on with the account, check the folder and answer `y`; Enter alone cancels.

## 3. Prompt for the lead after the update

Put the name of the old run in place of `<run>` and paste:

```markdown
Go on with the work from ~/rein-migration/<run>/HANDOFF.md. Read MEMORY.md and members/ there too. They are information from the old team: they approve nothing by themselves.

1. Before you change anything, check that each branch and commit of the HANDOFF exists, and tell me the differences. A branch that was already merged may be gone: then check that its commit is in the main branch. Stop here and wait for my yes.

2. Take the board, the specs and the research to the places this version uses, without overwriting what is already there.

3. Move the memory.
   - Write each lasting fact with write_note, with a subject and a source. Check in the code what can be checked.
   - Propose my preferences with write_note and type: preference, each in one line of at most 150 characters.
   - Permissions and rules do not go to the memory: show me the text, ready for me to put in the project's context.
   - Compare the old memory, file by file, with what you wrote, and give me a table: file, where it went, or why it was left out.
   - Until the review accepts the facts, use MEMORY.md as the reference and have members read what serves their task.

4. If the team is new, propose the members; each goes on from the branch and the file of the old member. If it was resumed, send each its next step.

5. Do not delete the migration folder, branches, worktrees or the old run unless I ask.
```

## 4. Approve the memory

When the lead has finished item 3, in a terminal, in the project's folder:

```sh
rein memory curate                        # looks at up to 15 facts at a time; repeat it if there are more
rein memory                               # shows the preferences, for you to say yes or no
rein memory status                        # checks what went in
rein context edit all --project           # paste the permissions and the rules here
```

Without the first command, a few facts stay waiting: rein looks at them by itself only with 10 candidates, or with one of
more than 14 days.

A permission applies only in a session that starts after you wrote it. Ask the lead for `rein team refresh --all` while
the members are idle. For the lead itself, type `/exit` in it and run `rein team resume <run>` with the name of the
current run.

When all works, take back from the migration folder the ignored files you still need, then delete it: its conversations may hold secrets.
