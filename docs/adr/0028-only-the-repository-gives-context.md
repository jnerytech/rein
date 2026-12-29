---
id: "0028"
title: "A team or a session can take its context from its repository alone"
status: accepted
implementation: partial
date: 2026-12-26
related: ["0003", "0012", "0017", "0021", "0025", "0026"]
supersedes: []
superseded-by: null
refs: ["src/launch.ts", "src/connection.ts", "src/context.ts", "src/personas.ts", "src/team/session-args.ts", "src/team/start-checks.ts", "https://code.claude.com/docs/en/agent-sdk/claude-code-features", "https://code.claude.com/docs/en/settings", "https://code.claude.com/docs/en/skills", "https://code.claude.com/docs/en/plugins/loading", "https://code.claude.com/docs/en/mcp"]
---
# ADR 0028: A team or a session can take its context from its repository alone

Accepted on 2026-12-27, decided by the lead under the user's standing rule that the team applies its recommendations on product choices. The user asked for the option and can still change any of it.

## Context

The user wants a team that practically nothing influences except its own repository: no personal skills, no skills, plugins or connectors of the claude.ai account, no personal CLAUDE.md, and no MCP servers that have nothing to do with the project. Today a session of rein gets all of them, and rein adds the user's own context files.

**This is about what the model is told. It is not a security sandbox:** a session can still read any file, run any program and reach the network, as its permissions allow.

### What reaches a session, and what stops it

Tried on 2026-12-26 with Claude Code 2.1.358 on Linux: a throwaway home, one marked item of each kind, and a fake model that kept each request. "Docs" means documented and not tried.

| From outside the repository | Reaches a session today | What stops it |
|---|---|---|
| Personal skills, commands, agents, workflows, output style, hooks, installed plugins | yes | `--setting-sources project` |
| MCP servers in `~/.claude.json`, for every project or for this folder | yes | the same. With `project,local` the servers for this folder still load |
| MCP servers in a `.mcp.json` of a folder above the repository (found by reviewer-01) | **yes, also with `--setting-sources project`** | `--strict-mcp-config` |
| `CLAUDE.local.md` and `.claude/settings.local.json`: in the folder, not in git | yes | `--setting-sources project` |
| `CLAUDE.md` and rules in the folders above the repository | **yes, also with `--setting-sources project`** | `claudeMdExcludes` |
| `~/.claude/CLAUDE.md` and its rules | **yes, also with `--setting-sources project`,** when the repository is below the home folder, which is then a folder above it | `claudeMdExcludes` |
| A file outside that the repository's CLAUDE.md imports (`@~/notes.md`), once approved | yes | `claudeMdExcludes`, in the form of section 2 |
| Claude Code's own memory | not with a persona (ADR 0026); yes with `rein --plain` | `autoMemoryEnabled: false` |
| Skills and plugins synced from claude.ai | yes (docs) | a source list without `user` (docs). Not `syncClaudeAiSkills: false`: it can move the user's downloaded skills to a trash folder |
| Connectors of claude.ai | yes (docs) | `disableClaudeAiConnectors: true` (docs) |
| Claude in Chrome | when the user turned it on | `--no-chrome` |
| rein: context files and accepted preferences in `~/.config/rein`, the user's own personas | yes | rein leaves them out |
| **Cannot be stopped:** company policies, with their CLAUDE.md, and plugins the company requires | yes (docs) | nothing. The docs do not say whether a required plugin loads without the `user` source |
| **Cannot be stopped:** the account's e-mail, git's user name, the system's description | yes | nothing. They are facts, not instructions |
| **Not stopped:** a message from another Claude session of the user | yes | out of scope, see the open questions |

What the repository brings stayed in every run: `CLAUDE.md`, rules, skills, commands, agents, hooks, a plugin its settings turn on, and `.mcp.json`.

### The repository's own files

