---
id: "0006"
title: "The team's handoff loop, written once for every role"
status: accepted
implementation: done
date: 2026-12-11
related: ["0001", "0003", "0004", "0005", "0007"]
supersedes: []
superseded-by: null
refs: ["docs/persona-methodology.md", "blocks/en/team-dynamic-policy.md", "personas/en/lead.md"]
---
# ADR 0006: The team's handoff loop, written once for every role

## Context

Today the flow of work in a team (who hands what to whom, and when a step is done) is whatever the lead
improvises. The texts give pieces of it, in four places, and the pieces disagree.

**What the texts say today**

| Where | What it says about the flow |
|---|---|
| `personas/en/lead.md`, "How you work" | a size table (trivial / small / larger), a brief (Goal, Context, Constraints, Done when, Report back), "send each non-trivial change to the reviewer, and to the tester when behaviour changed; findings go back to the author", "ask devops to integrate, with your approval" |
| `blocks/en/team-dynamic-policy.md` | an 8-phase lifecycle (understand, design, security, build, test, review gate, document, deliver), **only in dynamic teams**. A static team never sees it |
| `blocks/en/team-preamble.md` (every member) | "when you finish, send the lead a short report"; "before editing a file another member may be editing, agree with them" |
| member personas | reviewer: "tell the **author**"; tester: report bugs, "leave the fix to the developer or the debugger"; security: "fix them with tests"; devops: "integrate only with the lead's approval, and only changes the reviewer or the tester verified" |

**Contradictions and gaps**

1. **Who gets the findings.** The reviewer persona says the author, and the preamble says the lead. In
   this session the reviewer reported to the lead, and once sent a suggestion straight to a developer.
   Both readings are reasonable, so the behaviour varied.
2. **Two lifecycles.** The lead's size table and the dynamic policy's phases overlap and differ.
   - Trivial work: the table says the lead's read-only checks are enough, while the policy says "reviewer
     on every non-trivial diff".
   - The tester: the table calls it "when behaviour changed", while the policy makes it a phase of its
     own.
   - A static team gets the table only.
3. **No one tells the pm.** The pm "updates the board when a task changes status" (`personas/en/pm.md:74`).
   But every report goes to the lead, so the pm learns about changes only if the lead relays them.
4. **The handoff unit is "what changed (files)".** With ADR 0005 it becomes a branch and a commit hash.
   No text says so yet.
5. **The "go" for devops is implicit.** In this session devops waited for an explicit "go" after the lead
   had already approved in the hand-off. One round trip was wasted.
6. **Security fixes its own findings** (persona) while the developer owns the code. In a team that is two
   authors on one branch, and nobody independent verifies the fix.
7. **No escalation rule.** A finding that the author disputes has no defined path. The loop can bounce
   between author and reviewer, or wait for the lead to notice.
8. **Shared files** (README here) had to be sequenced by hand through the lead. ADR 0005 removes the
   overwrite, but two branches that edit the same file still conflict at merge time.
9. **The lead persona's principle "members share one working tree; split by files"** is wrong once
   ADR 0005 ships.

**How it went in the teams that built ADRs 0003 and 0004** (board `rein-dynamic-02/board.md` and this
session):

- every task followed `developer → reviewer → devops`, written by the pm as the board's flow line;
- the lead relayed each hand-off (briefed the developer, forwarded the diff to the reviewer, relayed the
  fixes back, then told devops), so it spent four or more of its own turns per task, most of them
  copying text;
- the work itself was sound, and the overhead was in the relays.

**Space in the personas** (prose words as `tests/persona-structure.test.ts` counts them). There are
three caps: 1000 by default, 1050 for the architect and 1350 for the pm (`WORD_CAP`,
`WORD_CAP_ARCHITECT`, `WORD_CAP_PM`).

