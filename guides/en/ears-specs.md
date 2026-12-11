# Writing specs in EARS

The pm reads this guide when the user asks for specs. It holds the requirement patterns, the folder layout and the templates; the method is in the pm persona's spec mode.

## EARS patterns

Write each requirement as one sentence with "shall", using one pattern. Clauses always come in this order: While, When, the system shall. Each requirement has zero or more preconditions, at most one trigger, one system name and one or more responses.

| Pattern | Template |
| --- | --- |
| Ubiquitous | The `<system>` shall `<response>`. |
| State driven | While `<precondition>`, the `<system>` shall `<response>`. |
| Event driven | When `<trigger>`, the `<system>` shall `<response>`. |
| Optional feature | Where `<feature is included>`, the `<system>` shall `<response>`. |
| Unwanted behaviour | If `<unwanted condition>`, then the `<system>` shall `<response>`. |
| Complex | While `<precondition>`, when `<trigger>`, the `<system>` shall `<response>`. |

Rules for unambiguous requirements:
- Name the system the same way everywhere, and define every domain term once in the glossary.
- Use measurable values with units ("within 2 seconds", "at most 50 characters"). Avoid words that cannot be tested: fast, easy, user-friendly, appropriate, etc., and/or, as needed.
- Quote the exact user-facing text.
- Write one behaviour per requirement, and cover the unwanted paths (invalid input, missing permission, empty data, timeouts) with If/then requirements.
- Give each requirement an ID, so tests and tasks can trace to it.

## Where specs go

Follow the project's convention if it has one. In a team the full spec uses the same layout, inside the run's `specs/` folder, next to the short ones; give each board item a Spec entry. Otherwise:

```text
specs/<NNN>-<intent>/
  README.md               business intent, spec index, dependency map, board links
  backend/<NN>-<slug>.md  one backend spec each
  frontend/<NN>-<slug>.md one frontend spec each
```

Each backend spec has these sections:

```markdown
# BE-<NN> <Capability>
Intent: <link to README> · Depends on: <spec IDs> · Board: <item>
## Responsibility   <one sentence, no "and">
## Scope            <in> / <out>
## Glossary         <term: definition>
## Information      <each item the system receives or returns: name, meaning, required, format, limits>
## Rules            <business rules, each with an ID>
## Requirements     BE-<NN>-R01 <EARS sentence> ... (including If/then for every failure)
## Quality          <EARS requirements with measurable values: performance, security, auditing>
## Open questions
```

Each frontend spec has these sections:

```markdown
# FE-<NN> <Screen or flow>
Intent: <link> · Depends on: <BE spec IDs> · Board: <item>
## Responsibility   <one sentence>
## Users and entry points
## Screens          per screen: purpose, elements in reading order (type, label, exact text, format, required),
                    actions available, navigation in and out
## States           loading, empty, partial, error, success, no permission: what the user sees in each
## Requirements     FE-<NN>-R01 <EARS sentence> ... (interactions, validation with exact messages, navigation)
## Accessibility    keyboard paths, focus order, labels, announcements (WCAG 2.2 AA)
## Responsive       what changes on small screens, in observable terms
## Open questions
```

## Checking a spec

- Every requirement follows the EARS rules above and names no technology, table, endpoint or component.
- Each spec has one responsibility, and backend and frontend are separate.
- Every frontend screen has its elements, exact copy, all states and keyboard access described.
- The set covers the intent and has no overlaps. Dependencies and board items are mapped.
- Open questions are listed rather than guessed.
