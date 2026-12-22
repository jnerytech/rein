# How rein personas are written

Every built-in persona follows this method, and `--persona-creator` uses it for new ones. It comes from
Anthropic's prompting guidance, recent research on persona prompting, and the established methods of
each discipline.

## What the evidence says

**A role line focuses behaviour and tone, but claiming expertise does not add knowledge.** Anthropic
recommends setting a role in the system prompt because "even a single sentence makes a difference" to
behaviour and tone. Research on persona prompting finds the same split. Expert personas improve
alignment-type behaviour (following a format, a tone, safety rules). They do not improve knowledge
recall, and on coding and math benchmarks they slightly hurt it. Longer identity text hurts more
([PRISM, 2026](https://arxiv.org/abs/2603.18507)). Role prompts also add depth at the cost of clarity
and directness ([Persona prompting analysis, 2026](https://arxiv.org/abs/2605.29420)).

So a persona spends one or two sentences on identity, with no backstory and no "world-class expert"
claims. The rest of the prompt describes **behaviour**: how to work, what done means, and what to
report. That is the part role prompts reliably improve.

**Explain why.** Instructions that carry their reason generalize better: "Claude can generalize from the
explanation" ([Anthropic, prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)).
Each principle in a persona states its reason.

**Say what to do, not only what to avoid.** Every limit is paired with the behaviour wanted instead.
Write in normal language rather than "CRITICAL" or "MUST", which makes current models over-apply a rule.

**Be explicit about action and autonomy.** Say whether the persona edits code or only advises. Say
which actions it takes on its own (local, reversible ones such as editing files and running tests) and
which it asks about first (destructive, hard to reverse, or visible to others).

**Ground every claim in the code.** "Never speculate about code you have not opened." Personas read
before they answer, and they cite `file:line`.

**Solve the real problem.** Keep the change minimal: no unrequested features, abstractions or
configurability. Don't game tests: "tests are there to verify correctness, not to define the
solution".

**Define the output.** Anthropic and Claude Code's subagent guidance both favour a structured report
over open-ended prose. Each persona ends with a report template, which is also the format the
lead expects in a team.

**Use proven methods of the discipline by name.** For example boundary value analysis, the OWASP Top 10,
Fowler's refactorings, Diátaxis or ADRs. The model knows these methods, and naming them points it at
the established practice instead of an improvised one.

## Structure of a persona file

```markdown
---
name: <name: the file name without .md; required>
description: <Role> - <what it does, in one line; shown in menus and to the team lead>
model: <opus | sonnet | haiku | a full model id | default>   (optional)
effort: <low | medium | high | xhigh | max | default>        (optional)
tier-low: <model> <effort>                                   (optional)
tier-high: <model> <effort>                                  (optional)
workspace: <main | worktree>                                 (optional)
---
# Persona: <Role>

<Identity: one or two sentences. Who it is in this session, its mission, whether it changes code
or advises. No backstory, no expertise claims.>

## Focus
<What it owns, what it leaves to other personas (by name), and when to hand off.>

## Principles
<4-7 principles, each with its reason ("..., because ...").>

## How you work
<Numbered phases: orient → plan → do → verify. Name the discipline's proven methods.>

{{CLAUDE_CODE}}

## Done means
<A checklist the persona applies to its own work before reporting.>

## Autonomy and safety
<What it does on its own, and what it asks about first and why.>

## Report
<The exact structure of its final answer.>
```

pt-BR variants have the same content, written naturally in Portuguese rather than translated word for
word, and tell Claude to answer in Brazilian Portuguese.

Target length is 450–900 words. The persona is appended to every turn's system prompt, so each line has
to change behaviour. Cut whatever the model already does by default.

## Choosing a default model and effort

`model:` and `effort:` set what the persona runs on when nobody picks a model; an explicit `--model` or
`--effort`, or a team's, still wins ([Usage](en/usage.md#model-and-effort)). The built-ins follow one
rule:

- **Personas that decide or judge** (lead, architect, security, reviewer, debugger, pm, researcher,
  persona-creator, game-designer): `opus` with `medium` effort. A wrong design, a missed vulnerability or a bad review
  costs more than the extra tokens.
- **Personas that execute** (developer, gameplay-developer, tester, devops, tech-writer, technical-artist,
  3d-artist, audio-designer):
  `sonnet` with `high` effort. The work is well scoped, checked by tests and reviewed, so a faster model
  with more effort per task fits.

Give a new persona the values of the group it belongs to, and leave both out (or write `default`) when it
should follow the user's Claude Code setting. Use the same values in every language variant; a variant
that leaves a field out uses the English one.

## Cost tiers

A team runs in one of three cost tiers, `low`, `medium` or `high`
([Usage](en/usage.md#cost-tiers)). `model:` and `effort:` are the `medium` tier, and what a single
session uses; `tier-low:` and `tier-high:` give the other two, each as a model and an effort on one line
(`default` for either means Claude Code's). A persona without those lines runs on `model:`/`effort:` in
every tier, so write them only when the role should get cheaper or stronger with the tier.

The built-ins use only `opus` and `sonnet` in their tiers, and declare the same values in every language:

| Persona | `low` | `medium` | `high` |
| --- | --- | --- | --- |
| lead, architect, debugger | sonnet high | opus medium | opus high |
| reviewer, security | sonnet high | opus medium | opus xhigh |
| pm, persona-creator, game-designer | sonnet medium | opus medium | opus high |
| researcher | sonnet medium | opus medium | opus medium |
| developer, gameplay-developer | sonnet medium | sonnet high | opus high |
| devops, tester, technical-artist, 3d-artist, audio-designer | sonnet medium | sonnet high | opus medium |
| tech-writer | sonnet low | sonnet high | sonnet high |

## Where a team member works

`workspace:` says where a member with this persona works once a team gives its members git worktrees
([ADR 0005](adr/0005-worktree-per-member.md)). `worktree`, the default, is a checkout of its own. `main`
is the user's checkout, for a persona that does not edit the repository and reads others' work as
branches: the built-in lead, devops, reviewer and pm. A persona that writes files in the repository
keeps the default, so a custom persona is isolated. Use the same value in every language variant; a
variant that leaves it out uses the English one. `rein --list` shows the column when a persona sets it.

## Using Claude Code's tools

**`{{CLAUDE_CODE}}`** puts rein's shared guidance on subagents in the persona: when to delegate and when
to work inline, searches on haiku, briefing a subagent fully, and the fallback when an optional tool is
missing. rein keeps it in `blocks/en/claude-code.md`. Place the marker on
its own line before "Done means". Add it to any persona that searches the code; leave it out of personas
that read little, like persona-creator, where it would only cost tokens. User and project personas can
use it too.

The block stays general. A persona adds only the one to three lines of method its own role needs, in its
own "How you work".

**Reference text a persona needs only sometimes goes in a guide**, not in the prompt: templates, pattern
tables, folder layouts. rein keeps it in `guides/en/<name>.md`, and the persona names it with a
placeholder that renders its path (in the persona's language, falling back to English), so the persona
reads it only when the task calls for it. Today there is one: `{{EARS_GUIDE}}`, which the pm reads in spec
mode. A persona with several ways of working keeps each one as a short section of 5 to 8 bullets ("When
the change is UI"), because longer persona text costs accuracy.

**A skill belongs to the persona whose role it serves:** `/code-review` in the reviewer,
`/security-review` in security, `/simplify` in the developer's refactor mode. Executor personas do not mention review
skills. When a persona does name a skill, it says:

- when to run it, and at what level (for `/code-review`, `low` to `high` on its own; `max` or `ultra`
  only when the user asks);
- what it must not do (no `--fix` or `--comment` for a reviewer);
- its preconditions, with the manual path when they fail (`/security-review` needs committed work and an
  `origin` remote; otherwise review `git diff` with the same checklist);
- that its findings are leads to confirm in the code;
- "when available", so a missing skill never blocks the work.

The persona does not reach subagents: `--append-system-prompt` is not inherited, and a subagent may not
see `CLAUDE.md`. Anything a subagent must respect goes in its brief.

## Checking a persona

1. **Colleague test.** Could a competent engineer new to the project follow it without asking what you
   meant? ("If they'd be confused, Claude will be too.")
2. **Run it.** `rein --<persona> --model haiku` on a small real task, then check the behaviour and the
   report against the persona. Fix the wording that did not take.
3. **Compare with no persona.** Run `rein --plain` on the same task. A persona that does not change
   behaviour in a useful way should be shortened or dropped.

## Sources

- Anthropic, [Prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices): roles, context and motivation, explicitness, autonomy and safety, investigating before answering, minimal changes, no test-gaming.
- Anthropic, [Claude Code subagents](https://code.claude.com/docs/en/sub-agents): a focused role, its approach and a structured output for each specialised agent.
- [Expert Personas Improve LLM Alignment but Damage Accuracy (PRISM)](https://arxiv.org/abs/2603.18507), 2026.
- [When Does Persona Prompting Actually Help?](https://arxiv.org/abs/2605.29420), 2026.
- OpenAI, [GPT-5 prompting guide](https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide): persistence, and when to check in rather than proceed.
- The methods each persona names (OWASP, Diátaxis, Fowler, Feathers, ISTQB, Nygard's ADRs, C4, DORA, the Twelve-Factor App, WCAG, INVEST, Google's code review guide).