| | lead | pm | architect | developer | tester | reviewer | security | debugger | devops | tech-writer | researcher | persona-creator |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| cap | 1000 | 1350 | 1050 | 1000 | 1000 | 1000 | 1000 | 1000 | 1000 | 1000 | 1000 | 1000 |
| en | 947 | 1266 | 949 | 957 | 708 | 766 | 941 | 804 | 910 | 747 | 780 | 968 |
| pt-BR | 992 | 1285 | 1011 | 997 | 750 | 804 | 984 | 822 | 983 | 838 | 844 | 999 |

pt-BR is the binding language. Five personas have fewer than 20 words left under their cap, so a full
"your place in the loop" section per persona does not fit without raising caps.

## Requirements

- Every role knows, without the lead improvising:
  - what it receives, and from whom;
  - what "done" means for its step;
  - whom it hands off or reports to.
- It works for all 12 personas and for custom ones (which have no text of their own about the loop).
- It works for static and dynamic teams, and with or without worktrees (ADR 0005).
- The lead keeps the gates that ADR 0004 gave it: assignment, integration approval, the user's
  approvals and delivery. Its context should hold decisions and outcomes, not relayed text.
- It stays inside the persona word caps, or says which cap goes up and by how much.

## Decision

### 1. Topology: the lead assigns and gates, the inner loop runs peer to peer

The lead owns four **gates**:

- assigning a task;
- approving integration;
- passing on the user's approvals;
- delivering.

Between assigning and integrating, the **verify-fix loop runs directly** between the author and the
verifiers that the lead's brief names. The lead receives **outcomes**, not relays:

- "ready at X, sent to the reviewer";
- "findings sent, N blocking";
- "verified at X";
- "blocked / disputed".

X is the handoff id of section 3: a commit hash, or a diff fingerprint when there are no worktrees.

The pm, when there is one, gets a one-line copy of each status change.

### 2. The brief names the loop

The lead's brief gains three fields, so the author does not have to ask where to go next:

- **Task:** the board ID (`C3`, `SP-04`) when there is a board. Every message about the task starts with
  it.
- **Verify by:** the member sessions that must verify it (reviewer, tester, security), or "lead" for
  trivial work.
- **Integrate by:** the devops session, or "none" (not committed).

### 3. The loop

**The handoff id** (review B1). Every "ready", "verified" and "integrate" message names one id, so
everyone checks the same thing. `{{HANDOFF}}` renders the rule that applies to the run:

- **With worktrees (ADR 0005):** the commit hash on the author's branch.
- **Without worktrees:** a diff fingerprint, plus the list of changed files. Paths are relative to the
  repository root, and new files are listed apart from changed ones:

  ```sh
  ( cd "$(git rev-parse --show-toplevel)" &&
    { git diff-index -p HEAD -- '<changed file>' …
      for f in '<new file>' …; do printf '%s\n' "$f"; git hash-object -- "$f"; done; } ) |
    git hash-object --stdin
  ```

  - Why this form (second review, tested by reviewer-01 and the architect with git 2.43):
    - `diff-index` is plumbing, so user config (`color.ui`, `diff.noprefix`, `diff.external`,
      textconv) does not change its output, while `git diff` gave three different hashes.
    - The `cd` to the root makes the same paths work from any folder. Without it, a subfolder gives an
      empty diff, and two members in the same wrong folder would agree on nothing.
    - New files are hashed by content with their name, so the shared index is not touched.
      `git add -N` would show them in the diff, but its intent-to-add entry makes `git stash` fail for
      every member of the shared checkout.
    - A file only touched (new mtime, same content) does not change the fingerprint.
    - Each path is quoted, so a path with a space works.
  - `e69de29bb2d1d6434b8b29ae775ad8c2e48c5391` is the hash of empty input: it means the diff came out
    empty. That fingerprint is wrong, and nobody verifies against it.
  - Each verifier recomputes it before verifying and repeats it in its verdict.
  - Devops recomputes it before committing.
  - A different fingerprint means the files changed after the handoff: the work goes back to row 6.

