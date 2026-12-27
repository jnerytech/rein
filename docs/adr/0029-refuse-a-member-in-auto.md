---
id: "0029"
title: "A member in auto is refused what would wait for an approval"
status: accepted
implementation: done
date: 2026-12-27
related: ["0004", "0021", "0025"]
supersedes: []
superseded-by: null
refs: ["src/team/member.ts", "src/team/session-args.ts", "blocks/en/team-preamble-refused.md", "blocks/en/team-description-refused.md", "https://code.claude.com/docs/en/settings-reference#permissions-denyinsteadofprompting"]
---
# ADR 0029: A member in auto is refused what would wait for an approval

Accepted on 2026-12-27. The user chose the refusal for every mode but yolo, then, told what it does to `default` and `plan`, for `auto` and `acceptEdits`. After a trial with real models the lead narrowed it to `auto` and told the user, who can still change it.

## Context

Nobody watches a member's terminal. A permission prompt there stops the member until the user opens its session; after two minutes the lead's hub says so. Claude Code 2.1.319 added `permissions.denyInsteadOfPrompting`: what would ask is refused, the model is told why, and the turn goes on.

In `auto` a prompt is rare, not absent: after repeated refusals of the classifier, for an ask rule of the user's, or behind a gateway that does not let the safety check through.

**Trial, Claude Code 2.1.358, an Opus lead and one Sonnet developer, one small team in each mode:**

- `acceptEdits`: `npm test`, `git add` and `git commit` were refused. The developer reported each one and tried nothing else. rein does not let the lead commit, so it handed the user the commands for the commit and the merge.
- `auto`: the classifier refused an amended commit. The developer reported it and did not work around it. It was the classifier that refused there, not this setting.
- No member showed as waiting. In `acceptEdits` the lead's brief told the member to stop at a refusal, so it did not go on with the rest until told to.

With a fake model, the setting refused at once in `auto` behind a gateway without the check, where a session without it waited.

## Requirements and quality attributes

- A member never stands still for an approval nobody sees, in a mode where it can do its work without one.
- The lead learns what was refused. The lead itself keeps its questions.
- Yolo does not change.
- No new option, and no permission that rein gives in the user's place.

## Options

1. **Refuse in `auto` only.** A member there can test and commit with no approval. In the other modes it can still stand still.
2. **Refuse in `auto` and `acceptEdits`.** In `acceptEdits` the user would run every test and commit, or write allow rules first.
3. **Refuse in every mode but yolo.** Also, a member in `default` could do little but read, and one in `plan` could never leave that mode, since the setting takes `ExitPlanMode` away.
4. **Leave it.** The user has to open the member's terminal each time.

## Decision

1. Members on Claude Code get the setting in `auto`, in the `--settings` rein already passes. In any other mode nothing changes.
2. It is worked out from the mode in the team's record each time a member's command line is made, so start, add, resume and refresh agree.
3. The member is told to report a refused action to the lead, not to look for another way, and to go on with the rest. The lead is told not to stop the member there, and, when the task needs the action, to tell the user and do it only after their yes. In `auto` the lead's own session may run a command with no question, so without that yes a refusal could be carried around the user: a member's message is not an approval. Both texts are there only in `auto`.
4. The user's own setting is left alone. Claude Code follows any `true`: one of the user's holds in every mode and for the lead, and their `false` does not turn it off for members in `auto`. Their allow rules and hooks still approve.

## Alternatives considered

- **Options 2 and 3:** chosen first, then dropped for the reasons above.
- **Allow rules of rein's for tests and commits in `acceptEdits`:** rein would give permissions in the user's place, and tests have no fixed command.
- **A hook of rein's that answers the prompt:** the same objection.

## Consequences

- The user can no longer approve an action in the window of a member in `auto`.
- The setting also takes `AskUserQuestion` and the plan tools away there; members are already told not to ask the user.
- With Claude Code before 2.1.319 a member still waits, though its instructions say it is refused.
- Easy to undo: one condition, two texts and the guides.

## Implementation plan

1. The setting, the two texts, the menu and the guides, with tests of each mode. Done.

## Open questions

- Does the member go on with the rest, now that the lead is told not to stop it? Proposed answer: yes; look at it in the next real team in `auto`.
