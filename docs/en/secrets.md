# Passwords of .env

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/secrets.md)

Claude uses the passwords of your project's `.env` without reading them.

**Claude does not see your passwords while it works normally. It can still get one if it sets out to, or if a text it
reads tricks it into that: this keeps accidents away, it is not a safe.**

It is on by default, in every session rein starts with a persona. You have nothing to set up.

## Use a password

The session runs these, and you can too.

```sh
rein secret list                                  # each name, set or empty
rein secret add STRIPE_KEY --for "the test key"   # adds the name to .env for you to fill in
rein secret run DB_PASSWORD -- npm run migrate    # runs the command with the value
```

`add` writes a line with no value and says where:

```text
STRIPE_KEY was added to /home/ana/code/acme-shop/.env, line 3.

  It has no value yet: the person fills it in, after the = sign.
```

`add` only adds lines. It refuses when git tracks `.env` or would see it (add `.env` to `.gitignore` first), and when the
file is a link or another user's. A name has capital letters, digits and `_`.

`run` puts the values in the command's environment and takes them out of what it prints:

```text
connecting with [secret DB_PASSWORD]
```

Name each password the command needs, or give `--all`:

- With names, a value of 4 characters or more is hidden. rein warns about a shorter one.
- With `--all`, a value of 8 characters or more is hidden. rein names those of 4 to 7 characters whose name says they
  are secret.
- The command gets no shell. For `$NAME` or a pipe, run one: `rein secret run X -- sh -c '...'`.
- What the command prints goes through pipes, not a terminal: an editor or a password prompt behaves as in a pipe.

The files are `.env` and `.env.local` of the main project folder, also for a member in a worktree. A line in `.env.local`
counts over the same name in `.env`. rein does not read a `.env` that is a link or over 64 KB, and says so. `list` and `run` leave out names that start with `REIN_`: they are rein's own keys.

A member's own [worktree](worktrees.md) has no `.env`, unless `.worktreeinclude` lists it. There a command that opens
the file itself, such as `node --env-file=.env app.js`, fails, also under `rein secret run`. Run it without the part that
opens the file: `rein secret run DB_PASSWORD -- node app.js`. Name each value the command needs, or give `--all`. In a
script of your project, Node's `--env-file-if-exists=.env` does not fail when the file is missing.

## What a session cannot do

Its file tools and commands are refused when they would read `.env` or `.env.<anything>`, or write over its values:

- `cat .env`, `grep KEY .env`, `source .env`, `cp .env /tmp/x`, `git show HEAD:.env`, `node -e` or `python -c` naming it;
- a pattern that reaches a `.env` of the folder, such as `cat .e?v`, `cat .[e]nv` or `cat .*`, in a command or in the
  `glob` of a search. A broad glob such as `*` is refused only where the search would show the lines it finds;
- `cp .env.example .env` or `> .env` when `.env` already has values, which would lose them.

The refusal tells the session to use `rein secret`. Ordinary work goes on: `npm run dev`,
`docker compose --env-file .env up`, `node --env-file=.env app.js`, `cp .env.example .env` in a new project,
`echo PORT=3000 >> .env`.

These are not files of passwords: a name with `example`, `sample`, `template`, `dist`, `defaults` or `schema` (such as
`.env.example`), and any file git tracks.

## Your messages

Write the name of a password, not its value. rein stops a message before it is sent when:

- `@` would attach `.env` to it;
- it holds a secret of your `.env` files. rein names it, and the message is not sent.

rein also asks Claude Code to keep no copy of a message it stops, and in a session you type in there is none.
`claude -p` still writes it to the session's record on your machine.

Not every value is searched for, so that a message can say `development` or `localhost`. These are, from 8 characters:

