# Accounts and gateways

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/accounts.md)

**On this page**

- [A team's account](#a-teams-account)
- [A team's prompt cache](#a-teams-prompt-cache)
- [A solo session](#a-solo-session)
- [Proxies and certificates](#proxies-and-certificates)

Every session rein opens goes where **you** chose, whatever the project's own files say. You do not need to set
anything up: with no gateway and no key, a session uses your claude.ai account. Read this page when you use a gateway or
an API key, or when rein stops and names a variable or a file. For a company gateway kept in `REIN_*` files, use
[Gateway profiles](profiles.md).

## A team's account

A team takes its address and its credential **only** from the `settings.json` and the sign-in of one Claude Code
folder: the folder of the terminal that starts it (`$CLAUDE_CONFIG_DIR`, `~/.claude` by default). The run records
the folder, and every later command and every member uses it, so the lead and the members are always in the same
account, whatever the tmux server or your terminal hold. rein fixes the folder's address and its `apiKeyHelper` in the
`--settings` of the lead and of every member, so the files of the project cannot change them, and takes every
`ANTHROPIC_*`, `CLAUDE_CODE_OAUTH_*` and `CLAUDE_CODE_USE_*` variable out of what the lead, the members and the name
suggestions start with (`CLAUDE_CODE_USE_POWERSHELL_TOOL` stays: it turns a tool on and chooses no
provider). A `--settings` you pass is not used by a team.

The folder has to hold the whole account, or rein stops before it starts anything and says what is missing:

- for another address set in that `env`, see [Profiles in a team](profiles.md#profiles-in-a-team);
- for Anthropic's own address, it needs an `apiKeyHelper`, a `CLAUDE_CODE_OAUTH_TOKEN` in the `env` of that file, or a
  claude.ai login (open `claude` with that folder and use `/login`);
- with no other address set there, a cloud provider switched on in that `env` (`CLAUDE_CODE_USE_BEDROCK`, `_VERTEX`, `_FOUNDRY`, `_ANTHROPIC_AWS`,
  `_ANTHROPIC_GOOGLE_CLOUD` or `_MANTLE`, set to `1`, `true`, `yes` or `on`) is used as it is, and
  rein does not check it;
- any other `CLAUDE_CODE_USE_*` switched on in that `env` (`CLAUDE_CODE_USE_GATEWAY`, for one) stops rein, and the
  message names it: rein does not know what it changes in the account. Take it out, or set it to `0`. The few that do
  not change the account (`_CCR_V2`, `_COWORK_PLUGINS`, `_NATIVE_FILE_SEARCH`, `_POWERSHELL_TOOL`) are fine.

**A key in the `env` of that file stops rein.** A project can replace or empty a variable while a session is open,
and an open session then sends the new key to the old address. Give the key through an `apiKeyHelper` that reads a
file only you can read. The message prints the lines for your folder; they are these:

```sh
(umask 077; read -rs KEY; printf %s "$KEY" > ~/.claude/rein-api-key)
# in ~/.claude/settings.json: "apiKeyHelper": "cat ~/.claude/rein-api-key"
```

The `apiKeyHelper` rein starts reads the file again at each call, and gives no key when the address in it is no longer
the one the session started with: open the session again. Changing only the key does not stop a session.

**A team does not change its account.** At its start the run keeps the kind of account of the folder (a gateway, a
cloud provider, an API key or claude.ai) and, of its address, the scheme, host and port: never a key. When that
`settings.json` later says something else, `resume`, `add`, `refresh`, `set --tier` and each member's start stop and
say what changed: put the file back, or start a new team. A new key, model or option changes nothing. A gateway at
another address is the exception: `rein team resume`, in a terminal outside a session, asks once if the team goes on
there, with **no** as the default; the sessions still open keep the old address, and rein says which to restart. A
team started by a rein that did not keep this is asked about once at its next `resume`; where nobody can answer, it
goes on, says so and keeps what it finds.

**An account your terminal exports.** If your terminal exports an address or a credential that the folder's
`settings.json` does not set (`ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_USE_BEDROCK`…), the team does
not use it. rein asks once, with **no** as the default, naming the folder, its account (the host it sends to, or
claude.ai) and the variables it ignores, never their values. A yes is kept in the project's private `project.json`,
for that folder, host and source of the credential, and holds also when a variable has another value or when there
is one variable less. rein asks again when a new variable appears, or the folder, the host or the source changes.
After a yes, every `rein team` start and `resume` says in one line which account the team uses and which variables it
ignores. A no starts nothing and records nothing, and shows three ways out:

1. put the team's key in the folder: an `apiKeyHelper` in its `settings.json`, and the address in its `env`;
2. if the variable is for something else, answer yes, or set it to `""` in that `env`;
3. only this time, run the command with the variable removed: `env -u ANTHROPIC_API_KEY rein team ...`.

Where nobody can answer (no terminal), rein stops with the same text, unless a yes already holds. A new team started
inside a Claude Code session stops for any of these variables, also with a kept yes, because the value may be the
project's; `resume` inside a session ignores them and asks nothing, and `add`, `refresh` and `set` always ignore them.
The model variables (`ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_*_MODEL`…) are only removed, with a note.
`--print-cmd` asks nothing and prints a comment line where rein would ask or stop.

A command run in a terminal with another folder than the team's stops and shows both.

**Proxies and certificates of a team.** A team takes them from the `env` of the folder's `settings.json`, then from its
record (`options.network`): the proxies and certificates of the terminal that started the team, or resumed it in a
terminal, that the folder does not set. rein records them also when there are none, and writes them after every question.
The lead, the members, `add`, `refresh`, `set` and `resume` inside a session read only the folder and the record, never
their own environment or the tmux server's, and rein takes these variables out of what every `claude` of the team starts
with. A proxy with a user or a password that only your terminal has stops a new team and `resume`: put it in the `env`
of the folder's `settings.json`, since rein never writes it to the record. `resume` in a terminal says in one line when
the proxy or the certificates changed (for example "Proxy of the team: before proxy.example:3128, now none"), without a
user, a password or a certificate value, and asks nothing. A new team started inside a Claude Code session stops for a proxy or a certificate that the folder does not
set. A tmux server that rein opens from inside a session holds none of these variables.

**What a team loses.** A team does not use the `--settings` you pass, a key or address of your terminal, a different
account for one member, or an address of the project's. To have another account for a team, start it from a terminal whose
`CLAUDE_CONFIG_DIR` points to a folder with that account.

**Your own instructions stay in `~/.claude`.** A session in another Claude Code folder does not read
`~/.claude/CLAUDE.md` or `~/.claude/rules/`. This goes for a team and for a solo session. We saw it with Claude Code
2.1.358; 2.1.330 still read the file in a project inside your home folder. To have your instructions in both, put this
line in the `CLAUDE.md` of the other folder:

```
@~/.claude/CLAUDE.md
```

For the rules, make `rules` in the other folder a link to `~/.claude/rules`. We tried both.

**Before you change the account of a folder** (its address, its key or a `/login`), close the sessions that use it,
those of teams too. If the key changes before the address, an open session sends the new key to the old address, and a
`/login` to another account changes the open sessions too.

**What this does not cover** is the same as for a solo session, and the risks are those of [a solo session](#a-solo-session), and another claude.ai
account signed in to the same folder, which rein does not ask about again.

## A team's prompt cache

Claude Code keeps the start of a conversation in a cache at the model. The cache lasts one hour inside a subscription's
plan, and five minutes where each token is paid (an API key, usage past your plan). A team's sessions often wait longer
than five minutes for each other, so rein asks for one hour for them when their requests go to Anthropic itself. Inside
a plan this changes nothing. A single session is as Claude Code has it.

Behind a gateway or a cloud provider, rein asks nothing. To ask there, set `"promptCacheTtl": "1h"` in the
`settings.json` of your Claude Code folder. A gateway has to pass the `anthropic-beta` header on, and one that does not
take the one-hour lifetime answers `API Error: 400` to every request: take the line out again. A value you wrote, `"5m"`
too, is always kept, and so is `CLAUDE_CODE_PROMPT_CACHE_TTL`.

## A solo session

A solo session is one you open yourself, such as `rein --architect`. It and a team choose in different places: a team
only from its [Claude Code folder](#a-teams-account).

**A solo session** works out the address and the credential from, in this order: the `--settings` you pass, the
`settings.json` of your Claude Code folder (`$CLAUDE_CONFIG_DIR`, `~/.claude` by default), then the
variables of your terminal. It passes them to Claude Code in one `--settings`, which wins over the files of the
repository. A project can no longer send your key to its own gateway, or move your work to another account
without you knowing. With none of them set, the session uses your claude.ai account. An empty value is a
choice too: `"ANTHROPIC_BASE_URL": ""` in your `settings.json` means Anthropic's own address, also when your terminal
exports a gateway. Your own `apiKeyHelper` stays in use, also in a solo session with a gateway in your terminal. On native Windows, the path of your `settings.json` and the address in it must be free of [the characters `cmd.exe` changes](profiles.md#on-native-windows).

An [isolated](isolation.md) session or team, which is the default, reads less of your settings. The address, the key and the
proxies of your `settings.json` still pass, and the project's `settings.local.json` gives no account.

- **A gateway in the project's `.claude/settings.json`** is not used. rein asks once: "This project sets its
  own gateway, which rein does not use. Go on with your claude.ai account?" The question names what the
  session will use instead: your gateway (its host), your own key (its variable name, never its value) or
  your claude.ai account. It shows the host only, and the default is no. A yes is kept in the project's
  private `project.json` (see [Project files](project-files.md)), for that Claude Code folder, until a host
  or a variable of the project changes, or the gateway or the key you use does. Where nobody can answer (a team member that restarts in the background, a script), rein stops.
- **A variable a project writes in other capitals** (`Anthropic_Base_Url`) counts as the usual one, the proxies and
  certificates below included. On native Windows, where capitals make no difference, rein stops and says which spelling
  to write: that line may win over the value rein fixes.
- **A gateway or a credential in `.claude/settings.local.json`**, or your own credential variable in either
  project file, stops rein without a question. Move it to the `settings.json` of your Claude Code folder, or pass
  `--settings <file>` in a solo session. For a key, use an `apiKeyHelper` there. An empty value counts too.
- **A project file rein cannot read the way Claude Code does** stops rein, and names the file: it is not valid
  JSON, it cannot be opened, or its `env` is not an object. A file that does not exist is fine. A byte order mark (an
  invisible mark some editors add) and a value that is not text (a list, a number, `null`) are read as Claude Code
  reads them: the project then sets that variable, and the rules above apply.
- **Inside a Claude Code session** (a solo `rein` run from the Bash tool of a session), rein takes nothing from the
  environment: it stops when the environment has an address or a credential that neither your `--settings` nor the
  `settings.json` of your Claude Code folder gives, and names the variable, because the environment of a session
  may be the project's. Run rein in a terminal, or put the value in that `settings.json`.
- **`--settings`**: a file or a JSON text you pass is the base; rein adds its fixed values to it. A file becomes
  a temporary copy (mode 600, in `$XDG_STATE_HOME/rein/settings`) that rein deletes when the session ends, and
  the files of sessions that were killed at the next start. An invalid file stops rein with a message that does not repeat its content.
  A permission rule that starts with a single `/`, and a relative path in `sandbox.filesystem` or
  `sandbox.credentials.files`, still count from the folder of your file, since rein writes them in full in the
  copy. Where the full path of that folder has `[`, `]`, `*` or `?`, or, on macOS and Linux, `\`, an `allow`
  rule of this kind could let in another folder too: rein leaves it out and names it, so Claude Code does not
  take it as allowed.
  A session started with a file has no background mode, because a detached session would read the deleted copy: rein
  refuses `--bg`, `--background` and `--tmux`, and turns off agent view (`claude agents`, `/bg`, and a `claude --bg`
  that the agent runs). To work in the background, put the settings in the `settings.json` of your Claude Code folder,
  or pass them as JSON text, with no key in it: other processes can see a command line.
- **A key in your terminal** (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`,
  `ANTHROPIC_CUSTOM_HEADERS`) stays in the terminal's environment: rein never puts it in a file or a command.
  A solo session uses it; a team does not (see [A team's account](#a-teams-account)).
- A [profile](profiles.md) in `token` mode or with an `openai` gateway has no background mode either: see
  [Sessions in the background](profiles.md#sessions-in-the-background).
- `--print-cmd` asks nothing and saves nothing; it shows `<your file + rein's fixed values>` (quoted as the shell needs) and a comment
  when it would ask.

**A risk rein cannot prevent.** If your key is in a variable, your Claude Code folder also holds a claude.ai login,
and the project's `settings.json` changes **during** the session to set that variable to `""`, Claude Code uses
the login in place of the key, and the login goes to your gateway. rein checks the files only when the session
starts. To avoid it, give the key through an `apiKeyHelper` in the `settings.json` of your Claude Code folder:
rein fixes it, and a project cannot change it.

**What this does not cover:** the cloud providers (Bedrock, Vertex, Foundry), a variable that a repository's hook or
command sets during the session (rein stops only for what it finds in the files before the session starts), a `claude`
you open without rein, and the settings your company manages, which win over any `--settings`. For proxies and
certificates, see the next section.

## Proxies and certificates

A project can also set a proxy or a certificate in its own files, and send the traffic of Claude Code (and with it your
login) through a server that is not yours. So rein fixes these variables in the `--settings` of every session, at **your**
value or at none:

- proxies: `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, and the same three in lower case. The two spellings of one
  proxy count as one name: the first place that sets either decides both. If you set only `HTTPS_PROXY`, rein fixes
  `https_proxy` with the same value too. If you set two different values, each stays as it is;
- certificates: `NODE_EXTRA_CA_CERTS`, `CLAUDE_CODE_CERT_STORE`, `CLAUDE_CODE_CLIENT_CERT` and
  `CLAUDE_CODE_CLIENT_KEY` stay empty when you have none, and `NODE_TLS_REJECT_UNAUTHORIZED` stays at `1`. Only a `0`
  of yours turns the checks off.

Your value comes from the same places as the address: the `--settings` you pass, the `settings.json` of your Claude
Code folder, then your terminal. A proxy of yours keeps working. `NO_PROXY` and `SSL_CERT_FILE` are not touched.

- **A proxy or a certificate in the project's `.claude/settings.json`** is not used. rein asks once, with **no** as the
  default, and names the file and, for a proxy, its host (never a user or a password). The text says that the agents'
  commands (`npm`, `git`) also run without that proxy, and where to put it if you want it: in the `env` of the
  `settings.json` of your Claude Code folder. A project that turns the checks off (`NODE_TLS_REJECT_UNAUTHORIZED=0`) is
  told that rein keeps them on. A yes is kept as for a gateway. Where nobody can answer, rein stops.
- **In `.claude/settings.local.json`**, rein stops without a question.
- **A proxy of yours with a user or a password** (an `@` anywhere in it, also `user:password@host:8080`, and the
  passphrase `CLAUDE_CODE_CLIENT_KEY_PASSPHRASE`) is never put in an argument, a record or a message, and its host is not
  shown. rein leaves that variable alone, so a project that sets the same one stops the start. Put the value in a way that
  the project cannot change, or take the password out of the proxy.
- **Inside a Claude Code session**, rein stops when the environment has a proxy or a certificate that neither your
  `--settings` nor your `settings.json` gives (`NODE_TLS_REJECT_UNAUTHORIZED=1` does not count), because it may be the
  project's.

What stays open: a project that sets `NO_PROXY` makes the session skip your proxy for the hosts it lists; a proxy of yours
with a password can be replaced by the project while a session is open; the cloud providers come later; a
proxy or certificate name that rein does not know is not fixed.
