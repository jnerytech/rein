/** Help for `rein team`, also embedded in the coordinator's manual. */
export function teamHelpText(): string {
  return `rein team - a coordinator and background members, each a Claude Code session with a persona

Usage:
  rein team                              Menu: pick a saved team or build a new one, then start it
  rein team <name> [options]             Start the saved team <name>
  rein team --members a,b,c [options]    Start an ad hoc team with these member personas
  rein team add <persona> [--name <n>] [--run <run>]
                                         Start one more member in the background
  rein team attach <member> [--run <run>]
                                         Open a member in this terminal (tmux; detach with Ctrl+B then D)
  rein team status [<run>]               Members, session names, state and attach commands
  rein team stop [<run>]                 Stop the background members
  rein team list                         Saved teams and running teams

Options for starting a team:
  --members a,b,c        Member personas (a repeated persona gets -2, -3)
  --coordinator <p>      Coordinator persona (default: coordinator)
  --lang <tag>, --pt     Persona language for every session
  --model <m>            Model for every session (a member in a team file can override it)
  --effort <e>           Effort for every session
  --safe, --mode <m>     Leave yolo mode for every session (default: yolo)
  --save <name>          Save the team definition (outside the repository by default)
  --project              With --save: save it to the project's .rein/teams instead
  --print-cmd            Print the tmux and claude commands instead of starting anything

The current terminal becomes the coordinator; members run in detached tmux sessions named
rein-<run>-<member>. Sessions talk through Claude Code's SendMessage tool using their session
names (<run>-<member>, <run>-coordinator). Without --run, add/attach/status/stop use the team
running in this folder.`;
}
