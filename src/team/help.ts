/** The end of the help, which a user of a team does not need (ADR 0025, section 5). */
const ADVANCED = `Advanced:
  rein team add <persona> --program opencode --model <provider/model> [--effort <variant>]
                                         Add a new member that runs on opencode, on that model. The first time for a
                                         provider you are asked, in a terminal of your own (rein opencode login first)
  rein team tell <member|lead> < <file>  Inside a session of a team: send the text of the file to a member that runs on
                                         another program, or from it. Prints delivered, queued, not delivered or unknown.
                                         Between Claude sessions, SendMessage is used

  --profile <name>       Gateway profile for the lead and for every member that names none (see rein profile list);
                         with add: of a new member, else the team's. A brought-back member keeps its own,
                         and --profile with it is refused
  --profiles a=p,b=q     A profile for a persona (a=p) or for one member (b=q); a member's wins over its persona's
  --no-env               Ignore the REIN_* profile files: every session uses your own account

  REIN_LEAD_TMUX=off     Environment variable: the lead runs in the terminal itself, not in tmux`;

/** Help for `rein team`, also embedded in the lead's manual, which only says where to read the advanced part. */
export function teamHelpText(advanced = true): string {
  const text = `rein team - a lead and background members, each a Claude Code session with a persona

Usage:
  (wherever a <run> is taken, the team's name works too when it points at one run of this folder)
  rein team                              Menu (also: rein → Team): pick a saved team or build one, then start it
  rein team <name> [options]             Start the saved team <name>
  rein team --members a,b,c [options]    Start an ad hoc team with these member personas
  rein team --dynamic [options]          Start a team whose lead recruits and removes members
  rein team add <persona|member> [--new] [--name <n>] [--autocompact <w>] [--run <run>] [--print-cmd]
                                         Start one more member, or bring back a removed one
                                         (--autocompact: that member's own window)
  rein team attach <member>|lead [--run <run>]
                                         Open a member, or a lead that runs in tmux, in this terminal (detach with
                                         Ctrl+B then D)
  rein team status [<run>]               Members, session names, state and attach commands
  rein team status [<run>] --json        The same team as data, for scripts: no path, session name or account
  rein team remove <member> [--discard] [--run <run>]
                                         Stop one member and drop it from the team; its worktree and
                                         branch go too when merged, else they are kept (--discard: dropped)
  rein team copy [--run <run>]           Keep what is in no commit of the folder it runs in, at refs/rein/paused/<run>/, without
                                         touching the files, the branch or what is staged; a secret-looking name is left out
  rein team copy --delete [<date-time> | --all] [--run <run>]
                                         Delete the run's copy; with more than one, name its date and time, or --all
  rein team sweep [<member>...] [--run <run>]
                                         After a merge: reset an idle member's branch to the base, remove
                                         the worktree of a member that left, and list the work it kept
  rein team refresh <member>... | --all [--force] [--run <run>]
                                         Restart idle members so they take the current project context
  rein team edit <team> [--tier <t>] [--worktrees | --no-worktrees] [--max <n>] [--project]
                                         Change a saved team's cost tier, worktrees or member limit;
                                         nothing starts (--project: only the project's file)
  rein team set [--run <run>] [--tier <t>] [--worktrees | --no-worktrees] [--max <n>]
                                         Change a running team's cost tier, worktrees or member limit;
                                         a session cannot raise the limit
  rein team quota [<run>] [--limit <5h=70,7d=50>] [--margins <10,5,2>]... [--resume auto|manual]
                  [--max-resumes <n>] [--max-wait-hours <n>] [--off] [--continue]
                                         Show the quota limit of a running team, or change it; a session
                                         cannot loosen it (a higher limit, --off, smaller margins, --continue)
  rein team calls [<run>] [--max-model-calls <warn=100,stop=200|off>]
                                         Show the model-call limit of a turn, or change it; a session
                                         cannot loosen it (a higher number, off)
  rein team stop [<run>]                 Stop the background members, then a lead in tmux (not from inside the
                                         team), and remove the merged worktrees
  rein team resume [<run>] [--run <run>] [--print-cmd] [--context] [--tier <t>] [--worktrees | --no-worktrees]
                                         Bring back a team: restart missing members, reopen the lead here
                                         (--tier, --worktrees: change them first, as rein team set does;
                                         --context: a guided session updates the project's context first)
  rein team list                         Saved, running and resumable teams, each run with its team's name
  rein team prune [<run>... | --all] [--yes] [--dry-run] [--discard]
                                         Delete old runs: pick this folder's (--all: every folder's), or
                                         name them; rein's records only, Claude Code's conversations stay;
                                         also closes the run's tmux sessions whose program has exited.
                                         A run whose worktrees hold unmerged work is kept (--discard: dropped);
                                         task boards are archived (--discard: not)

Options for starting a team:
  --members a,b,c        Member personas; members are numbered per persona (architect-01, architect-02)
  --name <team>          Team name used in session names (default: the saved team's name, else a random one)
  --lang <tag>, --pt     Persona language for every session; alone, the menu in that language
  --tier <t>             Cost tier: low, medium (default) or high; picks each persona's model and effort
                         (see rein --list; a team file can set "tier")
  --model <m>            Model for every session (default: each persona's in the tier; a team file can set one per member)
  --effort <e>           Effort for every session (default: each persona's in the tier)
  --autocompact <w>      Auto-compact window for every session: tokens from 100k, auto or off
                         (default: $REIN_AUTOCOMPACT, else 400000; a team file can set one per session)
  --safe, --mode <m>     Leave yolo mode for every session (default: yolo)
  --save <name>          Save the team definition: in the project's .rein/teams in a git project, else in your
                         config folder (~/.config/rein/teams)
  --project              With --save: save it in the project's .rein/teams, wherever the project is
  --user                 With --save: save it in your config folder, for every project
  --print-cmd            Print the commands it would run instead of starting anything (also: add, resume)
  --quota <5h=80,7d=60>  Limit the team's use of the account's quota, in percent of each window (80 sets both);
                         the team is warned, then saves its work, then is stopped. Subscription accounts only
  --quota-margins <10,5,2>  Warning, checkpoint and stop sit this far under the limit (7d=15,8,3 for one window)
  --quota-resume auto|manual  What comes after a stop (default: auto)
  --max-model-calls <warn=100,stop=200|off>  Model calls one session may make in one turn before it is warned, and stopped
                         (default 100 and 200): a member writes the lead, the lead tells you
  --no-worktrees         In a git repository, members share the folder instead of each having a git worktree
                         (a team file can set "worktrees": false)

Options for a dynamic team (only with --dynamic):
  --members a,b,c        Starting members (optional; they count toward --max)
  --max <n>              Most active members at once (default: 8); rein team add refuses more
  --allow a,b,c          Personas the lead may recruit (default: any)
  --recruit-model <m>    Model for recruits (default: the team's, else the persona's)
  --recruit-effort <e>   Effort for recruits (default: the team's, else the persona's)
  --recruit-autocompact <w>
                         Auto-compact window for recruits (default: the team's --autocompact)

Members run in detached tmux sessions named rein-<run>-<member>. The lead runs in the session rein-<run>-lead-01,
shown in this terminal: Ctrl+B then D, or closing the terminal, leaves it running, and rein team attach lead comes back
to it. This terminal itself is the lead when rein is started inside tmux, on Windows, with a cloud provider's account or
with REIN_LEAD_TMUX=off.
A run is <folder>-<team>-NN and a member <persona>-NN, so sessions are named
like imgx-review-01-architect-01 and imgx-review-01-lead-01; they talk through Claude
Code's SendMessage tool using these names.
Without --run, add/attach/remove/status/stop act on the team of the session they run in
($REIN_TEAM_RUN), else on the team running in this folder; with several, status shows them all and
the others ask which one. attach and remove also take a persona when only one member has it
(rein team attach architect).
remove stops one member and keeps it in the record as removed: resume skips it, and its name is
never given to a new member. add brings a removed member back with its conversation: by persona
when only one of that persona was removed (add tester), or by name (add tester-01); --new starts a new
member instead (tester-02). A brought-back member counts toward a dynamic team's limit again.
refresh restarts members with their own conversation so their system prompt is composed again, after a
project context file changed (see rein context). Only idle or exited members restart: a busy one is
refused unless --force, which interrupts its work. --all takes every active member. The lead is not
restarted: its new context applies at its next rein team resume.
set --tier gives every session the model and effort of the new tier, keeping the ones set by hand,
and restarts the idle members whose values changed. A busy member takes them at its next restart
(rein team refresh, or refresh --all --force to restart them now), the lead at the next rein team
resume, and recruits from then on. set --no-worktrees and --worktrees change where members new to the
team work: the current ones stay where they are, and a removed one comes back to where it worked.
set --max changes a dynamic team's limit from the next rein team add, restarting nobody; a number
under the active members removes nobody, and add refuses until there is room. Raising it (set or
edit) takes your own terminal: a session, or a command with no terminal, can only lower it. The
lead keeps its instructions until rein team resume.
A dynamic team can start with the lead alone; it recruits with rein team add within the limits
above, after you approve the first team, and announces each change.
resume brings a team back after its terminal closed or the machine restarted: members that are
down start again in tmux resuming their own conversation (or as new sessions if they never saved
one), members still up are left alone, and the lead reopens here with its conversation, the
team prompt and REIN_TEAM_RUN, or, one that still runs in tmux, as it is (outside a terminal it only revives members and says how to open the
lead). Without <run> it acts on the session's own team ($REIN_TEAM_RUN), else this folder's
team that has something down; a stopped team is resumed only when named with <run> or --run.
A team that starts in a project with no context asks once, in a terminal, to set the context up first.
Model, effort, tier, window, mode and language come from the run.
Every session gets --autocompact 400000, and only the lead starts with Remote Control; REIN_LANG,
REIN_CLAUDE_BIN, REIN_AUTOCOMPACT and CLAUDE_CODE_AUTO_COMPACT_WINDOW are passed to the members.
A session's auto-compact window is the
first of: its own (team file, the menu's advanced options, or rein team add --autocompact), for a
recruit the recruits' (--recruit-autocompact, the menu or the file), the team's (--autocompact, the
menu or the file), REIN_AUTOCOMPACT, 400000. It is recorded in the run and kept by resume and
refresh. The lead also loads the rein hub (a single session does too; /hub shows its details),
a table above its prompt with each member's state, context, model, cost and activity (/team swaps
it for one line; REIN_HUB=off leaves it out).`;
  return advanced ? `${text}\n\n${ADVANCED}` : text;
}