```mermaid
flowchart LR
  U([user]) -->|request| L[lead]
  L -->|large: scope| PM[pm]
  PM -->|board + specs, open questions| L
  L -->|question| RS[researcher]
  RS -->|answer with sources| L
  L -->|design trigger| AR[architect]
  AR -->|ADR proposed + decisions| L
  L -->|decisions| U
  L -->|brief: task, verify by, integrate by| A["author: developer / tech-writer / debugger"]
  A -->|ready at id| V["verifiers: reviewer / tester / security"]
  V -->|findings| A
  V -->|verified at id| L
  A -. disputed, or 3rd round .-> L
  L -. nudge a silent member .-> V
  L -->|integrate id, approved| D[devops]
  D -->|conflict or failed checks| A
  D -->|merge commit, sweep| L
  L -->|delivery| U
```

**Handoffs** (the pm gets a one-line copy of the rows marked ◆, when the team has a pm):

| # | From | What | To | Done when |
|---|---|---|---|---|
| 1 | user | the request | lead | — |
| 2 | lead | the request, constraints, size | pm (large work) | the board lists each task with acceptance criteria and an owner, plus short specs; open questions go back to the lead |
| 3 | lead | a question that needs investigation | researcher | an answer with sources, confidence and what was not checked, sent to the lead |
| 4 | lead | a goal with a design trigger (below) | architect | an ADR in `proposed`, with options and a recommendation per decision, sent to the lead. The lead takes the decisions to the user and sends the answers back; the architect records them, and the pm turns the plan into tasks |
| 5 ◆ | lead | the brief (task, goal, context, constraints, done when, verify by, integrate by) | author | — |
| 6 ◆ | author | "ready at `<id>`": branch or file list, what to look at, how it was checked (commands and results) | one message, the same text sent to each verifier and to the lead | the author's own checks pass. With worktrees, the work is committed on its branch and rebased on the base (ADR 0005) |
| 7 ◆ | verifier | findings, each marked blocking or not, with evidence | author; one line "findings sent, N blocking" to the lead | the author fixes each blocking finding and goes back to row 6 with a new id, or disputes it (row 9) |
| 8 ◆ | verifier | "verified at `<id>`", with the evidence (what was run, what was read) | lead | no blocking finding is open. Non-blocking findings are listed and left to the author |
| 9 | author or verifier | a dispute, or a third round on the same task | lead | the lead decides, or asks the architect or the user |
| 10 ◆ | lead | "integrate `<task>` at `<id>`, approved", plus the user's approval for push or publish when needed | devops | this message **is** the go. Devops does not ask again |
| 11 ◆ | devops | a merge conflict, or checks that fail after the merge (devops does not commit it) | author, with one line to the lead | the author fixes or rebases and goes back to row 6 |
| 12 ◆ | devops | the merge commit, the checks run, what was pushed or released, the sweep output (ADR 0005) | lead | the work is on the base branch and the checks pass there |
| 13 | lead | the delivery report | user | every task is integrated, or dropped with the user's agreement |

**"Verified" is decided by the verifiers named in the brief:** all of them must report row 8 for the
same id. The lead does not re-verify. It may run read-only checks to settle a doubt (ADR 0004).
**"Done" for a task is row 12**, not row 8.

**A new id after a verdict** (review S1). When the author hands off a new id (a fix, or a rebase after
row 11), a verifier that already checked the task reads only what changed: `git range-diff` between the
two ids with worktrees, or the files the author lists as changed since the last fingerprint without
them. Each verifier still reports row 8 for the new id.

**Ways out of the loop** (review B2), so no task waits forever:

- **Rounds:** a round is one row 6 followed by findings, counted per task across all its verifiers. The
  third round goes to the lead (row 9).
- **A silent member:** an idle session wakes only on a message, so the waiting author cannot notice
  the silence. The lead can: it got the row 6 and row 7 lines, and `rein team status` shows who is idle.
  When a verifier named in a row 6 goes idle without a row 7 or 8, or an author goes idle after
  "findings sent" without a new row 6, the lead nudges it or changes the brief.
