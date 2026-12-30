---
id: "0019"
title: "A translator in rein for gateways that speak only the OpenAI format"
status: accepted
implementation: partial
date: 2026-12-16
related: ["0012", "0013", "0015", "0018"]
supersedes: []
superseded-by: null
refs: ["src/launch.ts", "src/profile-session.ts", "src/profile-test.ts", "src/env-profile.ts", "src/connection.ts", "src/team/profiles.ts", "src/team/launch.ts", "https://code.claude.com/docs/en/llm-gateway-protocol.md", "https://code.claude.com/docs/en/errors.md", "https://code.claude.com/docs/en/network-config.md"]
---
# ADR 0019: A translator in rein for gateways that speak only the OpenAI format

## Context

Claude Code talks to a model gateway in the **Anthropic format** (`POST /v1/messages`, answers as
server-sent events). Some gateways of the user's company speak only the **OpenAI format**
(`POST /chat/completions`). A gateway of the NVIDIA NIM kind answers `404` to `/v1/messages` (measured by
the lead, 2026-12-16). ADR 0018 gives a profile an address, a key and model names, but assumes the
gateway understands the Anthropic format. For this gateway it cannot work as it is.

**What was measured.** The lead put a translator between `claude` and the real gateway (the engine
`@the-next-ai/ai-gateway` 1.0.21, used by `@musistudio/claude-code-router` 3.1.6) and got: a plain
message, streaming, a tool call without and with streaming (`tool_use` and `input_json_delta`), thinking,
the turn that returns a `tool_result`, a `401` without the local key, and one real `claude -p` that ran a
command and came back in two turns. `count_tokens` answers `404`, which Claude Code allows. The
researcher measured the engine against a fake server of his own (no real key): it needs a JSON file that
holds the gateway's address and only the *name* of the variable with the key; it wrote nothing in the
user's folders; at log level `info` it did not print the key or the text; it listens on `0.0.0.0` unless
`HOST` is set; and the whole `claude-code-router` is 101 packages and 117 MB, of which the engine alone is
7.2 MB with six dependencies (the router, not the engine, has the one install script, `better-sqlite3`).
The engine is a bundled file of 858 KB (79,000 lines in its source map, in 100 files) that also holds
billing, a gateway for MCP tools and agents, which rein does not need. The part that turns a chat stream
into Anthropic events is about 400 to 450 lines; the researcher read it, and the request side he measured
but did not count. **The engine gets five things wrong that this design requires to be right** (measured by
the researcher with the fake server): a stream cut short ends as a normal answer; `content_filter` ends as a
normal answer; a `429` or `500` comes back with its own wrapper and without `retry-after`; `is_error` of a
`tool_result` is lost; a broken JSON chunk in the middle is skipped without an error. Its maintainer is one
person; the router has 1179 open issues, and some are about tool-call deltas and about images lost in this
very translation (titles only, not read).

**A thing that already works.** ADR 0018 allows `http` to `127.0.0.1`. So today a user can start any
translator by hand and make a profile whose address is `http://127.0.0.1:<port>` and whose key is the
translator's local key. Nothing in rein has to change for that. What this ADR adds is rein doing it **for
the user**: no second program to install, start, configure and stop.

**What the user asked.** "Some local translator would be ideal", and then: rein should have **its own**,
rather than depend on the router, LiteLLM or another package.

**What matters here, in order** (as in ADR 0018). Not leaking the gateway's key, ever. Not adding to what
rein asks the user to trust: today the only runtime dependency is `@clack/prompts`, and no third-party
code sees the key. Then ease of use: the user fills a profile and starts a session. Speed and scale do not
matter (one person, a few sessions).

## Requirements and quality attributes

| Attribute | Target |
|---|---|
| Security | The gateway's key goes to no place that rein creates: not the environment of `claude`, an argument, the record or a log. It stays in the profile's file, which the deny rules protect against an accident only. Only `127.0.0.1`. |
| Supply chain | No new runtime dependency (Node's `http` and `https` only). |
| Correctness | A real `claude` completes a task with a tool call, streaming on, through the translator. |
| Usability | One more question in `rein profile add` and the menu. Nothing to install or start. |
| Reliability | The translator lives and dies with the session. No program left running. |
| Testability | Every test uses a fake OpenAI server and fake keys; none touches a real gateway. |
| Maintainability | The part that follows Claude Code's changes is small, pure and covered by fixtures. |
| Compatibility | A gateway that already speaks the Anthropic format is unchanged. |

Not required: `count_tokens`, prompt caching, images, the gateway's quota windows (section 9).

**Constraints.** The user fixed rein's rules for keys (ADR 0018): never in an argument, a log, a message,
the run record, the hub or an agent's context. Nobody on the team touches the real key: the lead runs the
real-gateway tests. Anthropic does not support a non-Claude model behind a gateway: how well the model
calls tools is its own, and rein cannot fix it.

## Options

**Option 0, a third-party translator the user starts by hand (works today).** The user installs the engine,
writes its JSON, starts it and puts `http://127.0.0.1:<port>` in a profile. Cost: nothing to build, one page
of docs. Problem: three manual steps, the gateway's key in the config or the shell of another program, no
check from rein, a program left running and a port to choose. Not an answer to "I want it to just work".

**Option A, rein's own translator, in the process of the session.** `src/translator/` has a small HTTP
server (Node's `http`), started by rein before `claude`, listening on `127.0.0.1` on a port the operating
system picks, with a random key that is valid only for this session. It translates each request to
`/chat/completions` with `node:https` and each answer back, with streaming. Closed when `claude` ends.

**Option B, the third-party engine, installed by rein when needed.** `rein translator install` runs
`npm ci --ignore-scripts` in a folder of rein's, from a lockfile shipped with rein (versions and hashes
pinned), and rein starts the engine as a child process per session. Less to write; the engine's size and
the one-person project come with it, and the real key is handed to code rein did not write and does not
read (the environment of the child).

**Option C, the engine (or the router, or LiteLLM) as a dependency of rein.** Every user gets the packages
whether or not they have such a gateway. LiteLLM is Python (a second runtime, a wheel of about 48 MB, more
than a hundred dependencies). Rejected on the supply-chain attribute, and for LiteLLM on the runtime too.

| | 0 by hand | A own, in process | B engine, on demand | C dependency |
|---|---|---|---|---|
| Third-party code sees the key | yes | **no** | yes | yes |
| New runtime dependency of rein | none | **none** | none, but code rein runs | tens of packages |
| What the user does | install, write, start, stop | **nothing** | one `install` | nothing |
| Lifecycle bugs (orphan, port, ready) | the user's | **none** (same process) | rein's (child) | rein's (child) |
| To build | docs | **large** (about 800 lines of TypeScript and more of tests, my estimate) | medium | small |
| Maintenance when Claude Code changes | the project's | **rein's** | the project's, slowly | the project's |
| Known gaps today | the engine's five (Context) | none known; to find, with fixtures | the engine's five | same, plus Python |

## Decision

**Recommendation: option A, in small steps, with the real-gateway check of the lead at the end of each
group.** Reasons: it is the only option where the key stays in code rein owns and reads; it adds no
dependency; it has no second process, so there is no port to hand over, no orphan if rein is killed and
nothing to install. The price is real: the hard part (streaming a tool call, thinking, errors, cancel) is
ours to build and to keep up with Claude Code. Section 12 says how that price is kept small and what to do
if it grows. If the first steps show it is larger than this ADR thinks, option 0 stays a fallback with a
page of docs, and option B is a later ADR.

### 1. A profile says which API its gateway speaks

One new name in the list of ADR 0018, item 2, with its suffix `GATEWAY_API`, so `REIN_GATEWAY_API` and
`REIN_COMPANY_A_GATEWAY_API`:

| Key | Meaning | Rule |
|---|---|---|
| `REIN_GATEWAY_API` | The API the gateway speaks | `anthropic` (the default, as today) or `openai` |
| `REIN_THINKING` | Ask the model to reason | `on` or `off`; only with `openai`; default `off` (section 5) |

With `openai`:

- `REIN_GATEWAY_URL` is the gateway's base address, the one that has `/chat/completions` under it (often
  ending in `/v1`). The rules of ADR 0018 for an address stay: `https`, or `http` to this machine only, no
  user, password or query. rein adds `/chat/completions`.
