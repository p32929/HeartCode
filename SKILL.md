---
name: heartcode
description: Run a coding task with HeartCode, a coding agent for any OpenAI-compatible model (OpenRouter, Groq, Ollama, LM Studio, your own server…), from a script or another AI agent. Use it to hand a task to a different or cheaper model, to have one model plan and several others do the jobs (--orchestrate), to get a second opinion on code, or to work in an isolated git worktree. Headless: `heart -p`, text, JSON or a stream of events (every line says which model and role made it), permission switches per run, exit code 0 or 1.
---

# HeartCode, for AI agents

HeartCode is a coding agent in the terminal. Interactively it takes the whole screen, which an
agent can't drive. Use it **headless**: `heart -p` runs one task without the screen, prints the
answer (or JSON) and exits. Its flags and output match Claude Code's `claude -p`, plus HeartCode's own
(permission switches, `--orchestrate`, `--workflow`, the `mode`, `role` and `side_request` fields below).

**Headless is a tool layer.** Your model gets HeartCode's tools (read, edit, write, run commands, search, web, background
commands, browser) and the plumbing that keeps them working (model fallback, compaction, tool-call repair, permissions,
the kill guard, secrets hidden). HeartCode's own workflow around the model (plan first, reviews, "not done" checks,
notes…) is **off** unless you pass `--workflow`. The same for `--acp`.

## Check it's there

```sh
heart --version          # installed? (else: node /path/to/heart_cli/bin/heart.js --version)
heart providers          # the providers set up, and their URLs (keys are masked)
heart models             # what -m takes, one per line: "auto" first, then the user's models (provider/model), #1 first
heart models --json      # the same, as JSON
heart models --all       # every switched-on provider's models (slower: asks each provider); with --json, beside the list
```

`heart models` prints one id per line, nothing else (like `opencode models`):

```
auto
groq/openai/gpt-oss-120b
openrouter/qwen/qwen3-coder
```

With `--json`:

```json
{ "models": [
    { "id": "auto", "fallbacks": true },
    { "id": "groq/openai/gpt-oss-120b", "provider": "groq", "model": "openai/gpt-oss-120b", "place": 1,
      "tools": true, "vision": false, "thinking": true, "audio": false, "imageOutput": false, "context": 131072,
      "guessed": false, "cost": { "input": 0.15, "output": 0.6 }, "test": { "works": true, "ms": 640, "at": 1797766597000 } },
    { "id": "openrouter/qwen/qwen3-coder", "provider": "openrouter", "model": "qwen/qwen3-coder", "place": 2,
      "tools": true, "vision": false, "thinking": false, "audio": false, "imageOutput": false, "context": 262144,
      "guessed": false, "cost": null, "test": null } ],
  "providers": [
    { "name": "groq", "baseUrl": "https://api.groq.com/openai/v1", "list": true, "models": ["groq/…"] },
    { "name": "local", "baseUrl": "http://127.0.0.1:9/v1", "list": true, "models": [], "error": "cannot reach …" } ] }
```

`id` is exactly what to pass to `-m`:

- **`auto`** (always first): the user's list. `fallbacks: true` when it has more than one model:
  #1 is used, and the next one in order when it fails (within one run of several messages, a new message starts on the model that answered last, unless the user set it to #1). No `-m` means `auto` too, unless the user
  chose a set of models for that folder in HeartCode (`/select_model`): then that set. (`default`
  is its old name and still works.)
- **the user's models** (`place` 1, 2, …), as `provider/model`: #1 is the one `auto` starts with.

With `--json`, each of the user's models also says what it can do, so a caller can pick one for a job
(one that sees for a screenshot, one that calls tools for agent work):

| Field | |
|---|---|
| `tools` | it calls tools (false: it works in a slower guided mode, the tool calls as text) |
| `vision` | it sees images (false: an image sent with a task is described to it by one of the user's models that sees) |
| `thinking` | it thinks before answering (`--effort` applies) |
| `audio` | it takes audio in |
| `imageOutput` | it makes images |
| `context` | its context window in tokens (`null`: not known) |
| `guessed` | `true`: neither its test, the user, nor models.dev knows it, so the fields above are HeartCode's assumptions |
| `cost` | what its provider's own model list says it costs, in US dollars per million tokens: `{ input, output }` (each `null` when only the other is said); both `0`: free. `null`: the provider doesn't say. One shape whatever the provider calls it (`pricing`, `cost`, `input_price`…); read from the list as the settings page last fetched it. Not models.dev's prices (for a proxy they're often wrong) |
| `test` | its last test on the settings page: `{ works, ms, at }` (and `error` when it failed), or `null` if never tested |

These come from the model's own test (what it really did), what the user set on the settings page, then
models.dev, in that order.

No model set up yet: `models` is empty (and `heart -p` fails with "no model set up").
`heart models [--all] <filter>` keeps only the ids that contain `<filter>`.

`providers` (only with `--all`): every switched-on provider's models. `list: false`: the user
switched that provider's list off, and `models` are the ones they added by name. A provider the
user switched off isn't there at all, and `auto` skips its models, but `-m provider/model` still
runs one. A provider that can't be reached has an `error` (in text: a line on stderr) and is
skipped; the command still exits `0`.

**Which model to pass:**