- **A member removed mid-task** (author or verifier): the lead corrects the brief and tells everyone it
  names. A new author continues from the removed member's branch, which ADR 0005 keeps.
- **Checks that fail after the merge:** row 11. Devops does not commit, and the task goes back to row 6.
- **A cancelled task:** the lead tells the author, the verifiers and the pm. The author stops, and its
  branch is kept until the user decides.
- **A finding outside the task's scope** is not blocking. The verifier sends it to the lead as a new
  item, and the lead puts it on the board or drops it.

**Each role's place** (each persona's own Focus section says what it owns, this table says where it
sits in the loop):

| Role | Receives from | Hands to |
|---|---|---|
| lead | user; outcomes from everyone | briefs, gates, the user |
| pm | lead (scope, decisions) | the board and specs; open questions to the lead |
| researcher, architect | lead | lead |
| developer, tech-writer, debugger (fixing) | lead (brief); findings from verifiers | verifiers (row 6); lead (one line) |
| reviewer, tester, security | author (row 6) | findings to the author; the verdict to the lead |
| devops | lead (row 10) | lead (row 12); conflicts to the author |
| persona-creator, custom personas | lead | as the brief says; an author by default |

### 4. When each role enters, by size

| Size | Loop |
|---|---|
| **Trivial** (a one-line fix, a question) | lead → developer → **lead verifies** with read-only checks (`Verify by: lead`) → devops only if it is committed. No pm, no reviewer |
| **Small** (1 to 3 tasks) | lead → author → reviewer (+ tester when behaviour changes) → lead → devops. The board stays in the lead's conversation |
| **Large** (more than 3 tasks, or several phases) | lead → pm (scope, board, specs) → architect when triggered → user decisions → tasks through rows 5 to 12, in parallel where branches are independent |

The roles that are called only when needed, and what triggers each:

- **Architect:** new components, interfaces or data models, or a one-way-door choice (storage, public
  API, vendor), or the lead cannot split the work without a design.
- **Researcher:** the answer depends on facts outside the code (docs, standards, the web, a library's
  behaviour).
- **Security** joins "verify by" when the change touches authentication, authorization, user input,
  secrets, personal data or dependencies. It also reviews the design before the build when the
  architect is involved.
  - In a team, security **reports findings to the author like any verifier.** It fixes only when the
    lead assigns it a fix as an author, and then another verifier checks that fix.
- **Tester** joins "verify by" when observable behaviour changes. It runs the author's work at the id
  (ADR 0005: `git switch --detach <hash>` in its own worktree). It commits its own tests before that
  switch, so the switch never carries or drops them.
  - **When the tester writes tests** (review S2), those tests are a sibling task, with the tester as
    author: they go through rows 6 to 8 with the reviewer as verifier, and the lead integrates them in
    the same approval as the code task (row 10).
- **Debugger:** a failure nobody can explain. It is the author of the fix, or it hands the root cause to
  the developer, by message to the lead.
- **Tech-writer:** behaviour that users see changes. Its docs task is a sibling of the code task, with
  the same verifiers, and the lead integrates both in one approval (row 10), so docs and behaviour land
  together. A file that several tasks touch (README) gets one docs owner per batch. Without that, its
  merge conflicts go back through row 11.

### 5. Where the text lives: one shared block, and small persona fixes

- **A new block, `blocks/<lang>/team-workflow.md`,** holds section 3 (the handoff table, the "verified"
  and "done" rules, the escalation rule) and section 4 (sizes and triggers).
  - rein appends it to every member's preamble and to the lead's `{{TEAM}}`, in static and dynamic
    teams.
  - Every role sees the whole loop and finds its own rows by role name, which covers custom personas
    too.
  - A placeholder `{{HANDOFF}}` renders the handoff unit: "a commit hash on your branch" with worktrees,
    a fingerprint of your diff without them (section 3, "The handoff id"; ADR 0005, section 8).
- **`team-dynamic-policy` keeps only staffing:** the limits, recruiting, bringing back, removing. Its
  8-phase lifecycle moves into `team-workflow`, so a static team gets it too and there is one lifecycle,
  not two.
