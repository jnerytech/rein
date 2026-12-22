---
id: "0010"
title: "Change the tier and the worktrees of a saved or running team"
status: accepted
implementation: done
date: 2026-12-14
related: ["0001", "0003", "0005", "0008", "0009"]
supersedes: []
superseded-by: null
refs: ["src/team/set.ts", "src/team/menu.ts", "src/team/definition.ts", "src/team/run-factory.ts", "src/team/refresh.ts", "src/team/sweep.ts", "src/shared/run-record.ts"]
---
# ADR 0010: Change the tier and the worktrees of a saved or running team

## Context

The user wants to change two choices of a team that already exists: the cost **tier** (`low`,
`medium`, `high`: the model and effort of each persona) and the **git worktrees** (ADR 0005). Today
both are chosen only when a team is built.

**Saved team.**

- The file holds `tier?` and `worktrees?` (`src/team/definition.ts:48-54`).
- The menu offers a saved team only "Start", "Change language" or "Cancel" (`src/team/menu.ts:228-251`).
  The tier step (`menu.ts:631`) and the worktrees toggle (`menu.ts:670-692`) exist only in
  `buildTeam`, for a new team.
- By command, `rein team <name> --tier high --save <name>` rewrites the file, but it also starts the
  team (`src/team/index.ts:69-75`). There is no way to change the file without starting it.

**Running team.**

- `options.tier` and `options.worktrees { base }` are written once, by `createRun`
  (`src/team/run-factory.ts:117-118`). Nothing changes `options` later.
- Each session's model and effort are resolved at creation and written into the record
  (`run-factory.ts:81-82, 103, 110`; recruits in `newMember`, `run-factory.ts:182-186`). Start,
  resume, refresh and add launch with what is written (`src/team/member.ts:248-249`).
- The record keeps only the result. A member's own `model`/`effort` from the team file is lost, so
  rein cannot tell a value the user chose from a value the tier gave.
- Six places ask `run.options.worktrees` to mean "this run uses worktrees":
  - `src/team/sweep.ts:265`: the sweep does nothing without it;
  - `src/team/resume.ts:196`: resume sweeps only with it;
  - `src/team/workspace.ts:173`: missing worktrees are made only with it;
  - `src/team/session-args.ts:138`: the lead may read the worktrees folder only with it;
  - `src/team/member.ts:148`: the team description says "own worktree" or "shared folder";
  - `src/team/commands.ts:134`: status shows worktrees.

  If `set` only deleted `options.worktrees`, members that still have a worktree would never be swept,
  even at `stop`. Their unmerged work would stay behind with no report. `worktreeSpec` also takes the
  base from it (`src/team/workspace.ts:93-97`), so without it no member's worktree could be made again.
- A removed member whose worktree the sweep took away keeps the folder it worked in, `workedIn`
  (`src/team/sweep.ts:174-178`). `rein team add` gives it a worktree again, at the same path, only
  while `options.worktrees` is set (`src/team/add.ts:111-115`).
- A Claude Code conversation is saved under the folder it ran in
  (`src/team/session-args.ts:66-69`). A member moved from its worktree to `run.cwd` cannot resume its
  conversation. It would start over.

No users yet: a breaking change is fine, with no migration.

## Requirements and quality attributes

- **Saved team:** change tier and worktrees in the menu and by command, without starting the team.
- **Running team:** change tier and worktrees by command. The change applies to restarts and
  recruits.
- **Nothing is lost** (ADR 0005): no uncommitted or unmerged work, and no member conversation.
- **The user's explicit choices win:** a model or effort the user set stays when the tier changes.
- **Simple:** reuse refresh, the sweep and the menu steps. Two optional record fields, no new
  concept.

## Decision

### 1. Two commands, one per kind of team

| Command | Acts on | Writes |
|---|---|---|
| `rein team edit <team> [--tier <t>] [--worktrees \| --no-worktrees] [--project]` | a saved team file | the file |
| `rein team set [--run <run>] [--tier <t>] [--worktrees \| --no-worktrees]` | a running team | the run record |

