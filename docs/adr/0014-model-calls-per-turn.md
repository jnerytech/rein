---
id: "0014"
title: "A limit on the model calls of one turn: warn, then send a stuck member back to the lead"
status: accepted
implementation: complete
date: 2026-12-16
related: ["0013", "0004"]
supersedes: []
superseded-by: null
refs: ["src/hooks/model-calls-guard.ts", "src/shared/model-calls.ts", "src/team/model-calls.ts", "src/hooks/quota-guard.ts", "mods/rein-hub/hooks/calls.ts"]
---
# ADR 0014: A limit on the model calls of one turn: warn, then send a stuck member back to the lead

## Context

The hub counts `turns` per hour and paints it red at 150 (250 for the lead and the pm). That counter stops nothing, and it
cannot see a loop, because a loop is one turn: one prompt, hundreds of model calls that repeat. The user wants a limit that fights
the loop **inside one prompt**. The first design held the member until a person released it. The user corrected it: the limit is a
**detour back to the lead**, so that the team does not try the same solution again; no person has to approve the member going on.

## Decision

1. **What counts.** The model calls of the session's current turn, as `claude -p --max-turns` counts them: every `PostToolBatch` is one call to the model that asked for tools, so a parallel batch of five tools is one, and a subagent's batches are not counted. (The first version counted tools, 300 and 600; the user wanted the limit aligned with `--max-turns` and with the aim, cost and loops, so it counts model calls, 100 and 200, and the options are `--max-model-calls` and `modelCalls`, with no alias.) A `PostToolBatch` hook (the one the quota guard uses, in the same
   `--settings`) reads the batch's `tool_calls` and the `prompt_id` of the turn from its input (checked against the real Claude Code 2.1.348:
   the id is the same in the turn's batches and new in the next prompt). A new `prompt_id` starts the count at zero; a batch with no valid `prompt_id` is not counted and never blocks (fails open), so a stop can never outlive its turn, so no second hook is
   needed. The count is `<run>/turns/member-<member>.json` (the prefix keeps a member called `limits` away from `limits.json`): a turn id and numbers, never text. Kept apart from `quota/`, whose `*.json` are meter files.
2. **Two numbers**, the same for every session including the lead and the pm: warning at 100, stop at 200 (the researcher's
   recommendation; the user did not fix numbers). `rein team calls --max-model-calls warn=…,stop=…|off`, `--max-model-calls` at start, and `modelCalls` in
   a team file. The hook reads the limits from `<run>/turns/limits.json`, which the lead's process keeps equal to the record, so a change reaches open
   sessions. A missing or damaged file means the defaults (a damaged file limits, it does not free); `{"off":true}` means no limit.
3. **A member at the stop** is told, in fixed words through `additionalContext`, to stop and write the lead what it tried, what failed and why it
   is stuck (`SendMessage`), and not to repeat the approach. `additionalContext` and not a block, because a block would end the turn before the member
   could write. For the rest of that turn a batch made only of `SendMessage` goes through; any other batch is blocked (the turn ends). The lead gets
   the message as any other. The lead's process also shows a fixed line in its own pane, once per stop, in case the member could not write.
4. **The lead at the stop** has nobody above it: the hook blocks at once, every batch of that turn, with "stop and tell the user". A message from
   the user is a new turn and counts from zero. The pane line, `rein team status` and the hub say so.
5. **A new turn is the release.** No command, no person: the counter is the turn's. The member cannot approve its own continuation, but the
   counter does not need approval either. (There is no `--continue-member`.)
6. **Stops in a row.** `streak` counts the turns in a row that passed the stop; a turn that stayed under it ends the run. At 3 the member is
   `paused`: in its next turn only `SendMessage` goes through; the turn after is free and the streak starts again. The lead's process tells the
   person once in the pane; `status` and the hub name the paused member. This is a brake on a loop of stops, not a ban: the lead or the person
   calling the member again is what a new turn is.
7. **Loosening is refused** inside a Claude Code session and with no terminal to answer in, as in ADR 0013: a higher number, or `off`. Tightening
   and keeping work anywhere. A member's settings deny editing `<run>/turns/**` and `rein team calls*`; as in ADR 0013 the deny rule stops a confused
   agent, not a determined one: the files are rein's, and a member that rewrites its own counter or the limits file defeats the guard.
8. **Interaction with the quota.** Independent, in both directions. The quota's flag and level are not read or written here and the counters are not
   read by the quota. A quota stop blocks every batch of every turn until the quota is released; a model-call stop ends one turn. Neither releases the other.
9. **Fails open.** A counter, a limits file or an input that is unreadable, too big, a link or not what rein wrote is ignored; the hook never stops a
   team for a damaged file. Files are read as regular files of a few bytes, never through a link, never blocking; the member name and the turn id are
   checked against fixed patterns before they reach a path or a text.
10. **The hub and `status`** read who passed the stop from the record, where the lead's process copies it from the counters (`modelCallsOver`).

## Not tested for real

- A member that really loops, with real model calls, against the 200-call stop: the hook was run with real Claude Code only for the count and
  the warning (a fake API with one tool call per prompt). The stop path (`additionalContext` then the blocks) is tested with the hook's own
  input and was verified in ADR 0013's lab for the block and the context separately.
- Whether a real model, told to write the lead, does so before the blocks begin; and whether `SendMessage` is the tool's name in every setup (the hook
  allows only that name).
- The pane line in a real tmux. The hub line in a real hub.
- **Known limit, not closed:** after the stop, a batch made only of `SendMessage` goes through with no count, so a member looping on messages is not contained. No cap on messages per turn was set; the lead will put it to the user.
- Subagents (tested with real Claude Code 2.1.348 and a fake API): `PostToolBatch` does run inside a subagent, with the parent's `prompt_id` and an extra `agent_id` (and `agent_type`). The hook ignores a batch with an `agent_id` (it is not counted and never blocks), so a researcher's parallel subagents cause no false stop and do not reset the member's counter. The calls of subagents are therefore not limited at all; that is a known limit. A pause is served after the first batch (the hook runs after the tools), and a turn with no call at all does not end a run of stops: the counter only moves with calls.
- Solo sessions (no team, no run) have no limit: the guard needs a run's folder.