- **The preamble** replaces "when you finish, send the lead a short report" with "hand off as the team
  workflow says". The "agree before editing" line stays only for members without a worktree (ADR 0005).
- **Persona fixes** remove the contradictions only. No persona gets a loop section. The pt-BR estimate
  counts ADR 0005 step 4 and this ADR together (review S5):

  | Persona | Change | pt-BR words after (cap) |
  |---|---|---|
  | lead | "How you work" steps 2, 3 and 5 shrink to the brief's three new fields and "the team workflow below"; the size table moves to the block; the "one working tree" principle goes; "Report back" (`lead.md:49`) becomes "hand off as the team workflow says"; ADR 0005 adds `--discard` | about 920 (1000) |
  | reviewer | "In a team, findings go to the author and the verdict to the lead" | about 830 (1000) |
  | tester | the same line for the bugs it finds, and "commit your tests before you switch" | about 790 (1000) |
  | security | "In a team: findings to the author; fix only when assigned" | about 1005 (1000): over |
  | devops | "The lead's integrate message is the go"; conflicts and failed checks go to the author. One line together with ADR 0005's merge, regenerate and sweep line | about 1030 (1000): over |
  | persona-creator | "In a team, ask your questions through the lead" (the user is not at its terminal) | about 1015 (1000): over |
  | pm | status changes arrive as copies from members; update the board from them. "tell the lead in one line" (`pm.md:74`) is limited to open questions | about 1300 (1350) |
  | architect, developer, debugger, tech-writer, researcher | none: the block covers them | unchanged |

  **Caps** (D9): a persona that goes over with ADRs 0005 and 0006 together gets its cap raised only as
  far as needed. The new number goes into `tests/persona-structure.test.ts` and the commit message.
  Trimming is still fine where it removes words that add nothing, but not where it removes meaning.
- **Cost** (review S6): the block is in every team session's prompt, so it has a size limit: at most
  600 words in en and 700 in pt-BR, not counting the `{{HANDOFF}}` text, which has its own limit of 130
  words (lead, 2026-12-11). Both are checked by a test in step 1. Rendered, the worst case is about 718
  words in en and 761 in pt-BR per session. A team of 6 then carries about 4300 (en) to 4600 (pt-BR)
  more words in total, once per session, and the prompt is cached. The lead's prompt loses the
  dynamic policy's lifecycle (about 250 words). Solo sessions do not change.

## Alternatives considered

- **Strict hub-and-spoke** (everything through the lead, as practised): the lead always knows the
  state, but it pays four or more turns per task copying text, findings lose detail in the relay, and
  its context fills with diffs, which is the problem ADR 0004 set out to fix. Rejected.
- **A full peer-to-peer flow, where verifiers hand verified work straight to devops:** one hop fewer, but
  nobody sequences integration across tasks, and the user's approvals for push or publish have no owner.
  ADR 0004 made the lead the integration gate. Rejected.
- **A "your place in the loop" section in each persona:** the clearest for each role, but it needs the
  cap raised to about 1100 in 6 or more personas, duplicates the loop 12 times in 2 languages, misses
  custom personas, and puts team-only text into solo sessions. Rejected.
- **One role block per persona (`team-role-<persona>.md`):** short per member, but it means 24 files, a
  fallback for custom personas, and no member sees the whole loop (who comes after whom). Rejected.
- **The pm reconstructs the board from the lead's summaries:** no extra messages, but the board lags
  and costs lead turns. The ◆ copies are three short lines per task.
- **No escalation limit:** disputes can bounce forever. Two rounds then the lead is the cheapest cap
  that still allows one real fix-and-recheck.
- **Without worktrees, hand off the file list only** (the first draft): nothing tells a verifier or
  devops that the files changed after the handoff. The diff fingerprint costs one command and makes
  "verified" mean the same thing in both modes.

## Consequences

