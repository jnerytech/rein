# rein from another AI program (MCP)

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/mcp.md)

**On this page**

- [What it is](#what-it-is)
- [Claude Desktop, with rein in WSL](#claude-desktop-with-rein-in-wsl)
- [Claude Code](#claude-code)
- [What the other program sees](#what-the-other-program-sees)
- [When to run it again](#when-to-run-it-again)
- [If it does not start](#if-it-does-not-start)

## What it is

`rein mcp` is a server of the Model Context Protocol (MCP). Another AI program, such as Claude Desktop or Claude Code,
starts it and asks it about your [teams](teams.md). You do not run it yourself.

It answers three queries:

| Query | What it returns |
| --- | --- |
| `list_teams` | Each team's name, project folder name, state, number of members and start time |
| `team_status` | The lead and each member: persona, state, model, effort, branch, context use, estimated cost, the quota level, and when the figures were taken |
| `read_board` | The team's task board |

It only reads. It has no actions yet: it cannot send a message to a team, stop it or start it.

## Claude Desktop, with rein in WSL

1. Open a normal WSL terminal, not one inside a Claude Code session, which adds folders of its own to `PATH`. Run:

   ```sh
   rein mcp config
   ```

   It prints a block of JSON. Around it, it says what it left out of `PATH` and which `git`, `claude` and `tmux` will be used.
2. In Claude Desktop, open **Settings**, **Developer**, **Edit Config**. The file is
   `%APPDATA%\Claude\claude_desktop_config.json`.
3. Paste the block. If the file has `mcpServers` already, add only the `rein` entry inside it.
4. Quit Claude Desktop completely, open it again and ask it to list your rein teams.

The block has this shape. Paste the one the command prints, not this one:

```json
{
  "mcpServers": {
    "rein": {
      "command": "wsl.exe",
      "args": ["-d", "Ubuntu", "--exec", "/usr/bin/env", "PATH=...", "/path/to/node", "/path/to/cli.js", "mcp"]
    }
  }
}
```

On macOS and Linux the command is `/usr/bin/env`, without `wsl.exe`. Native Windows is not supported yet.

**What goes into the file.** `wsl.exe` does not read your shell's files, so the block carries a `PATH`. It stays there, and
`git`, `tmux` and `claude` are looked up in it, so rein leaves out every folder that is not a full path, is inside a
`node_modules`, is inside a project (the repository you are in, the projects rein knows, rein's state folder) or can be
changed by other users. The folders of Windows under `/mnt/c` are left out for that last reason. Besides `PATH`, only these
variables go in, when they are set: `XDG_STATE_HOME`, `XDG_CONFIG_HOME`, `CLAUDE_CONFIG_DIR`, `REIN_CLAUDE_BIN`,
`REIN_LANG`, `REIN_AUTOCOMPACT` and `CLAUDE_CODE_AUTO_COMPACT_WINDOW`. No other variable goes in, so no key can end up there.

## Claude Code

```sh
rein mcp config --client claude-code
```

It prints one `claude mcp add` line. Run it: the server is then there in every folder. `claude mcp remove --scope user rein`
takes it away.

## What the other program sees

- **Every team on this machine,** and the teams of new projects too.
- What it reads goes to the company behind the account you use in that program.
- **The board is free text.** rein cannot promise that no agent wrote a key or a path in it.
- `--only` limits it to the projects in a folder. Repeat it for more than one:

  ```sh
  rein mcp config --only ~/shop --only ~/bank
  ```

rein never returns keys or tokens, gateway addresses, profile names, proxies, transcripts, prompts, project context, tmux
or session names, process ids or full paths. The text of a board is the one thing it gives as written.

Limits of what it can see:

- A team whose Claude Code folder (`CLAUDE_CONFIG_DIR`) is not the one of the printed configuration shows as not running.
- `TMUX_TMPDIR` does not go into the configuration. If you set it, the server does not find your tmux sessions, and the
  members of a team show as stopped.
- A board is read from the place rein uses for the project now. A team left with a board in an earlier place, because you
  moved the project's files and not the team, has no board here.

## When to run it again

The printed configuration holds full paths, and rein never edits the other program's file. Run `rein mcp config` again and
paste the result after you update Node, move or reinstall rein, install `git`, `claude` or `tmux` somewhere else, or change
one of the variables above. `rein mcp config` warns you when rein, `node`, `git`, `claude` or `tmux` is, or links to, a
file in a project or one that other users can change: whoever writes it decides what the program runs. With `npm link`
to a clone, that is whoever can change the clone.

## If it does not start

- Run the printed command by hand, the `command` followed by each of its `args`. It waits for input when it works, so an
  error shows at once. Ctrl+D ends it.
- Read the program's log. For Claude Desktop, look for the `mcp` log files in `%APPDATA%\Claude\logs` and in
  `%LOCALAPPDATA%\Claude\logs`: the official pages do not agree on the folder. For Claude Code, `claude mcp get rein`
  shows how it is registered.
- A query that fails answers with a sentence and a code, and the server writes the code to standard error.