| `-m` | What runs |
|---|---|
| `auto`, or no `-m` | the user's list: #1, and the next one in order when it fails. Use this unless you need one particular model. |
| `provider/model` (`-m groq/openai/gpt-oss-120b`), or a model of #1's provider alone | that model alone: never another one, also when it fails (a rate limit or an outage is tried again, up to `--max-retries`) |
| that, plus `--fallback-model provider/model` (repeatable) | that model, then the fallbacks in order when it fails (as `claude -p --fallback-model`) |

`--provider <name>` and `-u <url>` (a server for this run) also mean one model, alone.

**Failures:** with `auto` (the list), any failure (an error status of any kind, a timeout, a reply
that stops coming or breaks off, a lost connection, an error page from a proxy, an empty reply, a
reply the provider's filter stopped) makes way for the next model, from another provider first; that provider's other models
are tried only after every provider has had a go. None of it shows in the answer: the run goes on with the model
that answers (the stream says so: `model_switch`). It stops with exit code `1` only when every model in the list fails:
at once if they all refused the request outright, else after `--max-retries` (10) whole rounds of them. A single
model (`-m <model>`) waits out rate limits and outages, up to `--max-retries` tries, and stops at
any other error. A provider that refuses a part of the request HeartCode can do without (the
model's thinking sent back, the thinking effort, keys in the tools' schemas, images) gets it again without that part,
and that is remembered for the model for a day.

A model is never taken out of the list for failing: a failed test on the settings page, a poor track record
or a rate limit only puts it later in the order, and it is used when it is the only one or the better ones failed too
(a real success clears a failed test at once). A model that can't see images because its image test failed gets its
images described by a model that can, for an hour.

**Track record:** HeartCode remembers how each model does in real work (`~/.heart/records.json`:
tasks finished, handovers, reviews that said no, broken replies), unless the user turned it off on
the settings page. With `auto`, the next model after a failure is picked by the rankings moved by
that record, and a #1 that failed most of its recent work doesn't start the run while another model
can (the `init` line's `model` says which one did). A run's record counts for the next ones (`--temp`:
not kept).

`heartcode page <file|url>` checks a web page in a headless browser (errors, a blank page, a click
that breaks it, text too faint to read, content hidden at load, icons that don't draw: exit 0 when it
passes) and saves screenshots to `.heartcode/page-shots/`.

A run picks up settings the user changes meanwhile (`heart settings`, another HeartCode, or
`~/.heart` by hand) without being restarted, from its next request: the model order, prompts,
hooks, skills, MCP servers. `--temp` runs share one throwaway folder, so a change in one reaches the
other `--temp` runs going on, never the real ones.

`heart` is installed by `npm start` in the HeartCode folder. `heartcode` is the same command.
Needs Node.js 22 or newer. No providers? See "Setting up a model" below.

## Run a task

```sh
heart -p --output-format json -C /path/to/project "fix the failing test in math.test.js"
```

- `-C <folder>`: the project to work in (default: the current folder). A folder, not a file.
- The prompt is the last argument, or stdin: `echo "explain src/agent.js" | heart -p`. It goes to the
  model whole, however long (only the full screen turns a big paste into a file or a label). A prompt that
  starts with `/name` runs the user's skill `name`.
- An image goes with the task as `@path/to/shot.png` or a full path (`/Users/me/shot.png`) in the
  prompt, or as an image block in stream-json. A file name only mentioned ("rename logo.png") isn't
  attached. A model that can't see gets it looked at by one of the user's models that can.
- Exit code: `0` it finished, `1` it failed (no model, the model kept failing, the server refused
  the request (wrong model name, bad key), `--max-turns` hit). The error is in `result` (JSON) or on stderr.

`--output-format json` prints one object on stdout:

```json
{ "type": "result", "subtype": "success", "is_error": false, "result": "Fixed it: …",
  "stop_reason": "end_turn", "num_turns": 6, "duration_ms": 41200, "total_cost_usd": 0.0031,
  "usage": { "input_tokens": 18000, "output_tokens": 900 },
  "modelUsage": { "groq/openai/gpt-oss-120b": { "inputTokens": 18000, "outputTokens": 900 } },
  "session_id": "20261027-…" }
```

Read `is_error` and `result`. `subtype` is `success`, `error_during_execution` or
`error_max_turns`. `stop_reason` is why the answer ended, in Claude's words: `end_turn`, or
`max_tokens` when it was still cut off (see "Cut-off replies" below), `refusal` when the
provider's filter stopped it. `usage` and `modelUsage` (per `provider/model`) cover every request the message
made, helpers' and side requests' too, except the wrap-up after the result (see "What a run leaves"). Without
`--output-format`, stdout is just the answer text, and an error goes to stderr. Logs never go to stdout.

## Continue the same conversation

Every run is saved as a session in the project's `.heartcode/sessions/` (`<id>.json`, plain JSON; a long one's older parts gzipped beside it in `<id>.parts.gz/`, read back by HeartCode only) (and logged, for the kinds of logs the user
switched on, or the ones `--logs` names), as when the user works in HeartCode; `--temp` keeps nothing. Pass the `session_id`
from the last result:

```sh
heart -p --output-format json --resume 20261027-… "now add a test for the empty case"
heart -p --continue "…"          # or: the last session in this folder
```

A session doesn't remember its mode: `--resume` of one made in the other mode works, and the run is in the mode its
own flags say (below).

## Normal mode vs orchestrator mode

A run is in one of two modes, chosen by the caller and fixed for the run:

| | Normal (the default) | Orchestrator (`--orchestrate`) |
|---|---|---|
| Who works | one model reads, edits and runs commands; it can hand a job to a helper (`agent` tool: one of the user's models, or itself) | one model (the orchestrator) plans, reads, searches and checks; it can't edit or run commands; each change, command or check is a **job** for a **worker** |
| Which model | `-m`, or the list (`auto`) | the orchestrator: the model `-m` names, else the one the user picked for the folder, else the best of the user's models for long agentic work. Workers: the ones the user picked for the folder; none picked: the orchestrator's own model(s) do every job and side job |
| Worker picked by | (n/a: the model names a helper, or HeartCode picks the one good at it) | HeartCode: by the job's kind (`code`, `bugfix`, `ui`, `review`, `research`, `shell`, `data`, `writing`, `other`) and level (`Quick`, `Everyday`, `Build`, `Expert`, as Nibedita names them; the `size` parameter; the orchestrator rates the job by what the worker still has to figure out: nothing, known steps, how to do it, or what good means; the optional `level_why` says that in a few words; one ladder for every kind, each model on the level its overall score from the rankings falls in, by the boundaries `levelRanges` (default 35, 60, 80); a model no ranking knows is Unrated and takes Quick's jobs only when no Quick model can), from the rankings and the track record. It fails: the next two of that level at once (each in a copy of the project; when both finish, the orchestrator's model compares them and the better is kept), then a level up; with only one model, that model twice at once, judged the same way. A model that can't run (401, 402, 403, 404, a limit, a server or network error, a CLI not signed in or out of credit) is not failed work: the next of the level takes the job, nothing is recorded against it, and it comes later (a 401 or 403: its whole provider) for 30 minutes or its `Retry-After` when longer, kept in `HEART_HOME/out.json`; never excluded. A worker gets the project map, its conventions and check commands; HeartCode runs the checks after its job too; the job's result says the commands it ran and shows its changes. A thinking worker thinks as much as the job's level needs (Quick and Everyday low, Build medium, Expert high) unless `--effort` is set. The only model there is, orchestrating, makes a small change (2 files, 60 lines) itself. A worker that looks stuck: the orchestrator's model decides whether it keeps going or the job goes to the next model (with one model: it keeps going, told to change its approach). Research is the orchestrator's call, never a block |
| No worker can take the job, or all failed it | (n/a) | the orchestrator does the job itself with its own tools (`job_end` says `role: "orchestrator"`) |
| Stream | `init.mode` is `normal` | `init.mode` is `orchestrator`, plus the `job_*` events below |

Headless is **always normal unless `--orchestrate` is given**, whatever the user set in the full screen
(the full screen orchestrates by default; its `/mode manual` is the other way). The mode can't change during a run,
and there is no control request to change it (an unknown one is answered with an error). The user's picks (the orchestrator, the workers, a set of models, the mode) are used by a headless run too, in
either mode: the settings page's are global (`config.json` `picks`); the terminal's `/select_model` screen (and
`/mode`, `/workers`) saves only the project's own (`.heartcode/models.json`, where `"auto"` means HeartCode picks there,
whatever the global pick), never the global ones. The project's own win in it. `-m` wins over both.

Two runs at once in different modes on one project don't share a mode, a conversation or a plan: each has its own
session, and the user's full screen being in the other mode changes nothing for them. They do share the project's
files (as two people would), `~/.heart/records.json` (the track record, written without a lock: two runs finishing
together can lose one result) and `.heartcode/`'s notes. Give each its own `--worktree=<name>` to keep their changes apart.

Orchestrator events (`system` lines, in stream-json, besides the ones below):

| `subtype` | Fields | When |
|---|---|---|
| `job_start` | `job` (number), `kind`, `size`, `level_why` (the orchestrator's words for that level; only when it said), `role`, `model`, `why` (why that model), `task` | a job begins on its first model |
| `job_step` | `job`, `role`, `model`, `tool`, `detail` | a step the worker took (read, edit, run…) |
| `job_switch` | `job`, `role`, `from`, `to` (a model, or a list when two at once), `why`, `chose` | the job moved to another model |
| `job_watch` | `job`, `note` | the watch on a worker (every 30 s): quiet too long (nudged, then stopped), a cheap model's "off track" (asked each minute the worker has no new file change or working command to show; the same model when it's the only one), or the orchestrator's keep-going-or-stop when the worker looks stuck |
| `job_end` | `job`, `ok`, `role`, `model`, `secs`, `steps`, `tokens`, `cost`, `files`; on failure `tries: [{ model, why }]` instead of `role` and `model` | the job is done, or every model failed it |

`role` is `worker`, or `orchestrator` when the orchestrator did the job itself. The orchestrator's `agent` calls
(`kind`, `size`, `prompt`) are ordinary `tool_use` lines; a job's result is the `agent` call's `tool_result`.
With `--orchestrate`, `-m` picks the orchestrator, not the worker. `--max-turns` applies to the workers too.

## Keep it safe

Headless never asks anyone. What the permission mode would ask about is declined, and the
model is told why. A question the model would ask the user (what to build, how it should look,
what testing) it decides itself (it has no `ask_user` tool), and says in its reply what it assumed: put the choices
that matter in the prompt. An MCP tool its server marks read-only is never asked about.

| You want | Flags |
|---|---|
| Answers only, no changes (review, explain, find) | `--allowedTools Read,Grep,Glob` |
| Edits, but nothing else: no commands, no web, no MCP tools | `--permission-mode commands` |
| Everything (edits and commands) | `--permission-mode all` (the default unless the user set another) |
| Nothing changed or run | `--permission-mode ask` (every edit and command is declined) |
| Only reading (plan mode): no edits, read-only commands still run | `--permission-mode plan` |
| Changes kept apart from the user's files | `--worktree=<name>` (in a git repo): it works in `.heartcode/worktrees/<name>` on the branch `heartcode/<name>`; kept if anything changed (merge it from there), removed if nothing did |
| A cap on how long it works | `--max-turns 30` (model steps), `--max-retries 3` (a failing provider) |
| No logs, or only some | `--logs none`, or e.g. `--logs errors,requests` (the user's settings stay as they are) |
| Nothing kept: no session, logs, settings or notes in `~/.heart`, nothing in the project's `.heartcode/` | `--temp` (a throwaway copy, shared by the `--temp` runs going on at once, deleted after the last; the project's notes and research are read, and what the run adds goes with the copy)  With `--worktree` too, the worktree itself is made in the project's `.heartcode/worktrees/` (git needs it in the repository) |

**Permission switches** set each kind of action on top of the level, for this run:

```sh
heart -p --allow edit,web --ask shell "…"
```

| Switch | What it covers |
|---|---|
| `edit` | edit files (anywhere on the computer; never HeartCode's own folder, ~/.heart) |
| `readonly` | run read-only commands |
| `shell` | run other commands |
| `web` | web fetch and search |
| `mcp` | MCP tools |

`--allow` lists the switches that are never asked, `--ask` the ones that are. Headless nobody can answer, so **ask
means declined** (the model is told, and says what it would have done). An unknown name is an error (exit 1). The
level (`--permission-mode`) is the starting point and the switches are changes on top of it; plan mode blocks edits and
commands whatever a switch says. (`--ask` with no list is the old meaning: ask about everything.) The user's own
switches (saved for the folder or everywhere) apply too, under yours.

Stream-json input can change them during the run, from the next request on (it adds to the switches in force):

```json
{"type":"control_request","request_id":"3","request":{"subtype":"set_permission_switches","allow":"edit,web","ask":"shell"}}
```

It is answered with a `control_response` (`success`, or `error` with the reason for a bad name). `allow` and `ask` are
comma-separated strings, either may be left out.

Tool names: HeartCode's own (`read_file`, `edit_file`, `write_file`, `run_command`, `search`,
`list_files`, `changes`, `web_fetch`, `web_search`…) or Claude Code's (`Read`, `Edit`, `Write`, `Bash`,
`Grep`, `Glob`, `WebFetch`, `WebSearch`). `--disallowedTools Bash` takes one away. MCP servers'
tools are named as in Claude Code: `mcp__<server>__<tool>`; `mcp__<server>` means all of one
server's tools, `mcp` all of them. (The model itself reaches them through one `mcp` tool that lists
each by name; in the output they keep their own names, below.)