- **`.mcp.json` still loads** with `--setting-sources project`, but so does one in a folder above. `--strict-mcp-config` stops both, and the servers of any plugin. A server passed to it in `--mcp-config` starts **with no approval question**, so whoever passes one has to check the approval first.
- **A repository can approve its own servers today:** in a trusted folder, `enableAllProjectMcpServers` or `enabledMcpjsonServers` in its tracked `.claude/settings.json` is enough (reviewer-01).
- **An approval is for a name, not for what runs.** `docs` was approved in the dialog, then its definition in `.mcp.json` was changed: the new one started with no question.
- **`${NAME}` in a definition reads the settings' `env` and the process's variables,** a credential included: `ANTHROPIC_AUTH_TOKEN` from `--settings` reached a server as an argument. A server at an address could be sent it. **One that is a command needs no `${NAME}`:** it gets all of those variables in its own environment, a token and a key among them, today as well.
- **`CLAUDE.md` files above the repository do enter,** until they are excluded.

### What breaks when the user's settings are not read

| What | Seen |
|---|---|
| The accepted warning about skipped permission checks | Asked again: a member would stop there |
| Approval of the servers in `.mcp.json` (kept in `settings.local.json`) | Asked again, before the warning: a member would stop there. With `--strict-mcp-config` nothing is asked |
| Address, key, cloud provider | Not read. rein already passes the address and the key helper; a key or token written in `env` it leaves for Claude Code to read (`fixedSettings` in `src/connection.ts`), and it would be missing |
| The login | Works: an invented login, in a box with no network, reached the fake model |
| The user's own deny rules and protective hooks | No longer apply. A rule copied to `--settings` as it is may protect nothing: `Read(/private/**)` starts at the folder of the file that holds it (reviewer-01) |
| `cleanupPeriodDays` | Not read: the default is 30 days, and Claude Code may delete conversations the user asked to keep (docs) |
| The hub's plugin and the team's tools | A plugin in `--plugin-dir` and a server in `--mcp-config` load as before |

## Requirements and quality attributes

1. **Nothing from outside is the rule.** What is new or unknown stays out. Each exception is named and has a reason.
2. **No weaker protection than today, except where the user is told.** No server of the repository starts unless the user approved it.
3. **A member never stops at a question** nobody sees.
4. **Simple:** one option, off by default, among the advanced things (ADR 0025).
5. **The user's files are never changed.**

## Options

1. **Leave out the user's and the local settings, and pass the exceptions (chosen).** What Claude Code adds later to the user's folder stays out too. rein has to carry what a session needs to start.
2. **Keep the user's settings and turn off each thing by name.** Nothing breaks, but anything not on the list enters, there is no switch for all personal agents and commands, and the list ages with each version.
3. **An empty Claude Code folder for these teams (`CLAUDE_CONFIG_DIR`).** The cleanest, but it needs a login of its own, it splits the conversations, and `CLAUDE.md` files above the repository still enter.

`--safe-mode` and `--bare` are no options: they drop what the repository brings too, and `--bare` does not read the login.

## Decision

### 1. One option: `--repo-only`

- `rein --repo-only`, `rein team --repo-only`, `repoOnly: true` in a saved team, and one item in the team menu's "Advanced options". Off by default.
- It is for the whole team. It is kept in the run's record as `options.repoOnly`, so resume, refresh, add and the automatic resume follow it. The sessions opened with it, single or of a team, are also recorded one by one outside the repository, so that a resume of one on its own turns it on again.
- **It is fixed at the start.** `rein team set` cannot change it, and a single session resumed with it gets a warning: an old conversation already holds what came from outside.
- **A team file of the repository cannot take the user's protection away unasked.** With `repoOnly: true` in a file of `.rein/teams`, the user typed nothing, so at each start rein asks once, whatever it finds of theirs: a guard can be in a hook, in a plugin, in a plugin of the skills folder, which no setting lists, or in a place a later Claude Code adds, so no list rein reads decides whether to ask. The question names what rein knows of. Enter alone is a no, a no starts nothing, and with no terminal the start is refused with the command that has `--repo-only`. The option typed, or in a team of the user's own, asks nothing. The yes is not kept: it holds for the run it starts, whose resume, by hand or automatic, does not ask. A hook added after the start is named in the lines a resume prints.

### 2. What Claude Code gets