- `REIN_MODEL_*` are the gateway's own model names, sent as they are. A name may hold slashes
  (`vendor/model-x`; ADR 0018 allows them).
- `REIN_KEY_MODE` is refused (the key never goes to `claude`, section 3). `REIN_CONFIG_DIR` works as before.
- Everything else of ADR 0018 holds: the files, the order, "the last file that sets the address gives the
  whole profile", the first-use question per origin, the refusal of a key file that git tracks, the
  deny rules of item 6, teams with N profiles, the record, the hub. The origin that the user accepts is
  the gateway's, as before; the question says "through rein's translator".

Changing `REIN_GATEWAY_API` of a profile whose origin was accepted does not ask the first-use question
again (it is per origin): the key goes to the same origin, to another path. That is accepted.

This is one more value of the profile, not a new kind: `rein profile add`, `edit`, `list`, `use`, `remove`
and the menu stay the same, with one more question (section 8). `rein profile import` makes no `openai`
profile (a `settings.json` has no such field): the user sets it with `edit` or in the `.env`. When
`import` copies a `.env`, it copies the names of the list of ADR 0018, item 2, so `REIN_GATEWAY_API` and
`REIN_THINKING` come with it, with the same validation as in `add` (the two values above;
`REIN_KEY_MODE` with `openai` is refused).

### 2. Where the translator lives and who runs it

- **In the process of the session.** `src/translator/` is a module of rein; `startTranslator(...)` returns
  `{ url, localKey, close }`. A solo session, a guided session (ADR 0015) and every team process (the
  lead's and each member's `rein team member`) already keep rein alive while `claude` runs
  (`runSession` in `src/launch.ts` resolves when `claude` ends). They start the translator before `claude`
  and close it in a `finally` around the `await` of `runSession` (or `launch`), and on the signals
  `runSession` already handles. `onExit` is not enough: the branch of `src/launch.ts` that handles a failure
  to start `claude` resolves `127` without running it (lines 130-137), and the guided session goes on after
  `claude` (`src/context-session.ts`), so a server left open would hold the process. The server is also
  `unref()`ed. If rein dies (even by `SIGKILL`) the server dies with it: nothing stays behind.
- **One translator for each session, not one for the team.** Each member's process starts its own, on its
  own port, with its own local key. No record, no file, no tmux setting and no shared state is needed, so
  a team can have `openai` and `anthropic` profiles side by side (ADR 0018, item 8), and `resume`,
  `add` and `refresh` need nothing new. The cost is a small server per session (measured: 1 to 4 MB
  for typical short calls, 20 to 26 MB after very large answers; see "What step 7 showed").
- **The real key is read once, in rein's process,** with the same checks as the `token` mode of ADR 0018,
  item 5 (a regular file, no link, not tracked by git, one read that gives the origin and the key). It is
  kept in the memory of the translator only. A rotated key needs a restart, as in `token` mode.
- **The port and the local key.** `listen(0, '127.0.0.1')` gives the port with no race. The local key is 32
  random bytes in base64url from `crypto.randomBytes`, made for this session. `claude` gets
  `ANTHROPIC_BASE_URL=http://127.0.0.1:<port>` in `--settings` (it wins over a typed one, as in ADR 0018)
  and `ANTHROPIC_AUTH_TOKEN=<local key>` in its own environment, with `apiKeyHelper: ""`: this is the
  "profile session always has a helper or a token" rule of item 5, met with a key that is worth nothing
  outside this session.
  Because the port is known only after `listen`, the code that builds `--settings` runs after the
  translator is up: step 5 says what that changes in the code. `--print-cmd` starts no server: it shows
  `http://127.0.0.1:<the port chosen at start>`.

### 3. The key and what an agent can reach

- The gateway's key is **not** in the environment of `claude` (nor in `/proc/<pid>/environ`, nor in the
  children: commands, hooks, MCP servers), and no command run by accident prints it. That is the gain
  over `token` mode (where it is in that environment) and over `helper` mode (where running the helper
  prints it; ADR 0018, item 5). It is **not** more than that: the key still sits in the profile's file, as
  the same user, and an agent that has decided to read the file, or rein's memory, can. The deny rules of
  item 6 stop the accident, not that agent; whether it can read the memory of its parent depends on the
  system (`ptrace_scope` of Yama, measured at 1 by security-01).
- What an agent can read is the local key: it works only on this machine's loopback and only while the
  session runs. With it an agent can use the gateway through the translator **with the user's quota**, as
  `claude` itself does: the translator limits the address, the model names and the headers, but `max_tokens`
  and the body pass.
- The translator is not a relay: it sends **only** to the profile's address and **only** to
  `<address>/chat/completions`; it never uses a URL, a path or a header from a request; the client's
  `Authorization` and `x-api-key` are never forwarded; the only upstream headers are `Authorization:
  Bearer <gateway key>`, `Content-Type` and `Accept`.
- **Checks on each request, in this order:** the `Host` must be `127.0.0.1:<port>`, else `421` (a web page
  cannot reach the server by a name that points to this machine: DNS rebinding); a request with an `Origin`
  header (a browser) gets `403`; the local key must match in `Authorization: Bearer` or `x-api-key`, else
  `401`, compared as the SHA-256 of both sides with `timingSafeEqual`, so a key of another length neither
  throws nor leaks its length; then the route. Routing uses only the `pathname` of
  `new URL(req.url, 'http://127.0.0.1')`, and only the routes of section 4 exist. No CORS header is ever
  sent (`OPTIONS` is a `404`). The answers `401`, `403` and `421` carry nothing of the request.
- **Limits that count bytes read, not a header.** The request body is read with a counter and stops at
  64 MB (`413`), chunked or not. From the gateway: one server-sent line is at most 1 MB, the arguments of
  one tool call at most 4 MB, and a whole answer at most 16 MB; past any of them the answer is an error
  (section 6). The gateway is half-trusted: a broken one, or a proxy in the way, must not be able to fill
  rein's memory.
- **Time limits.** At most 5 minutes from the request to the gateway's answer headers (Claude Code itself
  waits 300 seconds for a first byte from a gateway, and a model with a large context can be slow), and at
  most 5 minutes without any byte from the gateway once the answer runs; past either, an `api_error`. These
  are rein's own timers on a `node:https` request (changed 2026-12-17: not `fetch`, whose `headersTimeout` and
  `bodyTimeout` are 300 seconds that rein cannot change without a new dependency, and which follows a proxy
  variable, see "No proxy" below). The `ping` of
  section 6 keeps *Claude Code's* watchdog quiet, so without this limit a gateway that accepts the
  connection and says nothing would hold the session for ever.
- **The call asks for an answer that is not compressed** (step 3, 2026-12-17). `node:https` does not
  unpack a body as `fetch` did, so the request sends `accept-encoding: identity`, and a `200` that has a
  `content-encoding` other than `identity` ends as the class "not a chat-completions answer" (`502`).
- **A gateway that goes on after the turn is cut after a short time** (step 3, 2026-12-17). Once a
  `finish_reason` with a value arrives, the gateway has 5 seconds (`finishMs`) to send the usage and `[DONE]`
  and close; past that the call to the gateway is aborted and the answer ends as it stands.
- **The address is joined with care.** The address of an `openai` profile is normalized (no trailing `/`)
  and refused if its path holds `..`, `%2e`, `%2f` or a backslash; `/chat/completions` is added after that.
  (`originOf` already refuses `?` and `#`.)