HeartCode's own checks that run a project's tool (the type checker after an edit, the project's dev server for looking
at a UI change) run only where the permission allows other commands: with `--ask shell` (or a level that asks) and
headless they don't run.

## What a caller can't do

Whatever flags a program passes, HeartCode keeps these true. They are the user's, not the caller's:

- **Read the user's API keys.** No tool result shows one: the providers' keys, the Telegram token and `HEART_API_KEY` /
  `OPENAI_API_KEY` are replaced by `[an API key, hidden]` in every tool result, also in a file the model reads or an
  environment it prints. `heart providers` and `heart config` show them masked (`sk-a…z9`). The model's instructions
  say a key can't be shown, so a model asked for one refuses. `heart models --json` has no keys. The hiding is of the
  exact text. The model's file tools (read, search, list, write) refuse `~/.heart` (or `HEART_HOME`) outright, however the
  path is written; they work on files anywhere else on the computer. But a model allowed to run any command is not
  sandboxed from `~/.heart`, and could read a key in another form
  (encoded, reversed) or send it somewhere. For a task you don't trust, don't give it commands (`--ask shell`).
- **Change the user's saved setup through the model.** A headless run has no `manage` tool at all (providers, keys, the
  model list, settings, skills, MCP servers are the calling program's to set), and the model is told not to change
  `~/.heart` or `.heartcode` settings by hand. A caller can still pass `--save` itself, on purpose, with its own
  `-u`/`-m`/`--api-key`: that writes `~/.heart/config.json` (the line saying so goes to stderr under `-p`).