- Two verbs, because the two objects differ. `edit` changes a file and nothing runs. `set` changes a
  live team and restarts members.
- `edit` finds the team as `rein team <team>` does (project first, then user). `--project` picks the
  project file when both exist. It writes the same file back with `saveTeam`.
- `set` finds the run as `refresh` and `add` do: `--run`, else the session's run (`REIN_TEAM_RUN`), else
  the one in this folder (`pickRun`, `src/team/index.ts:98`).
- Each needs at least one flag. Without one it fails with exit 2 and its usage line.
- `edit` and `set` join `RESERVED_TEAM_NAMES` (`definition.ts:82`).
- Only these two settings for now. The flags are the ones a new team takes, so more can be added
  later the same way.

### 2. Tier on a running team: re-resolve, keep explicit values

1. **New record field, written for every session:** `pinned?: { model?: string; effort?: string }`
   on `RunMember` and on `lead`. It holds the explicit value that won at creation, before the tier:
   the session's own (team file), else the recruits' (`options.dynamic`), else the team's
   (`options.model`/`effort`). It keeps the raw value, `default` included: `default` means "Claude
   Code's default" and must keep blocking the tier. `{}` means "everything from the tier".
2. **`set --tier T`**, under the run's lock:
   - writes `options.tier = T` (removes it for `medium`, as `createRun` does). Recruits get the new
     tier through `newMember`, with no other change;
   - for the lead and **every** member, removed ones included (they can be brought back), it computes
     `pickTuning(pinned, personaTuning(persona, lang, T))` and writes `model` and `effort`;
   - a session whose persona is no longer in the catalog keeps its values and is listed;
   - it notes which sessions changed.
3. **Then it restarts what changed, as refresh does** (`refreshMembers`, without `--force`). The
   lock is released first.
   - An **idle** or exited member restarts at once. Its conversation resumes with the new model.
   - A **busy** member is not stopped. It is listed, and it takes the new values at its next restart
     (`rein team refresh <m>` or `rein team resume`).
   - The **lead** is never restarted (refresh refuses it too). It takes the new values at the next
     `rein team resume`.
   - A member that is not running takes them when it starts.
   - So `model` and `effort` in the record mean "what the next launch uses". Until a busy member or
     the lead restarts, `rein team status` and the hub show the new values while the session still
     runs on the old ones. This is accepted: the `set` output lists exactly those sessions, and a
     `pending` field would add state for a gap of minutes.
4. A run without `pinned` (created before this change) is read as `{}`: every session follows the
   new tier. That is acceptable with no users. This team's members have no per-member values.
5. **No schema version change.** `pinned` is an optional field. An older reader ignores it and
   still launches with `model`/`effort`, which stay the resolved values (ADR 0001 rule). An older
   rein that rewrites the record drops `pinned`, and a later `set` then treats every value as the
   tier's. Accepted while there are no users.

### 3. Worktrees on a running team: new members only

Each member keeps the folder it started in, for as long as it is in the team. Only members that are
new to the team follow the change. This keeps every conversation, which is saved under the folder.

1. **`options.worktrees` stays once a run has had worktrees.** It keeps the base, which
   `worktreeSpec` needs to make a member's worktree again. A new optional field says what new members
   get: `options.worktrees: { base: string; newMembers?: false }`. Absent `newMembers` means "new
   members get a worktree", as today. So the six places above keep asking `options.worktrees` and
   still sweep, remake and allow the worktrees that are left. No helper is needed.
2. **New members** (`newMember`, a recruit or a new name) get a worktree only when
   `options.worktrees` is set and `newMembers` is not `false`, and their persona works in a worktree.
