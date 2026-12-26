import { userPersonaDir } from './personas.js';

/** The `rein context` and `rein project` lines of the help, which the lead's manual shares. */
export function contextHelpText(): string {
  return `  rein context [status [<persona>]]
                              Show this project's context files and their size
  rein context new [<all|persona>...] [--repo|--project|--global] [--mode <mode>|--safe]
                              Have Claude write this project's instructions for a persona: it reads
                              the project and asks. Saved in .rein/personas/en (git ignores it), or in
                              your private folder for this project when rein keeps the files outside
                              the repository; --project and --global choose a private layer. It starts in
                              the default mode (every write asks), and when it ends rein shows
                              what changed and asks whether to keep it
  rein context review         Finish the review a closed terminal left
  rein context edit <all|persona> [--repo|--project|--global]
                              Edit a context file by hand, in the same place (--global: yours for
                              every project)
  rein context promote <all|persona> [--replace]
                              Move your file for this project into the repository
                              (--replace: take the place of the one there, as the user approved it)
  rein context link <key>     Use that project's private context in this one, e.g. after it moved
  rein context decline [--undo]
                              Do not have a team's lead set this project up (--undo: offer it again)
  rein project store [repo|external] [--gitignore|--no-gitignore]
                     [--specs ignored|tracked] [--board run|project]
                              Show where this project's rein files are kept, or move them: outside
                              the repository, or in its .rein/ (--gitignore: git ignores .rein/;
                              --specs tracked: git tracks the specs; --board project: the
                              project's teams share one task board)
  rein project store --worktrees <folder>|repo|default [--all-projects] [--copy-ignored]
                              Choose where the worktrees of new teams go, for this project or all
                              (default: remove the choice, back to the project's .rein/worktrees, or
                              ~/rein/<project>/worktrees when that cannot be used;
                              --copy-ignored: ignored files such as .env go there too, also when
                              the folder cannot protect them)`;
}

/** rein's main help, also embedded in the lead's manual. */
export function helpText(): string {
  return `rein - launch Claude Code with a persona

Usage:
  rein                        Interactive menu: one persona session, project instructions, a new persona or a team
  rein --<persona> [args...]  Start claude with that persona (yolo by default)
  rein --plain [args...]      Start claude with rein's defaults, no persona
  rein persona new [<name>] [--global|--project|--repo] [--mode <mode>|--safe]
                              Have Claude write a new persona: it reads the project and asks. It goes
                              where this project keeps its files (.rein/personas, or your private folder for it),
                              else in your own personas; --global, --project and --repo choose. It starts in
                              the default mode (every write asks)
  rein persona copy <persona>... [--lang <lang>] [--mode <mode>|--safe]
                              Have Claude write a copy of built-in personas in your language to read. rein
                              never sends it to a model; it is a translation and may differ from the English
  rein team [...]             Start or manage a team of personas (rein team --help)
  rein note [<subject>]       Inside a session of a team, or one started with a persona: write a note of the project
                              from standard input (first line: its description). Without <subject>, the session's
                              own; an empty input deletes. For a session without the write_note tool. With a
                              <subject>, lines right after the description say where it comes from and how to
                              check it: source: (needed), type:, paths:, check_file:, check_text:
  rein memory                 Say yes or no to the preferences and facts that wait, in a terminal
  rein memory status          The notes with a subject that are to check, and why
  rein memory review          Review the candidates now; --off and --on the review that runs by itself
  rein memory undo [<review>] Take back a review, the last one when none is named
  rein memory install         Write rein's memory files in this repository, as its first start does;
                              --all-projects: let rein do that by itself again
  rein memory uninstall       Take them out and keep them out; --all-projects: install by itself nowhere
${contextHelpText()}

Options:
  --persona <name>   Same as --<name>
  --lang <tag>       Persona language (default: en, or $REIN_LANG); e.g. pt-BR
  --pt               Shortcut for --lang pt-BR
                     With no persona and no other argument, either one opens the menu in
                     that language (the menu speaks en and pt-BR)
  --safe             Keep Claude's normal permission prompts (same as --mode default)
  --mode <mode>      yolo | default | acceptEdits | auto | plan
  -i, --interactive  Open the menu even with other arguments
  --list             List available personas, with their model and effort in each team cost tier
                     and where a team member with it works
  --last             With a persona: resume this folder's latest saved session of it
                     (starts a new one if there is none)
  --print-cmd        Print the claude command instead of running it
  -h, --help         Show this help; so do rein help and rein help <command>
  --version          Show rein's version; so does rein version

Any other argument is passed to claude unchanged (e.g. -c, --model opus, "a prompt").
A persona can set a default --model and --effort (see --list); passing either replaces it.
New persona sessions are named <folder>-<persona>-<NN> unless you pass --name, -c or --resume.
A session only keeps its number once you send it a message; empty ones are not saved.
Every session compacts at 400K tokens (--autocompact 400000); pass --autocompact to change it.
Interactive sessions start with Remote Control on (--remote-control), so claude.ai and the app can drive them;
in a team, only the lead does.

Personas: built-in, then <lang>/<name>.md files in ${userPersonaDir()} (yours),
then in .rein/personas of the current project (shared through its repository); later ones win.
A persona file declares its file name as "name:" in its frontmatter; without it, rein does not load it.
Environment: REIN_LANG (default persona and menu language), REIN_CLAUDE_BIN (claude binary),
             REIN_AUTOCOMPACT (auto-compact window, default 400000; off = leave it to claude),
             REIN_REMOTE_CONTROL (off = no Remote Control),
             REIN_HUB (off = no rein hub above the prompt of a team lead or a single session),
             REIN_UPDATE_NOTICE (off = never ask npm for a newer rein, nor say there is one)

Advanced:
  rein mcp [--only <folder>]...
                              Serve your teams and personas to another AI program (MCP, over standard
                              input and output): the teams, their status and boards, and the text of a
                              persona. Without --only, the program sees every team
  rein mcp config [--client claude-desktop|claude-code] [--only <folder>]...
                              Print the configuration that has Claude Desktop or Claude Code start it
  rein profile <list|add|edit|key|remove|use|import|test>
                              Keep the gateway profiles of the REIN_* files; the key is asked in a hidden
                              field in a terminal (rein profile --help)
  rein opencode login <provider>
                              Log in to a model provider for the opencode members of this project's
                              teams; run it in the project, in a terminal of your own
  rein opencode logout <provider> [--yes]
                              Delete the key saved for a provider and the members' conversations on it, in this
                              project; --yes where there is no terminal to ask in
  rein opencode allow [<host:port> | --remove <host:port>]
                              Let the opencode members of this project reach an address of this machine or
                              of your network, or list and close them; in a terminal of your own

  --profile <name>   Use a gateway profile from the REIN_* files (.env, .env.local, user profiles.env).
                     rein team takes it too (rein team --help)
  --no-env           Ignore those files in this session`;
}