- **The certificate check stays on.** The upstream call runs in rein's process. If
  `NODE_TLS_REJECT_UNAUTHORIZED=0` is in the terminal's environment, `startTranslator` and
  `rein profile test` refuse to run for an `openai` profile and say why in one line, since the request
  they would send carries the key.
- **Redirects are not followed** (`node:https` gives a 3xx as it is; any 3xx is an error), as in ADR 0018,
  item 5c.
- **No proxy, by the call and not by a promise** (changed 2026-12-17). With `NODE_USE_ENV_PROXY=1` in rein's
  environment, Node sends `fetch` and the requests of its global agent through `HTTP_PROXY`, `HTTPS_PROXY`
  or their lowercase names (measured with Node 26.15: `fetch` went to the proxy with `http_proxy`, the global
  `node:http` agent with `HTTP_PROXY`, and a request made with an own `new http.Agent()` went straight to
  the target in both cases). So the upstream call of the translator is a `node:https` (or `node:http`, for
  a gateway on this machine) `request` with **its own `Agent`**, never `fetch` and never the global agent,
  and without the `proxyEnv` option of `Agent` (the one that would turn a proxy on for that agent): it
  cannot reach a proxy whatever the environment says. The variable is read when Node starts, so the test
  (step 3) runs the translator in a child process started with `NODE_USE_ENV_PROXY=1` and both spellings
  of the proxy variables pointing to a fake proxy, and fails if the proxy gets one connection. A gateway
  reachable only through a proxy does not work in this mode (section 11). The other direction is handled:
  rein adds `127.0.0.1` to `NO_PROXY` and `no_proxy` for an `openai` profile, so a proxy variable never
  sends the session's code and local key to the company's proxy. It goes in the `env` of the `--settings`
  the profile builds (`profileSettings`), not in the process environment: a `NO_PROXY` written in a
  `settings.json` of the Claude Code folder wins over the environment, and `fixedSettings`
  (`src/connection.ts:318`) pins only the proxy names today. The value adds to the one the user already
  has.
- **Nothing is logged.** No request body, no answer body, no header, no key, no model text. The translator
  writes nothing to the terminal during a session; a failure reaches `claude` as an Anthropic error
  (section 6) and the user's terminal gets one line that names the class ("the gateway refused the key",
  "the gateway did not answer"), as in `rein profile test`.
- **Every failure is mapped to a fixed class,** never copied from `error.message`: a request error, a
  network error, and the error of `JSON.parse` (which quotes part of the text it read) all become one of
  the classes of section 6. The key is never assigned to `process.env` of rein, since the `claude` child
  inherits it. A test sends a chunk that is not JSON with a fake key inside it and fails if the key shows
  in any line rein prints or sends.
- **Where the key does not go,** by test: a fake key, a fake `claude` and a fake OpenAI server; the test
  fails if the key appears in the environment, the arguments or the standard input of the fake `claude`, in
  any file under the test's folders, in a line rein printed, or in the record.

### 4. The routes

| Route | What the translator does |
|---|---|
| `POST /v1/messages` | The translation of sections 5 and 6, streaming or not. Matched by path: Claude Code adds `?beta=true` |
| `POST /v1/messages/count_tokens` | `404` with an Anthropic error body. The protocol document allows it: Claude Code then estimates by characters, with no error |
| `GET /v1/models` | `404`. Claude Code asks for it only when `CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY=1`, and then shows only ids that hold "claude" or "anthropic". rein does not set it |
| `HEAD /api/hello` | `404`. The document says Claude Code may be refused this warm-up |
| anything else | `404` |

The headers of a request (`anthropic-version`, `anthropic-beta`, `x-claude-code-*`) are read for nothing and
never forwarded: the rule "forward them unchanged" in the protocol document is for an Anthropic upstream.

### 5. The request: Anthropic to OpenAI

A pure function, `toOpenAI(request, profile)`, with **an allow-list of what it reads** (a field that Claude
Code adds later is dropped, not forwarded: the gateway never sees a field rein did not choose).

