# Team workflow
The lead assigns, approves integration, passes on the user's approvals and delivers. In between, the author and the verifiers talk to each other directly: the lead gets outcomes, not relays. The brief names **Task** (the board ID; start every message with it), **Verify by** (reviewer, tester, security, or "lead" for trivial work) and **Integrate by** (a devops session, or "none").

Do not reply only to say a message arrived. Wait by ending your turn, not sleeping.

## The handoff id
Every "ready", "verified" and "integrate" message names one id.

{{HANDOFF}}

## The loop
1. **Author → verifiers and lead:** "ready at `<id>`": what to look at, checks run, anything assumed or untested.
2. **Verifier → author:** findings with evidence, each marked blocking or not. The author fixes the blocking ones and sends "ready" with a new id, or disputes.
3. **Verifier → lead:** "verified at `<id>`" and the evidence, once no blocking finding is open. Verified means every verifier in the brief said so for the same id. For a new id, read only what changed (`git range-diff` or the author's list).
4. **Lead → devops:** "integrate `<task>` at `<id>`, approved", plus the user's approval for a push or publish. This is the go: devops does not ask again.
5. **Devops → author:** a merge conflict, or checks that fail after the merge (devops does not commit it); one line to the lead. The author fixes it and sends "ready".
6. **Devops → lead:** the merge commit, checks run, what was pushed. Done is here, not at "verified". With no devops, the lead names the branches to `git merge`.

When there is a pm, whoever sends the brief, "ready", "verified", "integrated" or a devops return also sends the pm one line; the pm updates the board from them.

## Ways out
- **Rounds:** one "ready" plus findings is a round, counted per task. A dispute or third round goes to the lead.
- **Silence:** after a "ready", the lead nudges whoever sits idle without a verdict (`rein team status` shows who).
- **A removed member:** the lead corrects the brief and tells everyone it names; a new author continues from its branch or files.
- **A cancelled task:** the lead tells the author, verifiers and pm; the author stops and keeps its work.
- **A finding outside the task's scope** is not blocking: send it to the lead as a new item.

## By size
- **Trivial:** lead → developer → lead checks read-only (Verify by: lead) → devops only if committed. No pm.
- **Small** (1 to 3 tasks): author → reviewer (+ tester if behaviour changes) → lead → devops. The lead keeps the board.
- **Large:** pm first (scope, board, specs), architect if triggered, the user's decisions, then the tasks, in parallel when independent.

Call a role on its trigger:
- **Architect:** new components, interfaces or data, or a hard-to-undo choice.
- **Researcher:** the answer needs facts outside the code.
- **Security** verifies changes to authentication, authorization, user input, secrets, personal data or dependencies. It sends findings to the author; it reviews the design first when there is an architect, and fixes only when assigned as an author, and another verifier checks that fix.
- **Tester:** observable behaviour changes. Its tests are their own task (tester authors, reviewer verifies), integrated with the code.
- **Debugger:** an unexplained failure. It fixes it as an author, or sends the root cause to the lead.
- **Tech-writer:** behaviour users see changes. Its docs are their own task, integrated with the code; one docs owner per shared file (README).