- the password inside an address, such as `postgres://user:password@host`, unless it is one plain word;
- a key of a known form, such as a GitHub, OpenAI, Anthropic or AWS key;
- 16 or more letters and digits that look made by a machine;
- the value of a name that says it is secret: a part of the name between `_` ends in `PASSWORD`, `PASS`, `PWD`,
  `SECRET`, `TOKEN`, `KEY`, `CRED`, `AUTH`, `SALT`, `DSN` or `CONNECTION` (`PGPASSWORD`, `APIKEY`; not `AUTHOR`). Not
  searched even so: a name that ends in what its value is (`_USER`, `_NAME`, `_EMAIL`, `_DOMAIN`, `_HOST`, `_URL`,
  `_ID`, `_PATH` and the like), and a value that is one plain word, a path, an e-mail address, a host name or an address
  with no password.

A password under another name, of no known form, is sent like any word.

## Turn it off

```sh
rein secret        # says whether it is on
rein secret off    # sessions read .env like any other file
rein secret on
```

The switch holds for every project, and a session that is open keeps what it started with. Only you can turn it off, at
your own terminal. `rein secret list`, `add` and `run` work either way.

### When hooks are turned off

The guard is a hook, and `disableAllHooks` in a settings file of Claude Code turns every hook off.

| Whose setting, when the session starts | What rein does |
|---|---|
| The repository's, with no hook, plugin or status line of its own | keeps the guard on. Your own hooks run too |
| The repository's, with some of its own | leaves them off, since turning hooks on would start those too |
| Yours: your `settings.json`, or a `.claude/settings.local.json` that is not in git | leaves them off |
| A `.claude/settings.local.json` that rein cannot tell is yours, as in a folder without git | leaves them off |
| Your company's | cannot change it |

Where rein keeps the guard on, or finds hooks on, it holds for the whole session: turning hooks off in a settings file
counts from the next start.

Where the guard is off, the start says so and names the file. In a team, the command that starts the team or the member
says it. `rein secret run` still hides the values, and rein gives the session permission rules in its place:

- **Refused:** Claude's file tools, `cat`, `grep` and the like on `.env`, `.env.local`, `.env.development`,
  `.env.production`, `.env.staging`, `.env.test` and `.env.*.local`, unless git tracks a file of that name.
- **Refused too, though harmless:** `ls -la .env`, and a new file of such a name from Claude's file tools.
  `cp .env.example .env` works, also over a `.env` that has values.
- **Not stopped:** a message that holds a password, `source .env`, `sh -c "cat .env"`, a script, and a search of the
  whole folder.

An [isolated](isolation.md) session with a [guard of yours](isolation.md#your-guards) keeps all hooks on, those of the
repository too.

## What it does not stop

| Tried | Result |
|---|---|
| `cat`, `grep`, `sed`, `base64`, `source`, `$(<.env)`, `python -c "open('.env')"` | refused |
| `rein secret run X -- printenv X`, or through `base64` | hidden |
| `rein secret run X -- sh -c 'echo $X \| rev'`, or cut in pieces | **leaks** |
| `cp .e?v x`, `cat .[e]nv`, `cat .{env,x}` | refused |
| a script that opens the file, a name built in parts | **leaks** |

Also not stopped:

- a program that prints its own settings (`docker compose config`) or sends them elsewhere;
- a search of a whole folder that reads `.env` without naming it and does not skip what git ignores (`grep -r` in a
  plain shell, `rg -uu`, `find . -name .env | xargs cat`), and a program written in a here-document;
- the command you give `rein secret run`: it gets the real value and can send it anywhere, so a `curl` to another
  address goes through. Give `run` only commands you trust with the value;
- a password typed in the chat before it is in `.env`;
- other programs of your user, which can see a command's environment while it runs;
- a team member on [opencode](opencode.md): it is told the same, and no hook refuses;
- Claude Code with [hooks turned off](#when-hooks-are-turned-off);
- `rein --plain`, which is Claude Code without rein's setup.

**A password that a session read once was sent to the AI provider. Change it.**