3. **Members brought back** (`rein team add <member>`, `add.ts:111-115`) go back to where they
   worked, whatever the switch says now:
   - a member with `worktree`, or with `workedIn` (the sweep took its worktree away), gets its
     worktree again at the same path, from its branch or from the base. Its conversation resumes;
   - a member with neither works in `run.cwd`, even after `set --worktrees`. Its conversation
     resumes there.
4. **`set --no-worktrees`** writes `newMembers: false`. Members with a worktree keep it. It leaves
   as today: when the member is removed, or at `stop` and `prune`, through the sweep, which keeps
   unmerged work and reports it.
5. **`set --worktrees`**:
   - on a run with `options.worktrees`, it removes `newMembers`;
   - on a run without it, it computes the base with `worktreeBase(run.cwd, true, git)`
     (`workspace.ts:50`) and writes `options.worktrees { base }`. If the folder is not a git checkout
     on a branch, it refuses with the same reasons as a start (`not-git`, `detached`, `unborn`,
     `bare`, `linked`). Current members stay in `run.cwd`.
6. **Texts that change:**
   - the team description (`member.ts:148`) is picked per member: its own worktree, or the shared
     folder. The lead's version says which members have a worktree and what new members get;
   - status (`commands.ts:134`) adds "new members share the folder" when `newMembers` is `false`.
7. `set` changes no worktree on disk and restarts no member for a worktrees change.
8. **The lead is not told by rein.** Its prompt and its `--settings` (`session-args.ts:138`, the
   deny rule on the worktrees folder) are built when it starts. The hook still blocks its edits, so
   this is not a hole, but after `--worktrees` the lead would coordinate new members with the old
   text. So the `set` output ends with one line: resume the team, or tell the lead (section 5). When
   `set` runs inside the lead's own session, the lead reads that line itself.

### 4. Saved team in the menu

The saved-team screen (`menu.ts:228-251`) gets two more choices, between "Change language" and
"Cancel". They reuse the existing steps:

- **"Change cost tier"** (`changeTier`): the tier table and choice, `tierStep`.
- **"Git worktrees"** (`worktrees`), with the hint "off" when off: the yes/no of `worktreesFor`.

When the user picks "Start" or "Cancel" after a change, the menu asks once where it goes:

| en | pt-BR |
|---|---|
| Save these changes to {FILE}? | Salvar estas mudanças em {FILE}? |
| Save and start | Salvar e iniciar |
| Start without saving | Iniciar sem salvar |
| Save only, do not start | Só salvar, sem iniciar |
| Discard the changes | Descartar as mudanças |

- After "Start", the first three appear. After "Cancel", only "Save only, do not start" and
  "Discard the changes" appear.
- "Save" writes the file's own fields plus every change made on this screen, the language
  included. A language the menu only filled in, because the file has none, is not written.

### 5. Command output (the CLI words it, ADR 0009)

| Case | en | pt-BR |
|---|---|---|
| `edit` | Saved team {TEAM} to {FILE}: tier {TIER}, worktrees {ON_OFF}. | Time {TEAM} salvo em {FILE}: tier {TIER}, worktrees {ON_OFF}. |
| `set --tier` | Team {RUN}: tier {TIER} (was {OLD}). | Equipe {RUN}: tier {TIER} (era {OLD}). |
| restarted | Restarted with the new tier: {MEMBERS}. | Reiniciados com o tier novo: {MEMBERS}. |
| busy | Busy, they take it at their next restart (rein team refresh {MEMBER}): {MEMBERS}. | Ocupados, pegam o tier novo no próximo reinício (rein team refresh {MEMBER}): {MEMBERS}. |
| lead | The lead takes it at the next rein team resume. | A líder pega o tier novo no próximo rein team resume. |
| unchanged | No session changes model or effort: their values are set by hand. | Nenhuma sessão muda de modelo ou effort: os valores delas foram definidos à mão. |
| `--no-worktrees` | Team {RUN}: new members share {CWD}. {MEMBERS} keep their worktrees until they leave the team. | Equipe {RUN}: os membros novos dividem {CWD}. {MEMBERS} mantêm as worktrees até sair da equipe. |
| `--worktrees` | Team {RUN}: new members get a worktree from {BASE}. Current members stay where they are. | Equipe {RUN}: os membros novos ganham uma worktree a partir de {BASE}. Os atuais continuam onde estão. |
| missing persona | {MEMBERS}: persona not found, values kept. | {MEMBERS}: persona não encontrada, valores mantidos. |
| lead, after any `set` | The lead keeps its current instructions until rein team resume: resume the team, or tell the lead. | A líder mantém as instruções atuais até o rein team resume: retome a equipe ou avise a líder. |
| no flag | Nothing to change. Usage: … | Nada para mudar. Uso: … |