- The lead stops relaying. Per task, it sends a brief and an integrate approval, and it reads "ready",
  "verified" and "integrated". That is 2 sends and 3 reads, instead of about 4 relays.
- Findings reach the author word for word, with their evidence.
- **More messages between members**, and the lead sees less of the detail. The "ready" line and the
  verdicts keep it informed. A dispute or a third round always reaches it.
- A static team gets the lifecycle that only dynamic teams had.
- Briefs become a little longer (three fields). A brief without "verify by" makes the author ask the
  lead, which is the old behaviour, so nothing breaks.
- **Two-way door:** it is all prompt text. If peer handoffs turn out noisy, going back to
  hub-and-spoke is a text change.
- It works with or without ADR 0005: `{{HANDOFF}}` renders a hash or a fingerprint. ADR 0005's texts
  use `{{HANDOFF}}` and add no sentence of their own about handing off (D7).
- Some persona caps go up a little (D9). The block has a size test, so it cannot grow unnoticed.

## Implementation plan

Each step ships alone, changes en and pt-BR together, and passes `npm run typecheck`, `npm test` and
`npm run build`.

**Order:**

- Step 1 comes first, and **before ADR 0005 step 3** (D7). ADR 0005 step 3 then uses `{{HANDOFF}}`
  and writes no sentence of its own about handing off.
- The block reads `options.worktrees` once ADR 0005 step 1 is integrated, and renders the fingerprint
  rule until then.
- Step 2 can follow step 1 at any time.
- **Step 3 comes after ADR 0005 step 4** (D8). It edits the devops line that step adds instead of
  adding a second one, and it sets the caps for the combined text (D9).
- Step 4 comes last.
- The lead's "one working tree" principle goes in whichever of this step 2 and ADR 0005 step 4 lands
  first.

### Step 1: the `team-workflow` block

- **Scope:**
  - `blocks/{en,pt-BR}/team-workflow.md`:
    - the handoffs of section 3, as a compact list (from, what, to, done when) rather than a wide
      table;
    - the handoff id (hash, or diff fingerprint), the "verified" and "done" rules, and the re-check of
      a new id (B1, S1);
    - the silent-member rule, for the lead (N1);
    - the ways out of the loop: rounds per task, a silent verifier, a removed member, failed checks
      after the merge, a cancelled task, out-of-scope findings (B2);
    - the ◆ copies to the pm;
    - the tester as author of its tests (S2);
    - section 4: sizes and the triggers for the architect, researcher, security, tester, debugger and
      tech-writer.
  - `{{HANDOFF}}`, rendered from the run: a commit hash on the member's branch with worktrees, the diff
    fingerprint command and the file list without them. It reads `options.worktrees` once ADR 0005
    step 1 is integrated, and renders the fingerprint rule until then.
  - Appended to every member's preamble and to the lead's `{{TEAM}}`, in static and dynamic teams.
  - `team-dynamic-policy` drops its 8-phase lifecycle and keeps the limits and the staffing rules.
  - `team-preamble`: "when you finish, send the lead a short report" becomes "hand off as the team
    workflow below says".
- **Observable result:**
  - `rein team <static team> --print-cmd` shows the workflow in the lead's prompt and in every member's
    prompt.
  - A dynamic team's lead prompt has the workflow once and no phase list.
  - Without worktrees, `{{HANDOFF}}` shows the fingerprint command.
  - Golden texts are updated once.
  - A test checks that the en and pt-BR blocks have the same placeholders.
  - A test checks the block's size: at most 600 words in en and 700 in pt-BR without the
    `{{HANDOFF}}` text, and at most 130 words for each `{{HANDOFF}}` variant (S6).
  - A test runs the fingerprint command of `{{HANDOFF}}` in a temporary repository and checks that it
    gives the same hash from a subfolder, with `diff.noprefix` set, after a file is only touched, and
    with a path that has a space, and that it leaves `git stash` working (B1).
- **Out of scope:** any persona file; README; ADR 0005's preamble lines (ADR 0005 step 3 adds them
  later, using `{{HANDOFF}}`).