- **Give the model freer permissions than the caller chose**, or have it switch the caller's model. The model has no
  tool for either (headless has no `manage`); its permission level and switches are the ones the run started with,
  or the ones the caller's own control requests set.
- **Stop HeartCode with a command it runs.** A command that would stop HeartCode, a language or MCP server it relies
  on, another HeartCode or the terminal above them (`pkill node`, `killall`, `kill 0`, `kill $PPID`, `fuser -k`,
  `taskkill`, `lsof -ti:PORT | xargs kill`…) isn't run, and the model is told the safe way (the exact PID, or the
  listener of a port).
- **Write HeartCode's own records.** The model can't write `.heartcode/sessions`, `outputs`, `worktrees` or
  `models.json` with its file tools, and its file lists leave them out. Files that set up HeartCode or git for the
  project (`.heartcode/hooks.json`, `mcp.json`, `format.json`, `prompts/`, `skills/`, `.git/`: they can run commands) are
  asked about at every level but `all`, so headless they are declined there.
- **Run the full-screen app or the settings page on the user's behalf.** `heart settings` starts a web page and runs
  until stopped: run it only when the user asked. Without `-p`, `heart` is a full-screen app that waits for a person.

What a caller can ask for, on purpose: `--permission-mode all` or `--allow shell` lets the model run any command the
user's account can run; that is the caller's decision, and the guard above still holds. Keep the tool list small
(`--allowedTools`) when the task doesn't need commands.

