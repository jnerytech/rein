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
coordinator expects in a team.

**Use proven methods of the discipline by name.** For example boundary value analysis, the OWASP Top 10,
Fowler's refactorings, Diátaxis or ADRs. The model knows these methods, and naming them points it at
the established practice instead of an improvised one.

## Structure of a persona file

```markdown
---
description: <Role> - <what it does, in one line; shown in menus and to the team coordinator>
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