### Step 2: the lead persona

- **Scope:**
  - `personas/{en,pt-BR}/lead.md`:
    - the brief gains **Task**, **Verify by** and **Integrate by**;
    - "How you work" step 2 (size table) and step 5 (verify, then integrate) point to the team
      workflow instead of repeating it;
    - the integrate message is written as the go: "integrate `<task>` at `<id>`, approved", plus the
      user's approval when one is needed;
    - the brief's "Report back" (`lead.md:49`, "send me what changed…") becomes "hand off as the team
      workflow says" (S4);
    - the "members share one working tree" principle goes, unless ADR 0005 step 4 already removed it.
- **Observable result:**
  - The length test passes, and the lead's pt-BR word count is lower than today's 992.
  - A test greps both languages for the three brief fields.
  - "Checking a persona" (methodology) is run on the lead, with its result in the commit message.
- **Out of scope:** member personas; the block's text.

### Step 3: member personas, contradictions only

- **Scope:** one line or clause each, en and pt-BR:
  - **reviewer:** "In a team, findings go to the author and the verdict to the lead."
  - **tester:** the same, for bugs it finds, and "commit your tests before you switch to the author's
    hash" (S2).
  - **security:** "In a team: findings go to the author; you fix only when the lead assigns you a
    fix."
  - **devops:** "The lead's integrate message is the go; do not ask again. Merge conflicts and checks
    that fail after the merge go to the author." This joins the merge, regenerate and sweep line that
    ADR 0005 step 4 added, as one line (D8).
  - **persona-creator:** "In a team, ask your questions through the lead."
  - **pm:** "Status changes arrive as one-line copies from members; update the board from them." The
    line "update the board … and tell the lead in one line" (`pm.md:74`) keeps the message to the lead
    only for open questions (S4).
  - **Caps (D9):** where a persona goes over its cap with ADRs 0005 and 0006 together, raise that
    persona's cap in `tests/persona-structure.test.ts` only as far as needed, and write the number in
    the commit message. Expected: devops, security and persona-creator, each by less than 50 words.

  Architect, developer, debugger, tech-writer and researcher do not change.
- **Prerequisite:** ADR 0005 step 4 is integrated (D8).
- **Observable result:**
  - The length test passes. Every cap that went up is listed in the commit message, with the persona's
    word count.
  - A test greps each new line in both languages.
  - "Checking a persona" is run on security, devops and persona-creator, since their text changed the
    most.
- **Out of scope:** the lead; README.

### Step 4: README and an end-to-end check

- **Scope:**
  - README, Teams section, a short "How work flows" part:
    - the lead's gates;
    - the peer review loop;
    - the brief's three fields;
    - escalation;
    - the copies to the pm.
  - `implementation: done` here.
- **Observable result:** a manual run, recorded in the PR. A real small team (lead, developer,
  reviewer, devops) takes one task with one blocking finding through the loop. The lead's transcript
  shows only:
  - the brief;
  - "ready";
  - "verified";
  - the integrate approval;
  - "integrated".

  The finding and its fix travel between the developer and the reviewer, and devops does not ask for a
  second go.
- **Out of scope:** an MCP task board (IDEAS.md); any change in rein's code beyond the block and its
  placeholder.

## Decided after review

- **D1. The lead holds the gates, and the inner loop runs peer to peer** (user, 2026-12-11). The lead
  assigns, approves integration, passes on the user's approvals and delivers. The verify-fix loop runs
  directly between the author and the verifiers in the brief. Not strict hub-and-spoke, and not a
  verifier-to-devops hand-off.
- **D2. The lead's "integrate `<hash>`, approved" is the go for devops** (user, 2026-12-11). Devops
  does not confirm again. The user's approval for an irreversible step travels in that same message.
- **D3. The pm gets a one-line copy of each status change** (user, 2026-12-11): the ◆ rows (assigned,
  ready, verified, integrated), only when the team has a pm.