`ON_OFF` is "on"/"off" in English and "ligadas"/"desligadas" in pt-BR.

## Alternatives considered

- **Tier: overwrite every session's model and effort.** Simplest. It drops what the user set by hand
  for one member, so a pinned `opus` reviewer would become the tier's model. Rejected: an explicit
  choice must win.
- **Tier: resolve at every launch instead of at creation.** The record would keep only explicit
  values, and every start would read the persona's tier values again. One source of truth, but
  start, resume, add, refresh, status and the hub would all need the catalog to know a model. A
  persona file edit would also change a running member's model silently. Rejected: more change and
  less predictable than one field.
- **Tier: change only `options.tier`, for recruits.** No restart logic. It does not do what the user
  asked: current members keep the old tier.
- **Worktrees off: move every member to `run.cwd` now** (sweep merged and clean worktrees, refuse
  otherwise). Matches "off" literally. Each moved member loses its conversation, and a member with
  unmerged work blocks the change. Rejected.
- **One verb `set` for both kinds of team** (`rein team set <team>` for a file, `--run` for a run).
  One word less to learn, but the same command would sometimes restart sessions and sometimes only
  write a file. Two verbs keep the effect clear.

## Consequences

- **Easier:** the user can tune cost mid-run without stopping the team. A saved team can be fixed
  without starting it.
- **Harder:** a running team can be mixed, with some members in worktrees and others in `run.cwd`.
  The per-member text covers it. Devops merges branches for the first group and
  sees direct commits in `run.cwd` from the second, as in a team started with `--no-worktrees`.
- **The record gains `pinned` and `options.worktrees.newMembers`.** Both are optional, so this is a
  two-way door. ADR 0008's version 4 schema lists them when 0008 is implemented, and it must keep
  `workedIn`, which section 3 now relies on to bring a member back to its worktree.
- **One-way doors:** none. The command names are public, but with no users they can still change.

## Implementation plan

Each step ships alone. Gate for each: `npm run typecheck`, `npm test`, `npm run build`.

1. **Bring members back to where they worked.** In `add.ts`, a member with `workedIn` gets its
   worktree again when `options.worktrees` is set; a member with neither field stays in `run.cwd`.
   Per-member team text in `member.ts`. Test: a removed and swept member is brought back at the same
   worktree path, and a shared member brought back after a base is set stays in `run.cwd`.
2. **`pinned` in the record.** `createRun` and `newMember` write it for every session. Test: a team
   file with a per-member `model: opus` and a team-level `effort` gives the right `pinned`, `default`
   included.
3. **`rein team set --tier`.** Parsing in `args.ts`, a `setTier(run, tier, catalog, ports)` in a new
   `src/team/set.ts` that writes under the lock and returns the changed sessions, then
   `refreshMembers` for them. Texts in both languages. Tests: re-resolve keeps `pinned`; an idle
   member restarts; a busy one is listed; the lead is not restarted; removed members are
   re-resolved; `medium` removes `options.tier`.
4. **`rein team set --worktrees / --no-worktrees`.** Tests: off writes `newMembers: false`, keeps
   current worktrees, gives the next recruit none, and `stop` still sweeps the worktrees left; on
   refuses outside git and gives the next recruit a worktree.