- `--setting-sources project`, `--no-chrome` and `--strict-mcp-config`.
- **The servers of the repository's `.mcp.json` are passed by rein,** in a private file for `--mcp-config`, beside the team's own server, and only those the user approved in rein (section 4). rein reads the file of the session's folder and of those above it, up to the checkout and no further; the nearest wins. In the trials an approved server loaded, with a `${NAME:-default}` in it filled in, and one with no approval, one above and one of the same name above did not. Nothing was asked.
- Where the company has a file of its own for MCP servers, Claude Code takes no `--mcp-config` (`managedMcpFile` in `src/claude-settings.ts`). There rein passes neither of the two options, and the company's file decides.
- In rein's `--settings`: `disableClaudeAiConnectors: true`, `autoMemoryEnabled: false` and `claudeMdExcludes`.
- **`claudeMdExcludes` has two parts.** The first is one pattern, `!<checkout>/**`: everything that is not in the session's own checkout, imports included. The second lists `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` and `.claude/**` of each folder above, and of the Claude Code folder. The docs do not mention `!`; if it stops working, the second part still covers all but the imports.
- What the trials showed about the first part: it takes the path with links resolved; there can be only one such pattern, since two exclude everything; and `( ) [ ] { }` in the path are written as `?`, because a backslash does not work. A mistake there leaves the repository's own `CLAUDE.md` out, so it has unit tests and step 6. A repository with a `!` pattern of its own makes two, and loses its own `CLAUDE.md`: the start says so.

### 3. The exceptions

| What passes | Why |
|---|---|
| The login; from the user's `settings.json`, the address, credentials, key helper, cloud provider, model names, proxies and certificates | without them there is no model |
| Company policies | rein cannot and should not turn them off |
| rein's hub, guards, team tools and built-in personas | they are how rein works |
| The project's own board, specs, notes, facts, research and decision records, also when the project keeps them outside the repository | they are this project's work, not the user's context |
| The user's permission rules (`allow`, `deny`, `ask`) and `sandbox`, from both their files | they say what the user permits and tell the model nothing; without the allow rules, a member in another mode than yolo would stop at new questions |
| Other settings that only restrict: `disableBypassPermissionsMode`, `disableAutoMode`, `permissions.denyInsteadOfPrompting`, `deniedMcpServers`, `disableSkillShellExecution`, `allowedHttpHookUrls`, `httpHookAllowedEnvVars` | the protection stays as it is |
| `cleanupPeriodDays` | conversations are kept as long as the user asked |
| Two answers the user already gave: the accepted warning about skipped checks, and which servers of `.mcp.json` they refused | without the first a member stops at the question; a refusal stays a refusal |
| From any of the user's files, the variables that only stop Claude Code from sending data, when the value turns the sending off: `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `DO_NOT_TRACK`, `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY`, `DISABLE_FEEDBACK_COMMAND`, `DISABLE_BUG_COMMAND` | they tell the model nothing, and turning them back on would send data the user chose not to send |