| Anthropic | OpenAI |
|---|---|
| `model` | The same name if the profile has it; any other name (Claude Code may still ask for a Claude name) is replaced by the profile's default model |
| `system` (text or a list of blocks) | One `system` message with the blocks joined; `cache_control` is dropped. A `system` entry with no text (the protocol document says `output_config.effort` can travel in one) is dropped, and its neighbours are joined |
| a `system` message in the middle of `messages` (the protocol document says Claude Code sends some for a model it does not know) | A `user` message. The engine of the measurement did this and the real gateway took it; many chat templates refuse a `system` that is not first |
| two `user` messages in a row | Joined into one, as some templates need the roles to alternate (the gateway of step 0 takes two in a row; other models may not) |
| `messages[].content` text | `content` text |
| assistant `tool_use` | `tool_calls[{ id, type: "function", function: { name, arguments: <JSON text> } }]` |
| user `tool_result` | A `tool` message with `tool_call_id` and the text (a list of text blocks is joined; an image inside it follows the `image` row), placed **right after** the assistant message, before the user's own text of that turn; `is_error: true` puts `Error: ` before the text (the engine loses it); a result with no text at all (`content: []`, or blocks that are not text) gets the text `[no output]` (many commands print nothing, and some gateways refuse an empty `content`) |
| assistant `thinking`, `redacted_thinking` | Dropped, unless the gateway refuses the request without the reasoning (note of 2026-12-30, below). A signed or redacted block is never sent |
| user `image` (a `source` of any kind), also inside a `tool_result` (a `Read` of a picture gives one) | The text `[an image was omitted]` in its place, and the model is not told more. Nothing is refused and nothing is fetched (a source by URL would make the gateway fetch inside the company's network). The request goes on, so a session never gets stuck by a picture in its history (decision of the lead, 2026-12-16) |
| `tools[]` | `tools[{ type: "function", function: { name, description, parameters: input_schema } }]`; only these three fields (`strict`, `cache_control`, `defer_loading` are dropped); a tool with a `type` other than a custom tool is dropped |
| `tool_choice` | `auto` → `auto`; `any` → `required`; `{tool, name}` → the named function; `none` → `none`; `disable_parallel_tool_use` → `parallel_tool_calls: false` |
| `max_tokens`, `temperature`, `top_p`, `stop_sequences` | `max_tokens`, `temperature`, `top_p`, `stop` |
| `stream` | Always `stream: true` upstream, with `stream_options: { include_usage: true }` (the gateway of step 0 takes it only with `stream: true`, and refuses it with `400` otherwise; a request with `stream: false` is also sent as a stream, section 6) |
| `thinking`, `metadata`, `context_management`, `output_config`, `service_tier`, `top_k`, `mcp_servers`, `safeguards`, any other | Dropped. The document says Claude Code retries by itself, with fewer fields, when a gateway refuses one; dropping them avoids the retry |
| `REIN_THINKING` | `on` adds `chat_template_kwargs: { enable_thinking: true }` and `off` adds `enable_thinking: false` (the form that vLLM and NIM gateways take). No line adds nothing: the server decides. A `400` or `422` that names the field, for `off`, is asked again once without it, and the translator stops sending it |

**Note (2026-12-30): the reasoning goes back to a gateway that asks for it.** Some models that reason,
DeepSeek's among them, refuse a request with tools whose earlier reasoning was left out, and a session
breaks there. Claude Code does send it back (tried with a fake gateway and Claude Code 2.1.358), so only the
translator dropped it.

- A `400` or `422` whose body names `reasoning_content` or `reasoning` is asked once more with the reasoning
  in the assistant messages. A "too long" refusal is not.
- The name is `reasoning_content` when the body says it, else the one that model's answers used, else
  `reasoning`.
- Only when the retry works is it kept, for that model, until the translator ends.
- Only the text of blocks with no signature goes. A signed or redacted block is Claude's, and is never sent.
- Not while `off` is sent. After a gateway refused the field `off` is sent in, the model reasons anyway, so
  the reasoning can go: one request may then be asked three times, once for each retry.
- A gateway that never refuses gets the same requests as before. Sending the reasoning always, as some
  vendors ask, waits for a run against a real gateway that reasons.

### 6. The answer: OpenAI to Anthropic

A pure function from a stream of chunks to a stream of Anthropic events, with a state machine of **one open
content block at a time**. The shape of the events is the one in the protocol document: `message_start`,
for each block `content_block_start`, one or more `content_block_delta` and `content_block_stop`, then
`message_delta` (with `stop_reason` and a cumulative `usage`) and `message_stop`; each event is an `event:`
line, a `data:` line and an empty line.

- **When the answer starts.** rein waits for the gateway's answer headers. If the status is not a success,
  the translator answers `claude` with the matching HTTP error (below), because Claude Code retries by
  status. On success it sends `message_start` at once (a made-up `msg_` id, the profile's model name; the
  answer has `content-type: text/event-stream`) and then a `ping` event **every 10 seconds at most** while
  the gateway sends nothing that becomes an event. A ping alone is not enough for a long pause. The
  network document says Claude Code has an event-level watchdog (300 seconds by default) that bytes and
  pings reset only for a limited time: about five minutes when bytes come at least every 10 seconds, so
  a call that takes longer to write (a large file at 30 tokens a second is more than 5 minutes) would
  end with the abort and a new request that fails the same way. Two measures: (1) the `--settings` of
  an `openai` profile puts `CLAUDE_STREAM_IDLE_TIMEOUT_MS=900000` (15 minutes) in its `env`, which raises
  both watchdogs (the document allows up to 30 minutes), and the translator's own limit of section 3
  protects against a gateway that is really dead; (2) if step 5 shows that the event-level watchdog
  still fires, the translator opens the `tool_use` block as soon as the name of a call is known and sends
  an empty `input_json_delta` every 10 seconds as the pulse, and sends the real arguments, and the
  `content_block_stop`, only after they parsed. That changes "one open block at a time"
  for that case only, so it is decided on the measurement, not in advance. (Claude Code warns after about
  20 seconds with no byte at all; that can happen before the gateway's headers, and it is only a warning.)
- **A delta with empty text opens nothing.** The first chunk of many gateways is
  `{role:"assistant", content:""}`: it opens no `text` block. Only `choices[0]` is read (a gateway that
  sends `n > 1` is not asked to: the request never sets `n`).
- `delta.reasoning_content` and `delta.reasoning` (vLLM renamed the first to the second; the engine reads
  four spellings; the gateway of step 0 sends `reasoning_content`) → a `thinking` block with `thinking_delta`.
  `delta.content` → a `text` block with `text_delta`. A new kind of delta closes the open block and opens
  the next, with rising indexes. Thinking and text stream as they come.
- **Tool calls are sent whole, at the end of the turn.** `delta.tool_calls[]` pieces are collected by
  `index` (the position when `index` is missing) in memory: the name, the `id`, and the `arguments` text
  joined. When the gateway ends the turn, each call becomes one `tool_use` block, in order, with one
  `input_json_delta` that holds all of its arguments. The reason: gateways differ (the arguments cut at any
  byte; a call with no `id`; calls interleaved by index; a call whole in one chunk), and the engine needs
  about 160 lines to merge them while streaming. Collecting costs only a pause before the tool runs, with
  `ping` meanwhile, because the model's output takes the same time to arrive. A call with no `id` gets a
  made-up `toolu_` one; no arguments at all becomes `{}`. **The translator parses each call's arguments**
  (`JSON.parse`, and the result must be an object). If any call is not complete JSON, or the turn ended with
  `finish_reason: length` while a call was open, **no `tool_use` is sent**. For arguments that are not
  JSON the translator sends the `error` event of the rules below (the model may write them right the next
  time, so a new request is fine). For `length` it ends the turn with `stop_reason: max_tokens` and the
  text or thinking it already sent: that failure is deterministic, and an `error` would make Claude Code
  repeat it. A tolerant
  parser on the Claude Code side might otherwise complete `{"command":"rm -rf build/` into a command that
  runs with a truncated path. (Whether Claude Code does that is not measured; step 5 shows it with the
  real `claude`, and the rule holds either way.)
- `finish_reason`: `stop` → `end_turn`; `length` → `max_tokens`; `tool_calls` → `tool_use`;
  `content_filter` → `refusal`; anything else → `end_turn`. If any tool call was made, the stop is `tool_use`
  even when the gateway says `stop`; and the stop reason follows the blocks really sent, so `tool_calls`
  with no call to send (step 2, 2026-12-16) is `end_turn`. A `finish_reason` that is `""` or `null` in the
  middle of an answer is not the end: only a non-empty value ends the turn (step 3, 2026-12-17).
- **A stream that stops early is an error, never a normal end.** Upstream closes with no `finish_reason` and
  no `[DONE]`, or goes past a limit of section 3: the translator sends an `error` event (`api_error`), then
  `res.end()`, **without** `message_stop`. The engine of the measurement ends such a stream cleanly, and
  Claude Code then takes a half answer for a whole one; the document says an error after a finished block
  makes `claude` keep it and warn "the response above may be incomplete", and run no half-written tool. A
  chunk that is not JSON in the middle of a stream is also an error. (The `errors.md` of Claude Code says
  it keeps what it finished before a cut; step 5 confirms with the real `claude` that no half call runs.)
- **What an error in the middle does with the open block, by class.** Claude Code keeps only a block that
  was closed, and when nothing was closed it asks again, up to ten times, so each class has one rule:
  (a) a failure of the gateway (the connection dropped, silence past the limit, a `5xx` or an `error` in
  its stream, a chunk that is not JSON, arguments that are not JSON): the open block is **not** closed and
  the event is an `error` of type `api_error`, so `claude` discards the partial block and, if no block
  was closed before it, asks again, which is right for a failure that may pass (with an earlier block
  already closed, `claude` is expected to keep it and show the incomplete notice, as in (b); step 5 (2)
  measures that case too); (b) a failure of rein's own limits (a line, a call, or the
  whole answer over its limit; section 3): the open `text` or `thinking` block **is** closed with
  `content_block_stop` and then the `error` is sent with type `invalid_request_error`, so `claude` keeps
  what it has and shows the incomplete notice, instead of paying ten times for the same overrun. A
  `tool_use` block is never closed before its arguments parsed. Step 5 measures what the real `claude`
  does with each (kept text, retried, or ended), and this item changes if it does something else.
- **Errors before the stream** become an Anthropic error body
  (`{"type":"error","error":{"type","message"}}`) with the matching status: 400 `invalid_request_error`,
  401 `authentication_error`, 403 `permission_error`, 404 `not_found_error`, 429 `rate_limit_error`, 5xx
  `api_error`, 529 `overloaded_error`. `retry-after` from the gateway is passed as a whole number of
  seconds (a date in the HTTP form is converted to seconds from now; a wrong or missing one is left out;
  the protocol document asks for a whole number, and above 60 seconds `claude` gives up), because Claude
  Code retries a 429 by it. The translator sets no `x-should-retry`: Claude Code decides by the status.
  The **message is rein's, not the gateway's** ("the gateway answered 403"; for a `404`: "the address or
  the name of the model is wrong", since the gateway of step 0 answers `404` for an unknown model): a
  gateway sometimes repeats the request in its error, and the rule of ADR 0018, item 5c, is that its body
  is never shown. The one exception is a class, not a copy: when the gateway says the context is too long
  (a structured `error.code` such as `context_length_exceeded`, or one fixed phrase of the vLLM and NIM
  family in the message, read for the decision and never copied), the translator answers
  `400 invalid_request_error` with the message `Prompt is too long`, the words Claude Code reads to compact the
  conversation (`errors.md`). Without this, a `400` would stop the session, since many models have a
  smaller window than rein assumes (open question). The list of codes and phrases is one table in
  `src/translator/`.
  An error **in the middle** of a stream follows the rules above.
- **Cancel.** When `claude` closes the connection, the upstream request is aborted (`AbortController`),
  so the gateway stops generating. Closing the translator closes every open upstream request.
- **`usage`.** From the gateway: with `include_usage` it comes in a last chunk whose `choices` is empty.
  When it does not come (or the gateway refuses `stream_options`), the translator **estimates it**: the
  input from the length of the request, the output from what it sent, a quarter of the characters each.
  Claude Code uses `usage` to know when to compact, so zeros would let a long session grow until the
  gateway refuses it. The map is `prompt_tokens` → `input_tokens` and `completion_tokens` →
  `output_tokens`. Because `message_start` goes first, its `input_tokens` is the estimate; the real
  count can come only in `message_delta`. Whether Claude Code reads `input_tokens` from the
  `message_delta` the documents do not say, so step 2 captures it with the real `claude`.
- **A request with `stream: false`.** Claude Code asks again without streaming when a stream ends before
  any complete block (`errors.md`: "Retrying without streaming"; also when the streaming endpoint says
  `404`), and `rein profile test` sends such requests too. The translator then still asks the gateway for
  a **stream** and collects the same events into one Anthropic message body: `content` with `text`,
  `thinking` and `tool_use` blocks (`input` is the **parsed object**; arguments that do not parse give an
  `api_error` as in the stream, with status `502`), `stop_reason`, and `usage` (the real one, or the
  estimate). One parser serves both paths, bytes keep flowing from the gateway so the timers of section 3
  do not fire on a long answer, and nothing needs the form of `choices[0].message`, which gateways
  differ on. Nothing is sent to `claude` until the answer is whole (a non-streaming attempt of Claude
  Code waits 300 seconds, so an answer that takes longer ends in its timeout).

### 7. Where it is in the code

```
src/translator/
  types.ts        the few Anthropic and OpenAI shapes the translator reads (not the whole formats)
  request.ts      toOpenAI(...)                      pure, section 5
  stream.ts       toAnthropicEvents(chunks)          pure, async generator, section 6
  sse.ts          read and write server-sent events  pure
  server.ts       http server, local key, Host/Origin, routes, abort, errors, ping, limits, no-stream body
  index.ts        startTranslator({ upstream, key, models, thinking }) => { url, localKey, close }
```

`profile-session.ts` calls `startTranslator` for an `openai` profile and puts the result in the settings
and the environment (section 2). No new entry point and no hidden subcommand: there is no second process.
The pure files do not import `node:http`, `node:https` or `fetch`, so most tests need no network.

### 8. The menu and the commands

- `rein profile add` and `edit` ask one more question after the address: **"Which API does the gateway
  speak?"** with "Anthropic (`/v1/messages`)" first and "OpenAI (`/chat/completions`), through rein's
  translator" second, and a line that says what each means and that a gateway for NVIDIA NIM or vLLM is
  the second kind. For `openai` it asks "Ask the model to reason?" (`REIN_THINKING`) and does **not** ask
  for the key mode. The equivalent command line gets `--api openai` and `--thinking on|off`. Both
  languages; the menu screens of ADR 0018, item 11, change in the same way.
- `rein profile list` shows the API; the hub, `status` and `list` show the gateway's host as before
  (the translator's address is local and means nothing to the reader).
- **`rein profile test <name>`** for an `openai` profile starts the translator in memory and sends through
  **it**, so it checks the translation and the gateway together: one tiny non-streaming request for each
  family that has a name (as in ADR 0018, item 5c), then, on the default model, **one streamed request and
  one streamed request with a one-tool definition**, and checks that a `tool_use` came back (with room for 2048 tokens, so that a model that
  reasons first can reach the call; an answer cut before one is "could not tell"). The classes
  of 5c stay (key refused, model refused, access denied, redirect, timed out) and two are new:
  "the address does not look like an OpenAI gateway" (`405` at `/chat/completions`) and
  "the gateway answered something that is not a chat-completions answer". A `404` says "the address or the
  name of the model `<name>` is wrong", with the name of the model that was tested: the gateway of step 0
  answers `404` for an unknown model, and the translator can ask only `/chat/completions`, so it cannot
  tell the two apart, and the user must not be sent to the address when a letter of a model is wrong.
  The `404` class of section 6 (an error before the stream) uses the same words. The tool check says
  plainly when the model did not call the tool ("this model does not seem to call tools: Claude Code will not do
  much"). Bodies are never printed.

### 9. The quota, the hub and the cost

The translator adds no `anthropic-ratelimit-*` headers, so a gateway profile has no window (ADR 0018,
item 9, which already ignores them). The hub's cost estimate uses the Opus rate for an unknown model, with
a `*`; for an `openai` profile that number would mean nothing, so the hub shows a dash (`—`) for it:

- **In a team,** the record of the run (`options.gateways[name]`) gets `api: 'openai'` for a profile of
  that kind; the hub reads it with the exact value `openai` and nothing else. A profile of the Anthropic
  API writes no `api`. The cell of a member, the model table and the total show the dash; a team that
  mixes the two kinds shows the total as what was measured followed by a `+`.
- **In a solo session,** `soloEnv` sets `REIN_COST=unknown` only when the session uses the translator, and
  the solo hub shows the same dash for it.
- **A dash is a hint from rein, not proof.** A member can write the record of the run, so it can add or
  remove `api: 'openai'` and so hide or show the cost in the hub. That changes only what the hub shows
  and opens no access (CWE-345, low; noted by security-01); the hub's number was never a bill.

### 10. Teams

The record (ADR 0018, item 8) keeps nothing of the translator, no port and no key; its only addition is the
`api: 'openai'` of the profile, for the hub (section 9). A member's `rein team member` process reads the
files named on its command, sees `REIN_GATEWAY_API=openai` in its profile and starts its own translator. The
check at start, add and resume (ADR 0018, 3a) does not need the translator; it checks the same origin. A
team of seven members on an `openai` profile has seven small local servers, one per session.

### 11. What stays out

- Images (replaced by a marker, never sent), `count_tokens` (404; Claude Code estimates),
  `GET /v1/models`, prompt caching (`cache_control` is dropped), the model's own thinking signature
  (thinking blocks are never sent back), the gateway's quota windows, the live streaming of a tool call's
  arguments (section 6), any `HTTPS_PROXY`, a second upstream or any routing by scenario (that is what the
  router is for; rein has profiles instead), and the gateway's own error text.
- **The model's quality.** A model that calls tools badly makes Claude Code work badly, and nothing in a
  translator fixes it. `rein profile test` says what it saw; it does not promise more.
- The context size: Claude Code decides when to compact from the window it believes the model has
  (`--autocompact`, `src/command.ts`). A model with a smaller window than rein's default needs
  `REIN_AUTOCOMPACT` set by the user. The gateway of step 0 does not say the window of its model, so rein
  treats it as unknown; a profile key for it is a later step if it matters (question below).

### 12. Keeping it right as Claude Code changes

- **A contract made of captures.** Fixtures of the real requests that `claude` sends (a plain turn, a tool
  turn, a turn with `tool_result`, a turn with thinking, the small background calls), taken once with the
  installed `claude` against a capturing fake server, with all text replaced, committed under
  `tests/fixtures/translator/`. And fixtures of the chunks that the real gateway sends, **captured by the
  lead as structure only** (field names, counts and order, no text, no keys, no addresses): that tells us
  the spelling of the reasoning field, how tool-call arguments are cut, whether usage comes, and how
  `finish_reason` looks. The tests run the translator on them. The lead's `probe.sh` (eight cases) is
  the first list of cases; the researcher's list of extra ones is in step 2.
- **The allow-list** of section 5: an unknown field is dropped, so a change in Claude Code does not leak
  a new field to a gateway that answers `400` to it. A *new content block type* is dropped with a counter
  that `rein profile test` can show.
- **When it is too much.** If a release of Claude Code breaks the translation twice in a row, or the
  streaming core passes about 1,500 lines, write a new ADR to adopt option B behind the same
  `startTranslator` interface. The interface in section 7 is the same for both, so the choice stays a
  two-way door.

## Alternatives considered

- **Option 0, by hand.** Kept as the fallback and as the answer for anyone who wants a different engine
  today (it needs no change in rein).
- **Option B, the engine on demand.** Rejected for now, not forever: the key would go to code that rein does
  not read, in a 858 KB bundle with a billing module and an MCP gateway that rein does not use, from a
  one-person project with a long list of open issues about this very translation. It is also a child
  process, with the lifecycle questions (a port to hand over, an orphan after `SIGKILL`, readiness) that the
  in-process design does not have.
- **Option C, a dependency.** Rejected: every user pays for what a few use.
- **A child process of rein's own** (the same code, started with `node`): rejected for now. It gives
  isolation from a crash of the translator, at the price of everything that comes with a second process.
  Nothing in section 7 prevents it later.
- **One translator for the team:** rejected: it needs a daemon, a record, a port in the record and cleanup
  after a crash, to save the memory of a small server.
- **Letting the user write extra body fields** (any JSON for `extraBody`): rejected: a fixed allow-list is
  the rule of ADR 0018. `REIN_THINKING` covers the one case seen; another case is a new, named key.

## Consequences

- **Easier:** a gateway that speaks only the OpenAI format becomes a profile like the others, in the menu,
  in a team, with the key kept out of `claude`'s environment and of every command a session runs by
  accident, which neither mode of ADR 0018 does (the file itself is as exposed as before).
- **Harder:** rein now owns a protocol translation and has to follow Claude Code's requests. The tests and
  fixtures of section 12 are part of the cost, not an extra.
- **One-way doors:** the names `REIN_GATEWAY_API` and `REIN_THINKING` (no users yet, so cheap to change
  now); that the translator is in-process (a child process stays possible behind the same interface).
  The error text being rein's own is a two-way door.
- **A limit of the in-process choice:** a bug that hangs the translator's event loop hangs the session's
  rein too. The translator does no heavy work (JSON of a request and of a few chunks), so this is a risk
  of a bug, not of load.
- **Honest about the model:** rein makes a non-Claude model reachable. It does not make the model good at
  Claude Code's work.

## Implementation plan

Each step ships alone, with the gate (`npm run typecheck`, `npm test`, `npm run build`, `npm run test:hub`).
Where it stands (2026-12-17): steps 1 to 6 are in `main` (5b: a translator for each process of a team;
6: the docs), and so is the hub's dash for the cost of an `openai` profile (section 9). Step 7 (the real
gateway) ran for short tasks (section "What step 7 showed"); what stays before `done` is named there: one long
run and one run with `REIN_THINKING=on`, both with the real `claude`.
Tests use fake keys and a fake OpenAI server; the real gateway is the lead's alone.

0. **Structure of the real gateway (lead, no code; done on 2026-12-16, result in the section "What step 0
   showed").** One request each: plain streaming, a tool call
   streaming, a reasoning one. Keep only field names, counts and order (never text, key or address), as
   fixtures. Also, yes or no for each: does the gateway take `stream_options.include_usage` (and does the
   usage chunk come with empty `choices`), `parallel_tool_calls`, `chat_template_kwargs`, a `system`
   message in the middle, two `user` messages in a row, an image, a `null` `content` in an assistant message
   that has `tool_calls`, the `max_tokens` Claude Code sends (tens of thousands) and the code or phrase of
   the "context too long" error; which name has the reasoning field (`reasoning_content` or `reasoning`);
   and the model-name form. *Verify:* the lead states what was kept.
1. **Request translation** (`src/translator/types.ts`, `request.ts`, fixtures of Claude Code's requests; a
   developer). Pure, no network. It takes its own small options type (`{ model, models, thinking }`), not the
   `Profile`, whose new fields come only in step 4. *Verify:* tests of every row of section 5, an empty
   `system` entry and the image marker (in a user message and in a `tool_result`) among them; reviewer-01.
2. **Answer translation** (`stream.ts`, `sse.ts`; a developer). Chunks in, events out, with the contract
   cases: tool arguments in five or more pieces that cut a UTF-8 character and an escape, two parallel
   calls interleaved by `index`, no `id`, no `index`, a call whole in one chunk, empty arguments, text
   and a tool in one turn, reasoning in both spellings and reasoning with no text, reasoning then a tool,
   a gateway that says `stop` after a tool call, `length`, `content_filter`, usage in a last chunk with
   empty `choices` and no usage at all, a stream cut short, a stream that closes with only `[DONE]`,
   malformed JSON in the middle, an error in the middle (with a `text` block open, and with none), a long
   silence (`ping` every 10 seconds with no upstream byte), a first chunk with `content: ""`, `finish_reason:
   length` in the middle of a call (ends `max_tokens`, no `tool_use`), the same chunks collected into a
   non-streaming body (blocks, parsed `input`, `stop_reason`, `usage`), and the usage map.
   *Verify:* reviewer-01; a test that reads the events with the rules of the protocol document (one open
   block, rising indexes, `message_start` first, `message_delta` then `message_stop` last, and a stream
   that ends early has **no** `message_stop`).
3. **The server** (`server.ts`, `index.ts`; a developer). Local key, `Host`, `Origin`, limits, routes,
   abort on cancel, errors, ping. Tests with a fake OpenAI server on loopback, with modes picked by a marker
   word: `429` with `retry-after` (passed as a whole number), `500`, `401`, `400`; the fake counts open
   connections, so a test sees that a cancel reaches it, and that closing the translator with a stream
   open closes it; a fake that redirects gets nothing; the client's key is never forwarded; a bad `Host`,
   an `Origin`, a body of 1 MB or more (works) and of 65 MB (`413`, also when it comes in chunks with no
   length); an unreachable upstream answers `api_error` at once; a fake that accepts and stays mute ends
   in the time limit; a fake that sends an endless line, endless arguments or an endless answer ends in a
   limit, not in memory; with `NODE_USE_ENV_PROXY=1` and proxy variables set in a child process, the
   request reaches the fake gateway and the fake proxy gets none; a request with an image (also inside
   a `tool_result`) reaches the fake with the marker and no image; `?beta=true`, `HEAD /api/hello`,
   `count_tokens` and an unknown path; a `stream: false` request (the fake still streams); `retry-after`
   as a date; the "context too long" error of the gateway becomes `400` with `Prompt is too long`, decided
   from a prefix of the error body (64 KB at most) and a fixed table, only for a `400` of the
   invalid-request kind, with a test whose body repeats the phrase inside the user's own text (no false
   match), and one whose `400` body is not JSON (never "Prompt is too long"); `retry-after` limited to
   0..60 seconds, with an invalid date and a date in the past; `NO_PROXY` empty, set, and already holding
   `127.0.0.1` (no duplicate), in both spellings; the time limits with timers the test makes short.
   Routing
   cases: `POST http://other/v1/messages`, `//v1/messages`, `/v1/messages/../x`, `%2e`, a duplicate
   `Host`, a `Host` with a trailing dot, `localhost:<port>` (`421`), `OPTIONS` (`404`, no CORS header); a
   test reads `server.address().address` and it is `127.0.0.1`; a key of another length gets `401` with no
   exception. *Verify:* security-01 and reviewer-01.
4. **The profile** (`env-profile.ts`, `profile-command.ts`, `profile-menu.ts`, `menu-texts.ts`; a
   developer). `REIN_GATEWAY_API`, `REIN_THINKING`, their validation, `add`/`edit`/`list`, the menu
   screens in both languages, `--api` and `--thinking`, `rein profile test` for `openai`, and `import` of a
   `.env` with the two names; a test for each class of `rein profile test`, with a `404` that names the
   model. *Verify:* both verifiers.
5. **The session** (a developer; two parts, each shippable alone). The server of step 3 is started and
   closed by the session code, and this is more than "make `--settings` wait": `runMemberSession` is
   synchronous and builds `memberArgs(...)`, which carries `--settings`, as an argument of `ports.exec(...)`
   (`src/team/launch.ts:93-97`), and `exec` is `launch`, which leaves the process (`src/team/ports.ts:107`,
   `src/launch.ts:148-152`). So the `exec` port becomes asynchronous, or takes a "before start" hook that
   returns the settings. The other callers move with it: `src/cli.ts:89`, `225`, `242`, `src/team/start.ts:91`
   (`leadExec`), `src/team/resume.ts:357` (`launchLead`), and the fake ports of the tests.
   Today's code also assumes `mode: 'helper' | 'token'` (`src/profile-session.ts:39`). An `openai` profile
   gets its own value (`translator`): `profileEnv` (lines 272-281) puts the **local** key in
   `ANTHROPIC_AUTH_TOKEN`, never the gateway's; the refusal "a `settings.json` holds
   `ANTHROPIC_AUTH_TOKEN`" (around line 213) runs for it too, because a token from a file wins over the local
   one and gives `401`; the settings code adds `NO_PROXY`, `no_proxy` and `CLAUDE_STREAM_IDLE_TIMEOUT_MS`
   to the forced `env`; `profileSettings` does not see the `NO_PROXY` the user already has (terminal or
   a `settings.json` of the Claude Code folder), so the sum is made where `joinSettings` and
   `fixedSettings` (`src/connection.ts`) already join the value that `resolveConnection` read; and the test
   of section 3 covers the leak.
   - **5a. Solo and guided** (`profile-session.ts`, `launch.ts`, `cli.ts`, `context-session.ts`): start,
     build the settings, close in a `finally` and on the signals, also when `claude` does not start.
     Every other `claude -p` that rein runs for a profile goes through a translator too, started for the
     length of the call and closed after it: the suggestion of team names (`src/team/names.ts`,
     `suggestNamesWithClaude`, `--model haiku`; the translator maps a model it does not know to the
     profile's default), `rein profile test`, and any such call added later (today no other one reaches
     a model: `claude auth status` does not). A call that cannot start one fails with the class of
     section 6 and never falls back to the terminal's account.
   - **5b. Teams** (`team/profiles.ts`, `team/launch.ts`, `start.ts`, `resume.ts`): the same for the lead
     and each member.
   Tests: section 3 with a fake `claude` and a fake server; one with a real `claude` against the fake
   server only when `claude` is installed (a task with a tool ends `success`); a fake that cuts the stream
   in the middle of a tool call, and arguments cut in a way a tolerant parser would complete (nothing may
   run); `NO_PROXY` and `no_proxy` hold `127.0.0.1` even with a `NO_PROXY` in a settings file; the refusal
   when `NODE_TLS_REJECT_UNAUTHORIZED=0`; a spawn failure closes the server. **Measure, with the real
   `claude` and a fake server, and write the result in the ADR:** (1) what `claude` shows for an `error`
   event followed by a clean end and by a dropped connection; (2) with a text block open and closed, and
   per error type, whether it keeps the text, retries or ends; (3) a fake that takes 6 minutes to write
   one tool call, with a `ping` every 10 seconds, with and without `CLAUDE_STREAM_IDLE_TIMEOUT_MS`
   (a manual run, not part of `npm test`); (4) the non-streaming fallback after a cut stream; (5) whether
   `claude` reads `input_tokens` from `message_delta`; (6) the memory of a team of seven.
   *Verify:* both verifiers.
6. **Docs** (tech-writer, both languages): the profile guide gets the `openai` kind, the limits of section
   11, the plain statement that the model decides the quality, and the line that a picture is replaced by
   the text `[an image was omitted]`, so the model does not see pictures. *Verify:* reviewer-01, and security-01
   for what it says about the key.
7. **The real gateway (lead).** `rein profile test`, then a real `claude -p` task with a tool through the
   translator. *Verify:* the lead states the result without printing a key. Done on 2026-12-17 for short
   tasks, with the limits in "What step 7 showed".

## What step 0 showed

The lead sent one structure probe at the real gateway (NVIDIA NIM kind, a `nemotron` model) on 2026-12-16:
field names, counts and statuses only, no text, no key and no address. What it found, and what it changes:

| Found | Follows |
|---|---|
| Streaming text: 200, `text/event-stream`, `[DONE]` at the end, no `event:` lines and no comments; the delta fields are `role`, `reasoning_content`, `content`, in that order; `finish_reason: stop` | The reasoning field is `reasoning_content` (`reasoning` is still read). The first chunk has `role` and may have an empty `content`: it opens no block (section 6) |
| With `include_usage`, a last chunk comes with empty `choices` and `prompt_tokens`, `completion_tokens`, `total_tokens` and two detail objects | The usage map of section 6 is right. The probe did not ask for usage in its two tool-call streams, so whether a tool turn has it is not known: the estimate stays for any stream with no usage chunk |
| Tool call streamed: `id`, `name` and `type` come in the first piece only, `index` is in every piece, the arguments in many small pieces (24 in one case); two parallel calls came each whole in one piece; `finish_reason: tool_calls` | The collection by `index` of section 6 is what this gateway needs. The call "whole in one chunk" is real, not a corner case, so it is a fixture |
| `stream_options.include_usage` with no `stream`: `400`. A field the gateway does not know (`foo_bar`): `400` | rein sends `include_usage` only with `stream: true`, and never forwards a field it did not choose (the allow-list of section 5 is needed, not only prudent) |
| Accepted with `200`: `parallel_tool_calls: false`, `chat_template_kwargs.enable_thinking` true and false, a `system` message in the middle, two `user` messages in a row, `max_tokens` of 32768 and of 131072, a `tool` message after `tool_calls` (also with an empty `id`), `content` as a list of text parts, `strict: true` on a tool | The rows of section 5 hold. The conversions of a middle `system` and of two `user` messages are not needed by this gateway; they stay because they are cheap and other models' templates may refuse them (a two-way door) |
| `GET /models`: 200, the model is listed, with `id`, `object`, `created`, `owned_by` and no size field | The context window is unknown (open question) |
| Errors: a wrong model gives `404` with a body that is **not JSON**; a bad request gives `400` with `message`, `type`, `code`; a wrong key gives `401` with `status`, `title`, `detail` (another shape); `x-request-id` is present; **no error has `retry-after`** | The class comes from the status, never from the shape of the body (section 6). A `429` from this gateway may have no `retry-after`: Claude Code then retries by its own backoff |

## What step 5 showed

Measured by developer-02 on 2026-12-17, with no real `claude` and no real gateway: seven real
`node dist/cli.js team member` processes, a fake `claude` that only sleeps, a fake gateway on 127.0.0.1 and a
team recorded on disk; the memory is `VmRSS` of `/proc/<pid>/status`.

| What | Result | Meaning |
|---|---|---|
| At rest: six members with an `openai` profile, one with an `anthropic` profile | `openai` 95.8 to 97.7 MB (mean about 96.9); `anthropic` 96.0 MB | The translator adds about 1 MB or less to a process that is already about 96 MB because it loads rein |
| After 40 short streamed calls for each member | `openai` 98.2 to 100.4 MB (mean about 99.4); `anthropic` 96.0 MB (it makes no call) | About 3 MB more for each member |
| A team of seven | About 700 MB of rein, of which about 20 MB is the translator | The cost of the design (one translator for each session, section 2) is small next to rein itself |

Step 7 measured more with the real gateway ("What step 7 showed"). The limits of this measurement: short
calls only (no long answer and no call with many tools), and it does not show how much of the growth the
garbage collector gives back. The measurement of a long answer with the real `claude` is item (3) of
step 5's list, and it is the lead's, in step 7.

To repeat it: `npm run build && MEASURE_TEAM_MEMORY=1 npx vitest run
tests/manual/team-translator-memory.test.ts --silent=false` (the name of the variable has no `REIN_`
prefix, because the test setup removes those). The test is skipped without the variable, so `npm test`
does not run it. It writes a team of seven members to a temporary state folder (six with an `openai`
profile and one with an `anthropic` one), starts each as the real `node dist/cli.js team member` with a
`claude` that is a script, and prints `VmRSS` at rest and after 40 short streamed calls through each
translator. It uses fake keys and a fake gateway on 127.0.0.1.

## What step 7 showed

The lead ran it on 2026-12-17 with rein from `main` at `797a65f`, Claude Code 2.1.351 and a second gateway
of the OpenAI kind (NVIDIA NIM, the model `nvidia/nemotron-3-ultra-550b-a55b`), with a test profile in a
temporary folder. The key was never printed and its temporary files were wiped. No address and no key is
written here.

| What | Result |
|---|---|
| `rein profile test` with the `openai` profile | 3 of 3 "answered": a plain request, a streamed one and a tool call |
| A solo session, `rein --plain -p`, through the translator, with tools | Create a file and read it back: 23 s, worked. A task of several steps (create two files, run them with `node`, fix them if they fail): 26 s, the test passed |
| A team with `--profile` (the lead and one developer) | Each `claude` started with the local `ANTHROPIC_BASE_URL`, a `NO_PROXY` with `127.0.0.1` and `CLAUDE_STREAM_IDLE_TIMEOUT_MS` in its `--settings` (checked by names and shape, never by values). The member sent a message to the lead and, when asked, made a file and answered: 51 s. The banner shows "API Usage Billing". Run in `tmux` with its own socket |
| Memory of the real processes | The `rein team` launcher of the lead holds about 97 MB and a member's process about 94 MB (`ps -o rss`, `dist/` of `main` at `797a65f`, with a translator and real traffic). The 8 processes of the team's own members hold about 78 MB, but they run the published rein 0.46.0, which has no translator. The two builds and the two kinds of process are mixed, so this does **not** show what the translator costs |
| A bug found on the way (handed to developer-02) | `rein team` with no `--profile` ignored the profile saved with `rein profile use` and started on the claude.ai account |

Not tested: `REIN_THINKING=on`; a pause or reasoning longer than 6 minutes; a long task with many tools; a
picture; the menu in a real terminal. (The `helper` and `token` modes of ADR 0018 do not apply to an
`openai` profile, which always uses the translator, so they are not part of this list.)

Known limits (they do not block `implementation: done`; the docs name them):

- A picture is replaced by `[an image was omitted]`; it is covered by tests with a fake gateway, not by a
  real model.
- The menu with the new questions is covered by tests of its screens, not run in a real terminal.
- The context window of the model is unknown to rein (`REIN_AUTOCOMPACT`, section 11).
- The model decides the quality of the work (section 11).
- One gateway of the NVIDIA NIM kind and one model were tested.

What stays before `done`, by decision of 2026-12-17: one long run with the real `claude` (a pause or
reasoning of more than 6 minutes, and a task with many tools) and one short task with `REIN_THINKING=on`.
The lead runs both and the results are added here as a dated note. The memory is measured (above).

What it changes:

- **The status of the translator.** It is now tested against a real gateway, for one model and short tasks.
  The docs say "tested against a fake gateway, not yet against a real one" (`docs/*/profiles.md`) and move
  to "tested against a real gateway (NVIDIA NIM, one model) on short tasks"; the items above that were not
  tested stay named as the limit.
- **The memory, measured (2026-12-17, developer-02).** Same build, same machine, a fake gateway on `https`
  with a self-signed certificate trusted only through `NODE_EXTRA_CA_CERTS`, the process of a team member
  that runs a fake `claude`, with a translator minus without one (two rounds; the base of the process is
  about 95 MB): at rest +0.6 and −0.1 MB (heap +0.1); after 40 short calls +3.1 to +3.6 MB (heap +1.3);
  after three long streamed answers of about 8 MB each (near the 16 MB limit) +20.2 to +25.4 MB (heap
  +1.7); after three more long ones and 40 more short ones +20.9 and +21.0 MB, so it stops growing (heap
  +1.6). The heap goes back and the resident memory does not, but it levels off: it is the peak of the
  allocator and of native buffers after a large answer, not a leak. So the typical cost is **1 to 4 MB for
  each process**, and **20 to 26 MB is the plateau seen** after very large answers (about 180 MB for a
  team of seven at most), which is near the 16 to 19 MB seen in step 7 (a third run, by reviewer-01, saw
  +26.1 MB). The limits: synthetic answers of 8 MB (real ones are usually
  smaller), a fake `claude` and gateway, one machine. TLS was not the cause of a difference. The script is
  `tests/manual/team-translator-memory-tls.test.ts`. It is small next to a model session and changes
  nothing of the design. Section 2 says so.

## What was measured on 2026-12-26

The tester ran it against an NVIDIA NIM gateway with a model that reasons. No address and no key is written here.

| What | Result |
|---|---|
| Nothing sent about reasoning | The model reasons anyway, in `delta.reasoning_content` |
| `chat_template_kwargs: { enable_thinking: false }` | Accepted; no reasoning, a short answer in 5 tokens |
| `enable_thinking: true` | Accepted |
| The tool check of `rein profile test`, 128 tokens | `finish_reason: length` with only reasoning: rein said the model does not call tools |
| The same request, 2048 tokens | `tool_calls`, 165 output tokens |

So `off` is now sent, when the user chose it, and the tool check has 2048 tokens. No gateway seen refused the
field; the retry without it is for one that would. Not measured: a tool call with reasoning off.

## Decisions

Of the user (passed on by the lead, 2026-12-16):

- The translator is rein's own, in six steps of work (1 to 6; steps 0 and 7 are the lead's checks).
  `REIN_THINKING` is off by default and on by profile. (Changed 2026-12-26: with no line rein sends nothing,
  see "What was measured on 2026-12-26".)
- There is no `HTTPS_PROXY` between the machines and the gateway: no proxy step.

Of the lead, within the plan, for the user:

- Only the NVIDIA NIM kind of gateway (a `nemotron` model) matters now, besides the company's gateway that
  stays in the Anthropic format and needs no translator. Test shapes are those of step 0.
- Images: an image (also inside a `tool_result`) is replaced by the text `[an image was omitted]` and the
  request goes on (the lead, 2026-12-16, after the open question; it replaces the first choice, a refusal).
- The hub shows `—` for the cost of an `openai` profile.
- The user sees only the class of an error ("the gateway refused the key"), never the gateway's text.

## Open questions

- What context window does the model have? Step 0 found that `/models` does not say. Proposed answer:
  unknown for now; the class "context too long" (section 6) lets Claude Code compact when the gateway
  refuses, and the user can set `REIN_AUTOCOMPACT`. An optional profile key for the window is a later
  step if sessions are seen to overflow.
- Which code or phrase does the gateway use for "context too long"? Proposed answer: step 0 sends one
  request that is too long on purpose if the lead agrees, or the first real occurrence adds it to the table
  of section 6; until then the session meets a plain `400`. (Step 0 saw that error bodies are not always
  JSON, so the table reads a body only if it parses: a `400` whose body is not JSON never becomes
  "Prompt is too long", and step 3 has that case.)