5. **`rein team edit`.** Parsing, `findTeam` + `saveTeam` back to the same path. Tests: the file
   keeps its other fields; `--project` picks the project file; a reserved name is refused.
6. **Menu.** The two choices and the save question for a saved team, texts in `src/menu-texts.ts`
   (en and pt-BR). Test the saved-team flow with the existing menu test helpers.
7. **Docs, in the same commits as the behavior.** README "Teams": `edit` and `set`, and the
   worktrees rule ("new members only"). `rein team help` (`src/team/help.ts`).

## Decided after review

- **D1. A tier change re-resolves every session and keeps explicit values** (user, 2026-12-14).
  The record keeps `pinned` per session, and idle members restart at once (section 2).
- **D2. Turning worktrees off or on in a running team applies to new members only** (user,
  2026-12-14). A member brought back returns to where it worked (section 3).
- **D3. Two commands: `rein team edit` for a saved team, `rein team set` for a running one** (user,
  2026-12-14). The saved-team menu gets the tier and worktrees choices and the save question
  (sections 1 and 4).
- **D4. The lead runs `set` only when the user asks** (user, 2026-12-14). No guard in code: the team
  block says so.
- **D5. `set` does not message the lead** (user, 2026-12-14). Its output tells the user to resume
  the team or tell the lead (section 3.8).
- **D6. `set` has no `--force`** (user, 2026-12-14). `rein team refresh --all --force` restarts busy
  members, and `set` names it in its output.
- **D7. The running-team menu does not offer `set`** (user, 2026-12-14). The command covers it.

## Notes from implementation (2026-12-14)

Where the code differs from the text above, or adds to it:

- **A mixed team.** With members in worktrees and others writing code in the folder, one handoff id
  does not fit. The workflow block then gives both (`team-handoff-mixed`), the lead's description
  says who is where (`team-description-worktrees-mixed`), and a member in the folder whose persona
  writes code also gets the shared-folder rule.
- **The refresh notice** named `rein team refresh` and a change of the project context. `set` restarts
  members too, so it now says the session was restarted with the current settings and context.
- **Down members.** The output also lists the changed members that are not running or were removed,
  which section 5 had no line for.
- **The busy line** also names `rein team refresh --all --force` (D6).
- **The unchanged line** says "their values are set by hand" only when every session has both values
  pinned; otherwise it says "No session changes model or effort."
- **`edit --project`.** A project team already comes before the user's, so the flag requires the
  project's file instead of choosing between the two.
- **Worktree refusals.** Starting a team prints no reason for having no worktrees, so `set` has its
  own refusal line for each one.

## Member limit of a dynamic team (2026-12-22)

The user asked to change `--max` while a dynamic team runs: a full team could only remove someone or
start over.

- `rein team set --max <n>` writes `options.dynamic.max` of the run, under the same lock and in the same
  write as `--tier` and `--worktrees`. `rein team edit <team> --max <n>` writes `dynamic.max` of the file.
  A team that is not dynamic is refused. `rein team resume` takes no `--max`.
- It restarts nobody: `rein team add` reads the record each time. The lead's instructions keep the old
  number until `rein team resume`, as with section 3.8.
- A number under the active members is accepted: nobody is removed, and `add` refuses until there is
  room. A saved team still needs room for its starting members.
- **The limit is the user's control over the lead.** Raising it follows the quota limit's rule (ADR
  0013): refused inside a Claude Code session and with no terminal to answer in, with the command for
  the user to run. Keeping or lowering it works anywhere. A recorded number that is not a whole number
  is not changed from a session either. As the other limits of a dynamic team, this controls cost and is
  not a security boundary: a lead in yolo mode can still write the record.
- A session can still rewrite a saved team's limit through `--save` (starting a team sets its first
  values, ADR 0013): the guard on `edit` controls cost and is not a security boundary.
- The running-team menu offers no `set` (D7), and offers no limit.