- **D4. A dispute, or a third round of findings on one task, goes to the lead** (user, 2026-12-11).
- **D5. In a team, security reports findings to the author and fixes only when assigned** (user,
  2026-12-11). Another verifier checks such a fix.
- **D6. The loop lives in one shared block, `team-workflow`, plus small persona fixes** (user,
  2026-12-11). The first version said "no cap goes up"; D9 changes that part.
- **D7. The block ships before ADR 0005 step 3** (lead, 2026-12-11; board D20). ADR 0005 step 3 uses
  `{{HANDOFF}}` and writes no sentence of its own about handing off.
- **D8. Step 3 comes after ADR 0005 step 4** (lead, 2026-12-11; board D21). It edits ADR 0005's devops
  line into one line instead of adding a second.
- **D9. A cap goes up only as far as needed** (lead, 2026-12-11; board D23; confirmed by the user,
  2026-12-11). Where a persona goes over
  its cap with ADRs 0005 and 0006 together, its cap rises to fit, and the number is recorded, instead
  of cuts that remove meaning. This changes D6, and the user confirmed the change.
  - It applies to every persona that goes over, not only devops and the lead: lead, devops, security
    and persona-creator (lead, 2026-12-11).
  - Final caps (lead, 2026-12-11): lead 1040, devops 1090, persona-creator 1012. Security stays at
    1000 and the developer is back to 1000 (ADR 0005). The architect stays at 1050 and the pm at 1350.
  - ADR 0007 step 4 then raised devops to 1115 under this same rule (`b14c2f7`). The caps in force
    are the ones in `tests/persona-structure.test.ts` (`WORD_CAPS`); this list is their history.

## Review fixes (reviewer-01, 2026-12-11)

Gaps found in the design review, now part of the sections and steps cited. D1 to D6 still hold.

- **B1 (blocking):** without worktrees there was no hash. A diff fingerprint is the handoff id there;
  verifiers and devops recompute it (section 3, step 1).
- **B2 (blocking):** loops without a way out. Rounds count per task; a silent verifier, a removed
  member, failed checks after the merge and a cancelled task each have a rule; the verifier tells the
  lead and the pm "findings sent, N blocking" (section 3, rows 7 and 11, step 1).
- **S1:** a verifier that already checked reads only the range-diff, or the new changes (section 3).
- **S2:** the tester as author of its tests, and "commit your tests before you switch" (section 4,
  step 3).
- **S3:** ADR 0005 section 3 now carries an "Amended by ADR 0006" note.
- **S4:** `pm.md:74` and `lead.md:49` are in steps 3 and 2.
- **S5:** the word table shows the three caps, and the architect's 1011 of 1050; the caps rule is D9.
- **S6:** the block has a size limit and a test (section 5, step 1).
- **Nits:** row 6 is one message sent to each verifier and the lead; an out-of-scope finding goes to the
  lead as a new item (section 3).

Second pass (reviewer-01, 2026-12-11; approved once the fingerprint changes):

- **B1:** the fingerprint uses `diff-index` from the repository root and hashes new files by content,
  with no `git add -N` (it broke `git stash` in the shared checkout). An empty-input hash means a wrong
  fingerprint (section 3). Step 1's test fixes the exact form.
- **N1:** the lead, not the waiting author, notices a silent member (section 3).
- **N2:** ADR 0005 section 3 no longer says the lead passes the hash on.
- **N3:** D9 was marked pending until the user confirmed it (2026-12-11).
- **N4:** the architect's pt-BR count is 1011 (the test strips placeholders first).

From the audit (board D3, 2026-12-11):

- **`implementation: done`** (user, 2026-12-11). Steps 1 to 4 shipped (`d31273c`, `1644167`,
  `8d3d143`). The manual end-to-end run is left to the user, outside this ADR's status.
- Section 5 said `{{HANDOFF}}` renders "the list of files you changed" without worktrees. It renders
  the diff fingerprint of section 3; section 5 now says so.
- The devops cap is 1115, not 1090 (D9).
