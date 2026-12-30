# Personas

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/personas.md)

**On this page**

- [Built-in personas](#built-in-personas)
- [Your own personas](#your-own-personas)
- [Why `--append-system-prompt`](#why---append-system-prompt)

## Built-in personas

Built-in personas. Each is one English text: click `en` to read the exact text rein appends to Claude's system prompt. A prompt steers a model, so rein keeps it in English whatever language you speak ([ADR 0016](../adr/0016-prompts-in-english.md)). To read a persona in your language, see [A copy to read](#a-copy-to-read).

After the persona's text rein adds one rule for every persona, your own included: name things instead of
using acronyms or task IDs, and explain the ones it uses ([text](../../blocks/en/writing.md)).

| Flag | Role | Model · effort | Prompt |
| --- | --- | --- | --- |
| `--architect` | Designs before coding: requirements, one recommended design with trade-offs, ADRs | opus · medium | [en](../../personas/en/architect.md) |
| `--reviewer` | Code review focused on real bugs, security and regressions, each with `file:line` evidence | opus · medium | [en](../../personas/en/reviewer.md) |
| `--debugger` | Root cause first: reproduce, ranked hypotheses, evidence, regression test | opus · medium | [en](../../personas/en/debugger.md) |
| `--pm` | Turns a request into problem, scope, acceptance criteria and small tasks; keeps a team's task board and one short spec per item; writes full EARS specs when you ask for them | opus · medium | [en](../../personas/en/pm.md) |
| `--researcher` | Answers a question with cited evidence from code, docs and the web, splitting it across parallel subagents; never changes code | opus · medium | [en](../../personas/en/researcher.md) |
| `--developer` | Implements features and fixes end to end, with tests, following the project's conventions; has modes for server-side changes, UI and refactoring | sonnet · high | [en](../../personas/en/developer.md) |
| `--tester` | Writes and runs tests that catch real bugs; reports failures with reproductions | sonnet · high | [en](../../personas/en/tester.md) |
| `--devops` | Builds, CI/CD, containers and infrastructure as code; a team's integrator (commit, push, release); no deploys without approval | sonnet · high | [en](../../personas/en/devops.md) |
| `--tech-writer` | READMEs, guides, API docs and changelogs, checked by running every example | sonnet · high | [en](../../personas/en/tech-writer.md) |
| `--security` | Finds exploitable vulnerabilities with evidence and fixes them with tests | opus · medium | [en](../../personas/en/security.md) |
| `--game-designer` | Decides rules, core loop, balance, levels and scope, and keeps the design document; does not write the game code | opus · medium | [en](../../personas/en/game-designer.md) |
| `--gameplay-developer` | Game mechanics, physics, player control, camera and gameplay scenes, in any engine; measures each behaviour in a simulation test or in the running game | sonnet · high | [en](../../personas/en/gameplay-developer.md) |
| `--technical-artist` | Visual direction, shaders, particles, animation, game UI and the asset pipeline; asks for art it cannot make from code and text | sonnet · high | [en](../../personas/en/technical-artist.md) |
| `--3d-artist` | 3D models, characters, rigs, scenes, renders, CAD parts and print files, made with scripts and measured after export; says where the result falls short of the quality asked | sonnet · high | [en](../../personas/en/3d-artist.md) |
| `--audio-designer` | Sound effects, adaptive music, mixing and integration; asks for recordings it cannot make and for someone to listen | sonnet · high | [en](../../personas/en/audio-designer.md) |
| `--persona-creator` | Reads the project, interviews you with Claude's question dialog and writes a new persona file | opus · medium | [en](../../personas/en/persona-creator.md) |
| `--lead` | Leads a rein team: plans, delegates, follows up and decides, leaves product code to members; alone, a guide to rein | opus · medium | [en](../../personas/en/lead.md) |

Thinking personas (architect, reviewer, debugger, pm, researcher, game-designer) plan, investigate and judge; executor
personas (developer, gameplay-developer, tester, devops, tech-writer, security, technical-artist, 3d-artist, audio-designer) change the project
and report what they changed and how they verified it, which makes them good team members. The lead only coordinates (see
[The lead only coordinates](teams.md#the-lead-only-coordinates)).

One more file, [memory-curator](../../personas/en/memory-curator.md), is no member and no session: rein runs it by
itself to look after the [project's memory](team-notes.md#the-curator).

Personas are split by way of working, not by subject. The developer covers server-side, UI and
refactoring work, with a short section for each mode, and the pm writes EARS specs (reading
[guides/en/ears-specs.md](../../guides/en/ears-specs.md) first) when you ask for specs. The project's own
context says which stack you use.
Three of the game personas (game-designer, technical-artist and audio-designer) are the exception, because they
decide things no other persona decides: game rules, visuals and sound. The engine and the genre stay in the
project's context. The 3d-artist is another exception, in games and outside them: a model is checked by
measuring and looking at it, not by running code. It hands the validated file to the technical-artist, who
owns how it looks in the engine. The gameplay-developer writes code like the developer, but proves it by
simulating and measuring, and lets a team build gameplay and the rest of the game in parallel.

> **Removed names.** `--backend`, `--frontend` and `--refactorer` (use `--developer`), `--sdd`
> (use `--pm` and ask for specs) and `--coordinator` (use `--lead`) are gone since 0.18.
> `rein --persona sdd` fails with `Unknown persona "sdd"`, `rein --sdd` is passed to `claude` like
> any other flag rein does not know, and `rein team --coordinator` fails with `Unknown option
> --coordinator`. A persona file of your own with one of these names still works, like any
> [persona of your own](#your-own-personas).

Every persona follows the same method, built from Anthropic's prompting guidance and recent research on
persona prompting: a one-line identity with no expertise claims, then focus and hand-offs, principles
with their reasons, a workflow naming the discipline's proven methods (OWASP, ISTQB, Fowler, Diátaxis,
ADRs, WCAG and others), a definition of done, autonomy rules and a fixed report format. See
[docs/persona-methodology.md](../persona-methodology.md).

Personas also use Claude Code's own tools. Every built-in except persona-creator includes rein's
[subagent guidance](../../blocks/en/claude-code.md): delegate wide searches and long reads to subagents, run
searches on haiku (`model: haiku`, since Claude Code's Explore agent otherwise runs on the session's
model), and work inline when a task takes a few tool calls. Three personas run a review skill on their
own, without asking: the reviewer `/code-review` (from `low` up to `high`, never `--fix` or `--comment`),
the security persona `/security-review` (only on committed work on a branch, and when `origin/HEAD` exists) and the
developer `/simplify` (after its own pass, only when every uncommitted change is its own). These skills add tokens to a review, while searches on haiku cost less than on the session's model.

With `--lang <tag>` or `--pt` (or `REIN_LANG`), rein adds one line telling Claude to answer you in that language. The persona's text stays English.

### A copy to read

A translation of a persona is for you to read, never for a model. Ask for one:

```sh
rein persona copy developer reviewer --lang pt-BR   # a session of the persona-creator writes the copies
```

`--lang` defaults to the session's language (`--pt`, `REIN_LANG`); English has nothing to copy, and only built-in personas can be copied. The copy goes to `~/.config/rein/copies/<lang>/personas/<name>.md` (`$XDG_CONFIG_HOME` is respected), next to `personas/` and not in it, so no loader reads it. The session may write only those files, with the same guard as `rein context new`. rein then checks each copy for characters you cannot see, deletes one that has any, and writes its first line itself:

```
<!-- rein copy of personas/en/developer.md; source sha256 b1663e14f2d6; 2026-12-16; translated by a model; it may differ from what is sent -->
```

The copy is a model's translation: it may differ from the text rein sends, and it proves nothing about it. The English file is what a model reads. When the English file changes, `rein --list` marks the persona `(pt-BR copy out of date)`; rein never rewrites a copy by itself, so run the command again. The copy of a context file is made the same way, at the end of [`rein context new`](project-context.md#a-copy-to-read). The menu does not offer a copy yet.

## Your own personas

Personas come in four layers; a later one replaces a persona with the same name and language:

1. **Built-in**, shipped with rein.
2. **User**: `~/.config/rein/personas/<lang>/<name>.md`, yours in every project (`$XDG_CONFIG_HOME` is respected).
3. **Private to the project**: `~/.config/rein/projects/<key>/personas/<lang>/<name>.md`, yours in this project, outside the repository.
4. **Project**: `.rein/personas/<lang>/<name>.md` at the project root, shared with the team through the
   repository once git tracks `.rein/` (see [Where rein keeps project files](project-files.md#where-rein-keeps-project-files)). The project root is the nearest folder with `.rein/`, else the git root, else the
   current folder.

The file name becomes the flag, and the file declares it as `name:`. `rein --list` and the menu tag
non-built-in personas with `(user)` or `(project)`, and rein prints the path whenever it uses a project persona. If a persona is missing in the
requested language or in another variant of it (`pt-PT` → `pt-BR`), rein uses the English one and says
so. Built-in personas are English only, so they never say it.

To tell an existing persona about this project instead of writing a new one, use
[`rein context new <persona>`](project-context.md#edit-and-manage-the-files).

```sh
rein persona new                 # Claude reads the project, asks, and writes the persona
rein persona new data-analyst    # with the name chosen
rein persona new --global        # yours, in every project (--project: yours in this project; --repo: the repository's)
```

Without a flag the persona goes where the project keeps its files when you are in a project (a git repository or a folder
with a `.rein/`): `.rein/personas`, or your private folder for the project when it keeps them outside. Else it goes in your own personas (`~/.config/rein/personas`). It is the same every time in one folder. rein picks the folder and tells Claude, so it does not ask where to save. Claude writes
the English file (`en/<name>.md`), and ends by saying how to try it (`rein --list`, then `rein --<name>`). Git ignores
`.rein/` by default, so a project persona stays on your machine until you have git track it. The session starts in
`default` mode, not yolo, because it reads text that may come from others; `--mode <mode>` changes that, and the mode you pick holds. rein warns about what it leaves unprotected, and Remote Control is off ([The mode is yours](project-context.md#edit-and-manage-the-files)).
The session has the same guard as `rein context new`: a hook lets it write only the persona files of the folder (the name you gave, or any persona name in the `en` folder), and the project's own settings do not apply to it. It never overwrites a persona file that was there before the session (the project's own maintainer, below, is the one exception, and only after you agree): edit that file by hand. A file the session wrote itself stays editable in it. The menu has the same as **New persona**.

After the session rein shows what it wrote, as it does for the context files: any unusual character is refused, rein says in plain words what the `model`, `effort`, `workspace` and tier lines come to, such as "In a team, it works in your folder. Alone, always in your folder. Model opus, effort medium." (a changed part is marked, and a move from a folder of its own to yours is called out), a field rein cannot use is an error, and keeping is a "no" unless you answer `y`.

### A maintainer for the project

At the end of the guided context session, and in `rein persona new` with no name, in a project, Claude may ask once: "Also create a maintainer for this project?" A maintainer is one session that takes a change from the code to a green CI, for solo work. Claude fills in only what it saw in the project (the check commands of the manifest and the CI, the release steps, the commit style) and writes `.rein/personas/en/maintainer.md`, with `model: opus` and `effort: medium` unless you choose otherwise, and `workspace` as the project uses git: `main` where it commits on its main branch, `worktree` where it works by branch and pull request. Claude says so in half a line, and the review says it again. Alone, it runs in your checkout whatever `workspace` says, and it works with git the way your project's instructions, or else its history, show. Claude asks what the maintainer must ask you first (push, release, deploy, delete, migrate, change CI permissions), with nothing pre-checked, and writes the rest under `## Ask the user before`. The review prints that list alone, before the file, and says that the maintainer does everything not in it without asking. It is offered only in `default` mode (where Bash asks before it writes), and not when `.rein/personas` is, or has, a link. A no is not recorded. A maintainer the project already has is never replaced: Claude shows what would change and writes only after you agree, and the review shows it again.

You can also start `rein --persona-creator` yourself and say where the persona goes. It looks at the current project and the
personas you already have, asks what you need through Claude's question dialog, shows a draft and
writes the file in the user or project layer, following the
[persona method](../../docs/persona-methodology.md).

> A project persona is instructions from the repository, like its `CLAUDE.md`, and rein runs in yolo mode
> by default. In repositories you do not trust, check `.rein/personas` or use `--safe`.

A persona file, here `en/dba.md`:

```markdown
---
name: dba
description: Shown by rein --list and in the menu
model: sonnet
effort: high
tier-low: sonnet medium
tier-high: opus high
workspace: worktree
---
Everything after the frontmatter is appended to Claude's system prompt.
```

`name:` is required and is the file name without `.md`. rein does not load a file, and says why on
stderr each time it runs, when:

- `name:` is missing, or is not the file name;
- the name is not lowercase letters, digits and hyphens, starting with a letter or digit;
- the name is a flag of rein (`help`, `interactive`, `lang`, `last`, `list`, `mode`, `no-env`, `no-translate`, `persona`,
  `plain`, `print-cmd`, `profile`, `pt`, `safe`, `translate`, `version`, `with-my-setup`) or of Claude Code, which rein passes on (such as
  `model`, `permission-mode`, `settings` or `add-dir`, and the flags its help does not show). rein knows the flags of
  Claude Code 2.1.358: one that a later version adds can still be a persona's name until rein is updated;
- there is no prompt after the frontmatter.

A file refused this way replaces nothing: the persona of the same name and language in an earlier layer
still applies.

`model:` and `effort:` are optional and set the persona's default model and effort, which
[your choices override](usage.md#model-and-effort):

| Field | Values |
| --- | --- |
| `model` | A Claude Code alias (`opus`, `sonnet`, `haiku`, `opusplan`) or a full model id (`claude-opus-5-6`, with `[1m]` if you want it). rein does not check the name; Claude Code does when the session starts. |
| `effort` | `low`, `medium`, `high`, `xhigh` or `max`. |
| either | `default`: no default, so Claude Code's applies. |
| `workspace` | In a team in a git repository: `worktree` (default, the member gets its own [git worktree](worktrees.md#where-members-work-git-worktrees)) or `main` (it works in your checkout). It has no effect alone or in a team without worktrees. Any other value is ignored with a warning, and the default applies. |

`tier-low:` and `tier-high:` are optional too, and say what the persona runs on in a team's low or high
[cost tier](usage.md#cost-tiers): a model and an effort on one line, each as in the table above. `medium` has no
line of its own, being `model:`/`effort:`, and a tier without a line uses those.

How a persona's default is found:

- **A file with a built-in's name is not a persona.** A file named like a rein persona (or `all`) is a plain text
  [complement](project-context.md#project-context) that adds to it, and rein never lets it replace the built-in or hide its model. To change a
  built-in's rules or model, write a persona with another name. Every other persona file stands alone: it replaces an earlier
  one of the same name and language, frontmatter included, so a user `en/my-architect.md` without `model:` runs on Claude Code's default, not on opus.
- **Languages fall back to English, per field.** A `pt-BR` file without `model:` uses the `model:` of the
  `en` persona of the same name (the one `rein --list` shows); `model: default` in the `pt-BR` file stops
  that.
- **A wrong value is ignored with a warning,** and the session still starts:
  `rein: <path>: invalid effort "turbo" (expected low, medium, high, xhigh, max); ignoring it`.
  `rein --list` marks that persona with `⚠`. A `tier-*:` line with a wrong half is ignored whole, so that
  tier uses `model:`/`effort:`.

`rein --list` shows the model·effort of each [cost tier](usage.md#cost-tiers) (a single session uses `medium`)
and where a team member with the persona works; `-` means none. Each column shows only when some persona
declares it:

```text
                                         low            medium       high         workspace
  --architect        [en, pt-BR] (user)  -              -            -            worktree      My architect
  --debugger         [en, pt-BR]         sonnet·high    opus·medium  opus·high    worktree      Debugger - finds the root cause …
  --mine             [en] (user)         sonnet·-       sonnet·-     sonnet·-     worktree   ⚠  My persona
```

Persona text can use placeholders that rein fills in at launch: `{{USER_PERSONA_DIR}}`,
`{{PROJECT_PERSONA_DIR}}`, `{{PERSONAS}}` (the existing personas with their languages, layers,
default model and effort, and descriptions), `{{CLAUDE_CODE}}` (rein's guidance on when to delegate to
subagents and when to work inline, from [`blocks/en/claude-code.md`](../../blocks/en/claude-code.md)), `{{EARS_GUIDE}}` (the path of the EARS spec guide,
[`guides/en/ears-specs.md`](../../guides/en/ears-specs.md)), `{{ADR_DIR}}` (the
project's own folder for ADRs, see [Where rein keeps project files](project-files.md#where-rein-keeps-project-files)), `{{BOARD}}` and `{{SPECS_DIR}}` (the team's
board file and the project's specs folder, as the run records them; outside a
team a plain description), `{{SPEC_TEMPLATE}}` (the path of the short spec template, see
[Teams](teams.md#the-lead-only-coordinates)), and for the lead `{{TEAM}}` and
`{{REIN_MANUAL}}`.

## Why `--append-system-prompt`

A persona is appended to Claude Code's own system prompt instead of replacing it. rein passes it in a file, with
`--append-system-prompt-file`, which appends the same way (see [Usage](usage.md#usage)):

- **Not `--system-prompt`:** replacing the prompt would drop Claude Code's built-in instructions for its
  tools, editing, git and safety. Appending keeps all of that and only changes the stance.
- **Not a first message:** the system prompt carries more weight, lasts the whole session and survives
  context compaction; rein sends it again when you resume with `--last`, `--continue`, `--resume` or the
  menu, with your context files as they are now (`--system-prompt-snapshot off`, when your Claude Code has
  it). Switching conversations with `/resume` inside a session keeps the prompt that session started with.
- **Not `CLAUDE.md`:** `CLAUDE.md` applies to the whole project. A persona is per session, so an
  architect and a reviewer can run side by side in the same repository, with `CLAUDE.md` still applying
  to both and no project files touched.

Appending cannot remove anything from the default prompt, so personas should change how Claude works
rather than contradict Claude Code's own rules.