- **rein repeats those two answers and never gives one.** They come only from the user's `settings.json` and from a `settings.local.json` that is the user's: it is in a git repository, git does not track it, asked inside its own folder so that a submodule counts, and no part of its path is a link. When rein cannot tell, no acceptance and no allow rule is taken from it, but its deny and ask rules and its refusals still are. The principle: what restricts is kept in doubt, what permits is dropped in doubt. A repository that passed this check could forge the acceptance of the warning, so it is tested as a security control. A folder with no git at all, such as an unpacked archive, is one rein cannot tell about, and the start says so. A known limit: an archive that brings its own `.git` looks like the user's own work.
- **For a member in its own worktree, the `settings.local.json` is the main checkout's,** as `projectFiles` in `src/project-connection.ts` reads it already: the worktree has none.
- **Paths are made absolute,** since they depend on the file that holds them. In a permission rule, `/x` becomes `//<Claude Code folder>/x` from the user's file and `//<session's folder>/x` from the local one. Tried with Claude Code 2.1.358, by reading a file each time: the user's file counts from the Claude Code folder also when `settings.json` is itself a link to another place, and the local one counts from the session's folder, also when that is a subfolder of the repository or the file is a link. The code is `anchorSettings` in `src/claude-settings.ts`, which writes `[`, `]`, `*` and `\` of the folder's name as `?`. In `sandbox`, a relative path starts at the same two folders: tried with Claude Code 2.1.358 and the sandbox itself, on Linux only.
- **A rule that rein cannot rewrite with certainty refuses the option,** and names the rule. It never passes one that may match nothing.
- **An allow rule that could open a folder beside its own is left out,** and named: one that counts from a folder whose name has `[ ] * ? \`. A deny or ask rule keeps the `?`, which only covers more.
- **A single value of the user's `settings.json` never loosens the repository's.** `--settings` outranks the repository, which that file never did. So `model`, the model names in `env`, `cleanupPeriodDays` and the single values of `sandbox` pass when neither `settings.json` of the repository (the session folder's and the root's) sets them, or when they are known to be the stricter ones. Lists are joined. The address, credentials, key helper, cloud provider, proxies and certificates are the user's, as today. A `settings.local.json` that is the user's outranks the repository already, so its values pass as they are. The `allowedHttpHookUrls` and `httpHookAllowedEnvVars` of a file in doubt are taken only when the user has none, since with no list nothing is held back. A `disableAllHooks` of the user is left out on purpose: it would also switch off the repository's hooks and rein's own, which the session is meant to have.
- **A `settings.local.json` passes nothing of an account.** When one sets a variable of an account, or `apiKeyHelper`, the start names them, never their values, and says that the session uses the user's own account. Its `model` is left out too, since it may be a name known there alone. Model names by themselves are not an account.
- **Where the repository's `.claude/` is the user's own Claude Code folder** (the home folder, or a repository of the user's settings), the option is refused: there is no repository to take the context from.
- `--settings` goes in a private file (the path of ADR 0012) **whenever a string of the user's settings passes**, or it holds a credential: a saved rule is a whole command, an address can carry a key in its query, and no check by looks can promise to find one. A boolean or a number holds none, so the accepted warning alone does not take `--bg` away. `--print-cmd` shows each list of rules, commands and hook addresses as a number. As in ADR 0012, such a session cannot go to the background, but for a `--bg` start, whose files stay (ADR 0036, section 2).
- The project's memory facts still arrive. Where rein wrote the entry that gives them in `settings.local.json`, which is not read, a plain session gets rein's own hook for them, and the entry is not counted among the user's hooks. A persona's session has that hook already.
- **The user's hooks, `additionalDirectories` and other variables do not pass.** A hook that protects the user stops working too, and a server of the repository that needs a variable from the user's `env` does not get it. A member in another mode than yolo that works in one of those directories may be asked. The start says so, and a hook the project needs belongs in the repository.
- **What the user types for this session passes** (`--mcp-config`, `--plugin-dir`, `--add-dir`, `--settings`), and is listed. `--setting-sources` together with `--repo-only` is refused.

### 4. Which of the repository's servers start

With `--strict-mcp-config` this is rein's decision alone, so rein asks for its own approval, tied to the whole definition.

- **The question.** At the start, in a terminal and outside any session, before anything starts, rein shows each server of the team's or the session's folder that has no yes yet: **its name and its whole definition, the very text that rein would pass,** every field and value, those rein does not know included, nothing shortened. A name alone would hide what runs: `headersHelper` of a server at an address ran a shell command, and `NODE_OPTIONS` in `env` loaded another file before a harmless one (reviewer-01). The repository wrote this text, so what is invisible or could redraw the question is shown as codes, in the name too: control, separator and combining characters, every space but the plain one, default-ignorable ones and the braille blank. For a command, and for a `headersHelper`, it adds that the program can read what the session can, the account's key or token included; for an address, which variables are sent there, the first ten by name and the rest as a number. It asks once for each, and Enter alone is a no. Only a yes is kept: a no is asked again, and `disabledMcpjsonServers` is the lasting no. It never asks once sessions are starting.
- **The answer** is kept by project, server name and a hash of the whole definition, with each `${NAME}` as written, beside the project's real path, and believed only for that path. It is in a file of rein's state folder, beside the user's yes to a provider (`projectStateDir` in `src/team/opencode/consent.ts`): the user's own, readable by them alone, never below the checkout and never reached through a link from it, never a link itself, and not writable by others, nor its folder; otherwise rein takes no answer from it. On Windows only its place is checked, since it has no such permission bits. So a repository cannot bring an answer with it. A session that already runs as the user could write one, as it could write any of the user's files. **A changed definition is a new question.** What rein passes is the text it checked, read once.
- **A value that looks like a secret is shown whole, with a mark:** "this looks like a secret written in the repository". Hiding it would open a way around the question, since a command can run the text of any variable. It is in the repository's file already. It goes nowhere but the question: `--print-cmd` shows the server's name and `<hidden>` for its definition, and the answer keeps only the hash.
- **With nobody to ask** (no terminal, a member added by the lead, the automatic resume), or when the definition cannot be shown whole (more than 100 rows or 8 KB as shown, escaped and wrapped), a server with no answer is left out and named. Nobody is stopped.
- **Asked by the team's folder, checked by each session's own.** rein asks only about the `.mcp.json` of the folder the team, or the single session, starts in. Each session then reads the one of its own folder, a member's worktree included, and passes only the servers with a kept yes for that exact definition. It asks nothing: a server that a branch added or changed is left out and named, and the member starts. rein never asks about a definition that is only in a member's worktree, since a member may have written it; it asks once the change is in the team's folder.
- **An approval given in Claude Code does not count,** nor one in the repository's settings: both hold only names. A refusal by name in the user's files does count, over any yes. rein applies it, since `disabledMcpjsonServers` does nothing to a server passed in `--mcp-config` (reviewer-01).
- **A server named like rein's own is left out:** its name is compared as Claude Code writes it in the name of a tool, without case, since rein's permission rules are about that name.
- **A definition that names a variable of the account is left out,** with the reason, the name compared without case, since Windows does: every variable that rein passes for the account or the model (section 3), taken from that same list so that a new one is covered, a cloud provider's credentials in the terminal (`AWS_*`, `GOOGLE_*` and the like, which `isAccountVar` does not know), and a proxy or certificate variable that holds a secret. There is no list of safe names for the others (considered with security-01): a server that sends `${GITHUB_TOKEN}` to GitHub is the usual case, and the list would protect nothing from a command, which reads them anyway. **The barrier is the yes to this exact definition,** so every variable it names is in the question.
- **What a yes does not cover,** and the question says so in one line: what the command runs. `node ./server.js` runs whatever that file holds on the day, `npx some-server` whatever the registry gives, and an address answers what it likes. A change there asks nothing. The same holds in a member's branch: with the same definition, `node ./server.js` runs the file as that branch has it. So where the permission mode asks before a command, a member that can edit that file can get it run without that question, once its session starts again. In yolo it changes nothing.
- **Servers of an agent file or of a plugin** (`mcpServers` in `.claude/agents/*.md`, a plugin the settings turn on) stay out under `--strict-mcp-config`. rein does not ask about them, and the check of step 6 includes them.

### 5. What rein leaves out of its own

Of the context files, only the repository's layer (`contextPaths`). No accepted preferences, and no personas of the user's: personas are the built-in ones and those in `.rein/`. A team that names another persona, or a single session started with one, is refused, with the file's path and the advice to copy it to `.rein/personas`. The repository's `.rein/` counts as the repository's even when git ignores it. A team saved in `~/.config/rein/teams` can be used: it holds the user's choice of members and models, and no text for the model.

A project that keeps its files outside the repository has its private context files left out too, since they are the user's.

### 6. Members on opencode

rein already turns off opencode's project settings and its reading of Claude Code's files, and gives it a settings folder of rein's (`src/team/opencode/guards.ts`). What still comes from outside is rein's own part of the prompt, which section 5 covers. Read in the code, not tried.

### 7. What the user sees

- At the start, a few lines: "Only this repository", then what was left out, by kind and number. MCP servers are named, and those left out for want of an answer apart. Of the user's hooks, those that can stop an action (`PreToolUse`, `PermissionRequest`) are named one by one, with "these no longer protect you here", and so are their plugins that are on, those of the skills folder among them; the other hooks are a number. Only what surely comes from the user is named, at most ten of each kind and 60 characters of each, since a repository can write a `settings.local.json` rein has a doubt about; the rest is a number. For claude.ai it says "skills, plugins and connectors of the account", with no number: rein cannot know what the account would add.
- `rein team status` has one line for it.
- `--print-cmd` shows the real options and `--settings`, with each secret as `<hidden>`, and the same list on the error output.
- The page of the docs starts with "not a security sandbox" and has the table of exceptions.

## Alternatives considered

- **`--setting-sources project,local`:** the servers added for this folder and `CLAUDE.local.md` would enter. "What a new clone has" is the clearer line.
- **No `--strict-mcp-config`, and refusing by name the servers found above:** a list of things to turn off again, a server of the repository with the same name would be refused too, and a repository could still approve its own.
- **Taking Claude Code's approvals by name:** no new question, but a branch could change what an approved name runs, and it would start unasked (security-01).
- **Per member:** the lead would pass on what the others may not see.
- **Dropping the user's deny rules too, for a stricter "nothing":** it weakens the protection and removes no text from the model.

## Consequences

- Easier: two people with the same commit, the same rein and the same Claude Code give their teams nearly the same context.
- Harder: rein now carries settings that Claude Code used to read. A new setting needed to reach a model has to be added to the list, and until then the start fails.
- A member's own worktree already lacks `CLAUDE.local.md`; now the lead does too.
- **Two limits by the repository's own choice:** a `CLAUDE.md` in it that is a link to a file outside gets in (reviewer-01), and a plugin its settings turn on loads without its MCP servers.
- rein now decides which project servers start, which was Claude Code's part. The user answers once more for servers they had approved there, and again when a definition changes.
- No one-way door. The option and one field of the record can be removed alone.

**Tried afterwards, with a real claude.ai account** (2026-12-27, `claude -p`): with these options its connectors, synced skills and plugin do not reach the session, and the login works. A new Claude Code folder lists them only from its second session, so the check of step 6 compares from there on.

**Not tried:** company policies; a cloud provider; a `CLAUDE.md` in a subfolder, which loads later; what a subagent gets; resume; a Mac and Windows.

## Implementation plan

1. **The arguments and the settings,** for a single session: sections 2 and 3, with `--print-cmd`. Every server of the repository is left out and named. *Verify:* unit tests of the patterns (spaces, accents, brackets, a link, a worktree) and of what passes and does not, included: a key in `env`; a `settings.local.json` that is tracked, behind a link or in a submodule; a rule that cannot be rewritten. With the real program: a `/x` rule from each file, `sandbox` paths, and a `.mcp.json` in the repository and one above, of which none starts. security-01 reads it.
2. **rein's own part:** section 5, and the list of what was left out. *Verify:* a marked file in each layer; only the repository's is in the prompt.
3. **Teams:** the record, the saved team, start, add, resume, refresh, the automatic resume, `status`. *Verify:* a team in a throwaway home where nobody answers anything, then resumed.
4. **The repository's servers:** section 4, for a single session and a team. *Verify:* a repository that approves itself; an approved name with a changed definition; a `headersHelper`, a value of `env`, a secret and control characters in the question; a refusal in the user's files over a yes; a definition that names a credential; a store of answers inside the checkout or behind a link; a member's worktree with another definition; no terminal. security-01 reads it.
5. **Menu and docs,** in both languages.
6. **A check with the real program before each release:** the trial of this ADR as a script outside the test suite, which fails when a mark from outside arrives or one of the repository's is missing. *Verify:* it fails with the option off.

**The servers have a step of their own** because all the risk security-01 and reviewer-01 found is there, and leaving every server out is safe meanwhile. Until step 3 a team refuses the option. The option is announced in the menu and the docs only with step 4 in, since the user wants what the repository brings to stay.

## Open questions

The user has seen these questions with the proposed answers and has not answered them one by one. On 2026-12-26 the lead took the proposed answers for the plan, under the user's standing rule that the team applies its recommendations on product choices and reports them, and on 2026-12-27 accepted the decision under the same rule. The user can still change any of it.

- May rein repeat, for these sessions, the warning the user already accepted? It never accepts it for them. Proposed answer: yes; without it no team in the default mode can use the option. (the user)
- Should the user's protective hooks pass? Proposed answer: no. A hook can also add text for the model, and rein cannot tell which do. (the user)
- Should messages from the user's other Claude sessions be shut out? Proposed answer: not now; the team itself talks through the same tool. (the user)