## Choose the model

```sh
heart -p -m auto "…"                            # the user's list, with its fallbacks (the same as no -m)
heart -p -m groq/openai/gpt-oss-120b "…"       # that provider and model alone, for this run
heart -p -m groq/openai/gpt-oss-120b --fallback-model openrouter/qwen/qwen3-coder "…"   # and that one when it fails
heart -p --provider ollama -m qwen3-coder "…"   # the same, written apart
heart -p --effort high "…"                      # how hard a thinking model thinks (low unless set; an orchestrator's jobs: by their level)
heart -p --orchestrate "…"                      # orchestrator mode: see "Normal mode vs orchestrator mode"
```

What a model can do (tool calls, context size, thinking, images) comes from models.dev, at once;
nothing is sent to the model to find out. The settings page's test checks two of these for real: a
small job with a tool, and the colour of two pictures for a model said to see images; one that got
the colours wrong (in the last hour) gets its images described by a model that passed instead. A model models.dev
doesn't know works with plain assumptions, and the user can set it up on the settings page. Models that can't call
tools still work, in a slower guided mode.

In normal mode the model in use knows the user's other models and works with them through its `agent` tool.
The models it can hand a job to are the workers, the same list as orchestrator mode's: the ones the user picked
on the settings page's *Mode & workers* (or `/workers`), else this run's models (a run pinned with `-m`, or one selected model: none
besides it, that model does every side job itself; orchestrator mode with no workers picked: the orchestrator's models), best-ranked first. For each model it's told what it can do (context, tools, images,
thinking), its places in LMArena's rankings, how fast it answered its test and its track
record in HeartCode, and picks with that. A helper that fails is handed to the best-ranked capable model not tried yet
(rankings and track record, among the workers, then the model in use) until one does the job; the
next one is told what the one before it found, did and changed, and goes on from there. A helper works until its job
is done (no step limit; `--max-turns` applies to it too). Their tokens are in `usage`, and each model's in `modelUsage`.

**Compaction.** A long run that fills 85% of the window of the model answering is moved to a model of the list with
room for all of it (the first such one in the list's order); only when none has room is it compacted: the model writes
down what it found, then the conversation so far is replaced by a summary that starts with those notes. A
conversation too big for one summary is summarized in parts, at the same time, on the user's cheaper models, and the
part summaries merged (a part that fails goes to another model or is split). A request a provider refuses as too long
is compacted for the limit it names and sent again (stream-json: a `compact` event); still too long: compacted harder,
then trimmed without a model. When the list moves on to a model with a smaller window, the conversation is summarized
for it first. Each request is fitted to the model it goes to: one that can't see gets a note in place of each image,
one that can't call tools gets the tool calls as text. The summary requests are in `usage`, and come in the stream as
`side_request` events (below).

## Setting up a model

Ask the user which provider and model to use, and for the key. Never invent one. Then:

```sh
# for one run only (nothing saved); the key from the environment, not the command line
HEART_BASE_URL=https://api.groq.com/openai/v1 HEART_API_KEY=… HEART_MODEL=openai/gpt-oss-120b heart -p "…"

# saved for every run (writes ~/.heart/config.json)
HEART_API_KEY=… heart -u https://api.groq.com/openai/v1 -m openai/gpt-oss-120b --save -p "hello"
```

A model server on this machine (Ollama on :11434, LM Studio on :1234, llama.cpp on :8080) is
found on its own while no provider is set up yet. The user can also set everything up in a browser: `heart settings` (served to this machine
only; over SSH its link has the address you reached the server at, so it opens on your computer), where
**Test all** on the *Tests* page sends each model a short message to show it really answers, and how fast (many at once:
thousands of models take minutes). A failed test only puts a model later in the order. A run that fails with a wrong
key or an unknown model: ask the user to test it there.

## More context for the task

| Flag | |
|---|---|
| `--append-system-prompt "<text>"` | your instructions for this run, after a neutral base: "You work through HeartCode, a tool layer that gives you these tools…", the environment and the project folder. No HeartCode persona, rules or guides |
| `--system-prompt "<text>"` / `--system-prompt-file <file>` | instead of HeartCode's system prompt: the model is what yours says, plus one short line that its tools come through HeartCode. With `--append-system-prompt` as well, that text follows |
| `--workflow` | HeartCode's own extras on (table below), and its own system prompt ("You are HeartCode…") unless you gave one |
| `--logs <kinds>` | this run's logs, whatever the user's settings say: `none`, `all`, or some of `tools`, `models`, `agent`, `errors`, `conversation`, `debug`, `requests` (comma-separated). Logs go to files under `~/.heart/logs` (or `HEART_LOGS`), never stdout. `HEART_LOG=<file>` puts every text log in one file |
| `--mcp-config <file or JSON>` | more MCP servers (repeatable); `--strict-mcp-config`: only those. The model sees every server's tools by name, one line each, and gets a tool's arguments when it uses it (a call that doesn't fit them comes back with what's wrong, not run). What a server says about using its tools comes once, with the first result of one of them |
| `--skills-dir <folder>` | more skills (repeatable) |
| `--no-memory` | with `--workflow`: nothing read or kept (no memory notes, no web pages saved in the project, no wrap-up) |

A project's own `HEARTCODE.md` (or `AGENTS.md`, `CLAUDE.md`) is read like instructions.

## Tools the model has

Besides reading, searching, editing, writing, running commands, the web and MCP tools (and, with `--workflow`, memory):

| Tool | When it's there, and what it does |
|---|---|
| `agent` | another of the user's models (or the same one) does a job; several at once (no question asked). `items`: the same job for each of several things, one worker each, all at once, the answers together under each item. In orchestrator mode: a job with a kind and size, HeartCode picks the worker; always in an orchestrator's tool list, small model or not |
| `browser` | a real headless Chrome, Chromium or Edge, kept open between calls: open (a web address, localhost or a project file), click, type, read, screenshot, console, wait, close. No Chrome installed: the tool says so. Hidden in plan mode |
| `handoff` | only when the model lacks an ability (seeing images, hearing audio, making images, thinking hard, reading far more text than its window) and one of the user's other models has it: the step goes to the best of those (the next when it fails) and its answer comes back |
| `council` | the model, unsure of something that matters, asks the user's best-ranked models at once, and gets their answers compared. Needs other models in the list; only with `--workflow` |
| `batch` | only for a model whose provider takes one tool call per reply: several read-only lookups in one call |
| `more_tools` | only for small models (Quick by the rankings, or unknown and guessed small): they get the core tools and call this to turn the others on; only with `--workflow` |
| `todo` | the plan; a step can carry `criteria` |
| `skill`, `background`, `lsp` | the user's skills, long-running commands, language-server answers |
| `guide`, `memory` | guides for kinds of work, notes; only with `--workflow` |

Not in a headless run: `ask_user` (the model decides, and says what it assumed), `brief` (the full screen's "Build it?"
picker), and `manage` (see "What a caller can't do"). If the model has no tool for a job (a desktop app, video, OCR, a
file conversion) it doesn't answer "I can't": it searches how the job is done on this OS, and installs the tool only
when the permission allows other commands (else it says what is needed). That rule is part of `--workflow`.

## What HeartCode does by itself

| | default (`-p`, `--acp`) | with `--workflow` |
|---|---|---|
| Tools: read, edit, write, run, search, list, web, background, browser; `batch`, `handoff` (an ability the model lacks, e.g. seeing images), `agent`, `mcp`, `todo`, `lsp`, skills | on | on |
| Model fallback and rotation, compaction (also on a "too long" refusal), cache marks, tool-call repair, the kill guard, secrets hidden, permissions, guided mode for models without tools, cut-off continuation | on | on |
| Plan first; HeartCode runs the project's checks itself after a change, the fastest first (not npm's placeholder test, not watch scripts, not one the model just ran and passed; headless each gets 120 s), and the model hears only of a new failure (one there before the change too is compared on a copy of the project as it was, and not sent back); "not done" nudges sized to the change (a small change, at most 2 files and 60 lines: the review only; more: cleanup, tests, smoke test, criteria, the browser look); the reviewer model (cheap and fast for a small change, the best-ranked for more) | off | on |
| Type check, language server errors and the UI look (dev server, browser) after edits | off | on |
| Stuck notes and handover to another model (not only on errors) | off | on |
| `council`, `brief`, `guide` tools; `more_tools` trimming for small models | off | on |
| Project map, conventions, check commands, install rules (one line always; the whole rules with the first install or missing command), "copy a working example" rule, training-cutoff note, docs lookup for new packages, a one-line reminder of the core rules each time another quarter of the model's window is used | off | on |
| Memory: notes, research saved, wrap-up, how-to skills, corrections, lessons; read-ahead | off | on |

Without `--workflow` the model's first answer without tool calls is the answer, and your program does its own checking.
`--workflow` also gives the model HeartCode's own system prompt (unless you pass `--system-prompt`).

## Where it runs

HeartCode's engine (the App, the Session, tools, model requests, the settings page) runs in a worker thread
(`src/engine.js` → `src/app.js`); the main thread (`bin/heartcode.js` → `src/host.js`) keeps the terminal: the screen,
keys and signals. Headless and `--acp` runs are in the worker too, with stdin and stdout passed through: the output is
the same as before, and the process's exit code is the engine's. One process, two threads: a `kill` of the process
ends both; the engine's exit hooks (MCP and language servers, background commands) run first when it ends on its own.

## What a run leaves, and the extra requests

With `--workflow` (and no `--no-memory`), a run keeps what it learns in the project it works in:
`.heartcode/research/` (every web page it read, whole, as Markdown; that folder ignores itself in
git) and `.heartcode/memory/` (notes). Notes and pages that match a task come with it next time,
so later runs research less. After a task that read the web, ran commands or made files, a
wrap-up request saves notes, keeps or deletes the pages it read, and removes throwaway files and
empty folders the task made (a test script, a debug log). It runs after the answer: the
`result` (or the printed answer) comes first, and `heart -p` exits once the wrap-up is done (a few
seconds more). Its requests go to a cheap model of the user's list; in stream-json they come as `side_request` events,
after the `result`, so the result's `usage` and `modelUsage` don't have them.

No snapshots: the copy of the project HeartCode keeps before each message in the terminal (for its `/rewind`) is
not made in a run by a program (`-p`, `--acp`), nor in a temp folder. The conversation is still saved in the
project's `.heartcode/sessions`, so `--continue` and `--resume` work. Use your own version control to undo a run.

One exception: a `-p` run in a temp folder (the system's, `/tmp`…) writes no session file: a one-off question asked
from there has nothing to come back to. To keep such a run, name it (`--session-id <id>`), and go on with
`--resume <id>` or `--continue`.

Images in a long run: once a conversation holds more than 8 images (screenshots from MCP tools or the browser,
pictures given with a message), all but the newest 4 are replaced by a line saying where each is saved; the model
reads one again with `read_file`. Nothing is lost, and a request no longer carries every screenshot ever taken.

No command blocks: `run_command` waits up to `wait` seconds (the model's choice, 30 if left out)
and a command still running then carries on in the background; one meant to keep running (a dev
server, a watcher) takes `background: true`. The `background` tool reads a command's new output
(after waiting up to `wait` seconds for it), lists them and stops one. Whatever is still running is
stopped when HeartCode exits.

Nothing stops a task but `--max-turns`, `--max-retries` or an interrupt. A plan of several steps is worked on by
several helpers at once where steps stand alone (headless: nobody is asked). The model can't write HeartCode's own
files in `.heartcode/` (`sessions`, `outputs`, `worktrees`, `models.json`), and its file lists leave them out.

Only in the terminal, not with `-p`: the `### Result` block a finished answer ends with (one line per
part) and notifications (a sound, a desktop notification, Telegram). Your program decides when a `-p` run's work is
done, and tells the user itself.

## Long tasks: a stream of events

```sh
heart -p --input-format stream-json --output-format stream-json
```

Stdin: one message per line, `{"type":"user","message":{"role":"user","content":"…"}}`.
Stop the running one with `{"type":"control_request","request_id":"1","request":{"subtype":"interrupt"}}`.
Control requests answered with `subtype: "success"`: `initialize`, `interrupt`, `set_permission_mode` (`"mode"`: as
`--permission-mode` takes it), HeartCode's own `set_permission_switches` (above) and `set_effort` (`"effort"`: `low`,
`medium`, `high` or `default`: the thinking effort from the next message on, for this run only, as `--effort`). Any
other gets a `control_response` with `subtype: "error"` (not supported).
Stdout: one JSON event per line, `system`/`init` (its `tools` include the MCP servers' tools, each
`mcp__<server>__<tool>`; `mcp_servers` says which are `connected`; `permissionMode`; `mode`: `normal` or `orchestrator`),
then `assistant` (text, thinking, `tool_use`), `user` (`tool_result`), and a `result` after each message. It runs until
stdin closes. An MCP call's `tool_use` is named as in Claude Code, `mcp__<server>__<tool>`, with the tool's own
arguments as `input`.

With `--include-partial-messages`, each reply also comes as it's written, as Claude Code sends it:
`stream_event` lines (`message_start`, `content_block_start`, `content_block_delta` with a
`thinking_delta` or `text_delta`, `content_block_stop`, `message_stop`), before its whole
`assistant` line. Helpers' replies come whole only (their `assistant` lines, with their parent).

A helper's (or worker's) steps come as `assistant` and `user` lines too, as Claude Code sends a subagent's:
`parent_tool_use_id` is the id of the `agent` call they belong to (`null` for the main conversation's). The helper's
last reply is that `agent` call's `tool_result`.

**Why a reply ended.** Each `assistant` line's `message.stop_reason` is `end_turn`, `tool_use`,
`max_tokens` (cut off: its provider's output limit, or a connection that ended early) or `refusal`
(the provider's filter); the `result` has the final answer's.

**Cut-off replies.** HeartCode sends no `max_tokens`, so each provider's own output limit applies.
An answer cut off by it (or by a stream that ended without `[DONE]`) isn't taken as finished: the
model is asked to go on where it stopped (up to 3 times in a row), and the answer is the pieces
together. Each piece comes as its own `assistant` line (`stop_reason: max_tokens`), then the whole
answer as one more `assistant` line, so the last `assistant` line before the `result` is always
the answer as a whole (and so is `result`).

### Who did what

Every line that names a model names it as `provider/model`, and says its **role**:

| `role` | Who |
|---|---|
| `main` | the conversation's own model (normal mode) |
| `orchestrator` | the conversation's model in orchestrator mode; also a job the orchestrator did itself |
| `helper` | a helper of the `agent` tool (normal mode) |
| `worker` | a worker on an orchestrator's job |
| `reviewer` | the other model that reviewed a change |
| `council` | a model asked by the council, or the one that compared the answers |
| `handoff` | the model that took a step the main model can't do (an image described, a hard problem thought through) |
| `judge` | a model that compared two models' work on one part of a plan |
| `chore:<purpose>` | a cheap model's side job, named by its purpose: `chore:compact` (the summary of a long conversation), `chore:wrapup` and `chore:memory` (notes), `chore:lesson` (what a fixed mistake taught), `chore:correction` (a correction of yours saved as memory), `chore:skill` (a how-to saved as a skill), `chore:watch` (the check on a worker) |

Where it is:

- `assistant` lines: `message.model` and `role`; a `user` line (a `tool_result`): `model` (the one that made the call)
  and `role`. A helper's or worker's lines have a `parent_tool_use_id`.
- `system` lines with a model carry `role` too: `status`, `stuck`, `compact`, `model_switch` (the conversation's), `helper`
  (the helper's), `review` (`reviewer`), and the `job_*` events above. `by` on a plan step and `from`/`to` on
  `model_switch` are models without a role of their own.
- **Every other request** to a model is a `side_request` line, so nothing is done in the dark: the model, its role and
  its cost. (The conversation's own requests are the `assistant` lines.)

```json
{ "type": "system", "subtype": "side_request", "role": "reviewer", "purpose": "review", "model": "groq/openai/gpt-oss-120b",
  "ok": true, "ms": 2300, "input_tokens": 5100, "output_tokens": 120, "session_id": "…" }
```

`ok: false` comes with an `error`. `modelUsage` in the `result` has every model that answered before it, whatever its
role; `side_request` lines after the `result` (the wrap-up) are the only requests it doesn't have. Without `--workflow`
most side requests (reviews, wrap-up, notes) don't happen, so the stream has few or none.

Additions only, never changes: every `assistant`, `tool_result`, `status`, `retry`, `compact` and `model_switch` line
that names a model gives it as `provider/model`, and so do the keys of the `result`'s `modelUsage`.

**What the full screen shows, as `system` lines** (`{"type":"system","subtype":…,"session_id":…}`;
a program that doesn't know a subtype can skip it, as for Claude Code):

| `subtype` | Fields | When |
|---|---|---|
| `status` | `status`, `model`, `role` | what it's doing now, as the screen's spinner says it ("thinking", "waiting for …", "reading README.md…", a running command's latest output line, read once a second); sent when it changes. A helper's: its model |
| `todos` | `todos`: `[{ content, status, why?, by? }]` | the whole plan, each time it changes; `status` is `pending`, `in_progress`, `completed` or `stuck` (`why`: the model's reason); `by`: the model a step was handed to |
| `stuck` | `step`, `why`, `count`, `model`, `role` | the model says it's stuck on a step (`count` this message): the 1st time it's told to change approach, the 2nd another model gives a second opinion, the 3rd the next model takes over (a `warning` says so) |
| `helper` | `tool_use_id`, `label`, `model`, `role`, `status` | a helper at work: `starting`, then what it's doing, then `done`. `tool_use_id` is its `agent` call (several parts of a plan run at once can share one); `label` its job |
| `review` | `model`, `role`, `verdict` (`yes`/`no`), `issues` | another model's look at the changes before the answer; a `no` sends the work back to be fixed |
| `side_request` | `role`, `purpose`, `model`, `ok`, `ms`, `input_tokens`, `output_tokens`, `error?` | any other request to a model (above) |
| `model_switch` | `from`, `to`, `reason`, `place`, `role` | the user's list moved on: `from` failed (`reason`, e.g. `rate-limited (429)`), `to` answers now (`place`: its place in the list) |
| `compact` | `model`, `reason` (`context-too-long`), `limit`, `attempt`, `role` | a provider refused the request as too long: the conversation is compacted and the request sent again |
| `retry` | `attempt`, `delay_ms`, `error` | a request failed and is tried again after `delay_ms` |
| `warning` | `message` | what the screen shows as a warning (e.g. a model models.dev doesn't know) |
| `job_start`, `job_step`, `job_switch`, `job_watch`, `job_end` | see "Normal mode vs orchestrator mode" | orchestrator mode |

And a line that is not a `system` one: `{"type":"files_changed","files":[{"path","status","added","removed"}],"session_id"}`
after a message that changed files (`status`: `changed`, `created` or `deleted`; `added` and `removed` are line
counts; files a shell command changed are in it too).

Not in the stream: HeartCode's own prompts (the system prompt, its nudges). Their tokens are in `usage` and
`modelUsage`.

## Don't

- Don't run `heart` without `-p` from an agent: it's a full-screen app and waits for a person.
- Don't put API keys on the command line where other processes can see them; use `HEART_API_KEY`.
- Don't run `heart settings` unless the user asked: it starts a web page and runs until stopped.
- Don't use `--system-prompt` only to add instructions: use `--append-system-prompt`. Replace the prompt only when
  your program brings its own role and workflow. Pass `--workflow` only when you want HeartCode to plan, check and
  review the work itself.
- Don't parse logs for results: read `result` (JSON) or the stream. Logs are files, for people
  debugging, and may be off (`--logs none`).
